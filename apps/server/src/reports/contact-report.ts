/**
 * Kundenbericht pro Kontakt (Reiny 20.12.2026): ein PDF je Kunde im Look des Website-Berichts mit allem, was CMX zu
 * diesem Kunden führt – Websites/Instanzen (Verfügbarkeit, Updates, Sicherheitslücken), Server (Patches, Sicherheit),
 * Tickets (neu, erledigt, offen), geleistete Stunden und Geräte im Einsatz. Abschnitte ohne Daten fallen weg.
 *
 * Zeitplan: am 25. jedes Monats (Monatsrechnungen gehen am 20. raus) für den Zeitraum 25. des Vormonats bis 24.;
 * verpasste Läufe werden bis Monatsende nachgeholt. Nur für Kontakte, bei denen der Kundenbericht aktiviert ist (Karte
 * „Kundenbericht“ am Kontakt, dort auch die Abschnitte), nicht die eigene Firma, nicht archiviert, mit Daten im Zeitraum. Ablage: Business → Dateien, Ordner „Kundenberichte“, dem Kontakt zugeordnet; Versand an die
 * Standard-E-Mail des Kontakts (E-Mail-Absender für Berichte). Ohne E-Mail wird der Bericht nur abgelegt.
 */
import { regionNumber, regionTimeZone, lightPreview, ApiError, CONTACT_REPORT_DEFAULT_SECTIONS, CONTACT_REPORT_SECTIONS, SECURITY_NOTICE_KIND_TEXT, type ContactReportSection, type SecurityNotice, type ContactReportSettings, type WebsiteStatsNumbers, NO_SYSTEM_MAILBOX } from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { KeyRing } from '../auth/keys';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import { enqueueText, notifyText } from '../documents/worker';
import { sendMail } from '../mail/smtp';
import { noticesBetween } from '../notices';
import { PdfDoc, textWidth, wrap, type Rgb } from '../pdf/simple-pdf';
import { alarmHooks } from '../routes/alarms';
import { systemMailbox } from '../mail/senders';
import { objectPath } from '../routes/files';
import { statsForReport } from '../websites/stats';

export const CONTACT_REPORT_FOLDER = 'Kundenberichte';
/** Stichtag im Monat (Rechnungen am 20., Bericht am 25.) */
export const REPORT_DAY = 25;

const NAVY: Rgb = [0.06, 0.12, 0.25];
const ACCENT: Rgb = [0.18, 0.55, 0.95];
const MUTED: Rgb = [0.42, 0.45, 0.52];
const LINE: Rgb = [0.85, 0.87, 0.9];
const OK: Rgb = [0.13, 0.6, 0.33];
const WARN: Rgb = [0.95, 0.6, 0.1];
const BAD: Rgb = [0.86, 0.2, 0.22];

const ymd = (d: Date) => d.toLocaleDateString('sv-SE', { timeZone: regionTimeZone() });
const dmy = (d: Date | string) => {
  const s = typeof d === 'string' ? d : ymd(d);
  return `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}`;
};
const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const dayOf = (y: number, m: number) => {
  const yy = m < 1 ? y - 1 : m > 12 ? y + 1 : y;
  const mm = m < 1 ? m + 12 : m > 12 ? m - 12 : m;
  return `${yy}-${String(mm).padStart(2, '0')}-${String(REPORT_DAY).padStart(2, '0')}`;
};

/** Zeitraum [start, end) als Tage JJJJ-MM-TT; end ist exklusiv */
export interface Period {
  start: string;
  end: string;
}

/**
 * Fälliger Zeitraum des Laufs: ab dem 25. eines Monats der Zeitraum 25. Vormonat bis 24. dieses Monats, sonst keiner
 * (vor dem 25. wird nichts nachgeholt, damit ein Update mitten im Monat keine alten Berichte verschickt).
 */
export function duePeriod(now: Date): Period | null {
  const [y, m, d] = ymd(now).split('-').map(Number) as [number, number, number];
  if (d < REPORT_DAY) return null;
  return { start: dayOf(y, m - 1), end: dayOf(y, m) };
}

/** Knopf „Kundenbericht als PDF“: vom letzten 25. bis und mit heute */
export function currentPeriod(now: Date): Period {
  const [y, m, d] = ymd(now).split('-').map(Number) as [number, number, number];
  return { start: d >= REPORT_DAY ? dayOf(y, m) : dayOf(y, m - 1), end: addDays(ymd(now), 1) };
}

export const periodLabel = (p: Period) => `${dmy(p.start)} – ${dmy(addDays(p.end, -1))}`;

