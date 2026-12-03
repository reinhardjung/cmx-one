/**
 * 6.4 Verarbeitung wie Altversion (Jobs/Worker + Documents/Processing): ein Auftrag je Datei und Inhaltsversion,
 * Lease gegen hängende Läufe, begrenzte Wiederholung, ein Dokument zugleich je Serverprozess.
 * Der Text gilt immer nur für die Version, für die er erkannt wurde; Berechtigungen prüft weiterhin die Suche.
 */
import type { FileProcessing, ProcessingStatus } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { ServerConfig } from '../config';
import type { Db, Queryable } from '../db/pool';
import { objectPath } from '../routes/files';
import { extractText, supportsText, TextExtractionError, ToolMissingError } from './extract';

export const MAX_ATTEMPTS = 3;
const wake = new EventEmitter();
wake.setMaxListeners(50);

/** Datei (aktuelle Inhaltsversion) einplanen; bisheriger Text gilt nicht mehr. */
export async function enqueueText(q: Queryable, fileId: string, revision: number, forceOcr = false): Promise<void> {
  await q.query(
    `INSERT INTO file_text (file_id, revision, status, force_ocr, content, attempts, error, lease_until, updated_at)
     VALUES ($1, $2, 'queued', $3, '', 0, NULL, NULL, now())
     ON CONFLICT (file_id) DO UPDATE SET revision = $2, status = 'queued', force_ocr = $3, content = '', attempts = 0, error = NULL, lease_until = NULL, updated_at = now()`,
    [fileId, revision, forceOcr],
  );
}

/** Wartenden Worker sofort wecken (nach Commit aufrufen) */
export const notifyText = () => void wake.emit('job');

export async function processingOf(q: Queryable, fileId: string): Promise<FileProcessing | null> {
  const f = (await q.query('SELECT name, mime_type, revision FROM file WHERE id = $1 AND deleted_at IS NULL', [fileId])).rows[0];
  if (!f) return null;
  const t = (await q.query('SELECT status, revision, attempts, error, updated_at, char_length(content) AS chars FROM file_text WHERE file_id = $1', [fileId])).rows[0];
  if (!t || t.revision !== f.revision)
    return { status: supportsText(f.name, f.mime_type) ? 'queued' : 'unsupported', revision: f.revision, attempts: 0, error: null, updatedAt: null, chars: 0 };
  return { status: t.status as ProcessingStatus, revision: t.revision, attempts: t.attempts, error: t.error, updatedAt: new Date(t.updated_at).toISOString(), chars: Number(t.chars) };
}

/** Nächsten Auftrag holen und verarbeiten; false = nichts zu tun */
export async function processNextText(db: Db, config: Pick<ServerConfig, 'storageDir' | 'ocr'>, log: (m: string) => void = () => undefined): Promise<boolean> {
  const leaseSeconds = config.ocr.timeoutSeconds + 120;
  const job = (
    await db.query(
      `UPDATE file_text SET status = 'running', attempts = attempts + 1, lease_until = now() + make_interval(secs => $1), updated_at = now()
       WHERE file_id = (
         SELECT ft.file_id FROM file_text ft JOIN file f ON f.id = ft.file_id
         WHERE f.deleted_at IS NULL AND (ft.status = 'queued' OR (ft.status = 'running' AND ft.lease_until < now()))
         ORDER BY ft.updated_at LIMIT 1 FOR UPDATE OF ft SKIP LOCKED)
       RETURNING file_id, revision, force_ocr, attempts`,
      [leaseSeconds],
    )
  ).rows[0] as { file_id: string; revision: number; force_ocr: boolean; attempts: number } | undefined;
  if (!job) return false;
  const finish = (status: ProcessingStatus, content: string, error: string | null) =>
    db.query(`UPDATE file_text SET status = $3, content = $4, error = $5, lease_until = NULL, updated_at = now() WHERE file_id = $1 AND revision = $2 AND status = 'running'`, [
      job.file_id,
      job.revision,
      status,
      content,
      error,
    ]);
  const f = (await db.query('SELECT name, mime_type, storage_key, revision FROM file WHERE id = $1', [job.file_id])).rows[0];
  if (!f) return true;
  if (f.revision !== job.revision) {
    await enqueueText(db, job.file_id, f.revision);
    return true;
  }
  if (!supportsText(f.name, f.mime_type)) {
    await finish('unsupported', '', null);
    return true;
  }
  const workDir = join(config.storageDir, 'tmp', `ocr-${randomUUID()}`);
  await mkdir(workDir, { recursive: true, mode: 0o700 });
  try {
    const r = await extractText(config.ocr, { name: f.name, mimeType: f.mime_type, path: objectPath(config.storageDir, f.storage_key), workDir, forceOcr: job.force_ocr });
    await finish(r.ocr ? 'done' : 'not_needed', r.text, null);
  } catch (e) {
    if (e instanceof ToolMissingError) await finish('unsupported', '', 'Texterkennung (OCR) ist auf diesem Server nicht installiert.');
    else if (e instanceof TextExtractionError) await finish('failed', '', e.message);
    else {
      log(`[ocr] ${job.file_id}: ${(e as Error).message}`);
      // unerwarteter Fehler: begrenzt wiederholen
      if (job.attempts < MAX_ATTEMPTS) await db.query(`UPDATE file_text SET status = 'queued', lease_until = NULL, updated_at = now() + interval '30 seconds' WHERE file_id = $1 AND revision = $2 AND status = 'running'`, [job.file_id, job.revision]);
      else await finish('failed', '', 'Dokument konnte nicht sicher verarbeitet werden.');
    }
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
  return true;
}

/** Hintergrundverarbeitung im Serverprozess: sofort nach Upload, sonst alle 15 s */
export function startTextWorker(db: Db, config: Pick<ServerConfig, 'storageDir' | 'ocr'>, log: (m: string) => void): () => void {
  let stopped = false;
  let running = false;
  let timer: NodeJS.Timeout | null = null;
  const run = async () => {
    if (running || stopped) return;
    running = true;
    try {
      while (!stopped && (await processNextText(db, config, log)));
    } catch (e) {
      log(`[ocr] Warteschlange: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const tick = () => {
    void run();
    if (!stopped) timer = setTimeout(tick, 15_000);
  };
  const onJob = () => void run();
  wake.on('job', onJob);
  timer = setTimeout(tick, 2_000);
  return () => {
    stopped = true;
    wake.off('job', onJob);
    if (timer) clearTimeout(timer);
  };
}
