import { ApiError } from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import type { AppDeps } from '../app';
import { assignInstallRecords, ensureDoctorSnippet, ensureRootCredential } from '../platform/install-owner';
import { importInstallNotes } from '../platform/install-notes';
import { loadMailProvision, provisionMailbox } from '../mail/provision';
import { audit } from '../audit';
import { OidcClient, OidcError, randomToken, roleFromGroups, toolGroupsFrom, type IdClaims } from '../auth/oidc';
import { deriveKey, open, seal } from '../auth/seal';
import { clearCookies, createSession, permissionsFor, revokeSession, sessionCookies } from '../auth/session';
import { withTx } from '../db/pool';
import { contactNameSql } from '../entities';
import { readBody, RawResponse, type Router } from '../http/http';
import { afterLogin } from './article-pages';
import { safeReturnTo } from './auth';

const STATE_COOKIE = 'cmx_oidc';
const sha = (s: string) => createHash('sha256').update(s).digest();

/** Fehler der Anmeldung → Rückkehr zur App mit verständlichem Code (keine Details nach aussen). */
const fail = (code: 'denied' | 'cancelled' | 'invalid' | 'unavailable' | 'disabled') => new RawResponse(302, { Location: `/?auth_error=${code}` }, null);

function displayName(c: IdClaims): string {
  const full = `${c.given_name ?? ''} ${c.family_name ?? ''}`.trim();
  return (c.display_name || c.name || full || c.preferred_username || c.email || c.sub).slice(0, 200);
}

/**
 * Pocket ID (OIDC) – Phase 5. Registriert nur, wenn CMX_OIDC_ISSUER konfiguriert ist.
 *  GET  /auth/login               → Weiterleitung zu Pocket ID (state, nonce, PKCE S256)
 *  GET  /auth/callback            → Code-Tausch, ID-Token-Prüfung, Benutzerabgleich, Rollen aus Gruppen, Sitzung
 *  POST /auth/backchannel-logout  → zentrale Abmeldung/Widerruf durch Pocket ID
 */