export interface ContactReportData {
  sections: ContactReportSection[];
  customer: string;
  customerNumber: string;
  period: Period;
  instances: { name: string; domain: string; application: string; uptime: { up: number; total: number } | null; updatesDone: number; updatesOpen: number | null; vulns: number | null; visitors: WebsiteStatsNumbers | 'error' | null }[];
  servers: { name: string; hostname: string; securityUpdates: number | null; rebootRequired: boolean | null; firewall: string; crowdsec: string; wazuh: string; wafEvents: number; blocked: number }[];
  tickets: { created: number; closed: number; open: number; list: { number: string; subject: string; status: string; createdAt: Date }[] };
  time: { minutes: number; billableMinutes: number; list: { date: string; description: string; minutes: number; billable: boolean }[] };
  devices: { number: string; name: string; category: string }[];
  /** MailScan (Regel 125); null = kein Postfach oder es wird nicht aussortiert */
  mailscan: { mailboxes: number; checked: number; spam: number; phishing: number; list: { date: Date; from: string; subject: string }[] } | null;
  /** Aktuelle Warnungen des BACS (Regel 126), allein kein Grund für einen Bericht */
  warnings: SecurityNotice[];
  installation: string;
}

const hasData = (d: ContactReportData) => d.instances.length > 0 || d.servers.length > 0 || d.tickets.created + d.tickets.closed + d.tickets.open > 0 || d.time.minutes > 0 || d.devices.length > 0 || !!d.mailscan?.checked;
const on = (d: ContactReportData, x: ContactReportSection) => d.sections.includes(x);

/** gewählte Abschnitte (ohne Einstellung: alle) */
export async function contactReportSettings(db: Queryable, contactId: string): Promise<{ enabled: boolean; sections: ContactReportSection[] }> {
  const r = (await db.query('SELECT * FROM contact_report_setting WHERE contact_id = $1', [contactId])).rows[0];
  if (!r) return { enabled: false, sections: [...CONTACT_REPORT_DEFAULT_SECTIONS] };
  return { enabled: r.enabled, sections: CONTACT_REPORT_SECTIONS.filter((x) => r[x] === true) };
}

export async function contactReportSettingsView(db: Queryable, contactId: string): Promise<ContactReportSettings> {
  return { ...(await contactReportSettings(db, contactId)), email: await contactEmail(db, contactId) };
}

export async function saveContactReportSettings(db: Queryable, contactId: string, userId: string, enabled: boolean, sections: ContactReportSection[]): Promise<void> {
  const has = (x: ContactReportSection) => sections.includes(x);
  await db.query(
    `INSERT INTO contact_report_setting (contact_id, enabled, websites, servers, tickets, hours, devices, mailscan, warnings, updated_at, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $9, $10, now(), $8)
     ON CONFLICT (contact_id) DO UPDATE SET enabled = $2, websites = $3, servers = $4, tickets = $5, hours = $6, devices = $7, mailscan = $9, warnings = $10, updated_at = now(), updated_by = $8`,
    [contactId, enabled, has('websites'), has('servers'), has('tickets'), has('hours'), has('devices'), userId, has('mailscan'), has('warnings')],
  );
}

/** Tickets des Kunden: direkt zugeordnet oder an einem seiner Server; Alarme seiner PCs (Regel 189) sind intern und stehen nicht im Bericht */
const TICKETS_OF = `SELECT t.* FROM ticket t LEFT JOIN server s ON s.id = t.server_id
  WHERE t.deleted_at IS NULL AND ((t.contact_id = $1 AND NOT starts_with(t.subject, '[System]')) OR s.contact_id = $1)`;

