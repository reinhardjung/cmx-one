import { MODULE_KEYS, permissionsForRole, type Permission, type Role, type SessionUser } from '@cmx/contracts';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { ServerConfig } from '../config';
import type { Queryable } from '../db/pool';

/**
 * Sitzungen: zufälliges Token (256 Bit) im HttpOnly-Cookie, in der DB nur als SHA-256-Hash.
 * CSRF: separates Token (lesbares Cookie + Header), serverseitig nur als Hash; Vergleich zeitkonstant.
 */
export const SESSION_COOKIE = 'cmx_session';
export const CSRF_COOKIE = 'cmx_csrf';

const sha = (s: string) => createHash('sha256').update(s).digest();
const token = () => randomBytes(32).toString('base64url');

export interface ResolvedSession {
  id: string;
  kind: 'oidc' | 'dev';
  expiresAt: string;
  csrfHash: Buffer;
  confirmedAt: string | null;
  confirmHash: Buffer | null;
  user: SessionUser;
}

/** Rollenrechte + individuelle Abweichungen (user_permission), serverseitig ausgewertet. */
export async function permissionsFor(q: Queryable, userId: string, role: Role): Promise<Permission[]> {
  const set = new Set<string>(permissionsForRole(role));
  const r = await q.query<{ permission: string; granted: boolean }>('SELECT permission, granted FROM user_permission WHERE user_id = $1', [userId]);
  for (const p of r.rows) {
    const [m] = p.permission.split('.');
    if (!(MODULE_KEYS as readonly string[]).includes(m!)) continue;
    if (p.granted) set.add(p.permission);
    else set.delete(p.permission);
  }
  return [...set].sort() as Permission[];
}

/**
 * Ende der Sitzung: gerechnet ab der Anmeldung bei Pocket ID (auth_time), nicht ab dem Besuch von CMX One. Pocket ID endet
 * nach derselben Dauer (deploy/compose.pocketid.yaml); sonst liefe CMX One weiter, und die Dienste verlangten einen zweiten
 * Passkey (22.12.2026). Lebt die Sitzung des Anbieters länger (eigenes Pocket ID), gilt die volle Dauer ab jetzt.
 */
export function sessionExpiry(hours: number, authTime: unknown, now = Date.now()): Date {
  const full = now + hours * 3600_000;
  const byAuth = typeof authTime === 'number' && Number.isFinite(authTime) ? authTime * 1000 + hours * 3600_000 : full;
  return new Date(byAuth - now >= 60_000 ? Math.min(full, byAuth) : full);
}

export async function createSession(q: Queryable, cfg: ServerConfig, userId: string, kind: 'oidc' | 'dev', userAgent: string | null, ip: string | null, authTime?: number) {
  const t = token();
  const csrf = token();
  const expiresAt = sessionExpiry(cfg.sessionHours, authTime);
  const id = randomUUID();
  await q.query('INSERT INTO user_session (id, user_id, token_hash, csrf_hash, expires_at, user_agent, ip_address, kind) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [
    id,
    userId,
    sha(t),
    sha(csrf),
    expiresAt,
    userAgent?.slice(0, 300) ?? null,
    ip,
    kind,
  ]);
  return { id, token: t, csrf, expiresAt };
}

export async function resolveSession(q: Queryable, cfg: ServerConfig, sessionToken: string | undefined): Promise<ResolvedSession | null> {
  if (!sessionToken || sessionToken.length > 100) return null;
  const r = await q.query(
    `SELECT s.id, s.kind, s.expires_at, s.csrf_hash, s.confirmed_at, s.confirm_hash, u.id AS user_id, u.display_name, u.email, u.role
     FROM user_session s JOIN app_user u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.active`,
    [sha(sessionToken)],
  );
  const row = r.rows[0];
  if (!row) return null;
  // Entwicklungssitzungen sind ausserhalb von Entwicklung/Test ungültig (kein Produktions-Fallback)
  if (row.kind === 'dev' && !cfg.devLogin) return null;
  const permissions = await permissionsFor(q, row.user_id, row.role);
  return {
    id: row.id,
    kind: row.kind,
    expiresAt: row.expires_at,
    csrfHash: row.csrf_hash,
    confirmedAt: row.confirmed_at,
    confirmHash: row.confirm_hash,
    user: { id: row.user_id, displayName: row.display_name, email: row.email, role: row.role, permissions },
  };
}

export const revokeSession = (q: Queryable, id: string) => q.query('UPDATE user_session SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL', [id]);

export function csrfValid(csrfHash: Buffer, header: string | undefined): boolean {
  if (!header || header.length > 100) return false;
  const h = sha(header);
  return h.length === csrfHash.length && timingSafeEqual(h, csrfHash);
}

export function sessionCookies(cfg: ServerConfig, s: { token: string; csrf: string; expiresAt: Date }): string[] {
  const secure = cfg.cookieSecure ? '; Secure' : '';
  const maxAge = Math.floor((s.expiresAt.getTime() - Date.now()) / 1000);
  return [
    `${SESSION_COOKIE}=${s.token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`,
    `${CSRF_COOKIE}=${s.csrf}; Path=/; SameSite=Strict; Max-Age=${maxAge}${secure}`,
  ];
}

export function clearCookies(cfg: ServerConfig): string[] {
  const secure = cfg.cookieSecure ? '; Secure' : '';
  return [`${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`, `${CSRF_COOKIE}=; Path=/; SameSite=Strict; Max-Age=0${secure}`];
}
