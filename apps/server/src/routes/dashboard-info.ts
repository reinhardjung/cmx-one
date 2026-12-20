import {
  ApiError,
  DEFAULT_WEATHER_PLACE,
  isWeatherCode,
  mailboxIssues,
  MAX_UNREAD_ITEMS,
  placeIssues,
  worstHealth,
  type MailboxSettings,
  type MailboxSettingsInput,
  type SystemCheck,
  type SystemStatus,
  type UnreadMailbox,
  type Weather,
  type WeatherHour,
  type WeatherNow,
  type WeatherPlace,
  type WeatherSettings,
} from '@cmx/contracts';
import { statfs } from 'node:fs/promises';
import os from 'node:os';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { decField, encField } from '../auth/keys';
import { withTx, type Db, type Queryable } from '../db/pool';
import { requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord } from '../engine/values';
import type { Router } from '../http/http';
import { ImapSession, internalImapRoute, type ImapConfig } from '../mail/imap';
import { parseMail } from '../mail/mime';

/**
 * Altversion Portal/Dashboard (8.3):
 * – Wetter neben der Uhr: der CMX-Server fragt Open-Meteo (ohne Konto, ohne Personendaten – nur Koordinaten) und hält das
 *   Ergebnis 10 Minuten; der Browser spricht nie direkt mit dem Wetterdienst.
 * – „Neue E-Mails“: persönliches Postfach über IMAP, ausschliesslich lesend (EXAMINE, BODY.PEEK) – nichts wird als gelesen markiert.
 * – Systemstatus für die Administration: Datenbank, Speicher, Arbeitsspeicher, Last, Verschlüsselung, Mail-Warteschlangen.
 */
export const dashboardHooks: { fetch?: typeof fetch; imap?: (cfg: ImapConfig) => Promise<ImapSession>; now?: () => number } = {};
const now = () => (dashboardHooks.now ?? Date.now)();
const weatherBase = () => (process.env.CMX_WEATHER_URL || 'https://api.open-meteo.com').replace(/\/$/, '');
const geocodingBase = () => (process.env.CMX_GEOCODING_URL || 'https://geocoding-api.open-meteo.com').replace(/\/$/, '');
const MAX_RESPONSE = 2 * 1024 * 1024;

