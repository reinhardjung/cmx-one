import { describe, expect, it } from 'vitest';
import { createApp } from '../../apps/server/src/app';
import type { FakeIdp } from './fake-idp';
import { Client, startServer, type TestServer } from './helpers';
import { loginAs, oidcLogin, setupOidc } from './oidc-helpers';

/** Regel 182: Heikle Aktionen verlangen den Passkey nochmals. Nachweis nur über das signierte Token von Pocket ID. */
const ID = '00000000-0000-4000-8000-000000000001';
const HOUR = 3600;
const nowS = () => Math.floor(Date.now() / 1000);

/** Angemeldet seit drei Stunden, also ohne frische Bestätigung */
async function oldLogin(srv: TestServer, idp: FakeIdp, claims: Record<string, unknown> = {}) {
  idp.nextClaims = { auth_time: nowS() - 3 * HOUR, ...claims };
  const { c } = await oidcLogin(srv, idp);
  idp.nextClaims = { ...claims };
  return c;
}
/** Fenster „Mit Passkey bestätigen“: /auth/step-up → Pocket ID → /auth/callback */
async function confirm(srv: TestServer, idp: FakeIdp, c: Client, mutate?: (cb: URL) => void) {
  const start = await c.fetch(`${srv.url}/auth/step-up`, { redirect: 'manual' });
  if (start.status !== 302) return { status: start.status, page: await start.text(), authorize: '' };
  const authorize = start.headers.get('location')!;
  const cb = new URL(`${srv.url}/auth/callback`);
  cb.searchParams.set('code', idp.issueCode(authorize));
  cb.searchParams.set('state', idp.lastRequest.get('state')!);
  mutate?.(cb);
  const r = await c.fetch(cb.toString(), { redirect: 'manual' });
  return { status: r.status, page: await r.text(), authorize };
}
const reveal = async (c: Client) => {
  const r = await c.req('POST', `/api/v1/credentials/${ID}/reveal`, { purpose: 'show' });
  return { status: r.status, code: (await r.json()).code as string };
};
const BLOCKED = { status: 403, code: 'confirmation_required' };
const OPEN = { status: 404, code: 'not_found' }; // Eintrag gibt es nicht, die Prüfung ist aber vorbei

