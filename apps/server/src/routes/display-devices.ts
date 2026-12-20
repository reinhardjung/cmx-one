/**
 * Bildschirme direkt in CMX (Reiny 20.12.2026, ScreenTinker entfällt).
 *
 * Gerät (ohne Sitzung): Die Anzeige-Seite startet die Anmeldung (POST /api/v1/display/pair) und erhält einen
 * 6-stelligen Code und ein zufälliges Geheimnis. Das Geheimnis bleibt im Gerät; CMX speichert nur seinen SHA-256.
 * Mit dem Geheimnis (Bearer) holt die Seite GET /api/v1/display/view: solange nicht angemeldet den Code, danach den
 * Bildschirm mit Daten. Fehlversuche und neue Codes sind je IP gebremst.
 *
 * Administration: Liste, Gerät anmelden (Code + Name + Bildschirm), ändern, neu laden, abmelden.
 */
import {
  ApiError,
  DISPLAY_CODE_RE,
  DISPLAY_OFFLINE_MINUTES,
  DISPLAY_ROTATION,
  displayDeviceIssues,
  displayScreenTitle,
  isDisplayFeed,
  normalizeDisplayOptions,
  type DisplayClaimInput,
  type DisplayDevice,
  type DisplayDeviceInput,
  type DisplayFeedKey,
  type DisplayPairStart,
  type DisplayScreenKey,
  type DisplayView,
} from '@cmx/contracts';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Queryable } from '../db/pool';
import { displayFeed } from '../display/feeds';
import { requirePerm } from '../engine/repo';
import { RawResponse, type Router } from '../http/http';
import { currentWeather } from './dashboard-info';

const PAIR_MINUTES = 30;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

/* ------------------------------------------------------------------------------- Bremse je IP */
const hits = new Map<string, number[]>();
const WINDOW = 15 * 60_000;
function over(key: string, max: number): boolean {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < WINDOW);
  hits.set(key, list);
  return list.length >= max;
}
const note = (key: string) => hits.set(key, [...(hits.get(key) ?? []), Date.now()]);
export const resetDisplayThrottle = () => hits.clear();
const tooMany = () => new RawResponse(429, { 'Retry-After': '900', 'Content-Type': 'application/json' }, JSON.stringify({ error: 'Zu viele Versuche. Bitte später erneut.' }));

/* ------------------------------------------------------------------------------- Abbildung */
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
function toDevice(r: Record<string, unknown>): DisplayDevice {
  const seen = iso(r.last_seen_at);
  return {
    id: r.id as string,
    name: r.name as string,
    screen: r.screen as DisplayScreenKey,
    options: normalizeDisplayOptions(r.options),
    online: !!seen && Date.now() - Date.parse(seen) < DISPLAY_OFFLINE_MINUTES * 60_000,
    lastSeenAt: seen,
    userAgent: (r.user_agent as string) ?? '',
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    version: Number(r.version),
  };
}
function validInput(b: unknown): DisplayDeviceInput {
  const issues = displayDeviceIssues(b);
  if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
  const o = b as DisplayDeviceInput;
  return { name: o.name.trim(), screen: o.screen, options: normalizeDisplayOptions(o.options) };
}
async function loadDevice(q: Queryable, id: string): Promise<Record<string, unknown>> {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new ApiError('not_found', 'Bildschirm nicht gefunden.');
  const r = (await q.query('SELECT * FROM display_device WHERE id = $1', [id])).rows[0];
  if (!r) throw new ApiError('not_found', 'Bildschirm nicht gefunden.');
  return r;
}

/** Neuer Code: zufällig, unter den gültigen eindeutig */
async function newPairing(q: Queryable): Promise<DisplayPairStart> {
  await q.query('DELETE FROM display_pairing WHERE expires_at < now()');
  const secret = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + PAIR_MINUTES * 60_000);
  for (let i = 0; i < 20; i++) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const r = await q.query('INSERT INTO display_pairing (code, secret_hash, expires_at) VALUES ($1, $2, $3) ON CONFLICT (code) DO NOTHING', [code, sha(secret), expires]);
    if (r.rowCount) return { code, secret, expiresAt: expires.toISOString() };
  }
  throw new ApiError('unavailable', 'Gerade kein freier Code. Bitte gleich nochmals versuchen.');
}

