import { ApiError } from '@cmx/contracts';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { ServerConfig } from '../config';
import type { Queryable } from '../db/pool';
import type { IdClaims } from './oidc';
import type { ResolvedSession } from './session';

/**
 * Regel 182: Vor heiklen Aktionen verlangt CMX One den Passkey nochmals.
 * Nachweis ist allein das signierte Token von Pocket ID (auth_time). Er gilt 10 Minuten ab dem Passkey, wird durch Arbeiten
 * nicht verlängert und ist über ein eigenes HttpOnly-Cookie an den Browser gebunden, der bestätigt hat.
 */
export const CONFIRM_MINUTES = 10;
export const CONFIRM_COOKIE = 'cmx_confirm';
/** Uhren von Pocket ID und CMX One dürfen so weit auseinanderliegen */
const SKEW_S = 60;

const sha = (s: string) => createHash('sha256').update(s).digest();

export const confirmationRequired = () => new ApiError('confirmation_required', 'Bitte zuerst mit deinem Passkey bestätigen.');

export async function isConfirmed(q: Queryable, s: ResolvedSession, cookie: string | undefined): Promise<boolean> {
  // Entwicklungsanmeldung hat keinen Passkey; ausserhalb von Entwicklung/Test gibt es sie nicht (resolveSession)
  if (s.kind === 'dev') return true;
  if (s.confirmedAt && s.confirmHash && cookie && cookie.length <= 100) {
    const h = sha(cookie);
    const age = Date.now() - new Date(s.confirmedAt).getTime();
    if (age < CONFIRM_MINUTES * 60_000 && h.length === s.confirmHash.length && timingSafeEqual(h, s.confirmHash)) return true;
  }
  if (s.user.role !== 'admin') return false;
  return !!(await q.query('SELECT 1 FROM confirmation_override WHERE until > now()')).rowCount;
}

/** Zeitpunkt des Passkeys, wenn das Token ihn seit `since` (Sekunden) belegt, sonst null. */
export function passkeyTime(c: IdClaims, since: number): Date | null {
  const t = c.auth_time;
  if (typeof t !== 'number' || !Number.isFinite(t)) return null;
  if (t < since - SKEW_S || t > Date.now() / 1000 + SKEW_S) return null;
  return new Date(Math.min(t * 1000, Date.now()));
}
/** Pocket ID nennt die Art der Anmeldung in „amr“: phr = Passkey, otp = Einmal-Link */
export const byPasskey = (c: IdClaims) => Array.isArray(c.amr) && c.amr.includes('phr');

/** Bestätigung eintragen; liefert das Cookie für den Browser. */
export async function setConfirmed(q: Queryable, cfg: ServerConfig, sessionId: string, at: Date): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await q.query('UPDATE user_session SET confirmed_at = $2, confirm_hash = $3 WHERE id = $1', [sessionId, at, sha(token)]);
  return `${CONFIRM_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${CONFIRM_MINUTES * 60}${cfg.cookieSecure ? '; Secure' : ''}`;
}
