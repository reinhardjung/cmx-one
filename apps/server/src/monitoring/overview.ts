/**
 * Bereich „Monitoring“ (13.12.2026): CMX-eigene Übersicht aller eingebundenen Dienste mit Ampel je Dienst und eigener
 * Detailansicht – unabhängig von den Oberflächen der Dienste. Alles lesend, mit Zeitgrenze und kurzem Zwischenspeicher
 * (30 s); Fehler einer Quelle betreffen nur deren Kachel.
 *
 * Quellen: Uptime Kuma (/metrics), Beszel (PocketBase-API), Wazuh (Indexer, Benutzer cmx-reader, nur lesen),
 * PatchMon (Stand von services/patchmon/alarms.py in monitor_patch_host), Kopia (Sicherungsaufträge in CMX), die
 * Website-Sicherungen der Hosting-Server (site_backup),
 * CMX-Alarme (alarm_incident) und die Erreichbarkeit der übrigen Dienste (FleetDM, Frigate, …).
 */
import { listMailboxes, loadMailProvision } from '../mail/provision';
import { BACKUP_JOB_KIND_TEXT, type BackupJobKind, regionTimeZone, meetingJoinUrl } from '@cmx/contracts';
import {
  ALERT_RULES,
  ApiError,
  MONITOR_SOURCES,
  PATCHMON_SECURITY_DAYS,
  PATCHMON_STALE_HOURS,
  PATCH_TILES,
  regionNumber,
  worstMonitorHealth,
  type ExternalServiceStatus,
  type IntegrationServiceKey,
  type MonitorDetail,
  type MonitorFact,
  type MonitorHealth,
  type MonitorOverview,
  type MonitorRow,
  type MonitorSourceKey,
  type MonitorTable,
  type MonitorTile,
  type PatchTile,
} from '@cmx/contracts';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { ServerConfig } from '../config';
import { withTx, type Db } from '../db/pool';
import { backupOverview } from '../routes/backup';
import { siteBackups } from '../site-backups/watch';
import { loadVisitors } from '../websites/stats';
import { footerServices } from '../platform/footer-services';
import { fetchBeszel, fetchKuma, SourceFailure, type BeszelSystem, type KumaMonitor } from './poller';
import { allFleetHosts, fleetSyncState } from '../fleet/hosts';

type Cfg = Pick<ServerConfig, 'monitoring' | 'serviceLinks' | 'umami'> & { mailProvisionFile?: string | null };
type Built = { tile: MonitorTile; facts: MonitorFact[]; tables: MonitorTable[] };

/** Testersatz */
export const monitorHooks: { now?: () => number } = {};
const now = () => (monitorHooks.now ?? Date.now)();
const CACHE_MS = 30_000;
const cache = new Map<string, { at: number; value: Built }>();
export function resetMonitorCache(): void {
  cache.clear();
}

const LINK_KEY: Partial<Record<MonitorSourceKey, IntegrationServiceKey>> = {
  'uptime-kuma': 'uptime',
  beszel: 'servers',
  wazuh: 'security',
  patchmon: 'patch',
  fleet: 'devices',
  frigate: 'video',
  mail: 'mail',
  meet: 'meet',
  terminal: 'terminal',
  umami: 'visitors',
};
const ROUTE: Partial<Record<MonitorSourceKey, string>> = {
  'uptime-kuma': 'instances?module=server',
  beszel: 'servers?module=server',
  backup: 'backup?module=system',
  'site-backups': 'servers?module=server',
  alarms: 'tickets?module=tickets',
  frigate: 'video?module=system',
  meet: 'meetings?module=meeting',
};
const SOURCE_ERROR_TEXT: Record<string, string> = {
  denied: 'Zugang abgelehnt – Zugangsdaten prüfen',
  unreachable: 'Dienst nicht erreichbar',
  timeout: 'Zeitüberschreitung',
  http_error: 'Fehlerantwort des Dienstes',
  invalid_response: 'Unerwartete Antwort',
};
const errText = (e: unknown) => (e instanceof SourceFailure ? SOURCE_ERROR_TEXT[e.code] : null) ?? 'Abfrage fehlgeschlagen';