export async function contactReportData(db: Queryable, config: Pick<ServerConfig, 'publicOrigin' | 'umami'>, contactId: string, period: Period, sections: readonly ContactReportSection[] = CONTACT_REPORT_DEFAULT_SECTIONS): Promise<ContactReportData> {
  const c = (await db.query('SELECT display_name, customer_number FROM contact WHERE id = $1 AND deleted_at IS NULL', [contactId])).rows[0];
  if (!c) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
  const p = [contactId, period.start, period.end];
  const want = (x: ContactReportSection) => sections.includes(x);
  const none = { rows: [] as Record<string, any>[] };
  const inPeriod = (col: string) => `(${col} AT TIME ZONE '${regionTimeZone()}')::date >= $2 AND (${col} AT TIME ZONE '${regionTimeZone()}')::date < $3`;

  const instances = (
    !want('websites') ? none : await db.query(
      `SELECT i.id, i.name, i.domain, i.application,
              (SELECT sum(up)::int FROM instance_uptime_day u WHERE u.instance_id = i.id AND u.day >= $2 AND u.day < $3) AS up,
              (SELECT sum(total)::int FROM instance_uptime_day u WHERE u.instance_id = i.id AND u.day >= $2 AND u.day < $3) AS total,
              (SELECT count(*)::int FROM wp_run r WHERE r.instance_id = i.id AND r.kind = 'update' AND r.state = 'ok' AND ${inPeriod('r.started_at')}) AS updates_done,
              CASE WHEN w.instance_id IS NULL THEN NULL ELSE
                (SELECT count(*)::int FROM wp_component x WHERE x.instance_id = i.id AND x.update_version IS NOT NULL) + (CASE WHEN w.core_update IS NOT NULL AND w.core_update <> '' THEN 1 ELSE 0 END) END AS updates_open,
              CASE WHEN w.instance_id IS NULL THEN NULL ELSE (SELECT count(*)::int FROM wp_vuln v WHERE v.instance_id = i.id) END AS vulns,
              (SELECT x.umami_website_id FROM website_stats x WHERE x.instance_id = i.id AND x.installed) AS stats_id
         FROM instance i LEFT JOIN wp_site w ON w.instance_id = i.id AND w.checked_at IS NOT NULL
        WHERE i.contact_id = $1 AND i.deleted_at IS NULL AND NOT i.archived
        ORDER BY lower(i.name)`,
      p,
    )
  ).rows;

  const servers = (
    !want('servers') ? none : await db.query(
      `SELECT s.id, s.name, s.hostname, h.security_updates, h.reboot_required,
              coalesce(h.firewall, 'unknown') AS firewall, coalesce(h.crowdsec, 'unknown') AS crowdsec, coalesce(h.wazuh, 'unknown') AS wazuh,
              (SELECT count(*)::int FROM host_security_event e WHERE e.server_id = s.id AND ${inPeriod('e.at')}) AS waf_events,
              (SELECT count(*)::int FROM host_security_decision x WHERE x.server_id = s.id) AS blocked
         FROM server s LEFT JOIN host_security h ON h.server_id = s.id
        WHERE s.contact_id = $1 AND s.deleted_at IS NULL AND NOT s.archived AND NOT s.external
        ORDER BY lower(s.name)`,
      p,
    )
  ).rows;

  const tk = (
    !want('tickets') ? { rows: [{ created: 0, closed: 0, open: 0 }] } : await db.query(
      `WITH t AS (${TICKETS_OF})
       SELECT (SELECT count(*)::int FROM t WHERE ${inPeriod('t.created_at')}) AS created,
              (SELECT count(DISTINCT t.id)::int FROM t JOIN ticket_status_history h ON h.ticket_id = t.id WHERE h.status = 'closed' AND ${inPeriod('h.at')}) AS closed,
              (SELECT count(*)::int FROM t WHERE t.status <> 'closed' AND NOT t.archived) AS open`,
      p,
    )
  ).rows[0];
  const ticketList = (
    !want('tickets') ? none : await db.query(
      `WITH t AS (${TICKETS_OF})
       SELECT t.number, t.subject, t.status, t.created_at FROM t
        WHERE ${inPeriod('t.created_at')}
           OR EXISTS (SELECT 1 FROM ticket_status_history h WHERE h.ticket_id = t.id AND h.status = 'closed' AND ${inPeriod('h.at')})
           OR (t.status <> 'closed' AND NOT t.archived)
        ORDER BY t.created_at DESC LIMIT 25`,
      p,
    )
  ).rows;

  // Stunden: über Ticket (Kunde oder Server des Kunden), Projekt oder Aufgabe (Projekt) dem Kunden zugeordnet
  const entries = (
    !want('hours') ? none : await db.query(
      `SELECT e.entry_date, e.description, e.minutes, e.billable
         FROM time_entry e
         LEFT JOIN ticket t ON t.id = e.ticket_id LEFT JOIN server s ON s.id = t.server_id
         LEFT JOIN task k ON k.id = e.task_id
         LEFT JOIN project pr ON pr.id = coalesce(e.project_id, k.project_id)
        WHERE e.deleted_at IS NULL AND e.running_since IS NULL AND e.entry_date >= $2 AND e.entry_date < $3
          AND (t.contact_id = $1 OR s.contact_id = $1 OR pr.contact_id = $1)
        ORDER BY e.entry_date, e.created_at`,
      p,
    )
  ).rows;

  const devices = (
    !want('devices') ? none : await db.query(
      `SELECT x.inventory_number, x.name, coalesce(l.label, '') AS category
         FROM inventory_item x LEFT JOIN lookup_value l ON l.id = x.category_id
        WHERE x.contact_id = $1 AND x.deleted_at IS NULL AND NOT x.archived
        ORDER BY x.inventory_number`,
      [contactId],
    )
  ).rows;

  // MailScan: nur was wirklich in den Spam-Ordner kam
  const boxes = want('mailscan') ? ((await db.query("SELECT count(*)::int AS n FROM spam_mailbox WHERE contact_id = $1 AND deleted_at IS NULL AND EXISTS (SELECT 1 FROM spam_settings WHERE mode = 'move')", [contactId])).rows[0].n as number) : 0;
  const CHECKS = `FROM spam_check k JOIN spam_mailbox b ON b.id = k.mailbox_id WHERE b.contact_id = $1 AND ${inPeriod('k.created_at')}`;
  const scan = boxes ? (await db.query(`SELECT count(*)::int AS checked, count(*) FILTER (WHERE k.action = 'moved' AND k.verdict <> 'phishing')::int AS spam, count(*) FILTER (WHERE k.action = 'moved' AND k.verdict = 'phishing')::int AS phishing ${CHECKS}`, p)).rows[0] : null;
  const phishing = scan?.phishing ? (await db.query(`SELECT k.created_at, k.from_address, k.subject ${CHECKS} AND k.action = 'moved' AND k.verdict = 'phishing' ORDER BY k.created_at DESC LIMIT 10`, p)).rows : [];

  // Besucher (Regel 153): Websites, die CMX One zählt
  const span = (await db.query(`SELECT $1::date::timestamp AT TIME ZONE '${regionTimeZone()}' AS from, $2::date::timestamp AT TIME ZONE '${regionTimeZone()}' AS to`, [period.start, period.end])).rows[0];
  const visitors = await Promise.all(instances.map((i) => statsForReport(config, i.stats_id, new Date(span.from), new Date(span.to))));

  return {
    sections: CONTACT_REPORT_SECTIONS.filter(want),
    customer: c.display_name,
    customerNumber: c.customer_number ?? '',
    period,
    instances: instances.map((i, n) => ({
      name: i.name,
      domain: i.domain,
      application: i.application,
      uptime: i.total ? { up: i.up, total: i.total } : null,
      updatesDone: i.updates_done,
      updatesOpen: i.updates_open,
      vulns: i.vulns,
      visitors: visitors[n]!,
    })),
    servers: servers.map((s) => ({
      name: s.name,
      hostname: s.hostname,
      securityUpdates: s.security_updates ?? null,
      rebootRequired: s.reboot_required ?? null,
      firewall: s.firewall,
      crowdsec: s.crowdsec,
      wazuh: s.wazuh,
      wafEvents: s.waf_events,
      blocked: s.blocked,
    })),
    tickets: { created: tk.created, closed: tk.closed, open: tk.open, list: ticketList.map((t) => ({ number: t.number ?? '', subject: t.subject, status: t.status, createdAt: new Date(t.created_at) })) },
    time: {
      minutes: entries.reduce((n, e) => n + e.minutes, 0),
      billableMinutes: entries.filter((e) => e.billable).reduce((n, e) => n + e.minutes, 0),
      list: entries.map((e) => ({ date: typeof e.entry_date === 'string' ? e.entry_date : ymd(e.entry_date), description: lightPreview(e.description), minutes: e.minutes, billable: e.billable })),
    },
    devices: devices.map((x) => ({ number: x.inventory_number, name: x.name, category: x.category })),
    mailscan: scan ? { mailboxes: boxes, checked: scan.checked, spam: scan.spam, phishing: scan.phishing, list: phishing.map((x) => ({ date: new Date(x.created_at), from: x.from_address, subject: x.subject })) } : null,
    warnings: want('warnings') ? await noticesBetween(db, period.start, period.end) : [],
    installation: new URL(config.publicOrigin).host,
  };
}