export function registerDisplayDeviceRoutes(r: Router, { db, config }: AppDeps): void {
  const cfg = { monitoring: config.monitoring, serviceLinks: config.serviceLinks };

  /* ----------------------------------------------------------------------------- Gerät */
  r.post(
    '/api/v1/display/pair',
    async (req) => {
      const key = `pair:${req.ip ?? '-'}`;
      if (over(key, 20)) return tooMany();
      note(key);
      return newPairing(db);
    },
    // ohne Sitzung und CSRF-Token (das Gerät hat keine); die Herkunft prüft der Router trotzdem
    { public: true, noCsrf: true },
  );

  r.get(
    '/api/v1/display/view',
    async (req): Promise<DisplayView | RawResponse> => {
      const key = `view:${req.ip ?? '-'}`;
      if (over(key, 30)) return tooMany();
      const secret = /^Bearer\s+([A-Za-z0-9_-]{40,60})$/i.exec(String(req.raw.headers.authorization ?? ''))?.[1] ?? '';
      const h = secret ? sha(secret) : '';
      const dev = h ? (await db.query('SELECT * FROM display_device WHERE secret_hash = $1', [h])).rows[0] : undefined;
      if (!dev) {
        const p = h ? (await db.query('SELECT code, expires_at FROM display_pairing WHERE secret_hash = $1 AND expires_at > now()', [h])).rows[0] : undefined;
        if (p) return { state: 'pairing', code: p.code as string, expiresAt: iso(p.expires_at)! };
        note(key);
        return new RawResponse(401, { 'WWW-Authenticate': 'Bearer', 'Content-Type': 'application/json' }, JSON.stringify({ error: 'Gerät nicht angemeldet.' }));
      }
      const ua = String(req.raw.headers['user-agent'] ?? '').slice(0, 200);
      await db.query("UPDATE display_device SET last_seen_at = now(), user_agent = $2 WHERE id = $1 AND (last_seen_at IS NULL OR last_seen_at < now() - interval '30 seconds' OR user_agent <> $2)", [dev.id, ua]);
      const screen = dev.screen as DisplayScreenKey;
      const keys: DisplayFeedKey[] = screen === 'it-wechsel' ? [...DISPLAY_ROTATION] : screen === 'wetter' ? ['empfang'] : isDisplayFeed(screen) ? [screen] : [];
      const options = normalizeDisplayOptions(dev.options);
      const feeds = [];
      for (const k of keys) feeds.push(await displayFeed(db, cfg, k, { ticketGroups: options.ticketGroups }));
      const weather = screen === 'empfang' || screen === 'wetter' ? await currentWeather(db) : null;
      const company = feeds[0]?.company ?? '';
      return {
        state: 'ready',
        name: dev.name as string,
        screen,
        options,
        company,
        feeds,
        weather,
        reloadToken: dev.reload_token as string,
        serverTime: new Date().toISOString(),
      };
    },
    { public: true },
  );

  /* ----------------------------------------------------------------------------- Administration */
  r.get('/api/v1/display-devices', async (req): Promise<DisplayDevice[]> => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    return (await db.query('SELECT * FROM display_device ORDER BY lower(name), created_at')).rows.map(toDevice);
  });

  r.get('/api/v1/display-devices/:id', async (req): Promise<DisplayDevice> => {
    requirePerm(actorOf(req), 'settings.manage');
    return toDevice(await loadDevice(db, req.params.id ?? ''));
  });

  /** Gerät anmelden: Code vom Bildschirm + Name + Bildschirm */
  r.post('/api/v1/display-devices', async (req): Promise<DisplayDevice> => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = (await req.body()) as Partial<DisplayClaimInput> | null;
    const code = typeof b?.code === 'string' ? b.code.replace(/\s+/g, '') : '';
    const codeIssue = DISPLAY_CODE_RE.test(code) ? [] : [{ field: 'code', message: 'Bitte den 6-stelligen Code vom Bildschirm eingeben.' }];
    const issues = [...codeIssue, ...displayDeviceIssues(b)];
    if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
    const input = validInput(b);
    const key = `claim:${actor.user.id}`;
    if (over(key, 10)) throw new ApiError('conflict', 'Zu viele falsche Codes. Bitte in 15 Minuten erneut versuchen.');
    return withTx(db, async (q) => {
      const p = (await q.query('DELETE FROM display_pairing WHERE code = $1 AND expires_at > now() RETURNING secret_hash', [code])).rows[0];
      if (!p) {
        note(key);
        throw new ApiError('validation', 'Diesen Code gibt es nicht (mehr). Der Bildschirm zeigt nach einem Neustart einen neuen.', [{ field: 'code', message: 'Code unbekannt oder abgelaufen.' }]);
      }
      const id = randomUUID();
      const row = (
        await q.query('INSERT INTO display_device (id, name, screen, options, secret_hash, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *', [
          id,
          input.name,
          input.screen,
          JSON.stringify(input.options),
          p.secret_hash,
          actor.user.id,
        ])
      ).rows[0]!;
      await audit(q, actor, 'display', id, 'create', `Bildschirm angemeldet: ${input.name} (${displayScreenTitle(input.screen)})`);
      return toDevice(row);
    });
  });

  r.put('/api/v1/display-devices/:id', async (req): Promise<DisplayDevice> => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = (await req.body()) as (Partial<DisplayDeviceInput> & { version?: unknown }) | null;
    const input = validInput(b);
    return withTx(db, async (q) => {
      const cur = await loadDevice(q, req.params.id ?? '');
      if (typeof b?.version === 'number' && b.version !== Number(cur.version)) throw new ApiError('conflict', 'Der Bildschirm wurde inzwischen geändert. Bitte neu laden.');
      const row = (
        await q.query('UPDATE display_device SET name = $2, screen = $3, options = $4, updated_at = now(), version = version + 1 WHERE id = $1 RETURNING *', [
          cur.id,
          input.name,
          input.screen,
          JSON.stringify(input.options),
        ])
      ).rows[0]!;
      await audit(q, actor, 'display', cur.id as string, 'update', `Bildschirm geändert: ${input.name} (${displayScreenTitle(input.screen)})`);
      return toDevice(row);
    });
  });

  r.post('/api/v1/display-devices/:id/reload', async (req): Promise<DisplayDevice> => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const cur = await loadDevice(db, req.params.id ?? '');
    const row = (await db.query('UPDATE display_device SET reload_token = $2 WHERE id = $1 RETURNING *', [cur.id, randomBytes(8).toString('hex')])).rows[0]!;
    await audit(db, actor, 'display', cur.id as string, 'update', `Neu laden: ${cur.name as string}`);
    return toDevice(row);
  });

  /** Abmelden: das Gerät zeigt danach wieder einen Code */
  r.delete('/api/v1/display-devices/:id', async (req): Promise<{ ok: true }> => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const cur = await loadDevice(db, req.params.id ?? '');
    await db.query('DELETE FROM display_device WHERE id = $1', [cur.id]);
    await audit(db, actor, 'display', cur.id as string, 'delete', `Bildschirm abgemeldet: ${cur.name as string}`);
    return { ok: true };
  });
}