function base(key: MonitorSourceKey, cfg: Cfg): MonitorTile {
  const s = MONITOR_SOURCES.find((x) => x.key === key)!;
  const lk = LINK_KEY[key];
  return { key, name: s.name, label: s.label, health: 'unknown', headline: '', figure: '—', caption: '', facts: [], detail: false, route: ROUTE[key] ?? null, externalUrl: lk ? (cfg.serviceLinks[lk] ?? null) : null, checkedAt: new Date(now()).toISOString(), note: null };
}
const off = (t: MonitorTile, note: string): Built => ({ tile: { ...t, health: 'off', headline: 'Nicht eingerichtet', caption: 'Nicht eingerichtet', note }, facts: [], tables: [] });
const failed = (t: MonitorTile, e: unknown): Built => ({ tile: { ...t, health: 'critical', headline: 'Keine Verbindung', caption: 'Keine Verbindung', note: errText(e), detail: true }, facts: [], tables: [] });
const fmtPct = (v: number | null) => (v == null ? '—' : `${Math.round(v)} %`);
const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleString('de-CH', { timeZone: regionTimeZone(), day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const fmtShort = (iso: string) => new Date(iso).toLocaleString('de-CH', { timeZone: regionTimeZone(), day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
function duration(sec: number | null): string {
  if (sec == null) return '—';
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  return d ? `${d} T ${h} h` : `${h} h ${Math.floor((sec % 3600) / 60)} min`;
}
const loadHealth = (v: number | null): MonitorHealth => (v == null ? 'unknown' : v >= 90 ? 'critical' : v >= 80 ? 'warning' : 'ok');

/* ------------------------------------------------------------------------------- Uptime Kuma */
/** Startseite der App hinter einer Monitor-Adresse (z. B. https://one.blumio.ch/api/v1/health → https://one.blumio.ch/) */
function appHome(url: string): string | null {
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    return `${new URL(url).origin}/`;
  } catch {
    return null;
  }
}
async function uptime(cfg: Cfg): Promise<Built> {
  const t = base('uptime-kuma', cfg);
  const c = cfg.monitoring.uptimeKuma;
  if (!c) return off(t, 'Uptimes ist nicht angebunden (CMX_UPTIME_KUMA_URL).');
  let mons: KumaMonitor[];
  try {
    mons = await fetchKuma(c);
  } catch (e) {
    return failed(t, e);
  }
  const up = mons.filter((m) => m.state === 'up');
  const down = mons.filter((m) => m.state === 'down');
  const times = up.map((m) => m.responseMs).filter((x): x is number => x != null);
  const avg = times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null;
  const slow = up.filter((m) => (m.responseMs ?? 0) > 2000).length;
  const health: MonitorHealth = !mons.length ? 'unknown' : down.length ? 'critical' : slow || mons.length > up.length ? 'warning' : 'ok';
  const facts: MonitorFact[] = [
    { label: 'Online', value: String(up.length), health: 'ok' },
    { label: 'Ausfall', value: String(down.length), health: down.length ? 'critical' : 'ok' },
    { label: 'Ø Antwortzeit', value: avg == null ? '—' : `${avg} ms`, health: avg != null && avg > 2000 ? 'warning' : undefined },
  ];
  const order = { down: 0, unknown: 1, up: 2 } as const;
  const rows: MonitorRow[] = [...mons]
    .sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name, 'de'))
    .map((m) => ({
      health: m.state === 'down' ? 'critical' : m.state === 'unknown' ? 'warning' : (m.responseMs ?? 0) > 2000 ? 'warning' : 'ok',
      cells: { name: m.name, target: m.url || m.hostname || '—', state: m.state === 'up' ? 'Online' : m.state === 'down' ? 'Ausfall' : 'Wartend / Wartung', ms: m.responseMs },
      // Name → die überwachte App selbst (Startseite der Ziel-Adresse, 20.12.2026), ohne Web-Adresse → Monitor in Uptime Kuma;
      // Ziel → Adresse selbst (alles in neuem Tab)
      links: {
        ...(appHome(m.url) ? { name: appHome(m.url)! } : t.externalUrl ? { name: `${t.externalUrl.replace(/\/$/, '')}/dashboard${m.id != null ? `/${m.id}` : ''}` } : {}),
        ...(/^https?:\/\//i.test(m.url) ? { target: m.url } : {}),
      },
    }));
  return {
    tile: { ...t, health, headline: mons.length ? `${up.length} / ${mons.length} online` : 'Keine Monitore', figure: `${up.length} / ${mons.length}`, caption: `online · ${down.length} Ausfall`, facts, detail: true, note: mons.length ? null : 'Uptimes meldet keine Monitore.' },
    facts: [...facts, { label: 'Monitore', value: String(mons.length) }, { label: 'Langsam (> 2 s)', value: String(slow), health: slow ? 'warning' : undefined }],
    tables: [
      {
        title: 'Monitore',
        columns: [
          { key: 'name', label: 'Name' },
          { key: 'target', label: 'Ziel' },
          { key: 'state', label: 'Status' },
          { key: 'ms', label: 'Antwort (ms)', align: 'right' },
        ],
        rows,
        empty: 'Keine Monitore eingerichtet.',
      },
    ],
  };
}

/* ------------------------------------------------------------------------------- Beszel */
async function beszel(cfg: Cfg): Promise<Built> {
  const t = base('beszel', cfg);
  const c = cfg.monitoring.beszel;
  if (!c) return off(t, 'Beszel ist nicht angebunden (CMX_BESZEL_URL).');
  let sys: BeszelSystem[];
  try {
    sys = await fetchBeszel(c);
  } catch (e) {
    return failed(t, e);
  }
  const up = sys.filter((s) => s.up);
  const peak = (k: 'cpu' | 'ram' | 'disk') => up.reduce<number | null>((m, s) => (s[k] == null ? m : Math.max(m ?? 0, s[k]!)), null);
  const hot = up.filter((s) => [s.ram, s.disk].some((v) => (v ?? 0) >= 90)).length;
  const warm = up.filter((s) => [s.ram, s.disk, s.cpu].some((v) => (v ?? 0) >= 80)).length;
  const health: MonitorHealth = !sys.length ? 'unknown' : sys.length > up.length || hot ? 'critical' : warm ? 'warning' : 'ok';
  const facts: MonitorFact[] = [
    { label: 'Max. CPU', value: fmtPct(peak('cpu')), health: loadHealth(peak('cpu')) },
    { label: 'Max. RAM', value: fmtPct(peak('ram')), health: loadHealth(peak('ram')) },
    { label: 'Max. Disk', value: fmtPct(peak('disk')), health: loadHealth(peak('disk')) },
  ];
  return {
    tile: { ...t, health, headline: sys.length ? `${up.length} / ${sys.length} Server aktiv` : 'Keine Systeme', figure: `${up.length} / ${sys.length}`, caption: `Server aktiv · Disk max. ${fmtPct(peak('disk'))}`, facts, detail: true, note: sys.length ? null : 'Beszel meldet keine Systeme.' },
    facts: [{ label: 'Systeme', value: String(sys.length) }, { label: 'Offline', value: String(sys.length - up.length), health: sys.length > up.length ? 'critical' : 'ok' }, ...facts],
    tables: [
      {
        title: 'Systeme',
        columns: [
          { key: 'name', label: 'System' },
          { key: 'host', label: 'Host' },
          { key: 'state', label: 'Status' },
          { key: 'cpu', label: 'CPU', align: 'right' },
          { key: 'ram', label: 'RAM', align: 'right' },
          { key: 'disk', label: 'Disk', align: 'right' },
          { key: 'uptime', label: 'Laufzeit', align: 'right' },
        ],
        rows: [...sys]
          .sort((a, b) => Number(a.up) - Number(b.up) || Math.max(b.ram ?? 0, b.disk ?? 0) - Math.max(a.ram ?? 0, a.disk ?? 0))
          .map((s) => ({
            health: !s.up ? 'critical' : worstMonitorHealth([loadHealth(s.ram), loadHealth(s.disk), s.cpu != null && s.cpu >= 90 ? 'warning' : 'ok']),
            cells: { name: s.name, host: s.host || '—', state: s.up ? 'Aktiv' : 'Offline', cpu: fmtPct(s.cpu), ram: fmtPct(s.ram), disk: fmtPct(s.disk), uptime: duration(s.uptime) },
            // Name → Detailansicht des Systems in Beszel (neuer Tab)
            links: t.externalUrl && s.id ? { name: `${t.externalUrl.replace(/\/$/, '')}/system/${encodeURIComponent(s.id)}` } : undefined,
          })),
        empty: 'Keine Systeme in Beszel.',
      },
    ],
  };
}

/* ------------------------------------------------------------------------------- Wazuh 5 (Indexer, API) */
const MAX_BYTES = 5 * 1024 * 1024;
/** Testersatz für den Indexer und die Wazuh-API (Agentenliste) */
export const wazuhHooks: { search?: (index: string, body: unknown) => Promise<unknown>; agents?: () => Promise<unknown> } = {};
export type WazuhCfg = NonNullable<ServerConfig['monitoring']['wazuh']>;

/** Ein HTTPS-Aufruf an Indexer oder API: Zeit- und Grössengrenze, CA der Installation, feste Fehlercodes */
export function wazuhCall(c: WazuhCfg, url: URL, method: string, auth: { basic?: string; bearer?: string }, body?: string): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const opts = {
      method,
      ...(auth.basic ? { auth: auth.basic } : {}),
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}), ...(auth.bearer ? { Authorization: `Bearer ${auth.bearer}` } : {}) },
      timeout: 10_000,
      ...(url.protocol === 'https:' && c.ca ? { ca: c.ca } : {}),
    };
    const req = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url, opts, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (b: Buffer) => {
        size += b.length;
        if (size > MAX_BYTES) req.destroy(new SourceFailure('invalid_response'));
        else chunks.push(b);
      });
      res.on('end', () => {
        const st = res.statusCode ?? 0;
        if (st === 401 || st === 403) return reject(new SourceFailure('denied'));
        if (st < 200 || st >= 300) return reject(new SourceFailure('http_error'));
        resolve({ status: st, text: Buffer.concat(chunks).toString('utf8') });
      });
    });
    req.on('timeout', () => req.destroy(new SourceFailure('timeout')));
    req.on('error', (e) => reject(e instanceof SourceFailure ? e : new SourceFailure('unreachable')));
    req.end(body);
  });
}

export async function search(c: WazuhCfg, index: string, body: unknown): Promise<unknown> {
  if (wazuhHooks.search) return wazuhHooks.search(index, body);
  const r = await wazuhCall(c, new URL(`/${index}/_search?ignore_unavailable=true&allow_no_indices=true`, c.url), 'POST', { basic: `${c.user}:${c.password}` }, JSON.stringify(body));
  try {
    return JSON.parse(r.text);
  } catch {
    throw new SourceFailure('invalid_response');
  }
}