const TICKET_STATUS: Record<string, string> = { open: 'offen', in_progress: 'in Arbeit', waiting: 'wartet', closed: 'erledigt' };
const STATE: Record<string, string> = { active: 'aktiv', installed: 'installiert', inactive: 'nicht aktiv', not_installed: 'nicht installiert', ok: 'aktiv', no_permission: 'nicht lesbar', unknown: 'unbekannt' };
const stateColor = (s: string): Rgb => (s === 'active' || s === 'ok' ? OK : s === 'unknown' || s === 'no_permission' ? MUTED : s === 'installed' ? WARN : BAD);
const hours = (min: number) => `${(min / 60).toFixed(2).replace('.', ',')} h`;
const pctText = (u: { up: number; total: number } | null) => (u ? `${((100 * u.up) / u.total).toFixed(2).replace('.', ',')} %` : 'keine Messung');
const pctColor = (u: { up: number; total: number } | null): Rgb => {
  if (!u) return MUTED;
  const p = (100 * u.up) / u.total;
  return p >= 99.5 ? OK : p >= 98 ? WARN : BAD;
};

export function buildContactReportPdf(d: ContactReportData, now: Date): Buffer {
  const doc = new PdfDoc(`Kundenbericht ${d.customer} ${periodLabel(d.period)}`);
  const M = 48;
  const W = doc.width - 2 * M;
  const BOTTOM = doc.height - 60;
  let y = 0;
  const newPage = (first = false) => {
    doc.addPage();
    if (first) {
      doc.rect(0, 0, doc.width, 150, NAVY);
      doc.rect(0, 150, doc.width, 4, ACCENT);
      doc.text(M, 62, 'CMX ONE', { size: 10, bold: true, color: ACCENT });
      doc.text(M, 98, 'Kundenbericht', { size: 30, bold: true, color: [1, 1, 1] });
      doc.text(M, 124, `${d.customer} · ${periodLabel(d.period)}`, { size: 12, color: [0.8, 0.85, 0.95] });
      y = 186;
    } else {
      doc.rect(0, 0, doc.width, 6, NAVY);
      y = 48;
    }
  };
  const need = (h: number) => {
    if (y + h > BOTTOM) newPage();
  };
  const heading = (t: string) => {
    need(60);
    y += 10;
    doc.text(M, y, t, { size: 14, bold: true, color: NAVY });
    y += 8;
    doc.line(M, y, M + 40, y, ACCENT, 2);
    y += 18;
  };
  const sub = (t: string) => {
    need(40);
    y += 4;
    doc.text(M, y, t, { size: 11, bold: true, color: NAVY });
    y += 16;
  };
  const para = (t: string, o: { size?: number; color?: Rgb; bullet?: boolean } = {}) => {
    const size = o.size ?? 10;
    const lines = wrap(t, W - (o.bullet ? 12 : 0), size);
    need(lines.length * size * 1.45);
    lines.forEach((l, i) => {
      if (o.bullet && i === 0) doc.text(M, y, '•', { size, color: ACCENT, bold: true });
      doc.text(M + (o.bullet ? 12 : 0), y, l, { size, color: o.color });
      y += size * 1.45;
    });
  };
  const row = (label: string, value: string, color?: Rgb) => {
    need(20);
    doc.text(M, y, label, { size: 10, color: MUTED });
    doc.text(M + 190, y, value, { size: 10, bold: true, color: color ?? NAVY });
    y += 8;
    doc.line(M, y, M + W, y, LINE);
    y += 14;
  };
  /** Tabellenzeile: Spalten mit fester Breite, Text wird gekürzt */
  const cells = (cols: { text: string; w: number; bold?: boolean; color?: Rgb; right?: boolean }[], size = 9) => {
    need(18);
    let x = M;
    for (const c of cols) {
      const line = wrap(c.text, c.w - 6, size, c.bold)[0] ?? '';
      const t = line.length < c.text.length ? `${line.slice(0, Math.max(0, line.length - 1))}…` : line;
      doc.text(x, y, t, { size, bold: c.bold, color: c.color });
      x += c.w;
    }
    y += 7;
    doc.line(M, y, M + W, y, LINE);
    y += 12;
  };

  newPage(true);
  para(`${d.customerNumber ? `Kundennummer: ${d.customerNumber}  ·  ` : ''}Zeitraum: ${periodLabel(d.period)}  ·  Erstellt am ${dmy(now)}`, { size: 9, color: MUTED });
  y += 6;

  heading('Auf einen Blick');
  if (d.instances.length) row('Websites und Anwendungen', String(d.instances.length));
  if (d.servers.length) row('Server', String(d.servers.length));
  if (on(d, 'tickets')) row('Tickets neu / erledigt / offen', `${d.tickets.created} / ${d.tickets.closed} / ${d.tickets.open}`, d.tickets.open ? WARN : OK);
  if (on(d, 'hours')) row('Geleistete Stunden', d.time.minutes ? `${hours(d.time.minutes)} (davon verrechenbar ${hours(d.time.billableMinutes)})` : 'keine');
  if (d.devices.length) row('Geräte im Einsatz', String(d.devices.length));
  if (d.mailscan) row('Spam und Phishing abgefangen', String(d.mailscan.spam + d.mailscan.phishing));

  if (d.instances.length) {
    heading('Websites und Anwendungen');
    for (const i of d.instances) {
      sub(i.domain ? `${i.name} (${i.domain})` : i.name);
      row('Verfügbarkeit', pctText(i.uptime), pctColor(i.uptime));
      if (i.updatesOpen !== null) {
        row('Updates durchgeführt', String(i.updatesDone));
        row('Updates noch offen', String(i.updatesOpen), i.updatesOpen ? WARN : OK);
      }
      if (i.vulns !== null) row('Bekannte Sicherheitslücken', i.vulns ? String(i.vulns) : 'keine', i.vulns ? BAD : OK);
      if (i.visitors === 'error') row('Besucher', 'zurzeit nicht abrufbar', MUTED);
      else if (i.visitors) {
        // je Zeile ein Eintrag, lange Adressen gekürzt
        const top = (label: string, x: { name: string; visitors: number }[]) =>
          x.slice(0, 3).forEach((e, n) => {
            const line = wrap(e.name, W - 260, 10, true)[0] ?? '';
            row(n ? '' : label, `${line.length < e.name.length ? `${line}…` : line} (${regionNumber(e.visitors)})`);
          });
        row('Besucher', regionNumber(i.visitors.visitors));
        row('Seitenaufrufe', regionNumber(i.visitors.pageviews));
        top('Beliebteste Seiten', i.visitors.pages);
        top('Herkunft', i.visitors.sources);
      }
    }
  }

  if (d.servers.length) {
    heading('Server');
    for (const s of d.servers) {
      sub(s.hostname && s.hostname !== s.name ? `${s.name} (${s.hostname})` : s.name);
      row('Offene Sicherheits-Updates', s.securityUpdates === null ? 'unbekannt' : String(s.securityUpdates), s.securityUpdates === null ? MUTED : s.securityUpdates ? WARN : OK);
      if (s.rebootRequired !== null) row('Neustart nötig', s.rebootRequired ? 'ja' : 'nein', s.rebootRequired ? WARN : OK);
      row('Firewall', STATE[s.firewall] ?? s.firewall, stateColor(s.firewall));
      row('Angriffsschutz (CrowdSec)', STATE[s.crowdsec] ?? s.crowdsec, stateColor(s.crowdsec));
      row('Sicherheitsüberwachung (Wazuh)', STATE[s.wazuh] ?? s.wazuh, stateColor(s.wazuh));
      if (s.wafEvents) row('Abgewehrte Web-Angriffe', String(s.wafEvents));
      if (s.blocked) row('Gesperrte Adressen (aktuell)', String(s.blocked));
    }
  }

  if (on(d, 'tickets')) {
    heading('Tickets');
    if (!d.tickets.list.length) para('Im Zeitraum gab es keine Tickets.', { color: MUTED });
    else {
      cells([{ text: 'Nummer', w: 80, bold: true, color: MUTED }, { text: 'Betreff', w: W - 80 - 80 - 70, bold: true, color: MUTED }, { text: 'Eröffnet', w: 80, bold: true, color: MUTED }, { text: 'Status', w: 70, bold: true, color: MUTED }]);
      for (const t of d.tickets.list) cells([{ text: t.number || '–', w: 80 }, { text: t.subject, w: W - 80 - 80 - 70 }, { text: dmy(t.createdAt), w: 80 }, { text: TICKET_STATUS[t.status] ?? t.status, w: 70, color: t.status === 'closed' ? OK : NAVY }]);
    }
  }

  if (d.time.list.length) {
    heading('Geleistete Stunden');
    cells([{ text: 'Datum', w: 70, bold: true, color: MUTED }, { text: 'Tätigkeit', w: W - 70 - 60 - 80, bold: true, color: MUTED }, { text: 'Stunden', w: 60, bold: true, color: MUTED }, { text: 'Verrechenbar', w: 80, bold: true, color: MUTED }]);
    for (const e of d.time.list) cells([{ text: dmy(e.date), w: 70 }, { text: e.description || '–', w: W - 70 - 60 - 80 }, { text: hours(e.minutes), w: 60 }, { text: e.billable ? 'ja' : 'nein', w: 80, color: MUTED }]);
    cells([{ text: 'Total', w: 70, bold: true }, { text: `davon verrechenbar ${hours(d.time.billableMinutes)}`, w: W - 70 - 60 - 80, color: MUTED }, { text: hours(d.time.minutes), w: 60, bold: true }, { text: '', w: 80 }]);
  }

  if (d.devices.length) {
    heading('Geräte im Einsatz');
    cells([{ text: 'Inventarnummer', w: 110, bold: true, color: MUTED }, { text: 'Bezeichnung', w: W - 110 - 140, bold: true, color: MUTED }, { text: 'Kategorie', w: 140, bold: true, color: MUTED }]);
    for (const x of d.devices) cells([{ text: x.number, w: 110 }, { text: x.name, w: W - 110 - 140 }, { text: x.category || '–', w: 140 }]);
  }

  if (d.mailscan) {
    const m = d.mailscan;
    const n = (v: number) => regionNumber(v);
    heading('MailScan: Spam und Phishing');
    row(m.mailboxes === 1 ? 'Geschütztes Postfach' : 'Geschützte Postfächer', String(m.mailboxes));
    row('Geprüfte Mails', n(m.checked));
    row('Spam-Mails aussortiert', n(m.spam));
    row('Phishing-Versuche abgefangen', n(m.phishing), m.phishing ? WARN : OK);
    if (m.list.length) {
      y += 4;
      para('Phishing-Mails wollen Kennwörter oder Zahlungen erschleichen. Diese liegen im Spam-Ordner, bitte nicht öffnen und keine Links anklicken:', { size: 9, color: MUTED });
      y += 4;
      cells([{ text: 'Datum', w: 70, bold: true, color: MUTED }, { text: 'Absender', w: 180, bold: true, color: MUTED }, { text: 'Betreff', w: W - 250, bold: true, color: MUTED }]);
      for (const x of m.list) cells([{ text: dmy(x.date), w: 70 }, { text: x.from || '–', w: 180 }, { text: x.subject || '–', w: W - 250 }]);
      if (m.phishing > m.list.length) para(`Die ${m.list.length} neuesten von ${m.phishing}.`, { size: 8.5, color: MUTED });
    }
  }

  if (d.warnings.length) {
    heading('Aktuelle Warnungen');
    para('Davor warnte das Bundesamt für Cybersicherheit (BACS) in diesem Zeitraum. Ein Klick auf den Titel öffnet die Meldung.', { size: 9, color: MUTED });
    y += 6;
    for (const x of d.warnings) {
      const lines = wrap(x.title, W - 170, 9);
      need(lines.length * 13 + 14);
      doc.text(M, y, dmy(x.publishedOn), { size: 9 });
      doc.text(M + 70, y, SECURITY_NOTICE_KIND_TEXT[x.kind], { size: 9, color: MUTED });
      lines.forEach((l, i) => {
        doc.text(M + 170, y + i * 13, l, { size: 9, color: ACCENT });
        doc.link(M + 170, y + i * 13 - 9, textWidth(l, 9), 12, x.url);
      });
      y += (lines.length - 1) * 13 + 7;
      doc.line(M, y, M + W, y, LINE);
      y += 13;
    }
    y += 4;
    para('Unser Tipp: Öffnen Sie bei unerwarteten Nachrichten keine Links und geben Sie keine Kennwörter oder Kartendaten ein. Fragen Sie im Zweifel kurz bei uns nach.');
  }

  y += 10;
  para(`Erzeugt von CMX One (${d.installation}).`, { size: 8.5, color: MUTED });
  return doc.build(now);
}

