/**
 * Datensätze der Kacheln (Regel 113): je Datenquelle genau die Felder, aus denen `tileData` rechnet. Nur lesend; was der
 * Bildschirm erhält, bestimmt erst `tileView`. Private Adressbücher zählen nirgends mit.
 */
import {
  regionTimeZone,
  agreementPeriodAmount,
  periodMonths,
  simulatedCameras,
  simulatedStill,
  TILE_FILE_AREAS,
  TILE_SOURCES,
  tileView,
  tileMetric,
  type Agreement,
  type AvailableTileSource,
  type DisplayTileInput,
  type Named,
  type TileFacts,
  type TileReceipt,
  type TileView,
} from '@cmx/contracts';
import type { ServerConfig } from '../config';
import type { Db, Queryable } from '../db/pool';
import { accessSql } from '../engine/repo';
import type { Actor } from '../engine/types';
import * as entities from '../entities';
import { allFleetHosts } from '../fleet/hosts';
import { monitorDetail } from '../monitoring/overview';
import { fetchKuma, FRESH_SQL, type KumaMonitor } from '../monitoring/poller';
import { backupOverview } from '../routes/backup';
import { currentWeather } from '../routes/dashboard-info';
import { siteBackups } from '../site-backups/watch';
import { frigateClient } from '../video/frigate';

const { contactNameSql } = entities;
export type FactsConfig = Pick<ServerConfig, 'monitoring' | 'serviceLinks' | 'frigate' | 'env'> & { mailProvisionFile?: string | null };

type Row = Record<string, unknown>;
const rows = async (db: Db, sql: string, params: unknown[] = []) => (await db.query(sql, params)).rows as Row[];
const str = (v: unknown) => (v == null ? '' : String(v));
const orNull = (v: unknown) => (v == null ? null : String(v));
const num = (v: unknown) => (v == null ? null : Number(v));
const iso = (v: unknown) => new Date(v as string).toISOString();
const isoOrNull = (v: unknown) => (v ? iso(v) : null);
const subjects = (r: Row[]): Named[] => r.map((x) => ({ id: str(x.id), name: str(x.name) }));

const CONTACTS = `SELECT c.id::text AS id, ${contactNameSql('c')} AS name, c.address_book_id::text AS book FROM contact c LEFT JOIN address_book b ON b.id = c.address_book_id
  WHERE c.deleted_at IS NULL AND b.kind IS DISTINCT FROM 'private' ORDER BY lower(${contactNameSql('c')})`;
const USERS = 'SELECT id::text AS id, display_name AS name FROM app_user WHERE active ORDER BY lower(display_name)';
/** so weit zurück reichen Zeiträume samt Vergleich (12 Monate gegen die 12 davor) */
const SINCE = "(now() - interval '25 months')::date";

