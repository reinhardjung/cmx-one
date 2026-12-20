/**
 * Monatlicher Website-Bericht (Reiny 20.12.2026): PDF im CMX-Look mit Updates, Verfügbarkeit, Sicherungen und
 * Sicherheit. Ablage in Business → Dateien, Ordner „Website-Berichte“, der Datei des Kunden zugeordnet (Dateibezug
 * Kontakt) und der Instanz (wp_report). Ist an der Instanz eine E-Mail-Adresse eingetragen, geht der Bericht als
 * Anhang dorthin (SMTP-Konto der Alarme). Läuft am 1. jedes Monats für den Vormonat; je Instanz und Monat einmal.
 */
import { ApiError, WP_RUN_STATE_TEXT, WP_SEVERITY_TEXT, type WpRunState, type WpSeverity } from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { KeyRing } from '../auth/keys';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import { withTx, type Db } from '../db/pool';
import { enqueueText, notifyText } from '../documents/worker';
import { sendMail } from '../mail/smtp';
import { PdfDoc, wrap, type Rgb } from '../pdf/simple-pdf';
import { alarmHooks, systemSmtp } from '../routes/alarms';
import { objectPath } from '../routes/files';

export const REPORT_FOLDER = 'Website-Berichte';
const TZ = 'Europe/Zurich';

const NAVY: Rgb = [0.06, 0.12, 0.25];
const ACCENT: Rgb = [0.18, 0.55, 0.95];
const MUTED: Rgb = [0.42, 0.45, 0.52];
const LINE: Rgb = [0.85, 0.87, 0.9];
const OK: Rgb = [0.13, 0.6, 0.33];
const WARN: Rgb = [0.95, 0.6, 0.1];
const BAD: Rgb = [0.86, 0.2, 0.22];

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
const dmy = (d: Date | string) => {
  const s = typeof d === 'string' ? d : d.toLocaleDateString('sv-SE', { timeZone: TZ });
  return `${s.slice(8, 10)}.${s.slice(5, 7)}.${s.slice(0, 4)}`;
};

/** Monatsbeginn (YYYY-MM-01) des Vormonats bzw. des angegebenen Monats */
export function previousMonth(now: Date): string {
  const [y, m] = now.toLocaleDateString('sv-SE', { timeZone: TZ }).split('-').map(Number) as [number, number];
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  return `${py}-${String(pm).padStart(2, '0')}-01`;
}
const nextMonth = (month: string) => {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
};

export interface ReportData {
  domain: string;
  instanceName: string;
  customer: string | null;
  month: string;
  core: string;
  php: string;
  plugins: number;
  uptime: { up: number; total: number } | null;
  responseMs: number | null;
  runs: { at: Date; summary: string; state: WpRunState }[];
  backups: { count: number; latest: Date | null } | null;
  snapshots: number;
  vulns: { title: string; severity: WpSeverity; fixedIn: string | null; component: string }[];
  scan: { at: Date; findings: number } | null;
  updatesOpen: number;
  expiry: string | null;
  installation: string;
}