const safeName = (s: string) => s.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Kontakt';
export const contactReportFileName = (customer: string, p: Period) => `Kundenbericht ${safeName(customer)} ${p.start} bis ${addDays(p.end, -1)}.pdf`;

/** Standard-E-Mail des Kontakts (wie Spalte E-Mail der Kontaktliste: Kontakt, sonst Hauptansprechpartner) */
export async function contactEmail(db: Queryable, contactId: string): Promise<string | null> {
  const r = (
    await db.query(
      `SELECT COALESCE(
         (SELECT value FROM contact_channel WHERE contact_id = $1 AND type = 'email' AND btrim(value) <> '' ORDER BY is_default DESC, position LIMIT 1),
         (SELECT ch.value FROM (SELECT id FROM contact_person WHERE contact_id = $1 ORDER BY is_default DESC, position LIMIT 1) p
            JOIN communication_channel ch ON ch.contact_person_id = p.id WHERE ch.type = 'email' AND btrim(ch.value) <> '' ORDER BY ch.position LIMIT 1)) AS email`,
      [contactId],
    )
  ).rows[0];
  const e = String(r?.email ?? '').trim();
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? e : null;
}

/**
 * Bericht erzeugen und ablegen. send = Lauf am 25.: als Bericht des Zeitraums vermerken (ersetzt einen früheren), an die
 * Standard-E-Mail senden; ohne Daten nur vermerken. Sonst nur die Datei (Knopf). Gibt die Datei-ID zurück (null = keine Daten).
 */