/** Agenten aus der Wazuh-API (Wazuh 5 schreibt keinen Agentenstatus mehr in den Indexer); null = API nicht angebunden */
async function wazuhAgents(c: WazuhCfg): Promise<unknown> {
  if (wazuhHooks.agents) return wazuhHooks.agents();
  if (!c.api) return null;
  const login = await wazuhCall(c, new URL('/security/user/authenticate?raw=true', c.api.url), 'POST', { basic: `${c.api.user}:${c.api.password}` });
  const token = login.text.trim();
  if (!/^[A-Za-z0-9._-]{20,4000}$/.test(token)) throw new SourceFailure('invalid_response');
  const r = await wazuhCall(c, new URL('/agents?select=id,name,status,ip,os.name,os.version,version,lastKeepAlive&limit=500', c.api.url), 'GET', { bearer: token });
  try {
    return JSON.parse(r.text);
  } catch {
    throw new SourceFailure('invalid_response');
  }
}
type Bucket = { key: string | number; doc_count: number; [k: string]: unknown };
const buckets = (r: unknown, path: string): Bucket[] => {
  const agg = (r as { aggregations?: Record<string, { buckets?: unknown }> })?.aggregations?.[path]?.buckets;
  return Array.isArray(agg) ? (agg as Bucket[]) : agg && typeof agg === 'object' ? Object.entries(agg as Record<string, Bucket>).map(([k, v]) => ({ ...v, key: k })) : [];
};
const hits = (r: unknown): Record<string, unknown>[] => {
  const h = (r as { hits?: { hits?: { _source?: Record<string, unknown> }[] } })?.hits?.hits;
  return Array.isArray(h) ? h.map((x) => x._source ?? {}) : [];
};
const pick = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined), o);
const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' ? String(v) : '');

async function incidents(db: Db, source: string | null) {
  return (
    await db.query(
      `SELECT i.source, i.summary, i.severity, i.last_event_at, i.created_at, t.number AS ticket, t.id::text AS ticket_id FROM alarm_incident i LEFT JOIN ticket t ON t.id = i.ticket_id
        WHERE i.state = 'firing' AND ($1::text IS NULL OR i.source = $1) ORDER BY CASE i.severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, i.last_event_at DESC LIMIT 200`,
      [source],
    )
  ).rows as { source: string; summary: string; severity: 'info' | 'warning' | 'critical'; last_event_at: Date; created_at: Date; ticket: string | null; ticket_id: string | null }[];
}
const SEV_TEXT = { critical: 'Kritisch', warning: 'Warnung', info: 'Info' } as const;
const SEV_HEALTH = { critical: 'critical', warning: 'warning', info: 'ok' } as const;
const incidentTable = (title: string, rows: Awaited<ReturnType<typeof incidents>>, withSource = false): MonitorTable => ({
  title,
  columns: [
    { key: 'summary', label: 'Vorfall' },
    ...(withSource ? [{ key: 'source', label: 'Quelle' }] : []),
    { key: 'severity', label: 'Schwere' },
    { key: 'since', label: 'Seit' },
    { key: 'ticket', label: 'Ticket' },
  ],
  rows: rows.map((i) => {
    // Vorfall/Ticket → Ticket in CMX, Quelle → Monitoring-Seite der Quelle (CMX-intern, gleicher Tab; 15.12.2026)
    const ticket = i.ticket_id ? `#/tickets/${i.ticket_id}?module=tickets` : null;
    const src = /^[a-z-]{2,20}$/.test(i.source) ? `#/monitoring/${i.source}?module=monitoring` : null;
    return {
      health: SEV_HEALTH[i.severity],
      cells: { summary: i.summary, source: i.source, severity: SEV_TEXT[i.severity], since: fmtDate(new Date(i.created_at).toISOString()), ticket: i.ticket ?? '—' },
      links: { ...(ticket ? { summary: ticket, ticket } : {}), ...(src ? { source: src } : {}) },
    };
  }),
  empty: 'Keine offenen Vorfälle.',
});

