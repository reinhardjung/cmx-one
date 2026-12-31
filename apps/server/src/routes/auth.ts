import { ApiError, type Role, type Session } from '@cmx/contracts';
import { audit } from '../audit';
import { clearCookies, createSession, resolveSession, sessionCookies, SESSION_COOKIE } from '../auth/session';
import { afterLogin, STAFF_PATH_RE } from './article-pages';
import { oidcLogout, registerOidcRoutes } from './oidc';
import type { AppDeps } from '../app';
import { RawResponse, type Router } from '../http/http';
import { isRecord } from '../engine/values';

/** Feste ID des Entwicklungsbenutzers (entspricht dem Mock-Seed „Testbenutzer“). */
export const DEV_USER_ID = '00000000-0001-4000-8000-000000000001';

/** Rücksprungziel nur als App-interner Hash-Pfad oder Adresse eines Aufklebers (kein Open Redirect). */
export function safeReturnTo(v: string | null): string {
  if (v && STAFF_PATH_RE.test(v)) return v;
  return v && /^#\/[A-Za-z0-9\-_/?=&.%]*$/.test(v) && v.length <= 300 ? `/${v}` : '/';
}

export function registerAuthRoutes(r: Router, deps: AppDeps & { log: (m: string) => void }): void {
  const { db, config } = deps;
  r.get('/api/v1/health', async () => {
    await db.query('SELECT 1');
    return { ok: true, version: __CMX_VERSION__ };
  }, { public: true });

  r.get('/api/v1/session', async (req): Promise<Session> => {
    if (!req.user) throw new ApiError('unauthenticated', 'Nicht angemeldet.');
    return { user: req.user, simulated: req.sessionKind === 'dev', expiresAt: req.sessionExpiresAt! };
  }, { public: true });

  /** Regel 182: Ist der Passkey noch frisch genug für heikle Aktionen? */
  r.get('/api/v1/session/confirmation', async (req) => ({ confirmed: await req.confirmed() }));

  const oidc = registerOidcRoutes(r, deps);

  r.post('/api/v1/session/logout', async (req) => {
    let redirect: string | null = null;
    if (req.sessionId) {
      redirect = await oidcLogout(deps, oidc, req.sessionId);
      await audit(db, req.user ? { user: req.user, ip: req.ip } : null, 'session', req.user?.id ?? 'anonymous', 'logout', 'Abmeldung');
    }
    // redirect: zentrale Abmeldung bei Pocket ID (RP-Initiated Logout), sonst Startseite
    return new RawResponse(200, { 'Set-Cookie': clearCookies(config), 'Content-Type': 'application/json; charset=utf-8' }, JSON.stringify({ redirect }));
  });

  if (!config.devLogin) {
    // Ohne Pocket ID und ohne Entwicklungsmodus gibt es keine Anmeldung – kein Fallback.
    if (!oidc) r.get('/auth/login', async () => {
      throw new ApiError('unavailable', 'Pocket ID ist nicht konfiguriert.');
    }, { public: true });
    return;
  }

  /** NUR Entwicklung/Test (CMX_DEV_LOGIN=1, in Produktion durch loadConfig verboten). */
  const devLogin = async (role: Role, ua: string | null, ip: string | null) => {
    await db.query(
      `INSERT INTO app_user (id, oidc_subject, display_name, email, role) VALUES ($1, 'dev:testbenutzer', 'Testbenutzer', 'testbenutzer@example.invalid', $2)
       ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role, active = true, updated_at = now()`,
      [DEV_USER_ID, role],
    );
    const s = await createSession(db, config, DEV_USER_ID, 'dev', ua, ip);
    const resolved = (await resolveSession(db, config, s.token))!;
    await audit(db, { user: resolved.user, ip }, 'session', DEV_USER_ID, 'login', `Entwicklungsanmeldung (${role})`);
    return { s, resolved };
  };

  r.post('/api/v1/dev/login', async (req) => {
    const body = await req.body();
    const role = isRecord(body) && typeof body.role === 'string' ? body.role : 'admin';
    if (!['admin', 'member', 'readonly'].includes(role)) throw new ApiError('validation', 'Unbekannte Rolle.');
    const { s, resolved } = await devLogin(role as Role, String(req.raw.headers['user-agent'] ?? ''), req.ip);
    const session: Session = { user: resolved.user, simulated: true, expiresAt: s.expiresAt.toISOString() };
    return new RawResponse(200, { 'Set-Cookie': sessionCookies(config, s), 'Content-Type': 'application/json; charset=utf-8' }, JSON.stringify(session));
  }, { public: true, noCsrf: true });

  if (oidc) return; // mit Pocket ID läuft /auth/login immer über OIDC; Entwicklungsanmeldung nur per API
  r.get('/auth/login', async (req) => {
    const target = await afterLogin(db, safeReturnTo(req.query.get('returnTo')));
    if (req.cookies[SESSION_COOKIE] && req.user) return new RawResponse(302, { Location: target }, null);
    const { s } = await devLogin('admin', String(req.raw.headers['user-agent'] ?? ''), req.ip);
    return new RawResponse(302, { Location: target, 'Set-Cookie': sessionCookies(config, s) }, null);
  }, { public: true });
}