async function receipts(db: Db): Promise<TileReceipt[]> {
  const list = await rows(
    db,
    `SELECT id::text AS id, number, subject, area, type, status, payment_status, receipt_date, due_date, valid_until, paid_on, currency, vat_included, manual_amount, contact_id::text AS contact_id
       FROM receipt WHERE deleted_at IS NULL AND NOT archived AND NOT (status = 'draft' AND EXISTS (SELECT 1 FROM receipt_intake i WHERE i.receipt_id = receipt.id)) AND (receipt_date >= ${SINCE} OR paid_on >= ${SINCE} OR payment_status <> 'paid')`,
  );
  const ids = list.map((x) => x.id);
  const [positions, partial, assigned] = await Promise.all([
    rows(db, 'SELECT receipt_id::text AS receipt_id, id::text AS id, kind, article_id::text AS article_id, quantity, unit_price, discount_percent, discount_amount, vat_percent FROM receipt_position WHERE receipt_id = ANY($1::uuid[]) ORDER BY position', [ids]),
    rows(db, 'SELECT receipt_id::text AS receipt_id, paid_on AS date, amount FROM partial_payment WHERE receipt_id = ANY($1::uuid[])', [ids]),
    rows(db, 'SELECT a.receipt_id::text AS receipt_id, t.booking_date AS date, a.amount FROM payment_allocation a JOIN payment_transaction t ON t.id = a.transaction_id WHERE t.deleted_at IS NULL AND a.receipt_id = ANY($1::uuid[])', [ids]),
  ]);
  const group = (xs: Row[]) => {
    const m = new Map<string, Row[]>();
    for (const x of xs) (m.get(str(x.receipt_id)) ?? m.set(str(x.receipt_id), []).get(str(x.receipt_id))!).push(x);
    return m;
  };
  const [pos, part, alloc] = [group(positions), group(partial), group(assigned)];
  const paid = (x: Row) => ({ date: str(x.date).slice(0, 10), amount: Number(x.amount) });
  return list.map(
    (r) =>
      ({
        id: str(r.id),
        number: str(r.number),
        subject: str(r.subject),
        area: r.area,
        type: r.type,
        status: r.status,
        paymentStatus: r.payment_status,
        receiptDate: str(r.receipt_date),
        dueDate: orNull(r.due_date),
        validUntil: orNull(r.valid_until),
        paidOn: orNull(r.paid_on),
        currency: str(r.currency),
        vatIncluded: r.vat_included === true,
        manualAmount: num(r.manual_amount),
        contactId: orNull(r.contact_id),
        archived: false,
        deletedAt: null,
        positions: (pos.get(str(r.id)) ?? []).map((p) => ({ id: str(p.id), kind: p.kind, articleId: orNull(p.article_id), quantity: num(p.quantity), unitPrice: num(p.unit_price), discountPercent: num(p.discount_percent), discountAmount: num(p.discount_amount), vatPercent: num(p.vat_percent) })),
        partialPayments: (part.get(str(r.id)) ?? []).map((p) => ({ id: '', note: '', ...paid(p) })),
        assignedPayments: (alloc.get(str(r.id)) ?? []).map((p) => ({ transactionId: '', counterparty: '', ...paid(p) })),
      }) as unknown as TileReceipt,
  );
}
const nameMap = (r: Row[]) => new Map(r.map((x) => [str(x.id), str(x.name)]));

/** Monitore von Uptime Kuma, 30 s gemerkt: mehrere Displays und Editoren fragen zugleich */
let kuma: { url: string; at: number; value: Promise<KumaMonitor[]> } | null = null;
export const resetTileFacts = () => {
  kuma = null;
};
function monitors(cfg: FactsConfig): Promise<KumaMonitor[]> {
  const c = cfg.monitoring.uptimeKuma;
  if (!c) return Promise.resolve([]);
  if (!kuma || kuma.url !== c.url || Date.now() - kuma.at > 30_000) kuma = { url: c.url, at: Date.now(), value: fetchKuma(c).catch(() => []) };
  return kuma.value;
}
const up = (state: unknown) => (state === 'up' ? true : state === 'down' ? false : null);