export function registerOidcRoutes(r: Router, { db, config, log }: AppDeps & { log: (m: string) => void }): OidcClient | null {
  if (!config.oidc) return null;
  const client = new OidcClient(config.oidc);
  const tokenKey = config.instanceKey ? deriveKey(config.instanceKey, 'session-id-token') : null;
  const secure = config.cookieSecure ? '; Secure' : '';

  r.get('/auth/login', async (req) => {
    const state = randomToken();
    const nonce = randomToken();
    const verifier = randomToken(48);
    let url: string;
    try {
      url = await client.authorizationUrl({ state, nonce, verifier });
    } catch (e) {
      log(`[oidc] ${(e as Error).message}`);
      return fail('unavailable');
    }
    await db.query('DELETE FROM oidc_login_state WHERE expires_at < now()');
    await db.query("INSERT INTO oidc_login_state (state_hash, code_verifier, nonce, return_to, expires_at) VALUES ($1, $2, $3, $4, now() + interval '10 minutes')", [sha(state), verifier, nonce, safeReturnTo(req.query.get('returnTo'))]);
    // Bindung an den Browser: state zusätzlich im Cookie (SameSite=Lax, da Rückkehr als Top-Level-Navigation von Pocket ID)
    return new RawResponse(302, { Location: url, 'Set-Cookie': `${STATE_COOKIE}=${state}; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=600${secure}` }, null);
  }, { public: true });

  r.get('/auth/callback', async (req) => {
    const clearState = `${STATE_COOKIE}=; Path=/auth; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
    const withClear = (res: RawResponse) => new RawResponse(res.status, { ...res.headers, 'Set-Cookie': [...[res.headers['Set-Cookie'] ?? []].flat(), clearState] }, res.body);
    const state = req.query.get('state') ?? '';
    const code = req.query.get('code') ?? '';
    const err = req.query.get('error');
    if (!state || state !== req.cookies[STATE_COOKIE]) return withClear(fail('invalid'));
    // state einmalig verbrauchen (auch bei Fehlern)
    const st = (await db.query('DELETE FROM oidc_login_state WHERE state_hash = $1 RETURNING code_verifier, nonce, return_to, expires_at', [sha(state)])).rows[0];
    if (!st || new Date(st.expires_at).getTime() < Date.now()) return withClear(fail('invalid'));
    if (err) return withClear(fail(err === 'access_denied' ? 'cancelled' : 'invalid'));
    if (!code || code.length > 2000) return withClear(fail('invalid'));
    const iss = req.query.get('iss');
    if (iss && iss !== config.oidc!.issuer) return withClear(fail('invalid'));

    let claims: IdClaims;
    let idToken: string;
    try {
      idToken = (await client.exchangeCode(code, st.code_verifier)).id_token;
      claims = await client.verifyIdToken(idToken, st.nonce);
    } catch (e) {
      log(`[oidc] Anmeldung abgewiesen: ${(e as Error).message}`);
      return withClear(fail(e instanceof OidcError && e.reason === 'unavailable' ? 'unavailable' : 'invalid'));
    }
    const role = roleFromGroups(claims.groups, config.oidc!.groups);
    if (!role) {
      // ohne CMX-Gruppe auch keine öffentliche Visitenkarte mehr (Regel 116)
      await db.query('UPDATE business_card b SET enabled = false, version = version + 1, updated_at = now() FROM app_user u WHERE u.id = b.user_id AND b.enabled AND u.oidc_subject = $1', [claims.sub]);
      await audit(db, null, 'session', claims.sub, 'login', `Anmeldung verweigert: ${displayName(claims)} ist keiner CMX-Gruppe zugeordnet`);
      return withClear(fail('denied'));
    }
    const ua = String(req.raw.headers['user-agent'] ?? '');
    const result = await withTx(db, async (tx) => {
      const u = (
        await tx.query(
          `INSERT INTO app_user (id, oidc_subject, display_name, email, role, oidc_groups, last_login_at) VALUES ($1, $2, $3, $4, $5, $6, now())
           ON CONFLICT (oidc_subject) DO UPDATE SET display_name = EXCLUDED.display_name, email = EXCLUDED.email, role = EXCLUDED.role, oidc_groups = EXCLUDED.oidc_groups, last_login_at = now(), updated_at = now()
           RETURNING id, active, display_name, email, role`,
          // Tool-Gruppen (Regel 97) bei jeder Anmeldung neu aus Pocket ID
          [randomUUID(), claims.sub, displayName(claims), (claims.email ?? '').slice(0, 320), role, toolGroupsFrom(claims.groups)],
        )
      ).rows[0];
      if (!u.active) return null;
      // Name aus dem „Das bin ich“-Kontakt, sonst aus Pocket ID (17.12.2026)
      const self = String((await tx.query(`SELECT ${contactNameSql('c')} AS n FROM user_self_contact s JOIN contact c ON c.id = s.contact_id AND c.deleted_at IS NULL WHERE s.user_id = $1`, [u.id])).rows[0]?.n ?? '').trim();
      if (self && self !== u.display_name) {
        await tx.query('UPDATE app_user SET display_name = $2 WHERE id = $1', [u.id, self.slice(0, 200)]);
        u.display_name = self.slice(0, 200);
      }
      const s = await createSession(tx, config, u.id, 'oidc', ua, req.ip, claims.auth_time);
      const enc = tokenKey ? seal(tokenKey, idToken, s.id) : null;
      await tx.query('UPDATE user_session SET id_token_enc = $2, oidc_sid = $3 WHERE id = $1', [s.id, enc, claims.sid ?? null]);
      const user = { id: u.id, displayName: u.display_name, email: u.email, role: u.role, permissions: await permissionsFor(tx, u.id, u.role) };
      await audit(tx, { user, ip: req.ip }, 'session', u.id, 'login', `Anmeldung über Pocket ID (${role})`);
      return { ...s, userId: u.id as string, displayName: u.display_name as string, email: u.email as string };
    });
    if (!result) return withClear(fail('disabled'));
    // Zugänge der Installation in den Tresor des Administrators (ohne die Anmeldung aufzuhalten)
    // Postfach je Benutzer (15.12.2026): beim ersten Login automatisch in Stalwart anlegen, ohne die Anmeldung aufzuhalten
    void loadMailProvision(config.mailProvisionFile ?? undefined)
      .then((cfg) => provisionMailbox(db, config.instanceKey, cfg, { id: result.userId, displayName: displayName(claims), email: result.email, role }))
      .then((a) => a && log(`[mail] Postfach ${a} bereitgestellt`), (e) => log(`[mail] Postfach nicht angelegt: ${(e as Error).message}`));
    // Einträge der Installation (eigener Server …) ohne Zuständigen bekommen den Administrator (17.12.2026)
    if (role === 'admin')
      void assignInstallRecords(db, result.userId)
        .then((n) => n && log(`[install] ${n} Einträge der Installation zugeordnet`))
        .then(() => ensureRootCredential(db, config.instanceKey, result.userId))
        .then((made) => made && log('[install] Zugangsdaten „root (Notzugang)“ angelegt'))
        .then(() => ensureDoctorSnippet(db))
        .then((made) => made && log('[install] Snippet „CMX One Doctor“ am eigenen Server angelegt'), (e) => log(`[install] Zuordnung fehlgeschlagen: ${(e as Error).message}`));
    if (role === 'admin') void importInstallNotes(db, config, result.userId).then((n) => n && log(`[install] ${n} Zugänge in den Tresor übernommen`), (e) => log(`[install] Tresor-Import fehlgeschlagen: ${(e as Error).message}`));
    return new RawResponse(302, { Location: await afterLogin(db, st.return_to), 'Set-Cookie': [...sessionCookies(config, result), clearState] }, null);
  }, { public: true });

  r.post('/auth/backchannel-logout', async (req) => {
    const ct = String(req.raw.headers['content-type'] ?? '');
    if (!ct.startsWith('application/x-www-form-urlencoded')) throw new ApiError('validation', 'Formular erwartet.');
    const token = new URLSearchParams((await readBody(req.raw, 32_000)).toString('utf8')).get('logout_token');
    if (!token) throw new ApiError('validation', 'logout_token fehlt.');
    let claims: { sub?: string; sid?: string };
    try {
      claims = await client.verifyLogoutToken(token);
    } catch (e) {
      log(`[oidc] Backchannel-Logout abgewiesen: ${(e as Error).message}`);
      throw new ApiError('validation', 'Ungültiges Logout-Token.');
    }
    const res = await db.query(
      `UPDATE user_session s SET revoked_at = now() FROM app_user u
       WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.kind = 'oidc'
         AND (($1::text IS NOT NULL AND u.oidc_subject = $1) OR ($2::text IS NOT NULL AND s.oidc_sid = $2))
       RETURNING u.id`,
      [claims.sub ?? null, claims.sid ?? null],
    );
    await audit(db, null, 'session', claims.sub ?? claims.sid ?? '?', 'logout', `Zentrale Abmeldung durch Pocket ID (${res.rowCount} Sitzungen widerrufen)`);
    return new RawResponse(200, { 'Cache-Control': 'no-store' }, '');
  }, { public: true, noCsrf: true });

  return client;
}

/** Abmeldung: Sitzung widerrufen; Ziel für die zentrale Abmeldung bei Pocket ID ermitteln. */
export async function oidcLogout(deps: AppDeps, client: OidcClient | null, sessionId: string): Promise<string | null> {
  const row = (await deps.db.query('SELECT id_token_enc, kind FROM user_session WHERE id = $1', [sessionId])).rows[0];
  await revokeSession(deps.db, sessionId);
  if (!client || row?.kind !== 'oidc') return null;
  let hint: string | null = null;
  if (row.id_token_enc && deps.config.instanceKey) {
    try {
      hint = open(deriveKey(deps.config.instanceKey, 'session-id-token'), row.id_token_enc, sessionId).toString('utf8');
    } catch {
      hint = null;
    }
  }
  return client.endSessionUrl(hint);
}

export { clearCookies };