/** JSON von einem externen Dienst: Zeitlimit, keine Weiterleitung, Grössenlimit */
async function getJson(url: URL): Promise<unknown> {
  const res = await (dashboardHooks.fetch ?? fetch)(url, { redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { accept: 'application/json', 'user-agent': 'CMX-One' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_RESPONSE) throw new Error('Antwort zu gross');
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body?.getReader();
  if (!reader) throw new Error('Leere Antwort');
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_RESPONSE) {
      await reader.cancel();
      throw new Error('Antwort zu gross');
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/* ------------------------------------------------------------------------------- Wetter */
export async function loadWeatherSettings(q: Queryable): Promise<WeatherSettings> {
  const raw = (await q.query("SELECT value FROM system_setting WHERE key = 'weather'")).rows[0]?.value as string | undefined;
  if (raw) {
    try {
      const v = JSON.parse(raw);
      if (isRecord(v) && typeof v.enabled === 'boolean' && !placeIssues(v.place).length) return { enabled: v.enabled, place: v.place as WeatherPlace };
    } catch {
      /* ungültig → Vorgabe */
    }
  }
  return { enabled: true, place: DEFAULT_WEATHER_PLACE };
}

const canonicalZone = (z: unknown) => {
  try {
    return typeof z === 'string' ? new Intl.DateTimeFormat('en', { timeZone: z }).resolvedOptions().timeZone : null;
  } catch {
    return null;
  }
};

/** Open-Meteo-Antwort prüfen; fehlende Einzelwerte bleiben leer */
export function parseForecast(j: unknown, timezone: string): { current: WeatherNow | null; hourly: WeatherHour[] } {
  if (!isRecord(j)) throw new Error('Ungültige Wetterdaten');
  if (j.timezone !== undefined && canonicalZone(j.timezone) !== canonicalZone(timezone)) throw new Error('Zeitzone passt nicht');
  const c = isRecord(j.current) ? j.current : null;
  const current =
    c && typeof c.temperature_2m === 'number' && Number.isFinite(c.temperature_2m) && isWeatherCode(c.weather_code) && (c.is_day === 0 || c.is_day === 1)
      ? { temperature: c.temperature_2m, code: c.weather_code, isDay: c.is_day === 1 }
      : null;
  const h = isRecord(j.hourly) ? j.hourly : null;
  const times = h && Array.isArray(h.time) ? h.time : [];
  const arr = (k: string) => (h && Array.isArray(h[k]) ? (h[k] as unknown[]) : []);
  const temps = arr('temperature_2m');
  const codes = arr('weather_code');
  const days = arr('is_day');
  const hourly: WeatherHour[] = [];
  for (const [i, t] of times.slice(0, 24 * 7).entries()) {
    if (typeof t !== 'number' || !Number.isSafeInteger(t)) continue;
    const temp = temps[i];
    const code = codes[i];
    const d = days[i];
    hourly.push({ time: new Date(t * 1000).toISOString(), temperature: typeof temp === 'number' && Number.isFinite(temp) ? temp : null, code: isWeatherCode(code) ? code : null, isDay: d === 0 || d === 1 ? d === 1 : null });
  }
  if (!current && !hourly.length) throw new Error('Keine Wetterdaten');
  return { current, hourly };
}

type Forecast = { current: WeatherNow | null; hourly: WeatherHour[] };
const WEATHER_TTL = 10 * 60_000;
const WEATHER_STALE = 3 * 3600_000;
const WEATHER_RETRY = 60_000;
const weatherCache = new Map<string, { at: number; data: Forecast }>();
const weatherFailed = new Map<string, number>();
const weatherInflight = new Map<string, Promise<Forecast>>();
export const resetDashboardCaches = () => {
  weatherCache.clear();
  weatherFailed.clear();
  unreadCache.clear();
};

export async function forecastFor(place: WeatherPlace): Promise<{ data: Forecast; at: number; stale: boolean }> {
  const key = `${place.latitude},${place.longitude},${place.timezone}`;
  const hit = weatherCache.get(key);
  if (hit && now() - hit.at < WEATHER_TTL) return { ...hit, stale: false };
  const failedAt = weatherFailed.get(key) ?? 0;
  if (now() - failedAt >= WEATHER_RETRY) {
    let p = weatherInflight.get(key);
    if (!p) {
      const url = new URL(`${weatherBase()}/v1/forecast`);
      url.search = new URLSearchParams({
        latitude: String(place.latitude),
        longitude: String(place.longitude),
        current: 'temperature_2m,weather_code,is_day',
        hourly: 'temperature_2m,weather_code,is_day',
        forecast_days: '3',
        timeformat: 'unixtime',
        temperature_unit: 'celsius',
        timezone: place.timezone,
      }).toString();
      p = getJson(url).then((j) => parseForecast(j, place.timezone));
      weatherInflight.set(key, p);
      void p.catch(() => undefined).finally(() => weatherInflight.delete(key));
    }
    try {
      const data = await p;
      const at = now();
      weatherCache.set(key, { at, data });
      weatherFailed.delete(key);
      return { data, at, stale: false };
    } catch {
      weatherFailed.set(key, now());
    }
  }
  if (hit && now() - hit.at < WEATHER_STALE) return { ...hit, stale: true };
  throw new ApiError('unavailable', 'Der Wetterdienst ist derzeit nicht erreichbar.');
}

/* ------------------------------------------------------------------------------- Postfach */
export const PWD = (uid: string) => ['user_mailbox', 'password', uid] as const;

function mailboxDto(r: Record<string, unknown> | undefined): MailboxSettings {
  if (!r) return { imapHost: '', imapPort: 993, imapTls: 'imaps', username: '', folder: 'INBOX', webmailUrl: '', passwordConfigured: false, version: 0, configured: false };
  return {
    imapHost: r.imap_host as string,
    imapPort: r.imap_port as number,
    imapTls: r.imap_tls as MailboxSettings['imapTls'],
    username: r.username as string,
    folder: r.folder as string,
    webmailUrl: r.webmail_url as string,
    passwordConfigured: r.password !== null,
    version: r.version as number,
    configured: !!(r.imap_host && r.username && r.password),
  };
}

export const keysOf = (actor: Actor) => {
  if (!actor.keys?.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
  return actor.keys;
};

const UNREAD_TTL = 60_000;
const unreadCache = new Map<string, { version: number; at: number; data: UnreadMailbox }>();
const unreadInflight = new Map<string, Promise<UnreadMailbox>>();

export async function openMailbox(db: Db, actor: Actor): Promise<{ ses: ImapSession; row: Record<string, unknown> } | null> {
  const row = (await db.query('SELECT * FROM user_mailbox WHERE user_id = $1', [actor.user.id])).rows[0];
  if (!mailboxDto(row).configured) return null;
  const ring = keysOf(actor);
  const password = decField(await ring.userKey(db, actor.user.id), ...PWD(actor.user.id), row.password);
  const ses = await (dashboardHooks.imap ?? ImapSession.open)({ host: row.imap_host, port: row.imap_port, tls: row.imap_tls, user: row.username, password, timeoutMs: 15_000, via: internalImapRoute(row.imap_host as string) });
  return { ses, row };
}

async function readUnread(db: Db, actor: Actor): Promise<UnreadMailbox> {
  const opened = await openMailbox(db, actor);
  if (!opened) return { configured: false, unread: 0, items: [], checkedAt: null, webmailUrl: '', error: null };
  const { ses, row } = opened;
  try {
    await ses.examine(row.folder as string);
    const uids = await ses.unseen();
    const newest = uids.slice(-MAX_UNREAD_ITEMS).reverse();
    const heads = await ses.headerFields(newest, ['FROM', 'SUBJECT', 'DATE']);
    const items = newest.flatMap((uid) => {
      const h = heads.get(uid);
      if (!h) return [];
      const m = parseMail(h);
      const from = m.from[0];
      return [{ uid, fromName: (from?.name || '').slice(0, 200), fromAddress: from?.address ?? '', subject: (m.subject || '(ohne Betreff)').slice(0, 300), date: m.date }];
    });
    return { configured: true, unread: uids.length, items, checkedAt: new Date(now()).toISOString(), webmailUrl: row.webmail_url as string, error: null };
  } finally {
    await ses.logout();
  }
}

/* ------------------------------------------------------------------------------- Systemstatus */
const fmtBytes = (n: number) => {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n.toLocaleString('de-CH', { maximumFractionDigits: i ? 1 : 0 })} ${u[i]}`;
};
const ago = (d: Date) => {
  const min = Math.round((now() - d.getTime()) / 60_000);
  return min < 1 ? 'gerade eben' : min < 120 ? `vor ${min} Min.` : `vor ${Math.round(min / 60)} Std.`;
};

async function queueCheck(db: Db, table: 'ticket_mail_out' | 'receipt_delivery', key: SystemCheck['key'], label: string, href: string | null): Promise<SystemCheck> {
  const r = (
    await db.query(
      `SELECT count(*) FILTER (WHERE state IN ('failed', 'unknown') AND created_at > now() - interval '7 days')::int AS bad,
              count(*) FILTER (WHERE state = 'pending' AND available_at < now() - interval '30 minutes')::int AS stuck,
              count(*) FILTER (WHERE state IN ('pending', 'leased', 'sending'))::int AS open
       FROM ${table}`,
    )
  ).rows[0];
  const parts = [r.open ? `${r.open} in Warteschlange` : 'Warteschlange leer', r.bad ? `${r.bad} fehlgeschlagen/unklar (7 Tage)` : '', r.stuck ? `${r.stuck} seit über 30 Min. fällig` : ''].filter(Boolean);
  return { key, label, state: r.bad || r.stuck ? 'warning' : 'healthy', detail: parts.join(' · '), href };
}

async function systemStatus(db: Db, actor: Actor, storageDir: string): Promise<SystemStatus> {
  const checks: SystemCheck[] = [];
  const safe = async (key: SystemCheck['key'], label: string, fn: () => Promise<SystemCheck>) => {
    try {
      checks.push(await fn());
    } catch (e) {
      checks.push({ key, label, state: key === 'database' ? 'critical' : 'unknown', detail: `Prüfung fehlgeschlagen: ${(e as Error).message}`.slice(0, 300) });
    }
  };
  await safe('database', 'Datenbank', async () => {
    const t0 = performance.now();
    const r = (await db.query('SELECT pg_database_size(current_database())::bigint AS size')).rows[0];
    const ms = Math.round(performance.now() - t0);
    return { key: 'database', label: 'Datenbank', state: ms > 1000 ? 'warning' : 'healthy', detail: `Erreichbar in ${ms} ms · ${fmtBytes(Number(r.size))}` };
  });
  await safe('storage', 'Dateiablage', async () => {
    const s = await statfs(storageDir);
    const total = s.blocks * s.bsize;
    const free = s.bavail * s.bsize;
    const pct = total ? free / total : 0;
    return { key: 'storage', label: 'Dateiablage', state: pct < 0.05 ? 'critical' : pct < 0.15 ? 'warning' : 'healthy', detail: `${fmtBytes(free)} frei von ${fmtBytes(total)} (${Math.round(pct * 100)} %)` };
  });
  await safe('memory', 'Arbeitsspeicher', async () => {
    const total = os.totalmem();
    const used = total - os.freemem();
    const pct = total ? used / total : 0;
    return { key: 'memory', label: 'Arbeitsspeicher', state: pct > 0.95 ? 'warning' : 'healthy', detail: `${fmtBytes(used)} von ${fmtBytes(total)} belegt (${Math.round(pct * 100)} %)` };
  });
  await safe('load', 'Prozessorlast', async () => {
    const cpus = Math.max(1, os.cpus().length);
    const load = os.loadavg()[0] ?? 0;
    return { key: 'load', label: 'Prozessorlast', state: load / cpus > 2 ? 'warning' : 'healthy', detail: `${load.toLocaleString('de-CH', { maximumFractionDigits: 2 })} (1 Min.) bei ${cpus} ${cpus === 1 ? 'Kern' : 'Kernen'}` };
  });
  checks.push(
    actor.keys?.available
      ? { key: 'encryption', label: 'Verschlüsselung', state: 'healthy', detail: 'Instanzschlüssel geladen' }
      : { key: 'encryption', label: 'Verschlüsselung', state: 'warning', detail: 'Kein Instanzschlüssel – Tresor und Zugangsdaten nicht verfügbar' },
  );
  await safe('ticketInbox', 'Ticket-E-Mail-Eingang', async () => {
    const rows = (await db.query('SELECT label, last_poll_at, last_error FROM ticket_inbox WHERE enabled ORDER BY label')).rows;
    const quarantined = (await db.query("SELECT count(*)::int AS n FROM inbound_mail WHERE state = 'quarantined'")).rows[0].n as number;
    if (!rows.length) return { key: 'ticketInbox', label: 'Ticket-E-Mail-Eingang', state: 'healthy', detail: 'Kein Eingang aktiv' };
    const pollSeconds = Math.max(30, Number(process.env.CMX_INBOX_POLL_SECONDS) || 60);
    const failing = rows.filter((x) => x.last_error);
    const late = rows.filter((x) => !x.last_poll_at || now() - new Date(x.last_poll_at).getTime() > Math.max(15 * 60_000, pollSeconds * 5000));
    const last = rows.map((x) => x.last_poll_at as Date | null).filter(Boolean).sort((a, b) => b!.getTime() - a!.getTime())[0];
    const parts = [
      `${rows.length} ${rows.length === 1 ? 'Eingang' : 'Eingänge'} aktiv`,
      last ? `letzter Abruf ${ago(last)}` : 'noch nie abgerufen',
      failing.length ? `Fehler: ${failing.map((x) => x.label).join(', ')}` : '',
      late.length && !failing.length ? `überfällig: ${late.map((x) => x.label).join(', ')}` : '',
      quarantined ? `${quarantined} zurückgestellt` : '',
    ].filter(Boolean);
    return { key: 'ticketInbox', label: 'Ticket-E-Mail-Eingang', state: failing.length || late.length ? 'warning' : 'healthy', detail: parts.join(' · ') };
  });
  await safe('mailOut', 'Ticket-Antworten per E-Mail', () => queueCheck(db, 'ticket_mail_out', 'mailOut', 'Ticket-Antworten per E-Mail', null));
  await safe('receiptDelivery', 'Belegversand', () => queueCheck(db, 'receipt_delivery', 'receiptDelivery', 'Belegversand', null));
  return { state: worstHealth(checks.map((c) => c.state)), checkedAt: new Date(now()).toISOString(), version: __CMX_VERSION__, uptimeSeconds: Math.round(process.uptime()), checks };
}

/** Wetter am eingestellten Ort (Dashboard und Bildschirme unter Display) */
export async function currentWeather(q: Queryable): Promise<Weather> {
    const s = await loadWeatherSettings(q);
    if (!s.enabled) return { enabled: false, place: s.place, current: null, hourly: [], fetchedAt: null, stale: false, error: null };
    try {
      const f = await forecastFor(s.place);
      return { enabled: true, place: s.place, current: f.data.current, hourly: f.data.hourly, fetchedAt: new Date(f.at).toISOString(), stale: f.stale, error: null };
    } catch (e) {
      return { enabled: true, place: s.place, current: null, hourly: [], fetchedAt: null, stale: false, error: e instanceof ApiError ? e.message : 'Der Wetterdienst ist derzeit nicht erreichbar.' };
    }
}

/* ------------------------------------------------------------------------------- Routen */
export function registerDashboardInfoRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/weather', async (req): Promise<Weather> => {
    actorOf(req);
    return currentWeather(db);
  });

  r.get('/api/v1/weather/settings', async (req) => (actorOf(req), loadWeatherSettings(db)));

  r.put('/api/v1/weather/settings', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = await req.body();
    if (!isRecord(b) || typeof b.enabled !== 'boolean') throw new ApiError('validation', 'Wettereinstellungen erwartet.');
    const issues = placeIssues(b.place);
    if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
    const p = b.place as WeatherPlace;
    const place: WeatherPlace = { name: p.name.trim(), region: (p.region ?? '').trim(), country: (p.country ?? '').trim(), latitude: Math.round(p.latitude * 1e4) / 1e4, longitude: Math.round(p.longitude * 1e4) / 1e4, timezone: p.timezone };
    const value: WeatherSettings = { enabled: b.enabled, place };
    return withTx(db, async (tx) => {
      await tx.query("INSERT INTO system_setting (key, value) VALUES ('weather', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(value)]);
      await audit(tx, actor, 'settings', 'system', 'update', `Wetter: ${value.enabled ? `angezeigt für ${place.name}` : 'ausgeblendet'}`);
      return value;
    });
  });

  r.get('/api/v1/weather/places', async (req): Promise<WeatherPlace[]> => {
    requirePerm(actorOf(req), 'settings.manage');
    const q = (req.query.get('q') ?? '').trim();
    if (q.length < 2 || q.length > 100 || /[\u0000-\u001f]/.test(q)) throw new ApiError('validation', 'Mindestens zwei Zeichen eingeben.');
    const url = new URL(`${geocodingBase()}/v1/search`);
    url.search = new URLSearchParams({ name: q, count: '10', language: 'de', format: 'json' }).toString();
    let j: unknown;
    try {
      j = await getJson(url);
    } catch {
      throw new ApiError('unavailable', 'Die Ortssuche ist derzeit nicht erreichbar.');
    }
    const results = isRecord(j) && Array.isArray(j.results) ? j.results : [];
    return results
      .filter(isRecord)
      .map((x) => ({ name: String(x.name ?? ''), region: String(x.admin1 ?? ''), country: String(x.country ?? ''), latitude: x.latitude as number, longitude: x.longitude as number, timezone: String(x.timezone ?? '') }))
      .filter((p) => !placeIssues(p).length)
      .slice(0, 10);
  });

  r.get('/api/v1/mailbox', async (req) => {
    const actor = actorOf(req);
    return mailboxDto((await db.query('SELECT * FROM user_mailbox WHERE user_id = $1', [actor.user.id])).rows[0]);
  });

  r.put('/api/v1/mailbox', async (req) => {
    const actor = actorOf(req);
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Postfach-Einstellungen erwartet.');
    const input: MailboxSettingsInput = {
      imapHost: String(b.imapHost ?? '').trim(),
      imapPort: Number(b.imapPort),
      imapTls: b.imapTls as MailboxSettingsInput['imapTls'],
      username: String(b.username ?? ''),
      folder: String(b.folder ?? 'INBOX').trim() || 'INBOX',
      webmailUrl: String(b.webmailUrl ?? '').trim(),
      password: typeof b.password === 'string' && b.password !== '' ? b.password : undefined,
      clearPassword: b.clearPassword === true,
      expectedVersion: Number(b.expectedVersion ?? 0),
    };
    const issues = mailboxIssues(input);
    if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
    const ring = keysOf(actor);
    const saved = await withTx(db, async (tx) => {
      const cur = (await tx.query('SELECT version FROM user_mailbox WHERE user_id = $1 FOR UPDATE', [actor.user.id])).rows[0];
      if ((cur?.version ?? 0) !== input.expectedVersion) throw new ApiError('conflict', 'Die Postfach-Einstellungen wurden inzwischen geändert. Bitte neu laden.');
      const key = await ring.userKey(tx, actor.user.id);
      const pwd = input.password !== undefined ? encField(key, ...PWD(actor.user.id), input.password) : null;
      const pwdSql = input.password !== undefined ? '$7' : input.clearPassword ? 'NULL' : 'user_mailbox.password';
      await tx.query(
        `INSERT INTO user_mailbox (user_id, imap_host, imap_port, imap_tls, username, folder, password, webmail_url)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (user_id) DO UPDATE SET imap_host = $2, imap_port = $3, imap_tls = $4, username = $5, folder = $6,
           password = ${pwdSql}, webmail_url = $8, version = user_mailbox.version + 1, updated_at = now()`,
        [actor.user.id, input.imapHost, input.imapPort, input.imapTls, input.username, input.folder, pwd, input.webmailUrl],
      );
      await audit(tx, actor, 'settings', actor.user.id, cur ? 'update' : 'create', `Persönliches Postfach eingerichtet (${input.imapHost || 'ohne Server'}${input.password !== undefined ? ', Passwort neu' : input.clearPassword ? ', getrennt' : ''})`);
      return mailboxDto((await tx.query('SELECT * FROM user_mailbox WHERE user_id = $1', [actor.user.id])).rows[0]);
    });
    unreadCache.delete(actor.user.id);
    return saved;
  });

  r.post('/api/v1/mailbox/test', async (req) => {
    const actor = actorOf(req);
    let opened: Awaited<ReturnType<typeof openMailbox>>;
    try {
      opened = await openMailbox(db, actor);
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError('validation', `Verbindung fehlgeschlagen: ${(e as Error).message}`);
    }
    if (!opened) throw new ApiError('validation', 'Zuerst Server, Benutzername und Passwort speichern.');
    try {
      await opened.ses.examine(opened.row.folder as string);
      const n = (await opened.ses.unseen()).length;
      return { ok: true as const, message: `Verbindung erfolgreich: ${n} ungelesene ${n === 1 ? 'Nachricht' : 'Nachrichten'} in „${opened.row.folder}“.` };
    } catch (e) {
      throw new ApiError('validation', `Verbindung fehlgeschlagen: ${(e as Error).message}`);
    } finally {
      await opened.ses.logout();
    }
  });

  r.get('/api/v1/mailbox/unread', async (req): Promise<UnreadMailbox> => {
    const actor = actorOf(req);
    const uid = actor.user.id;
    const version = ((await db.query('SELECT version FROM user_mailbox WHERE user_id = $1', [uid])).rows[0]?.version as number | undefined) ?? 0;
    const hit = unreadCache.get(uid);
    const maxAge = req.query.get('refresh') === '1' ? 10_000 : UNREAD_TTL;
    if (hit && hit.version === version && now() - hit.at < maxAge) return hit.data;
    let p = unreadInflight.get(uid);
    if (!p) {
      p = readUnread(db, actor).catch((e): UnreadMailbox => {
        if (e instanceof ApiError) throw e;
        return { configured: true, unread: 0, items: [], checkedAt: new Date(now()).toISOString(), webmailUrl: '', error: `Postfach nicht erreichbar: ${(e as Error).message}`.slice(0, 300) };
      });
      unreadInflight.set(uid, p);
      void p.catch(() => undefined).finally(() => unreadInflight.delete(uid));
    }
    const data = await p;
    unreadCache.set(uid, { version, at: now(), data });
    return data;
  });

  r.get('/api/v1/system/status', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    return systemStatus(db, actor, config.storageDir);
  });
}

