/**
 * Virenschutz (Regel 188, Reiny 31.12.2026): prüft alles, was in CMX One hineinkommt, bevor es gespeichert wird.
 * - Fund: Die Datei wird nicht angenommen, die Person erfährt es sofort, dazu ein System-Ticket.
 * - ClamAV antwortet nicht: Die Datei wird angenommen und vorgemerkt, die Prüfung folgt (startVirusWorker). Ein Fund
 *   sperrt sie dann: Der Inhalt liegt unter quarantine/ statt objects/, gelöscht wird nichts.
 * - Dateien von vor dem Virenschutz bleiben unberührt; ohne CMX_CLAMAV ist alles wie bisher.
 */
import { ApiError, regionTimeZone } from '@cmx/contracts';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { ServerConfig } from '../config';
import type { Db, Queryable } from '../db/pool';
import { KeyRing } from '../auth/keys';
import { alreadyReported } from '../platform/auto-entry';
import { alarmIntake } from '../routes/alarms';
import { ClamdUnavailable, scanBuffer, scanFile, signatureDate, type ClamdTarget, type Verdict } from './clamd';

/** solange wartet ein Upload; das tägliche Laden neuer Signaturen dauert auf kleinen Servern bis etwa 30 Sekunden */
const UPLOAD_TIMEOUT_MS = 45_000;
const LATER_TIMEOUT_MS = 600_000;
const DOWN_MINUTES = 30;
const OLD_DAYS = 7;
/** so lange dürfen Signaturen nach dem Einrichten alt sein: Das Abbild bringt ältere mit, die neuen gelten nach wenigen Minuten */
const OLD_GRACE_MINUTES = 120;
export const virusHooks: { uploadTimeoutMs?: number } = {};

export class VirusFound extends ApiError {
  constructor(
    readonly fileName: string,
    readonly signature: string,
  ) {
    super('validation', `${fileName}: In dieser Datei steckt ein Virus (${signature}). Sie wurde nicht gespeichert.`);
  }
}

type VirusConfig = Pick<ServerConfig, 'storageDir'> & { clamav?: ClamdTarget | null };
export type VirusContext = { db: Db; config: ServerConfig; source: string; by?: string };

const quarantinePath = (storageDir: string, key: string) => join(storageDir, 'quarantine', key);
const objectPathOf = (storageDir: string, key: string) => join(storageDir, 'objects', key.slice(0, 2), key);
export const isQuarantined = (storageDir: string, key: string) => stat(quarantinePath(storageDir, key)).then(() => true, () => false);

async function verdict(config: VirusConfig, run: (t: ClamdTarget, ms: number) => Promise<Verdict>): Promise<Verdict | 'later'> {
  if (!config.clamav) return { state: 'clean' };
  try {
    return await run(config.clamav, virusHooks.uploadTimeoutMs ?? UPLOAD_TIMEOUT_MS);
  } catch (e) {
    if (e instanceof ClamdUnavailable) return 'later';
    throw e;
  }
}

/** für die Prüfung vormerken (bzw. festhalten, dass die Datei zu gross zum Prüfen ist) */
export const queueScan = (q: Queryable, key: string, name: string, source: string, state: 'pending' | 'skipped' = 'pending') =>
  q.query('INSERT INTO virus_scan (storage_key, name, source, state) VALUES ($1, $2, $3, $4) ON CONFLICT (storage_key) DO NOTHING', [key, name.slice(0, 255), source, state]);

/** Hochgeladene Datei (noch im Ordner tmp) prüfen; wirft VirusFound. Die Datei löscht der Aufrufer. */
export async function guardFile(ctx: VirusContext, path: string, key: string, name: string): Promise<void> {
  const v = await verdict(ctx.config, (t, ms) => scanFile(t, path, ms));
  if (v === 'later') return void (await queueScan(ctx.db, key, name, ctx.source));
  if (v.state === 'skipped') return void (await queueScan(ctx.db, key, name, ctx.source, 'skipped'));
  if (v.state === 'infected') await refuse(ctx, name, v.signature);
}

