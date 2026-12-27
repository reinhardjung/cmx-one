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
  regionInfo,
  ApiError,
  DISPLAY_CODE_RE,
  DISPLAY_OFFLINE_MINUTES,
  DISPLAY_ROTATION,
  displayDeviceIssues,
  displayScreenTitle,
  isDisplayFeed,
  normalizeDisplayOptions,
  OWN_TEMPLATES_SCREEN,
  type DisplayClaimInput,
  type DisplayDevice,
  type DisplayDeviceInput,
  type DisplayFeedKey,
  type DisplayOptions,
  type DisplayPairStart,
  type DisplayScreenKey,
  type DisplayView,
  type DeviceTemplate,
  type Note,
} from '@cmx/contracts';
import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Queryable } from '../db/pool';
import { companyName, displayFeed } from '../display/feeds';
import { loadChildList, requirePerm, saveChildList } from '../engine/repo';
import { noteChild } from '../entities';
import { RawResponse, type Router } from '../http/http';
import { currentWeather } from './dashboard-info';
import { deviceTemplateViews } from './display-tiles';

/** Interne Notizen (Regel 106): nur für die Verwaltung; die Anzeige-Seite (/display/view) erhält sie nie */
const NOTES = noteChild('display');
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
const SELECT = `SELECT d.*, COALESCE((SELECT array_agg(g.group_id::text ORDER BY g.group_id) FROM display_device_ticket_group g WHERE g.device_id = d.id), '{}') AS ticket_groups,
  coalesce((SELECT array_agg(p.template_id::text ORDER BY p.position) FROM display_device_template p WHERE p.device_id = d.id), '{}') AS template_ids,
  coalesce((SELECT array_agg(p.seconds ORDER BY p.position) FROM display_device_template p WHERE p.device_id = d.id), '{}') AS template_seconds,
  coalesce((SELECT array_agg(t.name ORDER BY p.position) FROM display_device_template p JOIN display_template t ON t.id = p.template_id WHERE p.device_id = d.id), '{}') AS template_names FROM display_device d`;
const optionsOf = (r: Record<string, unknown>): DisplayOptions =>
  normalizeDisplayOptions({ greeting: r.greeting, line: r.line, wifiSsid: r.wifi_ssid, wifiPassword: r.wifi_password, wifiShowPassword: r.wifi_show_password, ticketGroups: r.ticket_groups });
async function toDevices(q: Queryable, rows: Record<string, unknown>[]): Promise<DisplayDevice[]> {
  const notes = await loadChildList(q, NOTES, rows.map((r) => r.id as string));
  return rows.map((r) => toDevice(r, (notes.get(r.id as string) ?? []) as unknown as Note[]));
}
const one = async (q: Queryable, r: Record<string, unknown>) => (await toDevices(q, [r]))[0]!;
function toDevice(r: Record<string, unknown>, notes: Note[]): DisplayDevice {
  const seen = iso(r.last_seen_at);
  return {
    id: r.id as string,
    name: r.name as string,
    screen: r.screen as DisplayScreenKey,
    templates: (r.template_ids as string[]).map((templateId, i) => ({ templateId, seconds: (r.template_seconds as number[])[i]!, name: (r.template_names as string[])[i]! })),
    design: r.design as DisplayDevice['design'],
    options: optionsOf(r),
    contactId: (r.contact_id as string) ?? null,
    responsibleUserId: (r.responsible_user_id as string) ?? null,
    notes,
    online: !!seen && Date.now() - Date.parse(seen) < DISPLAY_OFFLINE_MINUTES * 60_000,
    lastSeenAt: seen,
    userAgent: (r.user_agent as string) ?? '',
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    version: Number(r.version),
  };
}
function validInput(b: unknown): DisplayDeviceInput & { templates: DeviceTemplate[] } {
  const issues = displayDeviceIssues(b);
  if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
  const o = b as DisplayDeviceInput;
  return { name: o.name.trim(), screen: o.screen, templates: o.screen === OWN_TEMPLATES_SCREEN ? (o.templates ?? []) : [], design: o.design, options: normalizeDisplayOptions(o.options), contactId: o.contactId ?? null, responsibleUserId: o.responsibleUserId ?? null };
}
async function loadDevice(q: Queryable, id: string): Promise<Record<string, unknown>> {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new ApiError('not_found', 'Bildschirm nicht gefunden.');
  const r = (await q.query(`${SELECT} WHERE d.id = $1`, [id])).rows[0];
  if (!r) throw new ApiError('not_found', 'Bildschirm nicht gefunden.');
  return r;
}

/** Ticketgruppen setzen: nur vorhandene Werte der Nachschlagetabelle „Ticketgruppen“ */
async function setGroups(q: Queryable, id: string, groups: string[]): Promise<void> {
  await q.query('DELETE FROM display_device_ticket_group WHERE device_id = $1', [id]);
  if (!groups.length) return;
  const ok = (await q.query("SELECT id FROM lookup_value WHERE type = 'ticket.group' AND id = ANY($1::uuid[])", [groups])).rows.map((r) => r.id as string);
  if (ok.length !== groups.length) throw new ApiError('validation', 'Unbekannte Ticketgruppe.', [{ field: 'options.ticketGroups', message: 'Unbekannte Ticketgruppe.' }]);
  await q.query('INSERT INTO display_device_ticket_group (device_id, group_id) SELECT $1, unnest($2::uuid[])', [id, groups]);
}