export async function reportData(db: Db, config: Pick<ServerConfig, 'publicOrigin'>, instanceId: string, month: string): Promise<ReportData> {
  const i = (await db.query('SELECT i.name, i.domain, c.display_name AS customer FROM instance i LEFT JOIN contact c ON c.id = i.contact_id AND c.deleted_at IS NULL WHERE i.id = $1 AND i.deleted_at IS NULL', [instanceId])).rows[0];
  if (!i) throw new ApiError('not_found', 'Instanz nicht gefunden.');
  const end = nextMonth(month);
  const s = (await db.query('SELECT * FROM wp_site WHERE instance_id = $1', [instanceId])).rows[0] ?? {};
  const plugins = Number((await db.query("SELECT count(*) FROM wp_component WHERE instance_id = $1 AND kind = 'plugin'", [instanceId])).rows[0].count);
  const updatesOpen = Number((await db.query('SELECT count(*) FROM wp_component WHERE instance_id = $1 AND update_version IS NOT NULL', [instanceId])).rows[0].count) + (s.core_update ? 1 : 0);
  const up = (await db.query('SELECT sum(up)::int AS up, sum(total)::int AS total FROM instance_uptime_day WHERE instance_id = $1 AND day >= $2 AND day < $3', [instanceId, month, end])).rows[0];
  const runs = (
    await db.query(
      `SELECT started_at, summary, state FROM wp_run WHERE instance_id = $1 AND kind IN ('update','restore') AND state <> 'running'
       AND (started_at AT TIME ZONE '${TZ}')::date >= $2 AND (started_at AT TIME ZONE '${TZ}')::date < $3 ORDER BY started_at`,
      [instanceId, month, end],
    )
  ).rows;
  const snapshots = Number((await db.query("SELECT count(*) FROM wp_run WHERE instance_id = $1 AND snapshot IS NOT NULL AND (started_at AT TIME ZONE 'Europe/Zurich')::date >= $2 AND (started_at AT TIME ZONE 'Europe/Zurich')::date < $3", [instanceId, month, end])).rows[0].count);
  const vulns = (await db.query("SELECT v.*, coalesce(c.name, v.slug) AS cname FROM wp_vuln v LEFT JOIN wp_component c ON c.instance_id = v.instance_id AND c.kind = v.kind AND c.slug = v.slug WHERE v.instance_id = $1 ORDER BY v.cvss DESC NULLS LAST", [instanceId])).rows;
  const scan = (await db.query('SELECT * FROM wp_scan WHERE instance_id = $1', [instanceId])).rows[0];
  const exp = (await db.query('SELECT expires_at FROM instance_domain_expiry WHERE instance_id = $1', [instanceId])).rows[0];
  const n = (a: unknown) => (Array.isArray(a) ? a.length : 0);
  return {
    domain: i.domain,
    instanceName: i.name,
    customer: i.customer ?? null,
    month,
    core: s.core ?? '',
    php: s.php ?? '',
    plugins,
    uptime: up?.total ? { up: up.up, total: up.total } : null,
    responseMs: s.health_ms ?? null,
    runs: runs.map((r) => ({ at: new Date(r.started_at), summary: r.summary, state: r.state })),
    backups: s.backup_count === null || s.backup_count === undefined ? null : { count: s.backup_count, latest: s.backup_latest ? new Date(s.backup_latest) : null },
    snapshots,
    vulns: vulns.map((v) => ({ title: v.title, severity: v.severity, fixedIn: v.fixed_in, component: v.kind === 'core' ? `WordPress ${v.version}` : `${v.cname} ${v.version}` })),
    scan: scan ? { at: new Date(scan.checked_at), findings: n(scan.core_modified) + n(scan.plugin_modified) + n(scan.uploads_php) + n(scan.patterns) + n(scan.clamav) } : null,
    updatesOpen,
    expiry: exp?.expires_at ? new Date(exp.expires_at).toISOString().slice(0, 10) : null,
    installation: new URL(config.publicOrigin).host,
  };
}