/** Inhalt im Arbeitsspeicher prüfen; wirft VirusFound. Rückgabe false = nicht geprüft (mit `queueScan` nachholen) */
export async function guardBuffer(ctx: VirusContext, data: Buffer, name: string): Promise<boolean> {
  const v = await verdict(ctx.config, (t, ms) => scanBuffer(t, data, ms));
  if (v === 'later') return false;
  if (v.state === 'infected') await refuse(ctx, name, v.signature);
  return true;
}

async function refuse(ctx: VirusContext, name: string, signature: string): Promise<never> {
  await report(ctx.db, ctx.config, `virus:upload:${ctx.source}`, {
    resource: name,
    summary: `Datei mit Virus abgewiesen (${name})`.slice(0, 200),
    what: `CMX One hat eine Datei mit einem Virus abgewiesen. Sie wurde nicht gespeichert, in CMX One ist nichts zu bereinigen.`,
    todo: 'Prüfe, woher die Datei stammt, und untersuche das Gerät, von dem sie kam. Bist du sicher, dass es ein Fehlalarm ist, lade die Datei als ZIP mit Kennwort hoch. Schliesse danach das Ticket.',
    details: [`Datei: ${name}`, `Virus: ${signature}`, `Weg: ${ctx.source}`, ...(ctx.by ? [`Von: ${ctx.by}`] : [])],
  }, false);
  throw new VirusFound(name, signature);
}

/** System-Ticket. `once`: solange eines zum selben Schlüssel offen ist, nichts weiter (Regel 163); sonst Kommentar im offenen Ticket */
export async function report(db: Db, config: ServerConfig, key: string, t: { resource: string; summary: string; what: string; todo: string; details: string[]; severity?: 'warning' | 'critical' }, once = true): Promise<void> {
  if (once) {
    const inc = (await db.query("SELECT i.state, t.status AS t_status, t.deleted_at AS t_deleted FROM alarm_incident i LEFT JOIN ticket t ON t.id = i.ticket_id WHERE i.source = 'system' AND i.incident_key = $1", [key])).rows[0];
    if (alreadyReported(inc)) return;
  }
  await alarmIntake(db, config)(
    'system',
    { schema: 1, event_id: `${key}:firing:${Date.now()}`, incident_key: key, state: 'firing', severity: 'warning', ...t },
    new KeyRing(config.instanceKey),
  ).catch((e: Error) => console.error(`[virenschutz] Ticket: ${e.message}`));
}
async function resolve(db: Db, config: ServerConfig, key: string, resource: string, summary: string): Promise<void> {
  if (!(await db.query("SELECT 1 FROM alarm_incident WHERE source = 'system' AND incident_key = $1 AND state = 'firing'", [key])).rowCount) return;
  await alarmIntake(db, config)(
    'system',
    { schema: 1, event_id: `${key}:resolved:${Date.now()}`, incident_key: key, resource, summary, message: summary, state: 'resolved', severity: 'info', channels: [], close_ticket: true },
    new KeyRing(config.instanceKey),
  ).catch(() => undefined);
}

