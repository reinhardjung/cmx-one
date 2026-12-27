/**
 * Phase 6: Überwachung über Beszel (Server) und Uptime Kuma (Instanzen). Ziele und Zugangsdaten stammen nur aus der
 * Installationskonfiguration (CMX_BESZEL_*, CMX_UPTIME_KUMA_*), nie aus dem Browser. Jede Abfrage ist lesend, mit
 * Zeitgrenze, ohne Weiterleitungen und mit begrenzter Antwortgrösse; Fehler werden nur als feste Codes gespeichert.
 *
 * Zuordnung: Beszel-System ↔ Server über Hostname, IP-Adresse oder Name; Uptime-Kuma-Monitor ↔ Instanz über die
 * Domain der überwachten Adresse oder den Namen (jeweils ohne Gross-/Kleinschreibung).
 */
import { regionTimeZone } from '@cmx/contracts';
import type { MonitoringConfig } from '../config';
import type { Db } from '../db/pool';

export type SourceError = 'denied' | 'unreachable' | 'timeout' | 'http_error' | 'invalid_response';
export class SourceFailure extends Error {
  constructor(readonly code: SourceError) {
    super(code);
  }
}

/** Testersatz */
export const monitoringHooks: { fetch?: typeof fetch } = {};
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 5 * 1024 * 1024;

export async function get(url: string, init: RequestInit = {}): Promise<string> {
  let res: Response;
  try {
    res = await (monitoringHooks.fetch ?? fetch)(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    throw new SourceFailure((e as Error).name === 'TimeoutError' ? 'timeout' : 'unreachable');
  }
  if (res.status === 401 || res.status === 403) throw new SourceFailure('denied');
  if (res.status < 200 || res.status >= 300) throw new SourceFailure('http_error');
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new SourceFailure('invalid_response');
  return text;
}
export const json = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw new SourceFailure('invalid_response');
  }
};
const num = (v: unknown, max = Number.MAX_SAFE_INTEGER) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max ? v : null);
const pct = (v: unknown) => {
  const n = num(v, 1000);
  return n == null ? null : Math.min(100, Math.round(n * 10) / 10);
};
const key = (s: unknown) => (typeof s === 'string' ? s.trim().toLowerCase() : '');

/* ------------------------------------------------------------------------------- Beszel */
export interface BeszelSystem {
  /** Datensatz-ID in Beszel (Detailansicht /system/<id>) */
  id: string;
  name: string;
  host: string;
  up: boolean;
  cpu: number | null;
  ram: number | null;
  disk: number | null;
  uptime: number | null;
  updated: string | null;
}
/** Beszel-Hub: Anmeldung (PocketBase users) und Systemliste mit aktuellen Werten (info.cpu/mp/dp/u) */
export async function fetchBeszel(c: NonNullable<MonitoringConfig['beszel']>): Promise<BeszelSystem[]> {
  let authText: string;
  try {
    authText = await get(`${c.url}/api/collections/users/auth-with-password`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identity: c.email, password: c.password }) });
  } catch (e) {
    // PocketBase meldet falsche Zugangsdaten mit 400
    throw e instanceof SourceFailure && e.code === 'http_error' ? new SourceFailure('denied') : e;
  }
  const auth = json(authText) as { token?: unknown };
  if (typeof auth.token !== 'string' || !auth.token) throw new SourceFailure('invalid_response');
  const list = json(await get(`${c.url}/api/collections/systems/records?perPage=500&sort=name`, { headers: { Authorization: auth.token } })) as { items?: unknown };
  if (!Array.isArray(list.items)) throw new SourceFailure('invalid_response');
  return list.items.slice(0, 2000).flatMap((x): BeszelSystem[] => {
    const r = x as { id?: unknown; name?: unknown; host?: unknown; status?: unknown; info?: Record<string, unknown>; updated?: unknown };
    if (typeof r.name !== 'string') return [];
    const info = r.info ?? {};
    const updated = typeof r.updated === 'string' && !Number.isNaN(Date.parse(r.updated)) ? new Date(r.updated).toISOString() : null;
    return [{ id: typeof r.id === 'string' && /^[a-z0-9]{1,40}$/i.test(r.id) ? r.id : '', name: r.name.slice(0, 200), host: typeof r.host === 'string' ? r.host.slice(0, 255) : '', up: r.status === 'up', cpu: pct(info.cpu), ram: pct(info.mp), disk: pct(info.dp), uptime: num(info.u), updated }];
  });
}