export function buildReportPdf(d: ReportData, now: Date): Buffer {
  const doc = new PdfDoc(`Website-Bericht ${d.domain} ${monthLabel(d.month)}`);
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
      doc.text(M, 98, 'Website-Bericht', { size: 30, bold: true, color: [1, 1, 1] });
      doc.text(M, 124, `${d.domain} · ${monthLabel(d.month)}`, { size: 12, color: [0.8, 0.85, 0.95] });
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
    need(40);
    y += 10;
    doc.text(M, y, t, { size: 14, bold: true, color: NAVY });
    y += 8;
    doc.line(M, y, M + 40, y, ACCENT, 2);
    y += 18;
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

  newPage(true);
  para(`${d.customer ? `Kunde: ${d.customer}  ·  ` : ''}Website: ${d.instanceName}  ·  Erstellt am ${dmy(now)}`, { size: 9, color: MUTED });
  y += 6;

  heading('Auf einen Blick');
  const pct = d.uptime ? (100 * d.uptime.up) / d.uptime.total : null;
  row('Verfügbarkeit', pct === null ? 'keine Messung' : `${pct.toFixed(2).replace('.', ',')} %`, pct === null ? MUTED : pct >= 99.5 ? OK : pct >= 98 ? WARN : BAD);
  row('Updates durchgeführt', String(d.runs.filter((r) => r.state === 'ok').length));
  row('Updates noch offen', String(d.updatesOpen), d.updatesOpen ? WARN : OK);
  row('Bekannte Sicherheitslücken', d.vulns.length ? String(d.vulns.length) : 'keine', d.vulns.length ? BAD : OK);
  row('Malware-Prüfung', d.scan ? (d.scan.findings ? `${d.scan.findings} Funde (${dmy(d.scan.at)})` : `ohne Funde (${dmy(d.scan.at)})`) : 'noch nicht geprüft', d.scan ? (d.scan.findings ? BAD : OK) : MUTED);
  row('Tägliche Sicherungen', d.backups ? `${d.backups.count} vorhanden${d.backups.latest ? `, letzte ${dmy(d.backups.latest)}` : ''}` : 'unbekannt', d.backups?.count ? OK : WARN);
  if (d.expiry) row('Domain läuft ab am', dmy(d.expiry));

  heading('Updates');
  if (!d.runs.length) para('In diesem Monat wurden keine Updates eingespielt.', { color: MUTED });
  for (const r of d.runs) para(`${dmy(r.at)}: ${r.summary} – ${WP_RUN_STATE_TEXT[r.state]}`, { bullet: true });
  para(`Vor jedem Update sichert CMX One Programm und Datenbank und prüft die Website danach. Schlägt die Prüfung fehl, wird automatisch zurückgesetzt. Update-Sicherungen in diesem Monat: ${d.snapshots}.`, { size: 9, color: MUTED });

  heading('Sicherheit');
  if (!d.vulns.length) para('Für die installierten Versionen von WordPress, Plugins und Themes sind keine Sicherheitslücken bekannt (Quelle: WPVulnerability).');
  for (const v of d.vulns) para(`${v.component}: ${v.title} (${WP_SEVERITY_TEXT[v.severity]})${v.fixedIn ? ` – behoben ab ${v.fixedIn}` : ' – noch keine Korrektur'}`, { bullet: true });

  heading('Technik');
  row('WordPress', d.core || 'unbekannt');
  row('PHP', d.php || 'unbekannt');
  row('Plugins', String(d.plugins));
  if (d.responseMs !== null) row('Antwortzeit Startseite', `${d.responseMs} ms`);

  y += 10;
  para(`Erzeugt von CMX One (${d.installation}).`, { size: 8.5, color: MUTED });
  return doc.build(now);
}

export const reportFileName = (domain: string, month: string) => `Website-Bericht ${domain} ${month.slice(0, 7)}.pdf`;

/**
 * Bericht erzeugen und ablegen. send = Monatsbericht: als Bericht des Monats vermerken (ersetzt einen früheren) und an die
 * eingetragene Adresse senden; sonst nur die Datei (Knopf „Bericht als PDF“). Gibt die Datei-ID zurück.
 */
