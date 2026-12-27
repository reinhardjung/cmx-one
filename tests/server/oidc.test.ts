import { describe, expect, it } from 'vitest';
import type { FakeIdp } from './fake-idp';
import { Client, ORIGIN } from './helpers';
import { loginAs, oidcLogin, setupOidc } from './oidc-helpers';

/** Phase 5: Anmeldung, Abmeldung, Widerruf, Rechte und Negativfälle – isoliert gegen einen Test-Identitätsanbieter. */
const setup = setupOidc;
const login = oidcLogin;

describe('Anmeldung über OIDC (Code-Flow + PKCE)', () => {
  it('Autorisierungsanfrage enthält PKCE S256, state, nonce, Gruppen-Scope; Bindungscookie gesetzt', async () => {
    const { srv, idp } = await setup();
    const r = await fetch(`${srv.url}/auth/login`, { redirect: 'manual' });
    const u = new URL(r.headers.get('location')!);
    expect(u.origin + u.pathname).toBe(`${idp.issuer}/authorize`);
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ response_type: 'code', client_id: idp.clientId, redirect_uri: `${ORIGIN}/auth/callback`, code_challenge_method: 'S256', scope: 'openid profile email groups' });
    expect(u.searchParams.get('state')!.length).toBeGreaterThanOrEqual(40);
    expect(u.searchParams.get('nonce')!.length).toBeGreaterThanOrEqual(40);
    expect(r.headers.getSetCookie().find((x) => x.startsWith('cmx_oidc='))).toMatch(/HttpOnly; SameSite=Lax/);
  });

  it('erfolgreiche Anmeldung: Sitzung, Rücksprung, Benutzer angelegt, Rolle aus Gruppe, Audit', async () => {
    const { srv, idp } = await setup();
    const { c, location } = await login(srv, idp);
    expect(location).toBe('/#/contacts?module=start');
    const session = await (await c.req('GET', '/api/v1/session')).json();
    expect(session).toMatchObject({ simulated: false, user: { displayName: 'Ada Test', email: 'ada@example.invalid', role: 'admin' } });
    const u = await srv.db.query("SELECT role, last_login_at FROM app_user WHERE oidc_subject = 'sub-ada'");
    expect(u.rows[0].role).toBe('admin');
    const log = await srv.db.query("SELECT summary FROM audit_log WHERE action = 'login' ORDER BY id DESC LIMIT 1");
    expect(log.rows[0].summary).toContain('Pocket ID');
    expect(c.jar.has('cmx_oidc')).toBe(false);
  });

  it('Sitzung endet mit der von Pocket ID: gerechnet ab auth_time, nicht ab dem Besuch von CMX One', async () => {
    const { srv, idp } = await setup({ extra: { sessionHours: 8 } });
    const signedIn = Math.floor(Date.now() / 1000) - 3 * 3600;
    idp.nextClaims = { auth_time: signedIn };
    await login(srv, idp);
    const row = (await srv.db.query("SELECT expires_at FROM user_session WHERE kind = 'oidc'")).rows[0];
    expect(new Date(row.expires_at).getTime()).toBe((signedIn + 8 * 3600) * 1000);
  });

  it('Tokens bleiben auf dem Server: ID-Token nur verschlüsselt, Access-/Refresh-Token verworfen', async () => {
    const { srv, idp } = await setup();
    await login(srv, idp);
    const row = (await srv.db.query("SELECT id_token_enc FROM user_session WHERE kind = 'oidc'")).rows[0];
    expect(row.id_token_enc).toBeInstanceOf(Buffer);
    expect(row.id_token_enc.toString('latin1')).not.toContain('eyJ');
    const dump = JSON.stringify((await srv.db.query('SELECT * FROM user_session')).rows);
    expect(dump).not.toContain('opaque-access');
    expect(dump).not.toContain('opaque-refresh');
  });

  it('Rolle wird bei jeder Anmeldung aus den Gruppen übernommen; Rechte serverseitig', async () => {
    const { srv, idp } = await setup();
    idp.nextClaims = { groups: ['cmx_readonly'] };
    const { c } = await login(srv, idp);
    const api = c.api();
    expect((await api.auth.session())!.user.role).toBe('readonly');
    await expect(api.projects.save({ data: { name: 'x' } as never })).rejects.toMatchObject({ code: 'forbidden' });
    idp.nextClaims = { groups: ['cmx_readonly', 'cmx_member'] };
    const second = await login(srv, idp);
    expect((await second.c.api().auth.session())!.user.role).toBe('member');
  });

  it('ohne CMX-Gruppe kein Zugang, keine Sitzung, Ablehnung protokolliert', async () => {
    const { srv, idp } = await setup();
    idp.nextClaims = { groups: ['andere_gruppe'] };
    const { c, location } = await login(srv, idp);
    expect(location).toBe('/?auth_error=denied');
    expect(c.jar.has('cmx_session')).toBe(false);
    expect((await srv.db.query("SELECT count(*)::int n FROM user_session WHERE kind = 'oidc'")).rows[0].n).toBe(0);
    expect((await srv.db.query("SELECT summary FROM audit_log ORDER BY id DESC LIMIT 1")).rows[0].summary).toContain('verweigert');
  });

  it('lokal deaktivierter Benutzer wird abgewiesen', async () => {
    const { srv, idp } = await setup();
    await login(srv, idp);
    await srv.db.query("UPDATE app_user SET active = false WHERE oidc_subject = 'sub-ada'");
    expect((await login(srv, idp)).location).toBe('/?auth_error=disabled');
  });
});