/* --------------------------------------------------------------------------------------- Nachholen und sperren */
/** gespeicherten Inhalt und gleiche Kopien davon sperren */
async function quarantine(db: Db, config: ServerConfig, row: { storage_key: string; name: string; source: string }, signature: string): Promise<void> {
  const same = (
    await db.query(
      `WITH a AS (SELECT f.id, f.name, f.sha256, f.storage_key FROM file f UNION ALL SELECT f.id, f.name, r.sha256, r.storage_key FROM file_revision r JOIN file f ON f.id = r.file_id)
       SELECT DISTINCT ON (storage_key) id, name, storage_key FROM a WHERE storage_key = $1 OR sha256 IN (SELECT sha256 FROM a WHERE storage_key = $1)`,
      [row.storage_key],
    )
  ).rows as { id: string; name: string; storage_key: string }[];
  await mkdir(join(config.storageDir, 'quarantine'), { recursive: true, mode: 0o700 });
  for (const key of new Set([row.storage_key, ...same.map((x) => x.storage_key)])) {
    const locked = await db.query(
      `INSERT INTO virus_scan (storage_key, name, source, state, signature, checked_at) VALUES ($1, $2, $3, 'infected', $4, now())
       ON CONFLICT (storage_key) DO UPDATE SET state = 'infected', signature = $4, checked_at = now() WHERE virus_scan.state <> 'released'`,
      [key, row.name, row.source, signature],
    );
    if (locked.rowCount) await rename(objectPathOf(config.storageDir, key), quarantinePath(config.storageDir, key)).catch(() => undefined);
  }
  const file = same.find((x) => x.storage_key === row.storage_key) ?? same[0];
  const name = row.name || file?.name || 'Datei im Tresor';
  await report(db, config, `virus:file:${row.storage_key}`, {
    resource: name,
    summary: `Datei mit Virus gesperrt (${name})`.slice(0, 200),
    what: 'CMX One konnte diese Datei erst nach dem Hochladen prüfen und hat darin einen Virus gefunden. Sie ist gesperrt: Niemand kann sie öffnen oder herunterladen. Gelöscht ist sie nicht.',
    todo: 'Lösche die Datei in CMX One und frage nach, ob sie jemand schon heruntergeladen hat. Bist du sicher, dass es ein Fehlalarm ist, gib sie bei der Datei wieder frei. Schliesse danach das Ticket.',
    details: [`Datei: ${name}`, `Virus: ${signature}`, `Weg: ${row.source}`, ...(file ? [`In CMX One: ${config.publicOrigin}/#/files/${file.id}`] : [])],
    severity: 'critical',
  });
}

/** Sperre aufheben (Fehlalarm, nur Administration) – für alle Fassungen dieser Datei */
export async function releaseFile(db: Db, storageDir: string, fileId: string): Promise<number> {
  const rows = (
    await db.query(
      `UPDATE virus_scan SET state = 'released' WHERE state = 'infected' AND storage_key IN (SELECT storage_key FROM file WHERE id = $1 UNION ALL SELECT storage_key FROM file_revision WHERE file_id = $1) RETURNING storage_key`,
      [fileId],
    )
  ).rows as { storage_key: string }[];
  for (const { storage_key: key } of rows) {
    await mkdir(join(storageDir, 'objects', key.slice(0, 2)), { recursive: true });
    await rename(quarantinePath(storageDir, key), objectPathOf(storageDir, key)).catch(() => undefined);
  }
  return rows.length;
}

/** Zustand der aktuellen Fassung für die Datei-Ansicht */
export async function virusStateOf(q: Queryable, fileId: string): Promise<{ state: 'pending' | 'infected'; signature: string } | null> {
  const r = (await q.query("SELECT v.state, v.signature FROM virus_scan v JOIN file f ON f.storage_key = v.storage_key WHERE f.id = $1 AND v.state IN ('pending','infected')", [fileId])).rows[0];
  return r ? { state: r.state, signature: r.signature } : null;
}

/** seit wann ClamAV nicht antwortet (nur im Arbeitsspeicher: nach einem Neustart beginnt die Frist neu) */
let downSince: number | null = null;
/** seit wann die Signaturen zu alt sind (ebenso) */
let oldSince: number | null = null;