/* ------------------------------------------------------------------------------- Uptime Kuma */
export interface KumaMonitor {
  /** Monitor-ID in Uptime Kuma (Label monitor_id, ab Uptime Kuma 2), sonst null */
  id: number | null;
  name: string;
  url: string;
  hostname: string;
  state: 'up' | 'down' | 'unknown';
  responseMs: number | null;
}
const LABEL_RE = /(\w+)="((?:[^"\\]|\\.)*)"/g;
/** Prometheus-Text von /metrics: monitor_status (1 up, 0 down, 2 pending, 3 maintenance) und monitor_response_time */
export function parseKumaMetrics(text: string): KumaMonitor[] {
  const byKey = new Map<string, KumaMonitor>();
  for (const line of text.split('\n')) {
    const m = /^(monitor_status|monitor_response_time)\{(.*)\}\s+(-?[\d.eE+]+)\s*$/.exec(line.trim());
    if (!m) continue;
    const labels: Record<string, string> = {};
    for (const l of m[2]!.matchAll(LABEL_RE)) labels[l[1]!] = l[2]!.replace(/\\(.)/g, '$1');
    const name = (labels.monitor_name ?? '').slice(0, 200);
    if (!name) continue;
    const k = `${name}\u0000${labels.monitor_url ?? ''}`;
    const rawUrl = labels.monitor_url ?? '';
    const id = /^\d{1,9}$/.test(labels.monitor_id ?? '') ? Number(labels.monitor_id) : null;
    const cur = byKey.get(k) ?? { id, name, url: (rawUrl === 'null' ? '' : rawUrl).slice(0, 500), hostname: (labels.monitor_hostname === 'null' ? '' : labels.monitor_hostname ?? '').slice(0, 255), state: 'unknown' as const, responseMs: null };
    const v = Number(m[3]);
    if (m[1] === 'monitor_status') cur.state = v === 1 ? 'up' : v === 0 ? 'down' : 'unknown';
    else if (Number.isFinite(v) && v >= 0) cur.responseMs = Math.round(v);
    byKey.set(k, cur);
  }
  return [...byKey.values()];
}
export async function fetchKuma(c: NonNullable<MonitoringConfig['uptimeKuma']>): Promise<KumaMonitor[]> {
  // API-Schlüssel per Basic-Auth (Benutzer leer) wie von Uptime Kuma für /metrics vorgesehen
  const text = await get(`${c.url}/metrics`, { headers: { Authorization: `Basic ${Buffer.from(`:${c.apiKey}`).toString('base64')}` } });
  if (!/^# (HELP|TYPE) /m.test(text)) throw new SourceFailure('invalid_response');
  return parseKumaMetrics(text);
}
const domainOf = (m: KumaMonitor) => {
  if (m.url) {
    try {
      return new URL(m.url).hostname.toLowerCase();
    } catch {
      /* kein URL-Monitor */
    }
  }
  return key(m.hostname);
};

/* ------------------------------------------------------------------------------- Abfrage */
async function record(db: Db, source: 'beszel' | 'uptime-kuma', error: SourceError | null, matched: number, total: number) {
  await db.query(
    `INSERT INTO monitoring_source (source, last_run_at, last_ok_at, error_code, matched, total) VALUES ($1, now(), CASE WHEN $2::text IS NULL THEN now() END, $2, $3, $4)
     ON CONFLICT (source) DO UPDATE SET last_run_at = now(), last_ok_at = CASE WHEN $2::text IS NULL THEN now() ELSE monitoring_source.last_ok_at END, error_code = $2,
       matched = CASE WHEN $2::text IS NULL THEN $3 ELSE monitoring_source.matched END, total = CASE WHEN $2::text IS NULL THEN $4 ELSE monitoring_source.total END`,
    [source, error, matched, total],
  );
}

export async function pollBeszel(db: Db, c: NonNullable<MonitoringConfig['beszel']>): Promise<{ matched: number; total: number } | SourceError> {
  try {
    const systems = await fetchBeszel(c);
    const servers = (await db.query('SELECT id::text, name, hostname, ip_address FROM server WHERE deleted_at IS NULL AND NOT external')).rows as { id: string; name: string; hostname: string; ip_address: string }[];
    await db.query('DELETE FROM monitoring_server m USING server s WHERE s.id = m.server_id AND s.external');
    let matched = 0;
    for (const s of servers) {
      const sys = systems.find((x) => (key(x.host) && (key(x.host) === key(s.hostname) || key(x.host) === key(s.ip_address))) || key(x.name) === key(s.name));
      if (!sys) {
        await db.query('DELETE FROM monitoring_server WHERE server_id = $1', [s.id]);
        continue;
      }
      matched++;
      await db.query(
        `INSERT INTO monitoring_server (server_id, cpu_percent, ram_percent, disk_percent, uptime_seconds, reported_at, system_name, polled_at) VALUES ($1, $2, $3, $4, $5, $6, $7, now())
         ON CONFLICT (server_id) DO UPDATE SET cpu_percent = $2, ram_percent = $3, disk_percent = $4, uptime_seconds = $5, reported_at = $6, system_name = $7, polled_at = now()`,
        [s.id, sys.up ? sys.cpu : null, sys.up ? sys.ram : null, sys.up ? sys.disk : null, sys.up ? sys.uptime : null, sys.updated, sys.name],
      );
      // Auslastung auch in den Stammdaten (Liste, Dashboard, Sortierung) – Messwert, keine Benutzeränderung: ohne Version/Audit
      if (sys.up) await db.query('UPDATE server SET ram_usage_percent = $2, disk_usage_percent = $3 WHERE id = $1 AND (ram_usage_percent IS DISTINCT FROM $2 OR disk_usage_percent IS DISTINCT FROM $3)', [s.id, sys.ram == null ? null : Math.round(sys.ram), sys.disk == null ? null : Math.round(sys.disk)]);
    }
    await record(db, 'beszel', null, matched, systems.length);
    return { matched, total: systems.length };
  } catch (e) {
    const code = e instanceof SourceFailure ? e.code : 'invalid_response';
    await record(db, 'beszel', code, 0, 0);
    return code;
  }
}

export async function pollKuma(db: Db, c: NonNullable<MonitoringConfig['uptimeKuma']>): Promise<{ matched: number; total: number } | SourceError> {
  try {
    const monitors = await fetchKuma(c);
    const instances = (await db.query('SELECT id::text, name, domain FROM instance WHERE deleted_at IS NULL')).rows as { id: string; name: string; domain: string }[];
    let matched = 0;
    for (const i of instances) {
      const dom = key(i.domain).replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      const mon = monitors.find((m) => (dom && domainOf(m) === dom) || key(m.name) === key(i.name));
      if (!mon) {
        await db.query('DELETE FROM monitoring_instance WHERE instance_id = $1', [i.id]);
        continue;
      }
      matched++;
      await db.query(
        `INSERT INTO monitoring_instance (instance_id, state, response_ms, checked_at, monitor_name, polled_at) VALUES ($1, $2, $3, now(), $4, now())
         ON CONFLICT (instance_id) DO UPDATE SET state = $2, response_ms = $3, checked_at = now(), monitor_name = $4, polled_at = now()`,
        [i.id, mon.state, mon.state === 'up' ? mon.responseMs : null, mon.name],
      );
      // Verfügbarkeit je Tag (Monatsbericht der Websites)
      if (mon.state !== 'unknown')
        await db.query(
          `INSERT INTO instance_uptime_day (instance_id, day, up, total) VALUES ($1, (now() AT TIME ZONE '${regionTimeZone()}')::date, $2, 1)
           ON CONFLICT (instance_id, day) DO UPDATE SET up = instance_uptime_day.up + $2, total = instance_uptime_day.total + 1`,
          [i.id, mon.state === 'up' ? 1 : 0],
        );
    }
    await record(db, 'uptime-kuma', null, matched, monitors.length);
    return { matched, total: monitors.length };
  } catch (e) {
    const code = e instanceof SourceFailure ? e.code : 'invalid_response';
    await record(db, 'uptime-kuma', code, 0, 0);
    return code;
  }
}

export async function pollMonitoring(db: Db, c: MonitoringConfig): Promise<void> {
  if (c.beszel) await pollBeszel(db, c.beszel);
  if (c.uptimeKuma) await pollKuma(db, c.uptimeKuma);
}

/** Jede Minute abfragen (nur wenn mindestens ein Dienst angebunden ist) */
export function startMonitoringWorker(db: Db, c: MonitoringConfig, log: (m: string) => void, everyMs = 60_000): () => void {
  if (!c.beszel && !c.uptimeKuma) return () => undefined;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await pollMonitoring(db, c);
    } catch (e) {
      log(`[überwachung] Fehler: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => clearInterval(t);
}

/** Messwerte gelten als aktuell, wenn die letzte erfolgreiche Abfrage höchstens 10 Minuten zurückliegt */
export const FRESH_SQL = "polled_at > now() - interval '10 minutes'";