export async function createContactReport(db: Db, config: ServerConfig, contactId: string, period: Period, now = new Date(), send = true): Promise<string | null> {
  const { sections } = await contactReportSettings(db, contactId);
  const d = await contactReportData(db, config, contactId, period, sections);
  if (send && !hasData(d)) {
    await db.query('INSERT INTO contact_report (contact_id, period_start, file_id) VALUES ($1, $2, NULL) ON CONFLICT (contact_id, period_start) DO NOTHING', [contactId, period.start]);
    return null;
  }
  const content = buildContactReportPdf(d, now);
  const name = contactReportFileName(d.customer, period);
  const sha = createHash('sha256').update(content).digest();
  const key = randomUUID();
  await mkdir(join(config.storageDir, 'objects', key.slice(0, 2)), { recursive: true });
  await writeFile(objectPath(config.storageDir, key), content, { mode: 0o600 });
  let fileId: string;
  try {
    fileId = await withTx(db, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`contact_report:${contactId}`]);
      let folder = (await tx.query("SELECT id FROM folder WHERE area = 'files' AND parent_id IS NULL AND name = $1 LIMIT 1", [CONTACT_REPORT_FOLDER])).rows[0]?.id as string | undefined;
      if (!folder) {
        folder = randomUUID();
        await tx.query("INSERT INTO folder (id, name, parent_id, area) VALUES ($1, $2, NULL, 'files')", [folder, CONTACT_REPORT_FOLDER]);
      }
      const id = randomUUID();
      await tx.query(
        `INSERT INTO file (id, name, mime_type, size_bytes, sha256, storage_key, area, folder_id, created_by, updated_by)
         VALUES ($1, $2, 'application/pdf', $3, $4, $5, 'files', $6, NULL, NULL)`,
        [id, name, content.length, sha, key, folder],
      );
      await tx.query("INSERT INTO file_link (file_id, entity_type, entity_id) VALUES ($1, 'contact', $2) ON CONFLICT DO NOTHING", [id, contactId]);
      if (send) {
        const prev = (await tx.query('SELECT file_id FROM contact_report WHERE contact_id = $1 AND period_start = $2', [contactId, period.start])).rows[0]?.file_id;
        if (prev) await tx.query('UPDATE file SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL', [prev]);
        await tx.query(
          `INSERT INTO contact_report (contact_id, period_start, file_id) VALUES ($1, $2, $3)
           ON CONFLICT (contact_id, period_start) DO UPDATE SET file_id = $3, sent_to = NULL, sent_at = NULL, error = NULL, created_at = now()`,
          [contactId, period.start, id],
        );
      }
      await audit(tx, null, 'file', id, 'create', `${name} von CMX One erzeugt`);
      await enqueueText(tx, id, 1);
      return id;
    });
  } catch (e) {
    await rm(objectPath(config.storageDir, key), { force: true });
    throw e;
  }
  notifyText();
  if (!send) return fileId;
  const to = await contactEmail(db, contactId);
  if (!to) return fileId;
  const error = await mailReport(db, config, d, period, name, content, to);
  await db.query('UPDATE contact_report SET sent_to = $3, sent_at = CASE WHEN $4::text IS NULL THEN now() END, error = $4 WHERE contact_id = $1 AND period_start = $2', [contactId, period.start, to, error]);
  return fileId;
}