/** Datensatzrechte der angemeldeten Person (Dashboard), gleich wie in der Liste; ohne Person (Display, Verlauf) keine */
function access(def: unknown, actor: Actor | null): { sql: string; params: unknown[] } {
  const params: unknown[] = [];
  const cond = actor ? accessSql(def as never, actor, 'read', params) : null;
  return { sql: cond ? ` AND ${cond}` : '', params };
}
export interface FactsOptions {
  actor?: Actor | null;
  /** nur für diese Kameras ein Bild holen */
  cameras?: string[];
}
export const loadPublicCameras = async (db: Queryable) => new Set((await db.query('SELECT camera FROM display_public_camera')).rows.map((r) => r.camera as string));
const LOAD: Record<string, (db: Db, cfg: FactsConfig, o: FactsOptions) => Promise<TileFacts>> = {
  async receipts(db) {
    const [contacts, list] = await Promise.all([rows(db, CONTACTS), receipts(db)]);
    return { subjects: subjects(contacts), receipts: list, contactNames: nameMap(contacts) };
  },
  async payments(db) {
    const [banks, tx, cash] = await Promise.all([
      rows(db, "SELECT id::text AS id, label AS name FROM bank_account WHERE deleted_at IS NULL ORDER BY lower(label)"),
      rows(
        db,
        `SELECT t.bank_account_id::text AS bank, t.booking_date AS date, t.amount, t.currency, t.counterparty, t.reversal_of_id IS NOT NULL AS reversal,
                t.amount > 0 AND t.reversal_of_id IS NULL AND NOT EXISTS (SELECT 1 FROM payment_allocation a WHERE a.transaction_id = t.id) AS unassigned
           FROM payment_transaction t WHERE t.deleted_at IS NULL AND NOT t.archived AND t.booking_date >= ${SINCE}`,
      ),
      // von Hand erfasste Teilzahlungen zählen als Eingang, gleich wie im Dashboard
      rows(
        db,
        `SELECT p.paid_on AS date, p.amount, r.currency, coalesce(${contactNameSql('c')}, '') AS counterparty FROM partial_payment p JOIN receipt r ON r.id = p.receipt_id LEFT JOIN contact c ON c.id = r.contact_id
          WHERE r.deleted_at IS NULL AND NOT r.archived AND r.area = 'sales' AND r.type = 'invoice' AND r.status <> 'cancelled' AND p.paid_on >= ${SINCE}`,
      ),
    ]);
    const map = (x: Row) => ({ bankAccountId: orNull(x.bank), date: str(x.date), amount: Number(x.amount), currency: str(x.currency), counterparty: str(x.counterparty), unassigned: x.unassigned === true, reversal: x.reversal === true });
    return { subjects: subjects(banks), payments: [...tx, ...cash].map(map) };
  },
  async articles(db) {
    const [list, sold] = await Promise.all([rows(db, 'SELECT id::text AS id, title AS name, kind, created_at FROM article WHERE deleted_at IS NULL AND NOT archived ORDER BY lower(title)'), receipts(db)]);
    return { subjects: subjects(list), articles: list.map((x) => ({ id: str(x.id), name: str(x.name), kind: str(x.kind), createdAt: iso(x.created_at) })), receipts: sold };
  },
  async contacts(db, _cfg, { actor = null }) {
    const a = access(entities.contacts, actor);
    const [books, list, named, sold] = await Promise.all([
      rows(db, "SELECT id::text AS id, name FROM address_book WHERE kind <> 'private' ORDER BY is_default DESC, lower(name)"),
      rows(
        db,
        `SELECT t.id::text AS id, ${contactNameSql('t')} AS name, t.kind, t.address_book_id::text AS book, t.created_at, t.deleted_at FROM contact t LEFT JOIN address_book b ON b.id = t.address_book_id
          WHERE NOT t.archived AND b.kind IS DISTINCT FROM 'private'${a.sql}`,
        a.params,
      ),
      rows(db, CONTACTS),
      receipts(db),
    ]);
    return {
      subjects: subjects(books),
      contacts: list.map((x) => ({ id: str(x.id), name: str(x.name), kind: str(x.kind), bookId: orNull(x.book), createdAt: iso(x.created_at), deletedAt: isoOrNull(x.deleted_at) })),
      contactNames: nameMap(named),
      contactBooks: new Map(named.map((x) => [str(x.id), str(x.book)])),
      receipts: sold,
    };
  },
  async agreements(db) {
    const [contacts, list, positions] = await Promise.all([
      rows(db, CONTACTS),
      rows(db, 'SELECT id::text AS id, number, title, contact_id::text AS contact_id, start_date, end_date, interval, free_months, discount_percent FROM agreement WHERE deleted_at IS NULL AND NOT archived'),
      rows(db, 'SELECT agreement_id::text AS agreement_id, quantity, monthly_price FROM agreement_position'),
    ]);
    return {
      subjects: subjects(contacts),
      contactNames: nameMap(contacts),
      agreements: list.map((x) => {
        const a = { interval: x.interval, freeMonths: Number(x.free_months), discountPercent: Number(x.discount_percent), positions: positions.filter((p) => p.agreement_id === x.id).map((p) => ({ quantity: Number(p.quantity), monthlyPrice: Number(p.monthly_price) })) } as unknown as Agreement;
        return { number: str(x.number), title: str(x.title), contactId: orNull(x.contact_id), startDate: str(x.start_date), endDate: orNull(x.end_date), interval: str(x.interval), monthly: agreementPeriodAmount(a) / periodMonths(a.interval), currency: 'CHF' };
      }),
    };
  },
  async servers(db) {
    const list = await rows(
      db,
      `SELECT s.id::text AS id, s.name, m.server_id IS NOT NULL AND m.${FRESH_SQL} AS fresh, m.uptime_seconds, m.cpu_percent, m.ram_percent, m.disk_percent, h.updates, h.security
         FROM server s LEFT JOIN monitoring_server m ON m.server_id = s.id
         LEFT JOIN LATERAL (SELECT updates, security FROM monitor_patch_host WHERE lower(name) IN (lower(s.name), nullif(lower(s.hostname), ''), nullif(split_part(lower(s.hostname), '.', 1), '')) ORDER BY lower(name) = lower(s.name) DESC LIMIT 1) h ON true
        WHERE s.deleted_at IS NULL AND NOT s.archived AND NOT s.external ORDER BY lower(s.name)`,
    );
    // ausgefallene Server haben im Stand der Überwachung keine Messwerte (monitoring/poller.ts)
    return {
      subjects: subjects(list),
      servers: list.map((x) => {
        const v = (k: string) => (x.fresh ? num(x[k]) : null);
        return { id: str(x.id), name: str(x.name), up: x.fresh ? x.uptime_seconds != null || x.cpu_percent != null : null, cpu: v('cpu_percent'), ram: v('ram_percent'), disk: v('disk_percent'), updates: num(x.updates), security: num(x.security) };
      }),
    };
  },
  async instances(db) {
    const [list, days] = await Promise.all([
      rows(
        db,
        `SELECT i.id::text AS id, i.name, CASE WHEN m.${FRESH_SQL} THEN m.state END AS state, CASE WHEN m.${FRESH_SQL} THEN m.response_ms END AS ms,
                (SELECT count(*) FILTER (WHERE w.update_version IS NOT NULL) FROM wp_component w WHERE w.instance_id = i.id HAVING count(*) > 0) AS wp
           FROM instance i LEFT JOIN monitoring_instance m ON m.instance_id = i.id WHERE i.deleted_at IS NULL AND NOT i.archived ORDER BY lower(i.name)`,
      ),
      rows(db, `SELECT instance_id::text AS id, day, up, total FROM instance_uptime_day WHERE day >= ${SINCE}`),
    ]);
    const uptime = new Map<string, { day: string; up: number; total: number }[]>();
    for (const d of days) uptime.set(str(d.id), [...(uptime.get(str(d.id)) ?? []), { day: str(d.day), up: Number(d.up), total: Number(d.total) }]);
    return { subjects: subjects(list), instances: list.map((x) => ({ id: str(x.id), name: str(x.name), up: up(x.state), response: num(x.ms), wpUpdates: num(x.wp), uptime: uptime.get(str(x.id)) ?? [] })) };
  },
  async files(db) {
    const list = await rows(db, 'SELECT name, mime_type, area, size_bytes, created_at, modified_at, deleted_at FROM file WHERE NOT archived');
    return { subjects: TILE_FILE_AREAS, files: list.map((x) => ({ name: str(x.name), mime: str(x.mime_type), area: str(x.area), size: Number(x.size_bytes), createdAt: iso(x.created_at), modifiedAt: iso(x.modified_at), deletedAt: isoOrNull(x.deleted_at) })) };
  },
  async tickets(db, _cfg, { actor = null }) {
    const a = access(entities.tickets, actor);
    const [groups, list] = await Promise.all([
      rows(db, "SELECT id::text AS id, label AS name FROM lookup_value WHERE type = 'ticket.group' ORDER BY sort_order, label"),
      rows(
        db,
        `SELECT t.number, t.subject, t.status, t.priority, t.group_id::text AS group_id, t.created_at, t.due_date,
                CASE WHEN t.status = 'closed' THEN (SELECT h.at FROM ticket_status_history h WHERE h.ticket_id = t.id AND h.status = 'closed' ORDER BY h.at DESC, h.seq DESC LIMIT 1) END AS closed_at
           FROM ticket t WHERE t.deleted_at IS NULL AND NOT t.archived${a.sql}`,
        a.params,
      ),
    ]);
    return {
      subjects: subjects(groups),
      tickets: list.map((x) => ({ number: str(x.number), subject: str(x.subject), status: str(x.status), priority: str(x.priority), groupId: orNull(x.group_id), createdAt: iso(x.created_at), closedAt: isoOrNull(x.closed_at), dueDate: orNull(x.due_date) })),
    };
  },
  async projects(db, _cfg, { actor = null }) {
    const a = access(entities.projects, actor);
    const list = await rows(db, `SELECT t.id::text AS id, t.name, t.status, t.progress, t.due_date FROM project t WHERE t.deleted_at IS NULL AND NOT t.archived${a.sql} ORDER BY lower(t.name)`, a.params);
    return { subjects: subjects(list), projects: list.map((x) => ({ id: str(x.id), name: str(x.name), status: str(x.status), progress: Number(x.progress), dueDate: orNull(x.due_date) })) };
  },
  async tasks(db, _cfg, { actor = null }) {
    const a = access(entities.tasks, actor);
    const [projects, list] = await Promise.all([
      rows(db, 'SELECT id::text AS id, name FROM project WHERE deleted_at IS NULL AND NOT archived ORDER BY lower(name)'),
      rows(db, `SELECT t.title, t.status, t.project_id::text AS project_id, t.due_date FROM task t WHERE t.deleted_at IS NULL AND NOT t.archived${a.sql}`, a.params),
    ]);
    return { subjects: subjects(projects), tasks: list.map((x) => ({ title: str(x.title), status: str(x.status), projectId: orNull(x.project_id), dueDate: orNull(x.due_date) })) };
  },
  async time(db, _cfg, { actor = null }) {
    const a = access(entities.timeEntries, actor);
    const [users, list] = await Promise.all([
      rows(db, USERS),
      rows(
        db,
        `SELECT t.entry_date AS date, t.minutes, t.billable, t.user_id::text AS user_id, coalesce(p.name, '') AS project FROM time_entry t
           LEFT JOIN task k ON k.id = t.task_id LEFT JOIN ticket i ON i.id = t.ticket_id LEFT JOIN project p ON p.id = coalesce(t.project_id, k.project_id, i.project_id)
          WHERE t.deleted_at IS NULL AND t.entry_date >= ${SINCE}${a.sql}`,
        a.params,
      ),
    ]);
    return { subjects: subjects(users), time: list.map((x) => ({ date: str(x.date), minutes: Number(x.minutes), billable: x.billable === true, userId: orNull(x.user_id), project: str(x.project) })) };
  },
  async calendar(db) {
    const [users, list] = await Promise.all([
      rows(db, USERS),
      rows(
        db,
        `SELECT a.title, a.location, a.start_date, a.start_time, a.end_date, a.all_day, coalesce((SELECT array_agg(u.user_id::text) FROM appointment_user u WHERE u.appointment_id = a.id), '{}') AS users
           FROM appointment a WHERE a.deleted_at IS NULL AND a.end_date >= (now() AT TIME ZONE '${regionTimeZone()}')::date ORDER BY a.start_date, a.start_time LIMIT 500`,
      ),
    ]);
    return {
      subjects: subjects(users),
      appointments: list.map((x) => ({ title: str(x.title), location: str(x.location), startDate: str(x.start_date), startTime: x.all_day || !x.start_time ? null : str(x.start_time).slice(0, 5), endDate: str(x.end_date), userIds: x.users as string[] })),
    };
  },
  async inventory(db) {
    const [cats, list] = await Promise.all([
      rows(db, "SELECT id::text AS id, label AS name FROM lookup_value WHERE type = 'inventory.category' ORDER BY sort_order, label"),
      rows(db, "SELECT i.category_id::text AS category_id, i.created_at, coalesce(s.label, 'Ohne Status') AS status FROM inventory_item i LEFT JOIN lookup_value s ON s.id = i.status_id WHERE i.deleted_at IS NULL AND NOT i.archived"),
    ]);
    return { subjects: subjects(cats), inventory: list.map((x) => ({ status: str(x.status), categoryId: orNull(x.category_id), createdAt: iso(x.created_at) })) };
  },
  async reachability(_db, cfg) {
    const list = (await monitors(cfg)).map((m) => ({ id: m.id != null ? String(m.id) : m.name, name: m.name, up: up(m.state), response: m.state === 'up' ? m.responseMs : null }));
    return { subjects: list.map((x) => ({ id: x.id, name: x.name })), monitors: list };
  },
  async updates(db) {
    const list = await rows(db, 'SELECT host_id AS id, name, updates, security, reboot FROM monitor_patch_host ORDER BY lower(name)');
    return { subjects: subjects(list), hosts: list.map((x) => ({ id: str(x.id), name: str(x.name), updates: num(x.updates), security: num(x.security), reboot: x.reboot === true })) };
  },
  async security(db, cfg) {
    if (!cfg.monitoring.wazuh) return { subjects: [], security: null };
    const d = await monitorDetail(db, cfg, 'wazuh');
    const fact = (label: string) => d.facts.find((f) => f.label === label)?.value;
    const n = (label: string) => (fact(label) == null ? null : Number(fact(label)));
    const total = n('Meldungen 24 h');
    // Abfrage fehlgeschlagen: kein Wert statt einer falschen Null
    if (total == null) return { subjects: [], security: null };
    const [critical, high, medium] = [n('Kritisch') ?? 0, n('Hoch') ?? 0, n('Mittel') ?? 0];
    const agents = /^(\d+) \/ (\d+)$/.exec(fact('Agents aktiv') ?? '');
    return {
      subjects: [],
      security: {
        critical,
        high,
        levels: [{ label: 'Kritisch', value: critical }, { label: 'Hoch', value: high }, { label: 'Mittel', value: medium }, { label: 'Niedrig und Info', value: Math.max(0, total - critical - high - medium) }],
        rules: (d.tables.find((t) => t.title.startsWith('Häufigste Regeln'))?.rows ?? []).map((r) => ({ label: str(r.cells.description), value: Number(r.cells.count ?? 0) })),
        agents: agents ? [Number(agents[1]), Number(agents[2])] : null,
      },
    };
  },
  async incidents(db) {
    const list = await rows(db, `SELECT summary, source, severity, state, created_at FROM alarm_incident WHERE state = 'firing' OR created_at >= ${SINCE}`);
    return { subjects: [], incidents: list.map((x) => ({ summary: str(x.summary), source: str(x.source), severity: str(x.severity), open: x.state === 'firing', createdAt: iso(x.created_at) })) };
  },
  async backups(db) {
    const [o, snaps, sites] = await Promise.all([backupOverview(db), rows(db, "SELECT source FROM backup_snapshot WHERE source <> 'website'"), siteBackups(db)]);
    return { subjects: [], backups: { lastAt: o.lastRunAt, snapshots: snaps.map((x) => ({ source: str(x.source) })), websites: sites.map((x) => ({ name: x.domain, health: x.health, text: x.text })) } };
  },
  async devices(db) {
    const [contacts, hosts] = await Promise.all([rows(db, CONTACTS), allFleetHosts(db, null)]);
    return { subjects: subjects(contacts), devices: hosts.map((h) => ({ name: h.name, online: h.status === 'online', platform: h.platform, vulnerabilities: h.vulnerabilities, contactId: h.contactId })) };
  },
  async cameras(db, cfg, { cameras = [] }) {
    const publicCameras = await loadPublicCameras(db);
    const sim = !cfg.frigate && cfg.env !== 'production';
    if (sim) {
      const at = new Date();
      const list = simulatedCameras(at);
      return { publicCameras, subjects: list.map((c) => ({ id: c.id, name: c.label })), cameras: list.filter((c) => cameras.includes(c.id)).map((c) => ({ id: c.id, at: at.toISOString(), image: simulatedStill(c.label, at, c.state === 'offline', c.id) })) };
    }
    if (!cfg.frigate) return { subjects: [], publicCameras };
    const fr = frigateClient(cfg.frigate);
    const list = await fr.cameraConfig();
    const wanted = list.filter((c) => cameras.includes(c.name)).slice(0, 24);
    const images = await Promise.all(wanted.map((c) => fr.snapshot(c.name).then((x) => ({ id: c.name, at: x.at, image: x.image }), () => ({ id: c.name, at: new Date().toISOString(), image: '' }))));
    return { publicCameras, subjects: list.map((c) => ({ id: c.name, name: c.label })), cameras: images };
  },
  async general(db) {
    return { subjects: [], weather: await currentWeather(db) };
  },
};