describe('Heikle Aktionen mit Passkey bestätigen', () => {
  it('alte Anmeldung: heikle Aktion abgelehnt, Alltag frei; nach der Bestätigung erlaubt', async () => {
    const { srv, idp } = await setupOidc();
    const c = await oldLogin(srv, idp);
    expect(await reveal(c)).toEqual(BLOCKED);
    expect((await c.req('GET', '/api/v1/contacts')).status).toBe(200);
    expect(await (await c.req('GET', '/api/v1/session/confirmation')).json()).toEqual({ confirmed: false });
    const done = await confirm(srv, idp, c);
    expect(done.status).toBe(200);
    expect(done.page).toContain('Bestätigt');
    expect(await reveal(c)).toEqual(OPEN);
    expect(await (await c.req('GET', '/api/v1/session/confirmation')).json()).toEqual({ confirmed: true });
    expect((await srv.db.query("SELECT 1 FROM audit_log WHERE summary LIKE 'Mit Passkey bestätigt%'")).rowCount).toBe(1);
  });

  it('gerade mit Passkey angemeldet zählt als Bestätigung, mit Einmal-Code angemeldet nicht', async () => {
    const { srv, idp } = await setupOidc();
    expect(await reveal((await oidcLogin(srv, idp)).c)).toEqual(OPEN);
    idp.nextClaims = { amr: ['otp'] };
    expect(await reveal((await oidcLogin(srv, idp)).c)).toEqual(BLOCKED);
  });

  it('gilt 10 Minuten ab dem Passkey', async () => {
    const { srv, idp } = await setupOidc();
    const c = await oldLogin(srv, idp);
    await confirm(srv, idp, c);
    await srv.db.query("UPDATE user_session SET confirmed_at = now() - interval '9 minutes 50 seconds'");
    expect(await reveal(c)).toEqual(OPEN);
    await srv.db.query("UPDATE user_session SET confirmed_at = now() - interval '10 minutes 1 second'");
    expect(await reveal(c)).toEqual(BLOCKED);
  });

  it('gilt nur im Browser, der bestätigt hat: ein gestohlenes Sitzungs-Cookie genügt nicht', async () => {
    const { srv, idp } = await setupOidc();
    const c = await oldLogin(srv, idp);
    await confirm(srv, idp, c);
    const thief = new Client(srv.url);
    for (const k of ['cmx_session', 'cmx_csrf']) thief.jar.set(k, c.jar.get(k)!);
    expect(await reveal(thief)).toEqual(BLOCKED);
  });

  it('die Anfrage an Pocket ID verlangt die neue Anmeldung und ist im Browser nicht änderbar (PAR)', async () => {
    const { srv, idp } = await setupOidc();
    const { authorize } = await confirm(srv, idp, await oldLogin(srv, idp));
    expect([...new URL(authorize).searchParams.keys()].sort()).toEqual(['client_id', 'request_uri']);
    expect(Object.fromEntries(idp.lastRequest)).toMatchObject({ prompt: 'login', max_age: '0', code_challenge_method: 'S256' });
  });

  it('Token mit alter Anmeldezeit oder ohne Zeit bestätigt nichts', async () => {
    const { srv, idp } = await setupOidc();
    for (const auth_time of [nowS() - 5 * 60, undefined, 'x', nowS() + HOUR]) {
      const c = await oldLogin(srv, idp);
      idp.nextClaims = { auth_time };
      expect((await confirm(srv, idp, c)).page).toContain('Nicht bestätigt');
      expect(await reveal(c), String(auth_time)).toEqual(BLOCKED);
    }
  });

  it('Anbieter ohne PAR: zusätzlich muss das Token den Passkey nennen', async () => {
    const { srv, idp } = await setupOidc();
    idp.par = false;
    const c = await oldLogin(srv, idp);
    idp.nextClaims = { amr: ['otp'] };
    expect((await confirm(srv, idp, c)).page).toContain('Nicht bestätigt');
    expect(await reveal(c)).toEqual(BLOCKED);
    idp.nextClaims = {};
    expect((await confirm(srv, idp, c)).page).toContain('Bestätigt');
    expect(await reveal(c)).toEqual(OPEN);
  });

  it('Passkey einer anderen Person bestätigt nichts und wechselt die Anmeldung nicht', async () => {
    const { srv, idp } = await setupOidc();
    const c = await oldLogin(srv, idp);
    idp.nextClaims = { sub: 'sub-bea' };
    expect((await confirm(srv, idp, c)).page).toContain('Nicht bestätigt');
    expect(await reveal(c)).toEqual(BLOCKED);
    expect((await c.api().auth.session())!.user.displayName).toBe('Ada Test');
  });

  it('Abbruch, beendete Sitzung und Ausfall von Pocket ID: verständliche Seite, keine Bestätigung', async () => {
    const { srv, idp } = await setupOidc();
    const c = await oldLogin(srv, idp);
    expect((await confirm(srv, idp, c, (cb) => (cb.searchParams.delete('code'), cb.searchParams.set('error', 'access_denied')))).page).toContain('Nicht bestätigt');
    await confirm(srv, idp, c, () => undefined);
    await srv.db.query('UPDATE user_session SET confirmed_at = NULL');
    expect((await fetch(`${srv.url}/auth/step-up`, { redirect: 'manual' })).status).toBe(401);
    // während der Bestätigung abgemeldet
    const start = await c.fetch(`${srv.url}/auth/step-up`, { redirect: 'manual' });
    const code = idp.issueCode(start.headers.get('location')!);
    await srv.db.query('UPDATE user_session SET revoked_at = now()');
    const r = await c.fetch(`${srv.url}/auth/callback?code=${code}&state=${idp.lastRequest.get('state')}`, { redirect: 'manual' });
    expect(await r.text()).toContain('Nicht bestätigt');
    const d = await oldLogin(srv, idp);
    idp.down = true;
    const down = await confirm(srv, idp, d);
    expect(down.status).toBe(503);
    expect(down.page).toContain('nicht erreichbar');
  });

  it('fremde Website kann das Fenster nicht öffnen', async () => {
    const { srv, idp } = await setupOidc();
    const c = await oldLogin(srv, idp);
    expect((await c.fetch(`${srv.url}/auth/step-up`, { redirect: 'manual', headers: { 'Sec-Fetch-Site': 'cross-site' } })).status).toBe(403);
  });

  it('Notzugang vom Server: für die Administration befristet ohne Passkey, für andere nicht', async () => {
    const { srv, idp } = await setupOidc();
    const c = await oldLogin(srv, idp);
    const m = await oldLogin(srv, idp, { sub: 'mia', groups: ['cmx_member'] });
    await srv.db.query("UPDATE confirmation_override SET until = now() + interval '30 minutes'");
    expect(await reveal(c)).toEqual(OPEN);
    expect(await reveal(m)).toEqual(BLOCKED);
    await srv.db.query("UPDATE confirmation_override SET until = now() - interval '1 second'");
    expect(await reveal(c)).toEqual(BLOCKED);
  });

  it('KI-Vorschlag, der etwas am Server ändert: Freigabe erst nach Bestätigung, der Vorschlag bleibt offen', async () => {
    const { srv, idp } = await setupOidc();
    const c = await oldLogin(srv, idp);
    const user = (await c.api().auth.session())!.user.id;
    await srv.db.query("INSERT INTO ai_chat (id, user_id, title, model, state) VALUES ($1, $2, 'x', 'm', 'waiting')", [ID, user]);
    const add = async (id: string, n: number, tool: string) =>
      srv.db.query("INSERT INTO ai_chat_message (id, chat_id, ordinal, role, content, tool_name, tool_args, action_state) VALUES ($1, $2, $3, 'action', '', $4, '{}', 'pending')", [id, ID, n, tool]);
    const deploy = '00000000-0000-4000-8000-0000000000d1';
    await add(deploy, 1, 'rollback_instance');
    const go = () => c.req('POST', `/api/v1/ai/chats/${ID}/actions/${deploy}/approve`, {});
    expect((await (await go()).json()).code).toBe('confirmation_required');
    expect((await srv.db.query('SELECT action_state FROM ai_chat_message WHERE id = $1', [deploy])).rows[0].action_state).toBe('pending');
    await confirm(srv, idp, c);
    expect((await go()).status).toBe(200);
  });

  it('Entwicklungsanmeldung (nie im Betrieb) braucht keine Bestätigung', async () => {
    const srv = await startServer();
    const c = new Client(srv.url);
    await c.login('admin');
    expect(await reveal(c)).toEqual(OPEN);
  });

  it('Gruppe „nur lesen“ behält ihre Grenzen auch nach der Bestätigung', async () => {
    const { srv, idp } = await setupOidc();
    const { c } = await loginAs(srv, idp, 'lea', 'cmx_readonly');
    expect((await reveal(c)).code).toBe('forbidden');
  });
});