async function wazuh(db: Db, cfg: Cfg): Promise<Built> {
  const t = base('wazuh', cfg);
  const c = cfg.monitoring.wazuh;
  const open = await incidents(db, 'wazuh');
  const openFacts: MonitorFact = { label: 'Offene Vorfälle', value: String(open.length), health: open.some((i) => i.severity === 'critical') ? 'critical' : open.length ? 'warning' : 'ok' };
  if (!c) {
    if (!cfg.serviceLinks.security && !open.length) return off(t, 'Wazuh ist nicht angebunden (CMX_WAZUH_INDEXER_URL).');
    return {
      tile: { ...t, health: open.length ? openFacts.health! : 'unknown', headline: open.length ? `${open.length} offene Vorfälle` : 'Nur Alarme', figure: String(open.length), caption: 'offene Vorfälle', facts: [openFacts], detail: true, note: 'Indexer nicht angebunden – nur Alarme aus den Regeln W1–W6.' },
      facts: [openFacts],
      tables: [incidentTable('Offene Vorfälle aus Wazuh', open)],
    };
  }
  // Wazuh 5: Meldungen = „findings“ der Erkennungsregeln (Stufen informational, low, medium, high, critical)
  const range = { range: { '@timestamp': { gte: 'now-24h' } } };
  const FIND = 'wazuh-findings-v5-*';
  let alerts: unknown;
  let latest: unknown;
  try {
    [alerts, latest] = await Promise.all([
      search(c, FIND, {
        size: 0,
        track_total_hits: true,
        query: range,
        aggs: {
          levels: { terms: { field: 'wazuh.rule.level', size: 10 } },
          rules: { terms: { field: 'wazuh.rule.id', size: 10 }, aggs: { d: { top_hits: { size: 1, _source: ['wazuh.rule.title', 'wazuh.rule.level'] } } } },
          agents: { terms: { field: 'wazuh.agent.name', size: 50 } },
        },
      }),
      search(c, FIND, { size: 15, sort: [{ '@timestamp': 'desc' }], query: { bool: { filter: [range, { terms: { 'wazuh.rule.level': ['critical', 'high'] } }] } }, _source: ['@timestamp', 'wazuh.rule.level', 'wazuh.rule.title', 'wazuh.rule.id', 'wazuh.agent.name', 'wazuh.agent.id'] }),
    ]);
  } catch (e) {
    const b = failed(t, e);
    return { ...b, facts: [openFacts], tables: [incidentTable('Offene Vorfälle aus Wazuh', open)] };
  }
  // Schwachstellen und Agentenstatus (Wazuh-API) sind optional – fehlende Quellen ergeben leere Tabellen
  const [vulns, agentList] = await Promise.all([
    search(c, 'wazuh-states-vulnerabilities-*', { size: 0, aggs: { sev: { terms: { field: 'vulnerability.severity', size: 10 } }, agents: { terms: { field: 'wazuh.agent.name', size: 30 }, aggs: { sev: { terms: { field: 'vulnerability.severity', size: 10 } } } } } }).catch(() => null),
    wazuhAgents(c).catch(() => null),
  ]);
  const lv = Object.fromEntries(buckets(alerts, 'levels').map((b) => [String(b.key).toLowerCase(), b.doc_count])) as Record<string, number>;
  const total = Number(pick(alerts, 'hits.total.value') ?? 0);
  const crit = lv.critical ?? 0;
  const high = lv.high ?? 0;
  const vsev = Object.fromEntries(buckets(vulns, 'sev').map((b) => [String(b.key).toLowerCase(), b.doc_count])) as Record<string, number>;
  const items = pick(agentList, 'data.affected_items');
  const agentRows = (Array.isArray(items) ? (items as Record<string, unknown>[]) : []).map((a) => ({
    name: str(a.name, 150),
    id: str(a.id, 10),
    status: str(a.status, 40),
    ip: str(a.ip, 60),
    os: [str(pick(a, 'os.name'), 60), str(pick(a, 'os.version'), 40)].filter(Boolean).join(' '),
    version: str(a.version, 40),
    last: str(a.lastKeepAlive, 40),
  })).filter((a) => a.name);
  const activeAgents = agentRows.filter((a) => a.status === 'active').length;
  const disconnected = agentRows.filter((a) => a.status && a.status !== 'active' && a.status !== 'never_connected' && a.status !== 'pending').length;
  const health = worstMonitorHealth([crit || open.some((i) => i.severity === 'critical') ? 'critical' : 'ok', high || open.length || disconnected ? 'warning' : 'ok', (vsev.critical ?? 0) > 0 ? 'warning' : 'ok']);
  const facts: MonitorFact[] = [
    { label: 'Kritisch', value: String(crit), health: crit ? 'critical' : 'ok' },
    { label: 'Hoch', value: String(high), health: high ? 'warning' : 'ok' },
    agentRows.length ? { label: 'Agents aktiv', value: `${activeAgents} / ${agentRows.length}`, health: disconnected ? 'warning' : 'ok' } : openFacts,
  ];
  // Sprungziele im Wazuh-Dashboard (neuer Tab): Agent, Schwachstellen des Agents (15.12.2026). Regeln haben in Wazuh 5
  // eine UUID statt einer Nummer; dafür gibt es keinen festen Einsprung mehr.
  const wz = t.externalUrl?.replace(/\/$/, '') ?? null;
  const agentIdOf = (name: string) => agentRows.find((a) => a.name === name)?.id || '';
  const agentLink = (id: string) => (wz && /^\d{1,6}$/.test(id) ? `${wz}/app/endpoints-summary#/agents?tab=welcome&agent=${id}` : null);
  const vulnLink = (id: string) => (wz && /^\d{1,6}$/.test(id) ? `${wz}/app/vulnerability-detection#/overview/?tab=vuls&tabView=inventory&agentId=${id}` : null);
  const LEVEL: Record<string, string> = { critical: 'Kritisch', high: 'Hoch', medium: 'Mittel', low: 'Niedrig', informational: 'Info' };
  const levelHealth = (l: string): MonitorHealth => (l === 'critical' ? 'critical' : l === 'high' ? 'warning' : 'ok');
  const ruleRows: MonitorRow[] = buckets(alerts, 'rules').map((b) => {
    const src = (pick(b, 'd.hits.hits.0._source') ?? {}) as Record<string, unknown>;
    const level = str(pick(src, 'wazuh.rule.level'), 20).toLowerCase();
    return { health: levelHealth(level), cells: { description: str(pick(src, 'wazuh.rule.title'), 200) || '—', level: LEVEL[level] ?? (level || '—'), count: b.doc_count } };
  });
  const latestRows: MonitorRow[] = hits(latest).map((h) => {
    const level = str(pick(h, 'wazuh.rule.level'), 20).toLowerCase();
    const a = agentLink(str(pick(h, 'wazuh.agent.id'), 10) || agentIdOf(str(pick(h, 'wazuh.agent.name'), 120)));
    return {
      health: levelHealth(level) === 'ok' ? 'warning' : levelHealth(level),
      cells: { at: fmtDate(str(h['@timestamp'], 40) || null), agent: str(pick(h, 'wazuh.agent.name'), 120) || '—', level: LEVEL[level] ?? (level || '—'), description: str(pick(h, 'wazuh.rule.title'), 200) || '—' },
      links: a ? { agent: a } : undefined,
    };
  });
  const tables: MonitorTable[] = [
    {
      title: 'Neueste wichtige Meldungen (24 h)',
      columns: [
        { key: 'at', label: 'Zeit' },
        { key: 'agent', label: 'Agent' },
        { key: 'level', label: 'Stufe' },
        { key: 'description', label: 'Meldung' },
      ],
      rows: latestRows,
      empty: 'Keine Meldungen der Stufen hoch oder kritisch in den letzten 24 Stunden.',
    },
    // kompakt neben „Schwachstellen hoch“, damit „Häufigste Regeln“ neben „Neueste wichtige Meldungen“ steht (17.12.2026)
    { ...incidentTable('Offene Vorfälle (Alarmregeln W1–W6)', open), besideFacts: true },
    {
      title: 'Häufigste Regeln (24 h)',
      columns: [
        { key: 'description', label: 'Regel' },
        { key: 'level', label: 'Stufe' },
        { key: 'count', label: 'Anzahl', align: 'right' },
      ],
      rows: ruleRows,
      empty: 'Keine Meldungen in den letzten 24 Stunden.',
    },
    {
      title: 'Agents',
      columns: [
        { key: 'name', label: 'Agent' },
        { key: 'status', label: 'Status' },
        { key: 'ip', label: 'IP' },
        { key: 'os', label: 'System' },
        { key: 'version', label: 'Version' },
        { key: 'alerts', label: 'Meldungen 24 h', align: 'right' },
      ],
      rows: (agentRows.length ? agentRows : buckets(alerts, 'agents').map((b) => ({ name: String(b.key), id: '', status: '', ip: '', os: '', version: '', last: '' }))).map((a) => {
        const count = buckets(alerts, 'agents').find((b) => String(b.key) === a.name)?.doc_count ?? 0;
        const status = a.status === 'active' ? 'Aktiv' : a.status === 'disconnected' ? 'Getrennt' : a.status === 'never_connected' ? 'Nie verbunden' : a.status === 'pending' ? 'Wartet' : a.status || '—';
        const l = agentLink(a.id);
        return { health: a.status && a.status !== 'active' ? 'warning' : 'ok', cells: { name: a.name, status, ip: a.ip || '—', os: a.os || '—', version: a.version || '—', alerts: count }, links: l ? { name: l } : undefined };
      }),
      empty: 'Keine Agents gemeldet.',
    },
  ];
  if (vulns) {
    tables.push({
      title: 'Schwachstellen je Agent',
      columns: [
        { key: 'agent', label: 'Agent' },
        { key: 'critical', label: 'Kritisch', align: 'right' },
        { key: 'high', label: 'Hoch', align: 'right' },
        { key: 'medium', label: 'Mittel', align: 'right' },
        { key: 'low', label: 'Niedrig', align: 'right' },
      ],
      rows: buckets(vulns, 'agents').map((b) => {
        const sv = Object.fromEntries(buckets({ aggregations: { sev: (b as { sev?: unknown }).sev } }, 'sev').map((x) => [String(x.key).toLowerCase(), x.doc_count])) as Record<string, number>;
        return { health: sv.critical ? 'critical' : sv.high ? 'warning' : 'ok', cells: { agent: String(b.key), critical: sv.critical ?? 0, high: sv.high ?? 0, medium: sv.medium ?? 0, low: sv.low ?? 0 }, links: (() => { const l = vulnLink(agentIdOf(String(b.key))); return l ? { agent: l } : undefined; })() };
      }),
      empty: 'Keine Schwachstellen gemeldet.',
    });
  }
  return {
    tile: { ...t, health, headline: crit ? `${crit} kritische Meldungen (24 h)` : high ? `${high} wichtige Meldungen (24 h)` : 'Keine wichtigen Meldungen', figure: String(crit + high), caption: `wichtige Meldungen (24 h) · ${crit} kritisch`, facts, detail: true },
    facts: [
      { label: 'Meldungen 24 h', value: String(total) },
      ...facts.slice(0, 2),
      { label: 'Mittel', value: String(lv.medium ?? 0) },
      openFacts,
      ...(agentRows.length ? [facts[2]!] : []),
      ...(vulns ? [{ label: 'Schwachstellen kritisch', value: String(vsev.critical ?? 0), health: (vsev.critical ?? 0) ? ('warning' as const) : ('ok' as const) }, { label: 'Schwachstellen hoch', value: String(vsev.high ?? 0) }] : []),
    ],
    tables,
  };
}