/** Eigene Vorlagen in der Reihenfolge des Wechsels */
async function setTemplates(q: Queryable, id: string, list: DeviceTemplate[]): Promise<void> {
  await q.query('DELETE FROM display_device_template WHERE device_id = $1', [id]);
  if (!list.length) return;
  const ids = [...new Set(list.map((t) => t.templateId))];
  const known = (await q.query('SELECT id FROM display_template WHERE id = ANY($1::uuid[]) FOR SHARE', [ids])).rows.length;
  if (known !== ids.length) throw new ApiError('validation', 'Diese Vorlage gibt es nicht mehr.', [{ field: 'templates', message: 'Diese Vorlage gibt es nicht mehr.' }]);
  await q.query('INSERT INTO display_device_template (device_id, position, template_id, seconds) SELECT $1, n, t, s FROM unnest($2::uuid[], $3::int[]) WITH ORDINALITY AS x(t, s, n)', [id, list.map((t) => t.templateId), list.map((t) => t.seconds)]);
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
      const dev = h ? (await db.query(`${SELECT} WHERE d.secret_hash = $1`, [h])).rows[0] : undefined;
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
      const options = optionsOf(dev);
      const feeds = [];
      for (const k of keys) feeds.push(await displayFeed(db, cfg, k, { ticketGroups: options.ticketGroups }));
      const weather = screen === 'empfang' || screen === 'wetter' ? await currentWeather(db) : null;
      const templates = screen === OWN_TEMPLATES_SCREEN ? await deviceTemplateViews(db, { ...cfg, frigate: config.frigate, env: config.env }, dev.id as string, dev.name as string) : [];
      const company = feeds[0]?.company ?? (templates.length ? await companyName(db) : '');
      return {
        state: 'ready',
        name: dev.name as string,
        screen,
        design: dev.design as DisplayDevice['design'],
        options,
        company,
        feeds,
        weather,
        region: regionInfo(),
        templates,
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
    return toDevices(db, (await db.query(`${SELECT} ORDER BY lower(d.name), d.created_at`)).rows);
  });

  r.get('/api/v1/display-devices/:id', async (req): Promise<DisplayDevice> => {
    requirePerm(actorOf(req), 'settings.manage');
    return one(db, await loadDevice(db, req.params.id ?? ''));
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
      const o = input.options;
      await q.query(
        'INSERT INTO display_device (id, name, screen, greeting, line, wifi_ssid, wifi_password, wifi_show_password, secret_hash, created_by, contact_id, responsible_user_id, design) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)',
        [id, input.name, input.screen, o.greeting, o.line, o.wifiSsid, o.wifiPassword, o.wifiShowPassword, p.secret_hash, actor.user.id, input.contactId, input.responsibleUserId, input.design ?? 'dark'],
      );
      await setGroups(q, id, o.ticketGroups);
      await setTemplates(q, id, input.templates);
      if (b?.notes) await saveChildList(q, NOTES, id, b.notes, actor);
      const row = await loadDevice(q, id);
      await audit(q, actor, 'display', id, 'create', `Bildschirm angemeldet: ${input.name} (${displayScreenTitle(input.screen)})`);
      return one(q, row);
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
      const o = input.options;
      await q.query(
        'UPDATE display_device SET name = $2, screen = $3, greeting = $4, line = $5, wifi_ssid = $6, wifi_password = $7, wifi_show_password = $8, contact_id = $9, responsible_user_id = $10, design = coalesce($11, design), updated_at = now(), version = version + 1 WHERE id = $1',
        [cur.id, input.name, input.screen, o.greeting, o.line, o.wifiSsid, o.wifiPassword, o.wifiShowPassword, input.contactId, input.responsibleUserId, input.design ?? null],
      );
      await setGroups(q, cur.id as string, o.ticketGroups);
      await setTemplates(q, cur.id as string, input.templates);
      // fehlt = unverändert
      if (b?.notes) await saveChildList(q, NOTES, cur.id as string, b.notes, actor);
      const row = await loadDevice(q, cur.id as string);
      await audit(q, actor, 'display', cur.id as string, 'update', `Bildschirm geändert: ${input.name} (${displayScreenTitle(input.screen)})`);
      return one(q, row);
    });
  });

  r.post('/api/v1/display-devices/:id/reload', async (req): Promise<DisplayDevice> => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const cur = await loadDevice(db, req.params.id ?? '');
    await db.query('UPDATE display_device SET reload_token = $2 WHERE id = $1', [cur.id, randomBytes(8).toString('hex')]);
    const row = await loadDevice(db, cur.id as string);
    await audit(db, actor, 'display', cur.id as string, 'update', `Neu laden: ${cur.name as string}`);
    return one(db, row);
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