/** Neue Route zu Servern, Sicherungen, Schlüsseln …: entweder `{ stepUp: true }` oder hier mit gutem Grund ausnehmen. */
const PROTECTED = [
  'POST /api/v1/inventory/:id/watch/network',
  'POST /api/v1/inventory/:id/watch/end',
  'POST /api/v1/terminal/:kind/:id/open',
  'POST /api/v1/terminal/:kind/:id/executions',
  'POST /api/v1/servers/:id/cmx-access/verify',
  'POST /api/v1/servers/:id/hosting/prepare',
  'POST /api/v1/servers/:id/host-actions',
  'POST /api/v1/servers/:id/repair',
  'POST /api/v1/servers/:id/ports',
  'POST /api/v1/instances/:id/hosting/create',
  'POST /api/v1/instances/:id/hosting/promote',
  'POST /api/v1/instances/:id/hosting/deploy',
  'POST /api/v1/instances/:id/hosting/rollback',
  'POST /api/v1/instances/:id/hosting/remove',
  'POST /api/v1/instances/:id/security/apply',
  'POST /api/v1/instances/:id/wordpress/update',
  'POST /api/v1/instances/:id/wordpress/restore',
  'POST /api/v1/instances/:id/wordpress/login',
  'POST /api/v1/instances/:id/site-export',
  'POST /api/v1/site-imports/:id',
  'POST /api/v1/websites/:id/deploys',
  'POST /api/v1/webscan/scanner',
  'POST /api/v1/system/updates',
  'POST /api/v1/system/updates/services/:key',
  'POST /api/v1/system/packages',
  'POST /api/v1/files/:id/release-virus',
  'POST /api/v1/system/vpn/notzugang',
  'POST /api/v1/system/vpn/beitreten',
  'POST /api/v1/system/vpn/zurueck',
  'POST /api/v1/system/vpn/website-server',
  'GET /api/v1/system/data/export',
  'POST /api/v1/system/data/delete',
  'POST /api/v1/system/data/import',
  'PUT /api/v1/backup/settings',
  'POST /api/v1/backup/connect',
  'POST /api/v1/backup/browse',
  'POST /api/v1/backup/extract',
  'POST /api/v1/backup/sites/restore',
  'POST /api/v1/credentials/:id/reveal',
  'PUT /api/v1/credentials/:id',
  'DELETE /api/v1/credentials/:id',
  'POST /api/v1/ssh-keys',
  'PUT /api/v1/ssh-keys/:id',
  'DELETE /api/v1/ssh-keys/:id',
  'GET /api/v1/vault/notes/:id',
  'GET /api/v1/vault/files/:id/content',
  'DELETE /api/v1/vault/items/:id',
  'PUT /api/v1/vault/e2e',
  'DELETE /api/v1/vault/e2e',
  'POST /api/v1/me/app-passwords',
  'POST /api/v1/me/api-keys',
  'POST /api/v1/alarms/keys',
  'POST /api/v1/platform/support-grants',
  'POST /api/v1/signing/certificate',
  'PUT /api/v1/project-groups/:id/members',
];
/** Bewusst ohne Passkey: liest nur, bereitet vor, macht nichts Bleibendes oder nimmt Rechte weg */
const FREE = [
  'POST /api/v1/inventory/:id/watch/link',
  'POST /api/v1/servers/:id/containers/refresh',
  'POST /api/v1/servers/:id/security/refresh',
  'POST /api/v1/servers/:id/repair/preview',
  'POST /api/v1/instances/:id/hosting/remove-request',
  'POST /api/v1/instances/:id/security/preview',
  'PUT /api/v1/instances/:id/security/policy',
  'POST /api/v1/instances/:id/wordpress/refresh',
  'POST /api/v1/instances/:id/wordpress/scan',
  'PUT /api/v1/instances/:id/wordpress/report-email',
  'POST /api/v1/instances/:id/wordpress/report',
  'PUT /api/v1/instances/:id/site-brief',
  'POST /api/v1/instances/:id/site-brief/images',
  'POST /api/v1/instances/:id/generation',
  'POST /api/v1/instances/:id/generation/cancel',
  'POST /api/v1/site-imports',
  'POST /api/v1/backup/run',
  'POST /api/v1/backup/verify',
  'POST /api/v1/vault/folders',
  'DELETE /api/v1/vault/folders/:id',
  'POST /api/v1/vault/move',
  'POST /api/v1/vault/notes',
  'PUT /api/v1/vault/notes/:id',
  'POST /api/v1/vault/files',
  // anlegen und verwalten wie jeder Datensatz: zeigt und ändert kein gespeichertes Passwort
  ...['servers', 'instances'].flatMap((x) => [`POST /api/v1/${x}`, `PUT /api/v1/${x}/:id`, `DELETE /api/v1/${x}/:id`]),
  'POST /api/v1/credentials',
  ...['servers', 'instances', 'credentials', 'ssh-keys'].flatMap((x) => ['restore', 'archive', 'duplicate'].map((a) => `POST /api/v1/${x}/:id/${a}`)),
];
const AREA = /^\w+ \/api\/v1\/(terminal|servers|instances|site-imports|system|backup|credentials|ssh-keys|vault)(\/|$)/;