/* ------------------------------------------------------------------------------- PatchMon */
export async function storePatchHosts(db: Db, payload: unknown): Promise<{ schema: 1; accepted: true; hosts: number }> {
  const list = (payload as { hosts?: unknown })?.hosts;
  if (!Array.isArray(list) || list.length > 500) throw new ApiError('validation', 'PatchMon-Übersicht: hosts fehlt oder hat mehr als 500 Einträge.');
  const iso = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
  const int = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1e6 ? v : null);
  const clean = list.flatMap((h) => {
    const o = h as Record<string, unknown>;
    const id = typeof o.id === 'string' ? o.id.slice(0, 80) : '';
    const name = typeof o.name === 'string' && o.name.trim() ? o.name.slice(0, 120) : id;
    return id ? [[id, name, typeof o.os === 'string' ? o.os.slice(0, 120) : '', int(o.updates), int(o.security), typeof o.reboot === 'boolean' ? o.reboot : null, iso(o.last_seen), iso(o.security_since), o.own === true] as const] : [];
  });
  await withTx(db, async (tx) => {
    await tx.query('DELETE FROM monitor_patch_host');
    for (const r of clean) await tx.query('INSERT INTO monitor_patch_host (host_id, name, os, updates, security, reboot, last_seen, security_since, own) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (host_id) DO NOTHING', [...r]);
  });
  cache.delete('patchmon');
  return { schema: 1, accepted: true, hosts: clean.length };
}

async function patchmon(db: Db, cfg: Cfg): Promise<Built> {
  const t = base('patchmon', cfg);
  const rows = (await db.query('SELECT * FROM monitor_patch_host ORDER BY name')).rows as { host_id: string; name: string; os: string; updates: number | null; security: number | null; reboot: boolean | null; last_seen: Date | null; security_since: Date | null; reported_at: Date }[];
  if (!rows.length && !cfg.serviceLinks.patch) return off(t, 'PatchMon ist nicht eingerichtet.');
  if (!rows.length) return { tile: { ...t, health: 'unknown', headline: 'Noch keine Daten', caption: 'Noch keine Daten', note: 'Der Stand kommt alle 15 Minuten von cmx-patchmon-alarms.timer.', detail: true }, facts: [], tables: [] };
  const n = now();
  const stale = (r: (typeof rows)[number]) => !!r.last_seen && n - new Date(r.last_seen).getTime() > PATCHMON_STALE_HOURS * 3600_000;
  const overdue = (r: (typeof rows)[number]) => !!r.security && !!r.security_since && n - new Date(r.security_since).getTime() > PATCHMON_SECURITY_DAYS * 86400_000;
  const reported = Math.max(...rows.map((r) => new Date(r.reported_at).getTime()));
  const old = n - reported > 2 * 3600_000;
  const sec = rows.reduce((a, r) => a + (r.security ?? 0), 0);
  const upd = rows.reduce((a, r) => a + (r.updates ?? 0), 0);
  // Zahl der Kachel und Liste dahinter prüfen mit derselben Funktion (Regel 132)
  const patch = (r: (typeof rows)[number]) => ({ updates: r.updates, security: r.security, reboot: r.reboot, overdue: overdue(r), stale: stale(r) });
  const count = (k: PatchTile) => rows.filter((r) => PATCH_TILES[k].match(patch(r))).length;
  const reboot = count('reboot');
  const health: MonitorHealth = old ? 'unknown' : rows.some(stale) ? 'critical' : rows.some(overdue) || sec ? 'warning' : 'ok';
  const facts: MonitorFact[] = [
    { label: 'Sicherheitsupdates', value: String(sec), health: rows.some(overdue) ? 'critical' : sec ? 'warning' : 'ok', tile: 'security' },
    { label: 'Updates gesamt', value: String(upd), tile: 'updates' },
    { label: 'Neustart nötig', value: String(reboot), health: reboot ? 'warning' : 'ok', tile: 'reboot' },
  ];
  return {
    tile: { ...t, health, headline: `${rows.length - rows.filter(stale).length} / ${rows.length} Hosts melden sich`, figure: String(sec), caption: `Sicherheitsupdates offen · ${rows.length} Hosts`, facts, detail: true, checkedAt: new Date(reported).toISOString(), note: old ? `Letzter Stand vom ${fmtDate(new Date(reported).toISOString())} – Abfrage prüfen.` : null },
    facts: [{ label: 'Hosts', value: String(count('hosts')), tile: 'hosts' }, ...facts, { label: `Überfällig (> ${PATCHMON_SECURITY_DAYS} Tage)`, value: String(count('overdue')), health: rows.some(overdue) ? 'critical' : 'ok', tile: 'overdue' }, { label: `Stumm (> ${PATCHMON_STALE_HOURS} h)`, value: String(count('stale')), health: rows.some(stale) ? 'critical' : 'ok', tile: 'stale' }],
    tables: [
      {
        title: 'Hosts',
        columns: [
          { key: 'name', label: 'Host' },
          { key: 'os', label: 'System' },
          { key: 'updates', label: 'Updates', align: 'right' },
          { key: 'security', label: 'Sicherheit', align: 'right' },
          { key: 'since', label: 'Offen seit' },
          { key: 'reboot', label: 'Neustart' },
          { key: 'seen', label: 'Letzte Meldung' },
        ],
        rows: [...rows]
          .sort((a, b) => Number(stale(b)) - Number(stale(a)) || Number(overdue(b)) - Number(overdue(a)) || (b.security ?? 0) - (a.security ?? 0))
          .map((r) => ({
            health: stale(r) || overdue(r) ? 'critical' : r.security || r.reboot ? 'warning' : 'ok',
            // Server und Knöpfe ergänzt monitoring/patch-hosts.ts (nicht zwischengespeichert)
            patch: { ...patch(r), server: null, reason: null, run: null },
            // Host → Detailansicht in PatchMon (neuer Tab)
            links: t.externalUrl && /^[A-Za-z0-9-]{1,64}$/.test(r.host_id) ? { name: `${t.externalUrl.replace(/\/$/, '')}/hosts/${r.host_id}` } : undefined,
            cells: { name: r.name, os: r.os || '—', updates: r.updates, security: r.security, since: r.security ? fmtDate(r.security_since ? new Date(r.security_since).toISOString() : null) : '—', reboot: r.reboot == null ? '—' : r.reboot ? 'Ja' : 'Nein', seen: fmtDate(r.last_seen ? new Date(r.last_seen).toISOString() : null) },
          })),
        empty: 'Keine Hosts.',
      },
    ],
  };
}