/** Ein Durchgang: Erreichbarkeit und Signaturen, dann alles Vorgemerkte prüfen und Reste entfernen */
export async function virusTick(db: Db, config: ServerConfig, now = Date.now()): Promise<void> {
  if (!config.clamav) return;
  let signatures: Date | null;
  try {
    signatures = await signatureDate(config.clamav, virusHooks.uploadTimeoutMs);
  } catch {
    downSince ??= now;
    if (now - downSince >= DOWN_MINUTES * 60_000)
      await report(db, config, 'virus:down', {
        resource: 'Virenschutz',
        summary: 'Der Virenschutz antwortet nicht',
        what: `ClamAV antwortet seit mindestens ${DOWN_MINUTES} Minuten nicht. Neue Dateien werden angenommen und später geprüft. E-Mails kommen ungeprüft an.`,
        todo: 'Meist fehlt dem Server Arbeitsspeicher: ClamAV braucht dauernd etwa 1 GB. Gib dem Server mehr Arbeitsspeicher oder schalte den Virenschutz unter System → Pakete aus. Das Ticket schliesst sich von selbst, sobald ClamAV wieder antwortet.',
        details: ['Dienst: clamav'],
      });
    return;
  }
  downSince = null;
  await resolve(db, config, 'virus:down', 'Virenschutz', 'Der Virenschutz antwortet wieder');
  const old = !!signatures && now - signatures.getTime() > OLD_DAYS * 86_400_000;
  oldSince = old ? (oldSince ?? now) : null;
  if (signatures && oldSince !== null && now - oldSince >= OLD_GRACE_MINUTES * 60_000)
    await report(db, config, 'virus:old', {
      resource: 'Virenschutz',
      summary: 'Der Virenschutz bekommt keine neuen Signaturen',
      what: `Die Virensignaturen sind älter als ${OLD_DAYS} Tage. Neue Viren erkennt ClamAV damit nicht.`,
      todo: 'Prüfe, ob der Server database.clamav.net erreicht (ausgehend, Port 443). Das Ticket schliesst sich von selbst, sobald neue Signaturen da sind.',
      details: [`Stand der Signaturen: ${signatures.toLocaleDateString('de-CH', { timeZone: regionTimeZone() })}`],
    });
  else if (signatures && !old) await resolve(db, config, 'virus:old', 'Virenschutz', 'Der Virenschutz hat neue Signaturen');

  const rows = (await db.query("SELECT storage_key, name, source, created_at FROM virus_scan WHERE state = 'pending' ORDER BY created_at LIMIT 200")).rows;
  for (const row of rows) {
    const path = objectPathOf(config.storageDir, row.storage_key);
    if (!(await stat(path).catch(() => null))) {
      // Upload noch unterwegs oder abgebrochen
      if (now - new Date(row.created_at).getTime() > 3_600_000) await db.query("DELETE FROM virus_scan WHERE storage_key = $1 AND state = 'pending'", [row.storage_key]);
      continue;
    }
    let v: Verdict;
    try {
      v = await scanFile(config.clamav, path, LATER_TIMEOUT_MS);
    } catch (e) {
      if (!(e instanceof ClamdUnavailable)) throw e;
      // ans Ende der Reihe, damit eine einzelne Datei die übrigen nicht aufhält
      await db.query("UPDATE virus_scan SET created_at = now() WHERE storage_key = $1 AND state = 'pending'", [row.storage_key]);
      return;
    }
    if (v.state === 'infected') await quarantine(db, config, row, v.signature);
    else if (v.state === 'skipped') await db.query("UPDATE virus_scan SET state = 'skipped', checked_at = now() WHERE storage_key = $1", [row.storage_key]);
    else await db.query("DELETE FROM virus_scan WHERE storage_key = $1 AND state = 'pending'", [row.storage_key]);
  }
  // Gesperrtes, dessen Datei endgültig gelöscht ist, samt Inhalt entfernen
  const gone = await db.query(
    `DELETE FROM virus_scan v WHERE v.state <> 'pending' AND v.created_at < now() - interval '1 hour'
       AND NOT EXISTS (SELECT 1 FROM file WHERE storage_key = v.storage_key) AND NOT EXISTS (SELECT 1 FROM file_revision WHERE storage_key = v.storage_key) RETURNING storage_key`,
  );
  for (const g of gone.rows) await rm(quarantinePath(config.storageDir, g.storage_key), { force: true });
}

export function startVirusWorker(db: Db, config: ServerConfig, log: (m: string) => void): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    await virusTick(db, config).catch((e: Error) => log(`[virenschutz] ${e.message}`));
    running = false;
  };
  const t = setInterval(() => void tick(), 60_000);
  t.unref();
  return () => clearInterval(t);
}