export async function createReport(db: Db, config: ServerConfig, instanceId: string, month: string, now = new Date(), send = true): Promise<string> {
  const d = await reportData(db, config, instanceId, month);
  const content = buildReportPdf(d, now);
  const name = reportFileName(d.domain, month);
  const sha = createHash('sha256').update(content).digest();
  const key = randomUUID();
  await mkdir(join(config.storageDir, 'objects', key.slice(0, 2)), { recursive: true });
  await writeFile(objectPath(config.storageDir, key), content, { mode: 0o600 });
  let fileId: string;
  try {
    fileId = await withTx(db, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`wp_report:${instanceId}`]);
      let folder = (await tx.query("SELECT id FROM folder WHERE area = 'files' AND parent_id IS NULL AND name = $1 LIMIT 1", [REPORT_FOLDER])).rows[0]?.id as string | undefined;
      if (!folder) {
        folder = randomUUID();
        await tx.query("INSERT INTO folder (id, name, parent_id, area) VALUES ($1, $2, NULL, 'files')", [folder, REPORT_FOLDER]);
      }
      const id = randomUUID();
      await tx.query(
        `INSERT INTO file (id, name, mime_type, size_bytes, sha256, storage_key, area, folder_id, created_by, updated_by)
         VALUES ($1, $2, 'application/pdf', $3, $4, $5, 'files', $6, NULL, NULL)`,
        [id, name, content.length, sha, key, folder],
      );
      const contact = (await tx.query('SELECT i.contact_id FROM instance i JOIN contact c ON c.id = i.contact_id AND c.deleted_at IS NULL WHERE i.id = $1', [instanceId])).rows[0]?.contact_id;
      if (contact) await tx.query("INSERT INTO file_link (file_id, entity_type, entity_id) VALUES ($1, 'contact', $2) ON CONFLICT DO NOTHING", [id, contact]);
      // Monatsbericht (nicht die Vorschau über den Knopf): älteren Bericht desselben Monats in den Papierkorb
      if (send) {
        const prev = (await tx.query('SELECT file_id FROM wp_report WHERE instance_id = $1 AND month = $2', [instanceId, month])).rows[0]?.file_id;
        if (prev) await tx.query('UPDATE file SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL', [prev]);
        await tx.query(
          `INSERT INTO wp_report (instance_id, month, file_id, sent_to, sent_at, error) VALUES ($1, $2, $3, NULL, NULL, NULL)
           ON CONFLICT (instance_id, month) DO UPDATE SET file_id = $3, sent_to = NULL, sent_at = NULL, error = NULL, created_at = now()`,
          [instanceId, month, id],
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
  const to = (await db.query('SELECT report_email FROM wp_site WHERE instance_id = $1', [instanceId])).rows[0]?.report_email as string | undefined;
  if (send && to) {
    let error: string | null = null;
    const smtp = await systemSmtp(db, new KeyRing(config.instanceKey)).catch(() => null);
    if (!smtp) error = 'Kein SMTP-Konto für Systemnachrichten (Absender der Alarme).';
    else {
      try {
        await (alarmHooks.transport ?? sendMail)(smtp.cfg, {
          from: smtp.from,
          to,
          subject: `Website-Bericht ${d.domain} – ${monthLabel(month)}`,
          text: `Guten Tag\n\nIm Anhang finden Sie den Bericht zu Ihrer Website ${d.domain} für ${monthLabel(month)}: Updates, Verfügbarkeit, Sicherungen und Sicherheit.\n\nFreundliche Grüsse\n${smtp.from.name}`,
          attachments: [{ name, mime: 'application/pdf', content }],
        });
      } catch (e) {
        error = ((e as Error).message || 'Versand fehlgeschlagen').slice(0, 300);
      }
    }
    await db.query('UPDATE wp_report SET sent_to = $3, sent_at = CASE WHEN $4::text IS NULL THEN now() END, error = $4 WHERE instance_id = $1 AND month = $2', [instanceId, month, to, error]);
  }
  return fileId;
}

/** am 1. des Monats (bzw. danach, falls verpasst): Bericht des Vormonats je WordPress-Instanz */
export async function reportTick(db: Db, config: ServerConfig, now = new Date(), log: (m: string) => void = () => undefined): Promise<void> {
  const month = previousMonth(now);
  const due = (
    await db.query(
      `SELECT i.id FROM instance i JOIN wp_site s ON s.instance_id = i.id
       WHERE i.deleted_at IS NULL AND i.application ~* '^\\s*wordpress' AND s.checked_at IS NOT NULL AND s.checked_at < $1::date + interval '1 month'
         AND NOT EXISTS (SELECT 1 FROM wp_report r WHERE r.instance_id = i.id AND r.month = $1)
       LIMIT 5`,
      [month],
    )
  ).rows;
  for (const r of due) await createReport(db, config, r.id, month, now).catch((e) => log(`[wp] Bericht ${r.id}: ${(e as Error).message}`));
}
