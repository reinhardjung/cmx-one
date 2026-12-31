/**
 * KI-Zugang: persönliche API-Schlüssel für die MCP-Schnittstelle (/mcp). Muster wie Anwendungspasswörter:
 * zufällig erzeugt, nur einmal angezeigt, nur als SHA-256 gespeichert, jederzeit widerrufbar. Sie gelten
 * ausschliesslich für /mcp – nie für die Web-Oberfläche, die API oder WebDAV.
 */
import { API_KEY_SCOPES, ApiError, type ApiKey, type ApiKeyScope, type SessionUser } from '@cmx/contracts';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { permissionsFor } from '../auth/session';
import type { Db } from '../db/pool';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';

export const MAX_API_KEYS = 10;
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const TOKEN_RE = /^cmx_([a-z0-9]{6})_([a-z0-9]{40})$/;
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest();
const rand = (n: number) => Array.from(randomBytes(n), (b) => ALPHABET[b % ALPHABET.length]!).join('');

/** cmx_<6 Zeichen Präfix>_<40 Zeichen> (≈ 198 Bit Zufall im geheimen Teil) */
export function generateApiKey(): { token: string; prefix: string } {
  const p = rand(6);
  return { token: `cmx_${p}_${rand(40)}`, prefix: `cmx_${p}` };
}

const rowToItem = (x: Record<string, unknown>): ApiKey => ({
  id: x.id as string,
  label: x.label as string,
  scope: x.scope as ApiKeyScope,
  prefix: x.prefix as string,
  expiresAt: x.expires_at ? new Date(x.expires_at as string).toISOString() : null,
  createdAt: new Date(x.created_at as string).toISOString(),
  lastUsedAt: x.last_used_at ? new Date(x.last_used_at as string).toISOString() : null,
});

/* ------------------------------------------------------------------ Begrenzung von Fehlversuchen */
const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 10;
const failures = new Map<string, number[]>();
const recent = (key: string) => (failures.get(key) ?? []).filter((t) => Date.now() - t < WINDOW_MS);
export const apiKeyBlocked = (ip: string | null) => recent(`ip:${ip ?? '-'}`).length >= MAX_FAILURES;
function failed(ip: string | null) {
  const k = `ip:${ip ?? '-'}`;
  failures.set(k, [...recent(k), Date.now()]);
  if (failures.size > 10_000) failures.clear();
}
/** nur für Tests */
export const resetApiKeyFailures = () => failures.clear();

export interface ApiKeyAuth {
  user: SessionUser;
  scope: ApiKeyScope;
  keyId: string;
}

/** Bearer-Schlüssel prüfen; null = abgelehnt (Fehlversuch gezählt) */
export async function authenticateApiKey(db: Db, token: string, ip: string | null): Promise<ApiKeyAuth | null> {
  const m = TOKEN_RE.exec(token.trim());
  if (!m) {
    failed(ip);
    return null;
  }
  const rows = (
    await db.query(
      `SELECT k.id, k.scope, k.token_hash, k.last_used_at, u.id AS user_id, u.display_name, u.email, u.role
       FROM api_key k JOIN app_user u ON u.id = k.user_id
       WHERE k.prefix = $1 AND u.active AND (k.expires_at IS NULL OR k.expires_at > now())`,
      [`cmx_${m[1]}`],
    )
  ).rows;
  const h = sha(token.trim());
  const hit = rows.find((r) => r.token_hash.length === h.length && timingSafeEqual(r.token_hash, h));
  if (!hit) {
    failed(ip);
    return null;
  }
  if (!hit.last_used_at || Date.now() - new Date(hit.last_used_at).getTime() > 60_000) await db.query('UPDATE api_key SET last_used_at = now(), last_used_ip = $2 WHERE id = $1', [hit.id, ip]);
  return {
    keyId: hit.id,
    scope: hit.scope,
    user: { id: hit.user_id, displayName: hit.display_name, email: hit.email, role: hit.role, permissions: await permissionsFor(db, hit.user_id, hit.role) },
  };
}

export function registerApiKeyRoutes(r: Router, { db }: AppDeps): void {
  r.get('/api/v1/me/api-keys', async (req) => {
    const actor = actorOf(req);
    return (await db.query('SELECT * FROM api_key WHERE user_id = $1 ORDER BY created_at DESC', [actor.user.id])).rows.map(rowToItem);
  });
  r.post('/api/v1/me/api-keys', async (req) => {
    const actor = actorOf(req);
    const b = await req.body();
    const label = isRecord(b) && typeof b.label === 'string' ? b.label.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').trim() : '';
    const scope = isRecord(b) ? b.scope : undefined;
    const days = isRecord(b) && b.expiresInDays !== undefined && b.expiresInDays !== null ? Number(b.expiresInDays) : null;
    const errs = [];
    if (!label || label.length > 80) errs.push({ field: 'label', message: 'Bezeichnung (1–80 Zeichen) ist erforderlich.' });
    if (!API_KEY_SCOPES.includes(scope as ApiKeyScope)) errs.push({ field: 'scope', message: 'Bitte Rechte wählen.' });
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 730)) errs.push({ field: 'expiresInDays', message: 'Gültigkeit 1–730 Tage oder unbegrenzt.' });
    if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
    if ((scope === 'write' || scope === 'deploy') && actor.user.role !== 'admin') throw new ApiError('forbidden', 'Schlüssel mit Schreibrechten kann nur die Administration erstellen.');
    const count = Number((await db.query('SELECT count(*) AS n FROM api_key WHERE user_id = $1', [actor.user.id])).rows[0].n);
    if (count >= MAX_API_KEYS) throw new ApiError('conflict', `Höchstens ${MAX_API_KEYS} API-Schlüssel je Benutzer. Bitte einen nicht mehr benötigten widerrufen.`);
    const { token, prefix } = generateApiKey();
    const id = randomUUID();
    const row = (
      await db.query(
        `INSERT INTO api_key (id, user_id, label, scope, token_hash, prefix, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7::int IS NULL THEN NULL ELSE now() + make_interval(days => $7::int) END) RETURNING *`,
        [id, actor.user.id, label, scope, sha(token), prefix, days],
      )
    ).rows[0];
    await audit(db, actor, 'api_key', id, 'create', `API-Schlüssel „${label}“ (${scope}) erstellt`);
    return { item: rowToItem(row), token };
  }, { stepUp: true });
  r.delete('/api/v1/me/api-keys/:id', async (req) => {
    const actor = actorOf(req);
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'API-Schlüssel nicht gefunden.');
    const row = (await db.query('DELETE FROM api_key WHERE id = $1 AND user_id = $2 RETURNING label', [id, actor.user.id])).rows[0];
    if (!row) throw new ApiError('not_found', 'API-Schlüssel nicht gefunden.');
    await audit(db, actor, 'api_key', id, 'delete', `API-Schlüssel „${row.label}“ widerrufen`);
  });
}