/* ------------------------------------------------------------------------------- Backup (Kopia) */
async function backup(db: Db, cfg: Cfg): Promise<Built> {
  const t = base('backup', cfg);
  const o = await backupOverview(db);
  if (!o.configured) return off(t, 'Kein Sicherungsspeicher verbunden (Backup → Einstellungen).');
  const age = o.lastRunAt ? (now() - Date.parse(o.lastRunAt)) / 3600_000 : null;
  const jobs = o.jobs ?? [];
  const lastJob = jobs.find((j) => j.kind === 'backup' && (j.state === 'succeeded' || j.state === 'failed'));
  const workerAge = o.workerSeenAt ? (now() - Date.parse(o.workerSeenAt)) / 60_000 : null;
  const health: MonitorHealth = lastJob?.state === 'failed' || age == null || age > 50 ? 'critical' : age > 26 || workerAge == null || workerAge > 15 ? 'warning' : 'ok';
  const sizeOf = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);
  const facts: MonitorFact[] = [
    { label: 'Letzte Sicherung', value: o.lastRunAt ? fmtShort(o.lastRunAt) : 'nie', health: age == null || age > 50 ? 'critical' : age > 26 ? 'warning' : 'ok' },
    { label: 'Zeitplan', value: (o.schedule ?? '—').replace(/^täglich (\S+) Uhr$/, 'täglich $1'), health: o.schedule === 'aus' ? 'warning' : undefined },
    { label: 'Snapshots', value: String(o.snapshots.length) },
  ];
  return {
    tile: { ...t, health, headline: lastJob?.state === 'failed' ? 'Letzte Sicherung fehlgeschlagen' : age == null ? 'Noch keine Sicherung' : age < 1 ? 'Gesichert vor < 1 h' : `Gesichert vor ${Math.round(age)} h`, figure: age == null ? '—' : age < 1 ? '< 1 h' : `${Math.round(age)} h`, caption: lastJob?.state === 'failed' ? 'letzte Sicherung fehlgeschlagen' : 'seit der letzten Sicherung', facts, detail: true },
    facts: [...facts, { label: 'Speicher', value: o.repository || '—' }, { label: 'Sicherungsdienst', value: workerAge == null ? 'meldet sich nicht' : workerAge > 15 ? `seit ${Math.round(workerAge)} min still` : 'aktiv', health: workerAge == null || workerAge > 15 ? 'warning' : 'ok' }],
    tables: [
      {
        title: 'Letzte Aufträge',
        columns: [
          { key: 'at', label: 'Zeit' },
          { key: 'kind', label: 'Art' },
          { key: 'state', label: 'Status' },
          { key: 'info', label: 'Hinweis' },
        ],
        rows: jobs.slice(0, 15).map((j) => ({
          health: j.state === 'failed' ? 'critical' : j.state === 'succeeded' ? 'ok' : 'warning',
          cells: { at: fmtDate(j.finishedAt ?? j.startedAt ?? j.createdAt), kind: j.kind === 'backup' ? (j.scheduled ? 'Sicherung (Zeitplan)' : 'Sicherung') : (BACKUP_JOB_KIND_TEXT[j.kind as BackupJobKind] ?? j.kind), state: { queued: 'Geplant', running: 'Läuft', succeeded: 'Erfolgreich', failed: 'Fehlgeschlagen' }[j.state as string] ?? j.state, info: j.error || j.message || '' },
        })),
        empty: 'Noch keine Aufträge.',
      },
      {
        title: 'Snapshots',
        columns: [
          { key: 'at', label: 'Zeit' },
          { key: 'source', label: 'Quelle' },
          { key: 'size', label: 'Grösse', align: 'right' },
          { key: 'files', label: 'Dateien', align: 'right' },
        ],
        rows: o.snapshots.slice(0, 30).map((s) => ({ cells: { at: fmtDate(s.at), source: s.source, size: sizeOf(s.sizeBytes), files: s.files ?? null } })),
        empty: 'Keine Snapshots.',
      },
    ],
  };
}