export const tileFacts = (db: Db, cfg: FactsConfig, source: string, o: FactsOptions = {}): Promise<TileFacts> => LOAD[source]?.(db, cfg, o) ?? Promise.resolve({ subjects: [] });

async function history(db: Db, source: string) {
  const list = await rows(db, "SELECT metric, subject, at, value FROM display_history WHERE source = $1 AND at > now() - interval '31 days' ORDER BY at", [source]);
  return list.map((x) => ({ metric: str(x.metric), subject: str(x.subject), at: iso(x.at), value: Number(x.value) }));
}

/** Kacheln rechnen; jede Quelle wird dabei höchstens einmal geladen, ein Fehler betrifft nur ihre Kacheln */
export async function tileViews(db: Db, cfg: FactsConfig, tiles: DisplayTileInput[], opts: { isPublic?: boolean; actor?: Actor | null; render?: (t: DisplayTileInput, f: TileFacts, now: string) => TileView[] } = {}): Promise<TileView[][]> {
  const isPublic = opts.isPublic === true;
  const render = opts.render ?? ((t: DisplayTileInput, f: TileFacts, now: string) => [tileView(t, f, { now, isPublic })]);
  // gesperrte Kameras werden gar nicht erst abgefragt
  const shown = isPublic && tiles.some((t) => t.source === 'cameras') ? await loadPublicCameras(db) : null;
  const cameras = [...new Set(tiles.filter((t) => t.source === 'cameras').flatMap((t) => t.subjects.map((x) => x.id)).filter((id) => !shown || shown.has(id)))];
  const loaded = new Map<string, Promise<TileFacts | null>>();
  const load = (t: DisplayTileInput) => {
    let p = loaded.get(t.source);
    if (!p) {
      const sampled = tiles.some((x) => x.source === t.source && tileMetric(x.source, x.metric)?.kind === 'sampled');
      p = Promise.all([tileFacts(db, cfg, t.source, { actor: opts.actor, cameras }), sampled ? history(db, t.source) : undefined])
        .then(([f, h]) => ({ ...f, history: h }))
        .catch(() => null);
      loaded.set(t.source, p);
    }
    return p;
  };
  const now = new Date().toISOString();
  return Promise.all(
    tiles.map(async (t) => {
      const f = await load(t);
      if (f) return render(t, f, now);
      return render(t, { subjects: t.subjects.map((s) => ({ id: s.id, name: s.label })) }, now).map((v) => ({ ...v, data: { ...v.data, state: v.data.state === 'blocked' ? ('blocked' as const) : ('nodata' as const), message: v.data.state === 'blocked' ? v.data.message : 'Daten gerade nicht verfügbar', value: null, parts: [], series: { names: [], points: [] }, table: { columns: [], rows: [] } } }));
    }),
  );
}

