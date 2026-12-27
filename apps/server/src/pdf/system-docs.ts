/**
 * Systemdokumente: Dateien, die CMX One selbst im Modul Dateien pflegt (Ablage „Dateien“, Ordner „CMX One“).
 * Beim Start wird jedes Dokument mit seiner Inhalts-Prüfsumme verglichen: fehlt es oder hat sich der Inhalt
 * geändert, entsteht die Datei bzw. eine neue Version (frühere bleiben in den Dateiversionen). Einmal gelöscht, kommt
 * ein Dokument nicht wieder (Regel 143); aus dem Papierkorb geholt, wird es wieder gepflegt. Ohne Benutzer
 * (created_by/updated_by leer, Protokoll „System“), damit es schon vor dem ersten Administrator läuft.
 */
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import { withTx, type Db } from '../db/pool';
import { enqueueText, notifyText } from '../documents/worker';
import { MAX_FILE_REVISIONS, objectPath } from '../routes/files';
import { alertRulesHash, ALERT_RULES_FILE_NAME, buildAlertRulesPdf } from './alert-rules-pdf';

export const SYSTEM_FOLDER = 'CMX One';

interface SystemDoc {
  key: string;
  name: string;
  mime: string;
  hash: () => Buffer;
  build: (now: Date, cfg: Pick<ServerConfig, 'publicOrigin'>) => Buffer;
}

export const SYSTEM_DOCS: SystemDoc[] = [
  {
    key: 'alert-rules',
    name: ALERT_RULES_FILE_NAME,
    mime: 'application/pdf',
    hash: alertRulesHash,
    build: (now, cfg) => buildAlertRulesPdf(now, new URL(cfg.publicOrigin).host),
  },
];

/** Ergebnis je Dokument: created | updated | unchanged | deleted */
export async function syncSystemDocuments(db: Db, config: Pick<ServerConfig, 'storageDir' | 'publicOrigin'>, now = new Date()): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const d of SYSTEM_DOCS) {
    const hash = d.hash();
    const row = (await db.query('SELECT s.content_hash, s.file_id, f.id AS live FROM system_document s LEFT JOIN file f ON f.id = s.file_id AND f.deleted_at IS NULL WHERE s.key = $1', [d.key])).rows[0];
    if (row?.live && Buffer.compare(row.content_hash, hash) === 0) {
      out[d.key] = 'unchanged';
      continue;
    }
    if (row && !row.live) {
      out[d.key] = 'deleted';
      continue;
    }
    const content = d.build(now, config);
    const sha = createHash('sha256').update(content).digest();
    const key = randomUUID();
    await mkdir(join(config.storageDir, 'objects', key.slice(0, 2)), { recursive: true });
    await writeFile(objectPath(config.storageDir, key), content, { mode: 0o600 });
    try {
      const result = await withTx(db, async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`system_document:${d.key}`]);
        const cur = (await tx.query('SELECT s.content_hash, f.* FROM system_document s JOIN file f ON f.id = s.file_id AND f.deleted_at IS NULL WHERE s.key = $1 FOR UPDATE OF f', [d.key])).rows[0];
        if (cur && Buffer.compare(cur.content_hash, hash) === 0) return { state: 'unchanged', removed: [key] };
        if (!cur) {
          let folder = (await tx.query("SELECT id FROM folder WHERE area = 'files' AND parent_id IS NULL AND name = $1 LIMIT 1", [SYSTEM_FOLDER])).rows[0]?.id as string | undefined;
          if (!folder) {
            folder = randomUUID();
            await tx.query("INSERT INTO folder (id, name, parent_id, area) VALUES ($1, $2, NULL, 'files')", [folder, SYSTEM_FOLDER]);
          }
          const id = randomUUID();
          await tx.query(
            `INSERT INTO file (id, name, mime_type, size_bytes, sha256, storage_key, area, folder_id, created_by, updated_by)
             VALUES ($1, $2, $3, $4, $5, $6, 'files', $7, NULL, NULL)`,
            [id, d.name, d.mime, content.length, sha, key, folder],
          );
          await tx.query(
            'INSERT INTO system_document (key, file_id, content_hash) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET file_id = $2, content_hash = $3, updated_at = now()',
            [d.key, id, hash],
          );
          await audit(tx, null, 'file', id, 'create', `${d.name} von CMX One erzeugt`);
          await enqueueText(tx, id, 1);
          return { state: 'created', removed: [] as string[] };
        }
        // neue Version derselben Datei (wie „Neue Version hochladen“, aber ohne Benutzer)
        const since = (await tx.query('SELECT replaced_at FROM file_revision WHERE file_id = $1 ORDER BY revision DESC LIMIT 1', [cur.id])).rows[0];
        await tx.query(
          `INSERT INTO file_revision (file_id, revision, mime_type, size_bytes, sha256, storage_key, created_at, created_by, replaced_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NULL)`,
          [cur.id, cur.revision, cur.mime_type, cur.size_bytes, cur.sha256, cur.storage_key, since?.replaced_at ?? cur.uploaded_at, since ? null : cur.created_by],
        );
        await tx.query(
          'UPDATE file SET storage_key = $2, mime_type = $3, size_bytes = $4, sha256 = $5, revision = revision + 1, version = version + 1, modified_at = now(), updated_at = now(), updated_by = NULL WHERE id = $1',
          [cur.id, key, d.mime, content.length, sha],
        );
        await tx.query('UPDATE system_document SET content_hash = $2, updated_at = now() WHERE key = $1', [d.key, hash]);
        const removed = (
          await tx.query(
            'DELETE FROM file_revision WHERE file_id = $1 AND revision NOT IN (SELECT revision FROM file_revision WHERE file_id = $1 ORDER BY revision DESC LIMIT $2) RETURNING storage_key',
            [cur.id, MAX_FILE_REVISIONS],
          )
        ).rows.map((x) => x.storage_key as string);
        await audit(tx, null, 'file', cur.id, 'update', `${d.name}: neue Version ${cur.revision + 1} (Regeln geändert)`);
        await enqueueText(tx, cur.id, cur.revision + 1);
        return { state: 'updated', removed };
      });
      for (const k of result.removed) await rm(objectPath(config.storageDir, k), { force: true });
      if (result.state !== 'unchanged') notifyText();
      out[d.key] = result.state;
    } catch (e) {
      await rm(objectPath(config.storageDir, key), { force: true });
      throw e;
    }
  }
  return out;
}

/** Beim Start einmal (mit Wiederholung, falls die Datenbank noch nicht bereit ist) */
export function startSystemDocuments(db: Db, config: Pick<ServerConfig, 'storageDir' | 'publicOrigin'>, log: (m: string) => void): void {
  let tries = 0;
  const run = () =>
    syncSystemDocuments(db, config).then(
      (r) => {
        const changed = Object.entries(r).filter(([, s]) => s !== 'unchanged' && s !== 'deleted');
        if (changed.length) log(`Systemdokumente: ${changed.map(([k, s]) => `${k} ${s}`).join(', ')}`);
      },
      (e) => {
        log(`Systemdokumente: ${(e as Error).message}`);
        if (++tries < 5) setTimeout(run, 30_000 * tries).unref();
      },
    );
  void run();
}