describe('Welche Schnittstellen den Passkey verlangen', () => {
  it('genau die vereinbarten; neue in heiklen Bereichen müssen eingeordnet werden', async () => {
    const { srv } = await setupOidc();
    const { routes } = createApp({ db: srv.db, config: srv.config });
    expect(routes.filter((r) => r.stepUp === true).map((r) => `${r.method} ${r.pattern}`).sort()).toEqual([...PROTECTED].sort());
    const open = routes.filter((r) => !r.stepUp && r.method !== 'GET').map((r) => `${r.method} ${r.pattern}`).filter((x) => AREA.test(x));
    expect(open.filter((x) => !FREE.includes(x))).toEqual([]);
  });

  it('jede davon lehnt ohne Bestätigung ab, bevor sie etwas tut', async () => {
    const { srv, idp } = await setupOidc();
    const c = await oldLogin(srv, idp);
    for (const x of [...PROTECTED, 'POST /api/v1/portability/ssh-keys/import']) {
      const [method, pattern] = x.split(' ') as [string, string];
      const r = await c.req(method, pattern.replace(':kind', 'server').replace(':key', 'termix').replace(':id', ID), method === 'GET' || method === 'DELETE' ? undefined : {});
      expect([x, r.status, (await r.json()).code]).toEqual([x, 403, 'confirmation_required']);
    }
    expect((await c.req('POST', '/api/v1/portability/contacts/import', { records: [], mode: 'skip' })).status).toBe(200);
  });
});
