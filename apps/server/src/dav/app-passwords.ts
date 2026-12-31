/**
 * 6.4 Anwendungspasswörter wie Altversion (Accounts::createAppPassword/authenticateAppPassword): je Benutzer,
 * zufällig erzeugt, nur einmal angezeigt, nur als SHA-256 gespeichert, jederzeit widerrufbar. Sie gelten ausschliesslich
 * für WebDAV (Basic-Anmeldung) – nie für die Web-Oberfläche oder die API.
 */
import { ApiError, type AppPassword, type SessionUser } from '@cmx/contracts';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { permissionsFor } from '../auth/session';
import type { Db } from '../db/pool';
import { requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';

export const MAX_APP_PASSWORDS = 20;
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'; // ohne verwechselbare Zeichen (i, l, o, 0, 1)
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest();

/** 25 Zeichen in Fünfergruppen (≈ 124 Bit), z. B. „k7mqa-…“ */
export function generateAppPassword(): string {
  const bytes = randomBytes(25);
  const chars = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]!).join('');
  return chars.match(/.{5}/g)!.join('-');
}

const rowToItem = (x: Record<string, unknown>): AppPassword => ({
  id: x.id as string,
  label: x.label as string,
  createdAt: new Date(x.created_at as string).toISOString(),
  lastUsedAt: x.last_used_at ? new Date(x.last_used_at as string).toISOString() : null,
});

/* ------------------------------------------------------------------ Begrenzung von Fehlversuchen */
const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 10;
const failures = new Map<string, number[]>();
const recent = (key: string) => (failures.get(key) ?? []).filter((t) => Date.now() - t < WINDOW_MS);
/** true = zu viele Fehlversuche je IP oder Benutzername in 15 Minuten */
export function davBlocked(ip: string | null, username: string): boolean {
  return recent(`ip:${ip ?? '-'}`).length >= MAX_FAILURES || recent(`user:${username.toLowerCase()}`).length >= MAX_FAILURES;
}
function davFailed(ip: string | null, username: string) {
  for (const k of [`ip:${ip ?? '-'}`, `user:${username.toLowerCase()}`]) failures.set(k, [...recent(k), Date.now()]);
  if (failures.size > 10_000) failures.clear();
}
/** nur für Tests */
export const resetDavFailures = () => failures.clear();

/** Basic-Anmeldung mit E-Mail-Adresse und Anwendungspasswort; null = abgelehnt (Fehlversuch gezählt) */
export async function authenticateAppPassword(db: Db, username: string, password: string, ip: string | null): Promise<SessionUser | null> {
  if (!username || username.length > 320 || !password || password.length > 100) {
    davFailed(ip, username);
    return null;
  }
  const rows = (
    await db.query(
      `SELECT p.id, p.token_hash, p.last_used_at, u.id AS user_id, u.display_name, u.email, u.role
       FROM app_password p JOIN app_user u ON u.id = p.user_id WHERE u.email = $1 AND u.active`,
      [username.trim()],
    )
  ).rows;
  const h = sha(password.trim().toLowerCase());
  const hit = rows.find((r) => r.token_hash.length === h.length && timingSafeEqual(r.token_hash, h));
  if (!hit) {
    davFailed(ip, username);
    return null;
  }
  if (!hit.last_used_at || Date.now() - new Date(hit.last_used_at).getTime() > 60_000) await db.query('UPDATE app_password SET last_used_at = now(), last_used_ip = $2 WHERE id = $1', [hit.id, ip]);
  return { id: hit.user_id, displayName: hit.display_name, email: hit.email, role: hit.role, permissions: await permissionsFor(db, hit.user_id, hit.role) };
}

export function registerAppPasswordRoutes(r: Router, { db }: AppDeps): void {
  r.get('/api/v1/me/app-passwords', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'files.read');
    return (await db.query('SELECT * FROM app_password WHERE user_id = $1 ORDER BY created_at DESC', [actor.user.id])).rows.map(rowToItem);
  });
  r.post('/api/v1/me/app-passwords', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'files.read');
    const b = await req.body();
    const label = isRecord(b) && typeof b.label === 'string' ? b.label.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
    if (!label || label.length > 80) throw new ApiError('validation', 'Bezeichnung (1–80 Zeichen) ist erforderlich.', [{ field: 'label', message: 'Bezeichnung ist erforderlich.' }]);
    const count = Number((await db.query('SELECT count(*) AS n FROM app_password WHERE user_id = $1', [actor.user.id])).rows[0].n);
    if (count >= MAX_APP_PASSWORDS) throw new ApiError('conflict', `Höchstens ${MAX_APP_PASSWORDS} Anwendungspasswörter je Benutzer. Bitte ein nicht mehr benötigtes widerrufen.`);
    const password = generateAppPassword();
    const id = randomUUID();
    const row = (await db.query('INSERT INTO app_password (id, user_id, label, token_hash) VALUES ($1, $2, $3, $4) RETURNING *', [id, actor.user.id, label, sha(password)])).rows[0];
    await audit(db, actor, 'app_password', id, 'create', `Anwendungspasswort „${label}“ erstellt`);
    return { item: rowToItem(row), password, username: actor.user.email };
  }, { stepUp: true });
  r.delete('/api/v1/me/app-passwords/:id', async (req) => {
    const actor = actorOf(req);
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Anwendungspasswort nicht gefunden.');
    const row = (await db.query('DELETE FROM app_password WHERE id = $1 AND user_id = $2 RETURNING label', [id, actor.user.id])).rows[0];
    if (!row) throw new ApiError('not_found', 'Anwendungspasswort nicht gefunden.');
    await audit(db, actor, 'app_password', id, 'delete', `Anwendungspasswort „${row.label}“ widerrufen`);
  });
}