/* ------------------------------------------------------------------------------- Website-Sicherungen (Hosting-Server) */
async function siteBackupSource(db: Db, cfg: Cfg): Promise<Built> {
  const t = base('site-backups', cfg);
  const hosting = Number((await db.query("SELECT count(*)::int AS n FROM server_hosting h JOIN server s ON s.id = h.server_id AND s.deleted_at IS NULL WHERE h.state = 'ready'")).rows[0]?.n ?? 0);
  if (!hosting) return off(t, 'Kein bereiter Hosting-Server (Server → Hosting).');
  const sites = await siteBackups(db);
  const checks = (
    await db.query(
      `SELECT s.id, s.name, c.checked_at, c.error, c.cron FROM server_hosting h JOIN server s ON s.id = h.server_id AND s.deleted_at IS NULL
       LEFT JOIN site_backup_check c ON c.server_id = s.id WHERE h.state = 'ready' ORDER BY s.name`,
    )
  ).rows as { id: string; name: string; checked_at: string | null; error: string | null; cron: boolean | null }[];
  const failedChecks = checks.filter((c) => c.error || !c.checked_at || c.cron === false);
  const bad = sites.filter((x) => x.health !== 'ok');
  const oldest = sites.reduce<string | null>((a, x) => (x.latestAt && (!a || x.latestAt < a) ? x.latestAt : a), null);
  const health: MonitorHealth = !sites.length && !checks.some((c) => c.checked_at) ? 'unknown' : worstMonitorHealth([...sites.map((x) => x.health as MonitorHealth), failedChecks.length ? 'warning' : 'ok']);
  const sizeOf = (b: number | null) => (b == null ? '—' : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
  const facts: MonitorFact[] = [
    { label: 'Websites', value: String(sites.length) },
    { label: 'Nicht aktuell', value: String(bad.length), health: bad.some((x) => x.health === 'critical') ? 'critical' : bad.length ? 'warning' : 'ok' },
    { label: 'Älteste Sicherung', value: oldest ? fmtShort(oldest) : '—' },
  ];
  return {
    tile: {
      ...t,
      health,
      headline: bad.length ? `${bad.length} von ${sites.length} nicht aktuell` : sites.length ? 'Alle Websites gesichert' : 'Noch keine Websites',
      figure: sites.length ? `${sites.length - bad.length} / ${sites.length}` : '—',
      caption: failedChecks.length ? `aktuell gesichert · ${failedChecks.length} Server ohne Stand` : 'aktuell gesichert',
      facts,
      detail: true,
    },
    facts: [...facts, { label: 'Hosting-Server', value: String(checks.length), health: failedChecks.length ? 'warning' : undefined }],
    tables: [
      {
        title: 'Websites',
        columns: [
          { key: 'domain', label: 'Website' },
          { key: 'server', label: 'Server' },
          { key: 'state', label: 'Stand' },
          { key: 'latest', label: 'Jüngste Sicherung' },
          { key: 'count', label: 'Aufbewahrt', align: 'right' },
          { key: 'size', label: 'Grösse', align: 'right' },
        ],
        rows: sites.map((x) => ({ health: x.health, cells: { domain: x.domain, server: x.serverName, state: x.text, latest: fmtDate(x.latestAt), count: x.count, size: sizeOf(x.bytes) } })),
        empty: 'Noch kein Stand von den Hosting-Servern (Abfrage stündlich).',
      },
      {
        title: 'Hosting-Server',
        columns: [
          { key: 'name', label: 'Server' },
          { key: 'checked', label: 'Abgefragt' },
          { key: 'cron', label: 'Täglicher Lauf' },
          { key: 'info', label: 'Hinweis' },
        ],
        rows: checks.map((c) => ({
          health: c.error || c.cron === false ? 'warning' : c.checked_at ? 'ok' : 'unknown',
          cells: { name: c.name, checked: fmtDate(c.checked_at), cron: c.cron == null ? '—' : c.cron ? 'eingerichtet' : 'fehlt', info: c.error ?? '' },
        })),
        empty: 'Keine Hosting-Server.',
      },
    ],
  };
}

/* ------------------------------------------------------------------------------- CMX-Alarme */
async function alarms(db: Db, cfg: Cfg): Promise<Built> {
  const t = base('alarms', cfg);
  const open = await incidents(db, null);
  const recent = (await db.query("SELECT count(*)::int AS n FROM alarm_incident WHERE created_at > now() - interval '7 days'")).rows[0]?.n ?? 0;
  const crit = open.filter((i) => i.severity === 'critical').length;
  const warn = open.filter((i) => i.severity === 'warning').length;
  const health: MonitorHealth = crit ? 'critical' : warn ? 'warning' : 'ok';
  const facts: MonitorFact[] = [
    { label: 'Kritisch', value: String(crit), health: crit ? 'critical' : 'ok' },
    { label: 'Warnung', value: String(warn), health: warn ? 'warning' : 'ok' },
    { label: 'Neu (7 Tage)', value: String(recent) },
  ];
  const bySource = new Map<string, number>();
  for (const i of open) bySource.set(i.source, (bySource.get(i.source) ?? 0) + 1);
  return {
    tile: { ...t, health, headline: open.length ? `${open.length} offene Vorfälle` : 'Keine offenen Vorfälle', figure: String(open.length), caption: `offene Vorfälle · ${crit} kritisch`, facts, detail: true },
    facts: [...facts, { label: 'Regeln im Katalog', value: String(ALERT_RULES.length) }],
    tables: [
      incidentTable('Offene Vorfälle', open, true),
      {
        title: 'Offen je Quelle',
        columns: [
          { key: 'source', label: 'Quelle' },
          { key: 'count', label: 'Offen', align: 'right' },
        ],
        rows: [...bySource].map(([source, count]) => ({ cells: { source, count }, links: /^[a-z-]{2,20}$/.test(source) ? { source: `#/monitoring/${source}?module=monitoring` } : undefined })),
        empty: 'Alles ruhig.',
      },
    ],
  };
}

/* ------------------------------------------------------------------------------- übrige Dienste: Erreichbarkeit */
async function reach(key: MonitorSourceKey, cfg: Cfg, status: ExternalServiceStatus[]): Promise<Built> {
  const t = base(key, cfg);
  const s = status.find((x) => x.key === LINK_KEY[key]);
  if (!s) return off(t, `${t.name} ist in dieser Installation nicht eingerichtet.`);
  const ok = s.state === 'connected';
  return {
    tile: { ...t, health: ok ? 'ok' : 'critical', headline: ok ? 'Erreichbar' : 'Nicht erreichbar', caption: ok ? 'Erreichbar' : 'Nicht erreichbar', facts: s.url ? [{ label: 'Adresse', value: new URL(s.url).host }] : [], detail: false },
    facts: [],
    tables: [],
  };
}

/* ------------------------------------------------------------------------------- Umami: Besucher der Websites */
/** Kachel mit den Besuchern von heute (Regel 153); Zeitraum, Diagramme und Liste lädt die Seite selbst */
export async function umamiTile(db: Db, cfg: Cfg, status: ExternalServiceStatus[]): Promise<Built> {
  const r = await reach('umami', cfg, status);
  if (!cfg.umami || r.tile.health === 'off') return off(r.tile, 'Umami ist in dieser Installation nicht eingerichtet.');
  const v = await loadVisitors(db, cfg, { all: true }, 'today');
  if (v.error) return { ...r, tile: { ...r.tile, health: 'critical', headline: v.error, caption: 'Keine Verbindung', note: v.error, detail: true } };
  const n = v.sites.length;
  const figure = regionNumber(v.visitors);
  const caption = `heute · ${n} ${n === 1 ? 'Website' : 'Websites'}`;
  return { ...r, tile: { ...r.tile, health: 'ok', headline: `${figure} Besucher heute`, figure, caption: n ? caption : 'Noch keine Website', facts: [{ label: 'Websites', value: String(n) }], detail: true } };
}

/* ------------------------------------------------------------------------------- FleetDM: Geräte pro Kunde */
/**
 * Geräte aus dem Abgleich (fleet/hosts.ts, alle 15 Minuten) mit Kunde über Seriennummer oder Zuweisung; Liste
 * „Nicht zugeordnet“ mit Auswahl des Kontakts (Reiny 20.12.2026). Ohne API-Token nur Erreichbarkeit wie bisher.
 */
async function fleet(db: Db, cfg: Cfg, status: ExternalServiceStatus[]): Promise<Built> {
  const r = await reach('fleet', cfg, status);
  if (!cfg.monitoring.fleet) return r;
  const [state, hosts] = await Promise.all([fleetSyncState(db), allFleetHosts(db, r.tile.externalUrl)]);
  if (state.error && !hosts.length) return failed(base('fleet', cfg), new SourceFailure(state.error));
  const online = hosts.filter((h) => h.status === 'online').length;
  const open = hosts.filter((h) => !h.contactId);
  const syncNote = state.error ? `Letzter Abgleich fehlgeschlagen: ${errText(new SourceFailure(state.error))}` : state.syncedAt ? null : 'Erster Abgleich läuft';
  return {
    tile: {
      ...r.tile,
      health: state.error ? 'warning' : r.tile.health === 'off' ? 'ok' : r.tile.health,
      headline: `${online} / ${hosts.length} online`,
      figure: `${online} / ${hosts.length}`,
      caption: `online · ${open.length} nicht zugeordnet`,
      facts: [
        { label: 'Geräte', value: String(hosts.length) },
        { label: 'Nicht zugeordnet', value: String(open.length) },
      ],
      detail: true,
      note: syncNote,
    },
    facts: [
      { label: 'Geräte', value: String(hosts.length) },
      { label: 'Online', value: String(online) },
      { label: 'Offline', value: String(hosts.length - online) },
      { label: 'Nicht zugeordnet', value: String(open.length) },
      { label: 'Abgleich', value: state.syncedAt ? fmtShort(state.syncedAt) : '—', health: state.error ? 'warning' : undefined },
    ],
    tables: [
      {
        title: 'Nicht zugeordnet',
        columns: [
          { key: 'name', label: 'Gerät' },
          { key: 'os', label: 'System' },
          { key: 'serial', label: 'Seriennummer' },
          { key: 'seen', label: 'Zuletzt gesehen' },
        ],
        rows: open.map((h) => ({
          health: h.status === 'online' ? ('ok' as const) : undefined,
          cells: { name: h.name, os: h.os || h.platform || '—', serial: h.serial || '—', seen: h.status === 'online' ? 'Online' : fmtDate(h.seenAt) },
          // Gerät → Seite in FleetDM (neuer Tab)
          links: h.url ? { name: h.url } : undefined,
          assign: { kind: 'fleet-host' as const, id: h.id },
        })),
        empty: 'Alle Geräte sind einem Kunden zugeordnet.',
      },
    ],
  };
}

/* ------------------------------------------------------------------------------- Stalwart: Postfächer */
/** Erreichbarkeit plus Liste der Postfächer aus Stalwart, mit zugeordnetem CMX-Benutzer (15.12.2026) */
async function mail(db: Db, cfg: Cfg, status: ExternalServiceStatus[]): Promise<Built> {
  const r = await reach('mail', cfg, status);
  const prov = await loadMailProvision(cfg.mailProvisionFile ?? undefined);
  if (!prov || r.tile.health === 'off') return r;
  const boxes = await listMailboxes(prov);
  const users = new Map(
    ((await db.query('SELECT display_name, lower(mail_address) AS a FROM app_user WHERE mail_address IS NOT NULL')).rows as { display_name: string; a: string }[]).map((u) => [u.a, u.display_name]),
  );
  const admin = r.tile.externalUrl?.replace(/\/$/, '') ?? null;
  return {
    tile: { ...r.tile, detail: true, facts: [...r.tile.facts, { label: 'Postfächer', value: String(boxes.length) }] },
    facts: [{ label: 'Postfächer', value: String(boxes.length) }, { label: 'Mit CMX-Benutzer', value: String(boxes.filter((b) => users.has(b.address)).length) }],
    tables: [
      {
        title: 'Postfächer',
        columns: [
          { key: 'address', label: 'Adresse' },
          { key: 'user', label: 'CMX-Benutzer' },
          { key: 'description', label: 'Beschreibung' },
          { key: 'aliases', label: 'Weitere Adressen' },
        ],
        rows: boxes.map((b) => ({
          health: 'ok' as const,
          cells: { address: b.address, user: users.get(b.address) ?? '—', description: b.description || '—', aliases: b.aliases.join(', ') || '—' },
          // Adresse → Verwaltung von Stalwart (neuer Tab)
          links: admin ? { address: admin } : undefined,
        })),
        empty: 'Noch keine Postfächer.',
      },
    ],
  };
}

/* ------------------------------------------------------------------------------- MiroTalk: Meetings */
/** Erreichbarkeit plus laufende, geplante und kürzlich beendete Meetings aus CMX (15.12.2026) */
async function meet(db: Db, cfg: Cfg, status: ExternalServiceStatus[]): Promise<Built> {
  const r = await reach('meet', cfg, status);
  if (r.tile.health === 'off') return r;
  const rows = (
    await db.query(
      `SELECT m.title, m.room, m.state, m.planned_at, m.started_at, m.ended_at, m.duration_minutes, u.display_name
         FROM video_meeting m JOIN app_user u ON u.id = m.owner_user_id
        WHERE m.deleted_at IS NULL AND (m.state = 'running' OR (m.state = 'planned' AND (m.planned_at IS NULL OR m.planned_at > now() - interval '1 day'))
           OR (m.state = 'ended' AND m.ended_at > now() - interval '7 days'))
        ORDER BY CASE m.state WHEN 'running' THEN 0 WHEN 'planned' THEN 1 ELSE 2 END, coalesce(m.started_at, m.planned_at, m.created_at) DESC
        LIMIT 50`,
    )
  ).rows as { title: string; room: string; state: string; planned_at: Date | null; started_at: Date | null; ended_at: Date | null; duration_minutes: number | null; display_name: string }[];
  const running = rows.filter((m) => m.state === 'running').length;
  const planned = rows.filter((m) => m.state === 'planned').length;
  const room = r.tile.externalUrl?.replace(/\/$/, '') ?? null;
  const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
  return {
    tile: { ...r.tile, detail: true, headline: running ? `${running} Meeting${running === 1 ? '' : 's'} läuft` : r.tile.headline },
    facts: [
      { label: 'Läuft gerade', value: String(running), health: running ? 'ok' : undefined },
      { label: 'Geplant', value: String(planned) },
      { label: 'Beendet (7 Tage)', value: String(rows.length - running - planned) },
    ],
    tables: [
      {
        title: 'Meetings',
        columns: [
          { key: 'title', label: 'Meeting' },
          { key: 'owner', label: 'Organisiert von' },
          { key: 'state', label: 'Status' },
          { key: 'at', label: 'Zeit' },
          { key: 'duration', label: 'Dauer', align: 'right' },
        ],
        rows: rows.map((m) => ({
          health: m.state === 'running' ? ('ok' as const) : undefined,
          cells: {
            title: m.title,
            owner: m.display_name,
            state: m.state === 'running' ? 'Läuft' : m.state === 'planned' ? 'Geplant' : 'Beendet',
            at: fmtDate(iso(m.started_at ?? m.planned_at)),
            duration: m.duration_minutes != null ? `${m.duration_minutes} min` : '—',
          },
          // laufendes Meeting: Raum in MiroTalk (neuer Tab)
          links: room && m.state === 'running' && meetingJoinUrl(room, m.room) ? { title: meetingJoinUrl(room, m.room) } : undefined,
        })),
        empty: 'Keine Meetings in den letzten 7 Tagen.',
      },
    ],
  };
}

/* ------------------------------------------------------------------------------- Termix: verbundene Server */
/** Erreichbarkeit plus alle in Termix eingetragenen Server; Name öffnet das SSH-Terminal, ▶ fragt nach der Art (15.12.2026) */
async function terminal(db: Db, cfg: Cfg, status: ExternalServiceStatus[]): Promise<Built> {
  const r = await reach('terminal', cfg, status);
  if (r.tile.health === 'off') return r;
  const rows = (
    await db.query(
      `SELECT s.name, l.host_id, l.address, l.port, l.username, l.synced_at AS updated_at FROM server_termix_link l JOIN server s ON s.id = l.server_id
        WHERE s.deleted_at IS NULL ORDER BY lower(s.name)`,
    )
  ).rows as { name: string; host_id: number; address: string; port: number; username: string; updated_at: Date | null }[];
  const base = r.tile.externalUrl?.replace(/\/$/, '') ?? null;
  const open = (view: string, hostId: number) => `${base}/?view=${view}&hostId=${hostId}#cmx-server`;
  return {
    tile: { ...r.tile, detail: true, facts: [...r.tile.facts, { label: 'Server', value: String(rows.length) }] },
    facts: [{ label: 'Verbundene Server', value: String(rows.length) }],
    tables: [
      {
        title: 'Verbundene Server',
        columns: [
          { key: 'name', label: 'Server' },
          { key: 'address', label: 'Adresse' },
          { key: 'user', label: 'Benutzer' },
          { key: 'synced', label: 'Abgeglichen' },
        ],
        rows: rows.map((s) => ({
          health: 'ok' as const,
          cells: { name: s.name, address: `${s.address}:${s.port}`, user: s.username || '—', synced: fmtDate(s.updated_at ? new Date(s.updated_at).toISOString() : null) },
          links: base ? { name: open('terminal', s.host_id) } : undefined,
          launch: base
            ? [
                { label: 'Terminal (SSH)', hint: 'Befehlszeile auf dem Server', url: open('terminal', s.host_id) },
                { label: 'Dateien (SFTP)', hint: 'Dateien auf dem Server durchsuchen, hoch- und herunterladen', url: open('file_manager', s.host_id) },
                { label: 'Serverstatus', hint: 'CPU, Arbeitsspeicher, Festplatte und Prozesse', url: open('server_stats', s.host_id) },
              ]
            : undefined,
        })),
        empty: 'Noch keine Server mit Termix verbunden (Server mit SSH-Benutzer werden automatisch eingetragen).',
      },
    ],
  };
}

/* ------------------------------------------------------------------------------- Zusammenstellung */
async function build(key: MonitorSourceKey, db: Db, cfg: Cfg, status: () => Promise<ExternalServiceStatus[]>): Promise<Built> {
  const hit = cache.get(key);
  if (hit && now() - hit.at < CACHE_MS) return hit.value;
  let value: Built;
  try {
    switch (key) {
      case 'uptime-kuma':
        value = await uptime(cfg);
        break;
      case 'beszel':
        value = await beszel(cfg);
        break;
      case 'wazuh':
        value = await wazuh(db, cfg);
        break;
      case 'patchmon':
        value = await patchmon(db, cfg);
        break;
      case 'backup':
        value = await backup(db, cfg);
        break;
      case 'site-backups':
        value = await siteBackupSource(db, cfg);
        break;
      case 'alarms':
        value = await alarms(db, cfg);
        break;
      case 'mail':
        value = await mail(db, cfg, await status());
        break;
      case 'meet':
        value = await meet(db, cfg, await status());
        break;
      case 'terminal':
        value = await terminal(db, cfg, await status());
        break;
      case 'umami':
        value = await umamiTile(db, cfg, await status());
        break;
      case 'fleet':
        value = await fleet(db, cfg, await status());
        break;
      default:
        value = await reach(key, cfg, await status());
    }
  } catch (e) {
    value = failed(base(key, cfg), e);
  }
  cache.set(key, { at: now(), value });
  return value;
}

export async function monitorOverview(db: Db, cfg: Cfg): Promise<MonitorOverview> {
  let st: Promise<ExternalServiceStatus[]> | null = null;
  const status = () => (st ??= footerServices(cfg));
  const all = await Promise.all(MONITOR_SOURCES.map((s) => build(s.key, db, cfg, status)));
  const tiles = all.map((b) => b.tile);
  return { health: worstMonitorHealth(tiles.map((t) => t.health)), tiles, checkedAt: new Date(now()).toISOString(), simulated: false };
}

export async function monitorDetail(db: Db, cfg: Cfg, key: MonitorSourceKey): Promise<MonitorDetail> {
  let st: Promise<ExternalServiceStatus[]> | null = null;
  const b = await build(key, db, cfg, () => (st ??= footerServices(cfg)));
  return { tile: b.tile, facts: b.facts, tables: b.tables };
}