/** Schritt 1 und 2 im Editor: Quellen und Messwerte, zu denen CMX hier Werte hat, mit ihren Datensätzen */
export async function availableTileSources(db: Db, cfg: FactsConfig): Promise<AvailableTileSource[]> {
  const out = await Promise.all(
    TILE_SOURCES.map(async (s): Promise<AvailableTileSource | null> => {
      const f = await tileFacts(db, cfg, s.key).catch(() => null);
      if (!f) return null;
      const has = (key: string): boolean => {
        switch (s.key) {
          case 'servers': {
            const l = f.servers!;
            if (key === 'updates' || key === 'security') return l.some((x) => x[key] != null);
            return l.some((x) => x.up != null);
          }
          case 'instances': {
            const l = f.instances!;
            return key === 'wp-updates' ? l.some((x) => x.wpUpdates != null) : key === 'availability' ? l.some((x) => x.uptime.length) : l.some((x) => x.up != null);
          }
          case 'reachability':
            return !!cfg.monitoring.uptimeKuma;
          case 'updates':
            return f.hosts!.length > 0;
          case 'security':
            return !!cfg.monitoring.wazuh;
          case 'backups':
            return key === 'websites' ? f.backups!.websites.length > 0 : f.backups!.lastAt != null;
          case 'devices':
            return f.devices!.length > 0;
          case 'cameras':
            return f.subjects.length > 0;
          case 'general':
            return key !== 'weather' || f.weather?.enabled !== false;
          default:
            return true;
        }
      };
      const metrics = s.metrics.filter((m) => has(m.key)).map((m) => m.key);
      return metrics.length ? { key: s.key, metrics, subjects: s.subject ? f.subjects.map((x) => ({ id: x.id.slice(0, 200), label: x.name.slice(0, 300) })) : [], ...(f.publicCameras ? { publicSubjects: [...f.publicCameras] } : {}) } : null;
    }),
  );
  return out.filter((x): x is AvailableTileSource => !!x);
}