/** Bericht per E-Mail (SMTP-Konto der Alarme); gibt den Fehler zurück, null = gesendet */
async function mailReport(db: Db, config: ServerConfig, d: ContactReportData, period: Period, name: string, content: Buffer, to: string): Promise<string | null> {
  const smtp = await systemMailbox(db, new KeyRing(config.instanceKey), 'reports').catch(() => null);
  if (!smtp) return NO_SYSTEM_MAILBOX;
  const parts = [d.instances.length ? 'Websites' : '', d.servers.length ? 'Server' : '', on(d, 'tickets') ? 'Tickets' : '', d.time.minutes ? 'geleistete Stunden' : '', d.devices.length ? 'Geräte' : '', d.warnings.length ? 'aktuelle Warnungen' : ''].filter(Boolean);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} und ${parts[parts.length - 1]}` : (parts[0] ?? 'Übersicht');
  try {
    await (alarmHooks.transport ?? sendMail)(smtp.cfg, {
      from: smtp.from,
      to,
      subject: `Kundenbericht ${d.customer} – ${periodLabel(period)}`,
      text: `Guten Tag\n\nIm Anhang finden Sie Ihren Bericht für ${periodLabel(period)}: ${list}.\n\nFreundliche Grüsse\n${smtp.from.name}`,
      attachments: [{ name, mime: 'application/pdf', content }],
    });
    return null;
  } catch (e) {
    return ((e as Error).message || 'Versand fehlgeschlagen').slice(0, 300);
  }
}

/**
 * Test „Jetzt senden“ (Reiny 22.12.2026): Bericht vom letzten 25. bis heute mit den gewählten Abschnitten sofort an die
 * Standard-E-Mail des Kontakts senden. Legt die Datei ab, vermerkt aber keinen Monatsbericht – der Lauf am 25. bleibt fällig.
 */
export async function sendContactReportNow(db: Db, config: ServerConfig, contactId: string, now = new Date()): Promise<{ fileId: string; name: string; sentTo: string }> {
  const to = await contactEmail(db, contactId);
  if (!to) throw new ApiError('validation', 'Der Kontakt hat keine E-Mail-Adresse. Bitte zuerst eine eintragen.');
  const period = currentPeriod(now);
  const { sections } = await contactReportSettings(db, contactId);
  const d = await contactReportData(db, config, contactId, period, sections);
  const fileId = (await createContactReport(db, config, contactId, period, now, false))!;
  const name = (await db.query('SELECT name FROM file WHERE id = $1', [fileId])).rows[0].name as string;
  const key = (await db.query('SELECT storage_key FROM file WHERE id = $1', [fileId])).rows[0].storage_key as string;
  const content = await readFile(objectPath(config.storageDir, key));
  const error = await mailReport(db, config, d, period, name, content, to);
  if (error) throw new ApiError('unavailable', `Bericht nicht gesendet: ${error}`);
  return { fileId, name, sentTo: to };
}

/** Lauf (alle 5 Minuten): ab dem 25. je höchstens 10 aktivierte Kontakte ohne Bericht für den fälligen Zeitraum */
export async function contactReportTick(db: Db, config: ServerConfig, now = new Date(), log: (m: string) => void = () => undefined): Promise<number> {
  const period = duePeriod(now);
  if (!period) return 0;
  const due = (
    await db.query(
      `SELECT c.id FROM contact c JOIN contact_report_setting s ON s.contact_id = c.id AND s.enabled
        WHERE c.deleted_at IS NULL AND NOT c.archived AND NOT c.is_own_company
          AND NOT EXISTS (SELECT 1 FROM contact_report r WHERE r.contact_id = c.id AND r.period_start = $1)
        ORDER BY c.id LIMIT 10`,
      [period.start],
    )
  ).rows;
  for (const r of due) {
    await createContactReport(db, config, r.id, period, now).catch(async (e) => {
      log(`[kundenbericht] ${r.id}: ${(e as Error).message}`);
      // nicht endlos wiederholen: Fehler vermerken
      await db.query('INSERT INTO contact_report (contact_id, period_start, error) VALUES ($1, $2, $3) ON CONFLICT (contact_id, period_start) DO NOTHING', [r.id, period.start, ((e as Error).message || 'Fehler').slice(0, 300)]).catch(() => undefined);
    });
  }
  return due.length;
}

export function startContactReportWorker(db: Db, config: ServerConfig, log: (m: string) => void): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const loop = async () => {
    await contactReportTick(db, config, new Date(), log).catch((e) => log(`[kundenbericht] ${(e as Error).message}`));
    if (!stopped) timer = setTimeout(() => void loop(), 5 * 60_000);
  };
  timer = setTimeout(() => void loop(), 90_000);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