describe('Interne Pocket-ID-Adresse (CMX_OIDC_INTERNAL_URL)', () => {
  it('Discovery, Token und JWKS laufen intern; Browser und iss bleiben beim öffentlichen Issuer', async () => {
    const { idp, srv } = await setup({ internal: true });
    const start = await new Client(srv.url).fetch(`${srv.url}/auth/login`, { redirect: 'manual' });
    expect(new URL(start.headers.get('location')!).origin).toBe('https://login.example.invalid');
    const { c, location } = await login(srv, idp);
    expect(location).toBe('/#/contacts?module=start');
    const session = await (await c.req('GET', '/api/v1/session')).json();
    expect(session).toMatchObject({ simulated: false, user: { role: 'admin' } });
  });
});

describe('Negativfälle der Anmeldung', () => {
  const cases: [string, (idp: FakeIdp) => void][] = [
    ['falsche Signatur', (idp) => (idp.tamper.signWith = idp.otherKey)],
    ['alg none', (idp) => (idp.tamper.alg = 'none')],
    ['alg HS256 (Algorithmus-Verwechslung)', (idp) => (idp.tamper.alg = 'HS256')],
    ['falscher Empfänger (aud)', (idp) => (idp.nextClaims = { aud: 'anderer-client' })],
    ['falscher Aussteller (iss)', (idp) => (idp.nextClaims = { iss: 'https://evil.example.invalid' })],
    ['abgelaufen (exp)', (idp) => (idp.nextClaims = { exp: Math.floor(Date.now() / 1000) - 3600 })],
    ['falsche nonce (Replay)', (idp) => (idp.nextClaims = { nonce: 'replay' })],
    ['ohne sub', (idp) => (idp.nextClaims = { sub: '' })],
    ['unbekannter Schlüssel (kid)', (idp) => (idp.tamper.header = { kid: 'unbekannt' })],
  ];
  it.each(cases)('%s → abgewiesen, keine Sitzung', async (_name, manipulate) => {
    const { srv, idp } = await setup();
    manipulate(idp);
    const { c, location } = await login(srv, idp);
    expect(location).toBe('/?auth_error=invalid');
    expect(c.jar.has('cmx_session')).toBe(false);
    expect((await srv.db.query('SELECT count(*)::int n FROM user_session')).rows[0].n).toBe(0);
  });

  it('state ohne passendes Browser-Cookie (Login-CSRF) → abgewiesen, ohne Token-Abruf', async () => {
    const { srv, idp } = await setup();
    const victim = new Client(srv.url);
    const attacker = new Client(srv.url);
    const start = await attacker.fetch(`${srv.url}/auth/login`, { redirect: 'manual' });
    const authorize = start.headers.get('location')!;
    const cb = `${srv.url}/auth/callback?code=${idp.issueCode(authorize)}&state=${new URL(authorize).searchParams.get('state')}`;
    const r = await victim.fetch(cb, { redirect: 'manual' });
    expect(r.headers.get('location')).toBe('/?auth_error=invalid');
    expect(idp.tokenRequests).toBe(0);
  });

  it('state ist nur einmal verwendbar', async () => {
    const { srv, idp } = await setup();
    const c = new Client(srv.url);
    const start = await c.fetch(`${srv.url}/auth/login`, { redirect: 'manual' });
    const authorize = start.headers.get('location')!;
    const state = new URL(authorize).searchParams.get('state')!;
    const stateCookie = c.jar.get('cmx_oidc')!;
    await c.fetch(`${srv.url}/auth/callback?code=${idp.issueCode(authorize)}&state=${state}`, { redirect: 'manual' });
    c.jar.set('cmx_oidc', stateCookie);
    const again = await c.fetch(`${srv.url}/auth/callback?code=${idp.issueCode(authorize)}&state=${state}`, { redirect: 'manual' });
    expect(again.headers.get('location')).toBe('/?auth_error=invalid');
  });

  it('abgelaufener state (> 10 Minuten) → abgewiesen', async () => {
    const { srv, idp } = await setup();
    const c = new Client(srv.url);
    const start = await c.fetch(`${srv.url}/auth/login`, { redirect: 'manual' });
    const authorize = start.headers.get('location')!;
    await srv.db.query("UPDATE oidc_login_state SET expires_at = now() - interval '1 minute'");
    const r = await c.fetch(`${srv.url}/auth/callback?code=${idp.issueCode(authorize)}&state=${new URL(authorize).searchParams.get('state')}`, { redirect: 'manual' });
    expect(r.headers.get('location')).toBe('/?auth_error=invalid');
  });

  it('Abbruch beim Identitätsanbieter (error=access_denied) → verständliche Meldung', async () => {
    const { srv, idp } = await setup();
    const { location } = await login(srv, idp, new Client(srv.url), (cb) => (cb.searchParams.delete('code'), cb.searchParams.set('error', 'access_denied')));
    expect(location).toBe('/?auth_error=cancelled');
  });

  it('falscher iss-Parameter in der Antwort (Mix-Up) → abgewiesen', async () => {
    const { srv, idp } = await setup();
    const { location } = await login(srv, idp, new Client(srv.url), (cb) => cb.searchParams.set('iss', 'https://evil.example.invalid'));
    expect(location).toBe('/?auth_error=invalid');
  });

  it('Identitätsanbieter nicht erreichbar → unavailable statt Serverfehler', async () => {
    const { srv, idp } = await setup();
    idp.down = true;
    const r = await fetch(`${srv.url}/auth/login`, { redirect: 'manual' });
    expect(r.headers.get('location')).toBe('/?auth_error=unavailable');
  });

  it('Rücksprungziel nur App-intern (kein Open Redirect)', async () => {
    const { srv, idp } = await setup();
    const c = new Client(srv.url);
    const start = await c.fetch(`${srv.url}/auth/login?returnTo=${encodeURIComponent('https://evil.example.invalid/')}`, { redirect: 'manual' });
    const authorize = start.headers.get('location')!;
    const r = await c.fetch(`${srv.url}/auth/callback?code=${idp.issueCode(authorize)}&state=${new URL(authorize).searchParams.get('state')}`, { redirect: 'manual' });
    expect(r.headers.get('location')).toBe('/');
  });

  it('Aufkleber-Adresse (Regel 148) führt nach der Anmeldung direkt zum Artikel', async () => {
    const { srv, idp } = await setup();
    const id = (await srv.db.query("SELECT article_id FROM article_variant WHERE number = 'A-100'")).rows[0].article_id;
    await (await loginAs(srv, idp, 'chefin', 'cmx_admin')).api.articlePages.codes([id]); // Aufkleber gedruckt
    for (const [path, target] of [['/artikel/A-100', `/#/articles/${id}?module=business`], ['/artikel/gibt-es-nicht', '/'], ['/artikel/A-100/../../api', '/'], ['//artikel/A-100', '/']] as const) {
      const c = new Client(srv.url);
      const authorize = (await c.fetch(`${srv.url}/auth/login?returnTo=${encodeURIComponent(path)}`, { redirect: 'manual' })).headers.get('location')!;
      const r = await c.fetch(`${srv.url}/auth/callback?code=${idp.issueCode(authorize)}&state=${new URL(authorize).searchParams.get('state')}`, { redirect: 'manual' });
      expect(r.headers.get('location'), path).toBe(target);
    }
  });
});

