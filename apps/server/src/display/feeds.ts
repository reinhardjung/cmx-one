/**
 * Daten der Bildschirme unter Display (Entscheide 20.12.2026). Nur lesend, ohne Personendaten ausser dem,
 * was die Vorlage zeigen soll (Ticket-Betreff, Projektname). Die KPI-Feeds übernehmen die CMX-eigene Auswertung des
 * Bereichs Monitoring (gleiche Ampeln und Zahlen wie in CMX), Tickets und Geschäft zählen direkt in der Datenbank.
 */
import {
  regionNumber,
  regionTimeZone,
  DISPLAY_FEEDS,
  DISPLAY_FEED_LIMITS,
  worstMonitorHealth,
  type DisplayFeed,
  type DisplayFeedKey,
  type DisplayFeedTable,
  type DisplayFeedTile,
  type DisplayHealth,
  type MonitorDetail,
  type MonitorSourceKey,
} from '@cmx/contracts';
import type { ServerConfig } from '../config';
import type { Db } from '../db/pool';
import { monitorDetail, monitorOverview } from '../monitoring/overview';

type Cfg = Pick<ServerConfig, 'monitoring' | 'serviceLinks'> & { mailProvisionFile?: string | null };

const L = DISPLAY_FEED_LIMITS;
const txt = (v: unknown) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim().slice(0, L.text));
const NO_TABLE: DisplayFeedTable = { title: '', columns: [], rows: [], empty: '' };
const tz = () => regionTimeZone();
const fmtDay = (d: Date | string | null) => (d ? new Date(d).toLocaleDateString('de-CH', { timeZone: tz(), day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
const num = (v: number) => regionNumber(v);

export async function companyName(db: Db): Promise<string> {
  const r = (await db.query("SELECT display_name FROM contact WHERE is_own_company AND deleted_at IS NULL LIMIT 1")).rows[0];
  return txt(r?.display_name);
}

function tile(label: string, figure: string, caption: string, health: DisplayHealth): DisplayFeedTile {
  return { label: txt(label), figure: txt(figure), caption: txt(caption), health };
}

/** Spalten mit dem eigentlichen Inhalt; ohne solche zählt die erste Spalte */
const MAIN_COLUMNS = ['description', 'title', 'subject'];

/** Monitoring-Detail → Kacheln (Hauptkachel + Kennwerte) und die erste Tabelle mit Zeilen */
function fromMonitor(d: MonitorDetail): Pick<DisplayFeed, 'subtitle' | 'health' | 'tiles' | 'table'> {
  const t = d.tile;
  const tiles: DisplayFeedTile[] = [{ ...tile(t.label, t.figure, t.caption || t.headline, t.health), main: true }, ...d.facts.map((f) => tile(f.label, f.value, '', f.health ?? 'unknown'))];
  const src = d.tables.find((x) => x.rows.length && !x.besideFacts) ?? d.tables.find((x) => x.rows.length) ?? d.tables[0];
  const table: DisplayFeedTable = src
    ? {
        title: txt(src.title),
        columns: src.columns.slice(0, L.columns).map((c) => txt(c.label)),
        rows: src.rows.slice(0, L.rows).map((r) => ({ cells: src.columns.slice(0, L.columns).map((c) => txt(r.cells[c.key])), health: r.health ?? 'unknown' })),
        empty: txt(src.empty),
        main: Math.max(0, src.columns.slice(0, L.columns).findIndex((c) => MAIN_COLUMNS.includes(c.key))),
      }
    : NO_TABLE;
  return { subtitle: txt(t.note ? `${t.name} · ${t.note}` : t.name), health: t.health, tiles: tiles.slice(0, L.tiles), table };
}

async function itLage(db: Db, cfg: Cfg): Promise<Pick<DisplayFeed, 'subtitle' | 'health' | 'tiles' | 'table'>> {
  const o = await monitorOverview(db, cfg);
  const used = o.tiles.filter((t) => t.health !== 'off' && ['uptime-kuma', 'beszel', 'wazuh', 'patchmon', 'backup', 'alarms', 'fleet'].includes(t.key));
  const tickets = await ticketCounts(db);
  const tiles = [
    ...used.map((t) => tile(t.label, t.figure, t.caption || t.headline, t.health)),
    tile('Tickets', num(tickets.open), tickets.overdue ? `offen · ${num(tickets.overdue)} über der Frist` : 'offen', tickets.overdue ? 'warning' : 'ok'),
  ];
  return { subtitle: 'CMX One · Monitoring', health: worstMonitorHealth(tiles.map((t) => t.health)), tiles: tiles.slice(0, L.tiles), table: NO_TABLE };
}

/** Ticketgruppen (System, Mitarbeiter, Support …): leer = alle */
async function ticketCounts(db: Db, groups: string[] = []) {
  const r = (
    await db.query(
      `SELECT count(*) FILTER (WHERE status <> 'closed') AS open,
              count(*) FILTER (WHERE status = 'open') AS new,
              count(*) FILTER (WHERE status = 'in_progress') AS progress,
              count(*) FILTER (WHERE status = 'waiting') AS waiting,
              count(*) FILTER (WHERE status <> 'closed' AND due_date < (now() AT TIME ZONE $1)::date) AS overdue,
              count(*) FILTER (WHERE status = 'closed' AND updated_at >= date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1) AS closed_today
         FROM ticket WHERE deleted_at IS NULL AND NOT archived AND (cardinality($2::uuid[]) = 0 OR group_id = ANY($2::uuid[]))`,
      [tz(), groups],
    )
  ).rows[0];
  const n = (k: string) => Number(r?.[k] ?? 0);
  return { open: n('open'), new: n('new'), progress: n('progress'), waiting: n('waiting'), overdue: n('overdue'), closedToday: n('closed_today') };
}

const PRIO: Record<string, string> = { urgent: 'Dringend', high: 'Hoch', normal: 'Normal', low: 'Niedrig' };
const STATUS: Record<string, string> = { open: 'Neu', in_progress: 'In Arbeit', waiting: 'Wartet' };
async function tickets(db: Db, groups: string[]): Promise<Pick<DisplayFeed, 'subtitle' | 'health' | 'tiles' | 'table'>> {
  const c = await ticketCounts(db, groups);
  const names = groups.length
    ? (await db.query("SELECT label FROM lookup_value WHERE type = 'ticket.group' AND id = ANY($1::uuid[]) ORDER BY sort_order, label", [groups])).rows.map((g) => g.label as string)
    : [];
  const rows = (
    await db.query(
      `SELECT number, subject, status, priority, due_date, due_date < (now() AT TIME ZONE $1)::date AS late
         FROM ticket WHERE deleted_at IS NULL AND NOT archived AND status <> 'closed'
          AND (cardinality($3::uuid[]) = 0 OR group_id = ANY($3::uuid[]))
        ORDER BY (due_date < (now() AT TIME ZONE $1)::date) DESC NULLS LAST,
                 CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, created_at
        LIMIT $2`,
      [tz(), L.rows, groups],
    )
  ).rows;
  const health: DisplayHealth = c.overdue ? 'critical' : c.new ? 'warning' : 'ok';
  return {
    subtitle: names.length ? `${names.join(', ')} · offen` : 'Alle Gruppen · offen',
    health,
    tiles: [
      tile('Neu', num(c.new), '', c.new ? 'warning' : 'ok'),
      tile('In Arbeit', num(c.progress), '', 'ok'),
      tile('Wartet', num(c.waiting), '', 'ok'),
      tile('Über der Frist', num(c.overdue), '', c.overdue ? 'critical' : 'ok'),
      tile('Heute erledigt', num(c.closedToday), '', 'ok'),
    ],
    table: {
      title: 'Offene Tickets',
      columns: ['Nummer', 'Betreff', 'Status', 'Priorität', 'Fällig'],
      rows: rows.map((t) => ({
        cells: [txt(t.number), txt(t.subject), STATUS[t.status] ?? '', PRIO[t.priority] ?? '', fmtDay(t.due_date)],
        health: t.late ? 'critical' : t.priority === 'urgent' || t.priority === 'high' ? 'warning' : 'ok',
      })),
      empty: 'Keine offenen Tickets',
      main: 1,
    },
  };
}

async function geschaeft(db: Db): Promise<Pick<DisplayFeed, 'subtitle' | 'health' | 'tiles' | 'table'>> {
  const t = await ticketCounts(db);
  const r = (
    await db.query(
      `SELECT
         (SELECT count(*) FROM receipt WHERE deleted_at IS NULL AND area = 'sales' AND type = 'invoice' AND status IN ('sent','accepted') AND payment_status IN ('open','partial','overdue')) AS inv_open,
         (SELECT count(*) FROM receipt WHERE deleted_at IS NULL AND area = 'sales' AND type = 'invoice' AND status IN ('sent','accepted') AND payment_status IN ('open','partial','overdue')
                   AND (payment_status = 'overdue' OR due_date < (now() AT TIME ZONE $1)::date)) AS inv_overdue,
         (SELECT count(*) FROM project WHERE deleted_at IS NULL AND NOT archived AND status = 'in_progress') AS proj_running,
         (SELECT count(*) FROM project WHERE deleted_at IS NULL AND NOT archived AND status <> 'done' AND due_date < (now() AT TIME ZONE $1)::date) AS proj_late,
         (SELECT count(*) FROM task WHERE deleted_at IS NULL AND NOT archived AND status <> 'done' AND due_date < (now() AT TIME ZONE $1)::date) AS task_late,
         (SELECT count(*) FROM task WHERE deleted_at IS NULL AND NOT archived AND status <> 'done') AS task_open,
         (SELECT coalesce(sum(minutes), 0) FROM time_entry WHERE deleted_at IS NULL AND entry_date >= date_trunc('week', now() AT TIME ZONE $1)::date) AS min_week,
         (SELECT coalesce(sum(minutes) FILTER (WHERE billable), 0) FROM time_entry WHERE deleted_at IS NULL AND entry_date >= date_trunc('week', now() AT TIME ZONE $1)::date) AS min_billable`,
      [tz()],
    )
  ).rows[0];
  const n = (k: string) => Number(r?.[k] ?? 0);
  const hours = (m: number) => `${num(Math.round(m / 6) / 10)} h`;
  const projects = (
    await db.query(
      `SELECT name, due_date, progress, due_date < (now() AT TIME ZONE $1)::date AS late FROM project
        WHERE deleted_at IS NULL AND NOT archived AND status IN ('planned','in_progress','on_hold') AND due_date IS NOT NULL
        ORDER BY due_date, name LIMIT $2`,
      [tz(), L.rows],
    )
  ).rows;
  const tiles = [
    tile('Offene Rechnungen', num(n('inv_open')), n('inv_overdue') ? `davon ${num(n('inv_overdue'))} überfällig` : 'keine überfällig', n('inv_overdue') ? 'critical' : 'ok'),
    tile('Tickets', num(t.open), t.overdue ? `offen · ${num(t.overdue)} über der Frist` : 'offen', t.overdue ? 'warning' : 'ok'),
    tile('Projekte', num(n('proj_running')), n('proj_late') ? `laufend · ${num(n('proj_late'))} überfällig` : 'laufend', n('proj_late') ? 'warning' : 'ok'),
    tile('Aufgaben', num(n('task_open')), n('task_late') ? `offen · ${num(n('task_late'))} überfällig` : 'offen', n('task_late') ? 'warning' : 'ok'),
    tile('Zeiterfassung Woche', hours(n('min_week')), `davon ${hours(n('min_billable'))} verrechenbar`, 'ok'),
  ];
  return {
    subtitle: 'Kennzahlen aus CMX One',
    health: worstMonitorHealth(tiles.map((x) => x.health)),
    tiles,
    table: {
      title: 'Nächste Projekttermine',
      columns: ['Projekt', 'Fällig', 'Fortschritt'],
      rows: projects.map((p) => ({ cells: [txt(p.name), fmtDay(p.due_date), `${Number(p.progress)} %`], health: p.late ? 'critical' : 'ok' })),
      empty: 'Keine Projekte mit Fälligkeit',
    },
  };
}

/** Empfang: keine Kennzahlen; Begrüssung, Uhr, Wetter und WLAN kommen aus den Geräteoptionen und dem CMX-Wetter */
function empfang(): Pick<DisplayFeed, 'subtitle' | 'health' | 'tiles' | 'table'> {
  return { subtitle: '', health: 'ok', tiles: [], table: NO_TABLE };
}

/** opts.ticketGroups: nur für den Bildschirm Tickets (Kennungen der Ticketgruppen, leer = alle) */
export async function displayFeed(db: Db, cfg: Cfg, key: DisplayFeedKey, opts: { ticketGroups?: string[] } = {}): Promise<DisplayFeed> {
  const def = DISPLAY_FEEDS.find((f) => f.key === key)!;
  const monitor = 'monitor' in def ? (def.monitor as MonitorSourceKey) : null;
  const part = monitor ? fromMonitor(await monitorDetail(db, cfg, monitor)) : key === 'it-lage' ? await itLage(db, cfg) : key === 'tickets' ? await tickets(db, opts.ticketGroups ?? []) : key === 'geschaeft' ? await geschaeft(db) : empfang();
  return { schema: 1, feed: key, title: def.title, company: await companyName(db), ...part, checkedAt: new Date().toISOString() };
}
