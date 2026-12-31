/**
 * Systemdokumente: die Handbücher, die CMX One mitbringt und selbst pflegt (Dateien → Support → „Handbücher“, Regel 180).
 * Beim Start wird jedes Dokument mit seiner Inhalts-Prüfsumme verglichen: fehlt es oder hat sich der Inhalt
 * geändert, entsteht die Datei bzw. eine neue Version (frühere bleiben in den Dateiversionen). Einmal gelöscht, kommt
 * ein Dokument nicht wieder (Regel 143); aus dem Papierkorb geholt, wird es wieder gepflegt. Wer eine Datei oder den
 * Ordner umbenennt oder verschiebt, behält das so. Ohne Benutzer (created_by/updated_by leer, Protokoll „System“),
 * damit es schon vor dem ersten Administrator läuft.
 *
 * Neues Handbuch: PDF nach docs/handbuecher legen und hier eintragen. Neue Fassung: PDF ersetzen, Schlüssel lassen.
 */
import { randomUUID, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Tx } from '../db/pool';
import { enqueueText, notifyText } from '../documents/worker';
import { MAX_FILE_REVISIONS, objectPath } from '../routes/files';
import { alertRulesHash, ALERT_RULES_FILE_NAME, buildAlertRulesPdf } from './alert-rules-pdf';

export const SYSTEM_FOLDER = 'Handbücher';
export const HANDBOOK_FOLDER_KEY = 'handbooks';
const MIME = 'application/pdf';

interface SystemDoc {
  /** bleibt für immer gleich: daran erkennt CMX das Dokument bei einer neuen Fassung */
  key: string;
  name: string;
  /** Prüfsumme des Inhalts und der Inhalt selbst */
  load: (now: Date, cfg: Pick<ServerConfig, 'publicOrigin'>) => Promise<{ hash: Buffer; build: () => Buffer }>;
}

/** Im Abbild /app/handbuecher neben /app/dist, in der Entwicklung docs/handbuecher (Tiefen wie bei webscan/run.ts) */
export function handbookDir(from: string = import.meta.url): string {
  for (const p of ['../handbuecher/', '../../handbuecher/', '../../../../docs/handbuecher/', '../../../docs/handbuecher/']) {
    const dir = fileURLToPath(new URL(p, from));
    if (existsSync(dir)) return dir;
  }
  throw new Error('Handbücher fehlen in dieser Installation.');
}

/** Mitgeliefertes PDF aus docs/handbuecher */
const handbook = (key: string, name: string, file: string): SystemDoc => ({
  key,
  name,
  load: async () => {
    const content = await readFile(join(handbookDir(), file));
    return { hash: createHash('sha256').update(content).digest(), build: () => content };
  },
});

export const SYSTEM_DOCS: SystemDoc[] = [
  { key: 'alert-rules', name: ALERT_RULES_FILE_NAME, load: async (now, cfg) => ({ hash: alertRulesHash(), build: () => buildAlertRulesPdf(now, new URL(cfg.publicOrigin).host) }) },
  handbook('installation', 'CMX One installieren.pdf', 'installation.pdf'),
  handbook('web-firewall', 'Web-Firewall, Ports und Sicherheits-Tickets.pdf', 'web-firewall.pdf'),
  handbook('backup', 'Sicherung und Wiederherstellung.pdf', 'backup.pdf'),
  handbook('network-plan', 'Globaler Netzwerkplan.pdf', 'netzwerkplan.pdf'),
];

/** Ordner „Handbücher“ im Bereich Support; ein gleichnamiger von Hand wird weiterverwendet */
async function handbookFolder(tx: Tx): Promise<{ id: string; area: string }> {
  await tx.query("SELECT pg_advisory_xact_lock(hashtext('cmx.handbooks_folder'))");
  const known = (await tx.query('SELECT id, area FROM folder WHERE auto_key = $1', [HANDBOOK_FOLDER_KEY])).rows[0];
  if (known) return known;
  const same = (await tx.query("SELECT id, area FROM folder WHERE area = 'support' AND parent_id IS NULL AND lower(normalize(name, NFC)) = lower($1) LIMIT 1", [SYSTEM_FOLDER])).rows[0];
  if (same) {
    await tx.query('UPDATE folder SET auto_key = $2 WHERE id = $1 AND auto_key IS NULL', [same.id, HANDBOOK_FOLDER_KEY]);
    return same;
  }
  const id = randomUUID();
  await tx.query("INSERT INTO folder (id, name, parent_id, area, auto_key) VALUES ($1, $2, NULL, 'support', $3)", [id, SYSTEM_FOLDER, HANDBOOK_FOLDER_KEY]);
  return { id, area: 'support' };
}

/** Ergebnis je Dokument: created | updated | unchanged | deleted */
export async function syncSystemDocuments(db: Db, config: Pick<ServerConfig, 'storageDir' | 'publicOrigin'>, now = new Date()): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const d of SYSTEM_DOCS) {
    const { hash, build } = await d.load(now, config);
    const row = (await db.query('SELECT s.content_hash, s.file_id, f.id AS live FROM system_document s LEFT JOIN file f ON f.id = s.file_id AND f.deleted_at IS NULL WHERE s.key = $1', [d.key])).rows[0];
    if (row?.live && Buffer.compare(row.content_hash, hash) === 0) {
      out[d.key] = 'unchanged';
      continue;
    }
    if (row && !row.live) {
      out[d.key] = 'deleted';
      continue;
    }
    const content = build();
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
          const folder = await handbookFolder(tx);
          const id = randomUUID();
          await tx.query(
            `INSERT INTO file (id, name, mime_type, size_bytes, sha256, storage_key, area, folder_id, created_by, updated_by)
             VALUES ($1, $2, $3, $4, $5, $6, $8, $7, NULL, NULL)`,
            [id, d.name, MIME, content.length, sha, key, folder.id, folder.area],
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
          [cur.id, key, MIME, content.length, sha],
        );
        await tx.query('UPDATE system_document SET content_hash = $2, updated_at = now() WHERE key = $1', [d.key, hash]);
        const removed = (
          await tx.query(
            'DELETE FROM file_revision WHERE file_id = $1 AND revision NOT IN (SELECT revision FROM file_revision WHERE file_id = $1 ORDER BY revision DESC LIMIT $2) RETURNING storage_key',
            [cur.id, MAX_FILE_REVISIONS],
          )
        ).rows.map((x) => x.storage_key as string);
        await audit(tx, null, 'file', cur.id, 'update', `${d.name}: neue Version ${cur.revision + 1} (Inhalt geändert)`);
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