describe('Abmeldung und Widerruf', () => {
  it('Abmeldung widerruft Sitzung und leitet zur zentralen Abmeldung (id_token_hint) weiter', async () => {
    const { srv, idp } = await setup();
    const { c } = await login(srv, idp);
    const cookie = c.jar.get('cmx_session')!;
    const r = await c.req('POST', '/api/v1/session/logout');
    const { redirect } = await r.json();
    const u = new URL(redirect);
    expect(u.origin + u.pathname).toBe(`${idp.issuer}/end-session`);
    expect(u.searchParams.get('post_logout_redirect_uri')).toBe(`${ORIGIN}/`);
    expect(u.searchParams.get('id_token_hint')?.split('.')).toHaveLength(3);
    expect((await fetch(`${srv.url}/api/v1/contacts`, { headers: { Cookie: `cmx_session=${cookie}` } })).status).toBe(401);
  });

  it('Back-Channel Logout von Pocket ID widerruft alle Sitzungen des Benutzers', async () => {
    const { srv, idp } = await setup();
    const a = await login(srv, idp);
    const b = await login(srv, idp);
    const r = await fetch(`${srv.url}/auth/backchannel-logout`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ logout_token: idp.logoutToken({ sub: 'sub-ada' }) }) });
    expect(r.status).toBe(200);
    for (const s of [a, b]) expect((await s.c.req('GET', '/api/v1/contacts')).status).toBe(401);
  });

  it.each([
    ['gefälschte Signatur', (idp: FakeIdp) => idp.logoutToken({ sub: 'sub-ada' }, idp.otherKey)],
    ['ohne Logout-Ereignis', (idp: FakeIdp) => idp.logoutToken({ sub: 'sub-ada', events: {} })],
    ['mit nonce', (idp: FakeIdp) => idp.logoutToken({ sub: 'sub-ada', nonce: 'x' })],
    ['falscher Empfänger', (idp: FakeIdp) => idp.logoutToken({ sub: 'sub-ada', aud: 'anderer' })],
  ])('ungültiges Logout-Token (%s) → abgewiesen, Sitzung bleibt', async (_n, make) => {
    const { srv, idp } = await setup();
    const { c } = await login(srv, idp);
    const r = await fetch(`${srv.url}/auth/backchannel-logout`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ logout_token: make(idp) }) });
    expect(r.status).toBe(422);
    expect((await c.req('GET', '/api/v1/contacts')).status).toBe(200);
  });
});

describe('Kein Mock-/Entwicklungs-Fallback', () => {
  it('mit Pocket ID und ohne Entwicklungsmodus gibt es keine Entwicklungsanmeldung', async () => {
    const { srv } = await setup({ devLogin: false });
    expect((await fetch(`${srv.url}/api/v1/dev/login`, { method: 'POST', headers: { Origin: ORIGIN } })).status).toBe(404);
  });
  it('/auth/login führt immer zu Pocket ID, auch wenn der Entwicklungsmodus aktiv ist', async () => {
    const { srv, idp } = await setup({ devLogin: true });
    const r = await fetch(`${srv.url}/auth/login`, { redirect: 'manual' });
    expect(r.headers.get('location')!.startsWith(`${idp.issuer}/authorize`)).toBe(true);
  });
});
