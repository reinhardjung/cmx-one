/**
 * Netzwerkdokumentation am Kontakt (Reiny 20.12.2026): ZIP von cmx-netscan.sh (oder die inventur.json) hochladen,
 * CMX druckt das PDF mit Chromium und legt es in Business → Dateien, Ordner „Netzwerkdokumentationen“, dem Kontakt
 * zugeordnet ab.
 */
import { ApiError, readZip, type NetscanDocResult, type NetscanReport } from '@cmx/contracts';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import { enqueueText, notifyText } from '../documents/worker';
import type { Actor } from '../engine/types';
import { objectPath } from '../routes/files';
import { chromiumPath } from '../wordpress/visual';
import { baueDoku, pruefeInventur, type Inventur } from './doku';

export const NETSCAN_FOLDER = 'Netzwerkdokumentationen';
export const NETSCAN_MAX_BYTES = 50 * 1024 * 1024;

/** Testersatz: HTML → PDF */
export const netscanHooks: { pdf?: (html: string) => Promise<Buffer> } = {};

/** inventur.json aus ZIP (erste Datei, die auf inventur.json endet) oder direkt als JSON */
export async function ladeInventur(raw: Buffer): Promise<Inventur> {
  let text: string;
  if (raw.length >= 4 && raw.readUInt32LE(0) === 0x04034b50) {
    let entries;
    try {
      entries = await readZip(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
    } catch {
      throw new ApiError('validation', 'Die ZIP-Datei lässt sich nicht lesen.');
    }
    const hit = entries.find((x) => x.name.endsWith('inventur.json'));
    if (!hit) throw new ApiError('validation', 'Keine inventur.json in der ZIP-Datei gefunden.');
    text = new TextDecoder().decode(hit.data);
  } else text = raw.toString('utf8');
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new ApiError('validation', 'Die Datei ist weder eine ZIP-Datei von cmx-netscan noch eine inventur.json.');
  }
  try {
    return pruefeInventur(data);
  } catch (e) {
    throw new ApiError('validation', (e as Error).message);
  }
}

/** HTML mit Chromium (headless) als PDF drucken; Seitengrösse kommt aus @page (A4 quer) */
export async function druckePdf(html: string): Promise<Buffer> {
  if (netscanHooks.pdf) return netscanHooks.pdf(html);
  const bin = chromiumPath();
  if (!bin) throw new ApiError('unavailable', 'Chromium fehlt auf dem Server – das PDF kann nicht erstellt werden.');
  const dir = await mkdtemp(join(tmpdir(), 'cmx-netscan-'));
  const src = join(dir, 'doku.html');
  const out = join(dir, 'doku.pdf');
  try {
    await writeFile(src, html, { mode: 0o600 });
    await new Promise<void>((resolve, reject) =>
      execFile(
        bin,
        ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', '--disable-extensions', '--disable-background-networking', `--user-data-dir=${dir}/profile`, '--no-pdf-header-footer', '--virtual-time-budget=5000', `--print-to-pdf=${out}`, `file://${src}`],
        { timeout: 90_000, maxBuffer: 4 * 1024 * 1024 },
        (err) => (err && !existsSync(out) ? reject(err) : resolve()),
      ),
    );
    if (!existsSync(out)) throw new Error('kein PDF');
    return await readFile(out);
  } catch {
    throw new ApiError('unavailable', 'Das PDF konnte nicht erstellt werden (Chromium).');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const dateiname = (name: string, erstellt: string) => {
  const sauber = name.replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim() || 'Netz';
  return `Netzwerkdokumentation ${sauber} ${erstellt.slice(0, 10)}.pdf`;
};

/** Datei in Dateien → <Ordner> (wird bei Bedarf angelegt) ablegen, wahlweise einem Kontakt zugeordnet; auch für WebScan */
export async function legeAb(db: Db, config: Pick<ServerConfig, 'storageDir'>, actor: Actor, contactId: string | null, x: { folder: string; name: string; mime: string; content: Buffer; summary: string }): Promise<string> {
  const sha = createHash('sha256').update(x.content).digest();
  const key = randomUUID();
  await mkdir(join(config.storageDir, 'objects', key.slice(0, 2)), { recursive: true });
  await writeFile(objectPath(config.storageDir, key), x.content, { mode: 0o600 });
  let fileId: string;
  try {
    fileId = await withTx(db, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`folder:${x.folder}`]);
      let folder = (await tx.query("SELECT id FROM folder WHERE area = 'files' AND parent_id IS NULL AND name = $1 LIMIT 1", [x.folder])).rows[0]?.id as string | undefined;
      if (!folder) {
        folder = randomUUID();
        await tx.query("INSERT INTO folder (id, name, parent_id, area) VALUES ($1, $2, NULL, 'files')", [folder, x.folder]);
      }
      const id = randomUUID();
      await tx.query(
        `INSERT INTO file (id, name, mime_type, size_bytes, sha256, storage_key, area, folder_id, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, 'files', $7, $8, $8)`,
        [id, x.name, x.mime, x.content.length, sha, key, folder, actor.user.id],
      );
      if (contactId) await tx.query("INSERT INTO file_link (file_id, entity_type, entity_id) VALUES ($1, 'contact', $2) ON CONFLICT DO NOTHING", [id, contactId]);
      await audit(tx, actor, 'file', id, 'create', x.summary);
      if (x.mime === 'application/pdf') await enqueueText(tx, id, 1);
      return id;
    });
  } catch (e) {
    await rm(objectPath(config.storageDir, key), { force: true });
    throw e;
  }
  notifyText();
  return fileId;
}

/** Dokumentation erzeugen und ablegen, wahlweise beim Kontakt (contactId null = Seite „NetScan“) */
export async function createNetscanDoc(db: Db, config: ServerConfig, actor: Actor, contactId: string | null, raw: Buffer): Promise<NetscanDocResult> {
  const contact = contactId ? (await db.query('SELECT display_name FROM contact WHERE id = $1 AND deleted_at IS NULL', [contactId])).rows[0] : null;
  if (contactId && !contact) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
  const inv = await ladeInventur(raw);
  const doku = baueDoku(inv, contact?.display_name || 'Netz');
  const content = await druckePdf(doku.html);
  const name = dateiname(doku.name, inv.erstellt);
  const fileId = await legeAb(db, config, actor, contactId, { folder: NETSCAN_FOLDER, name, mime: 'application/pdf', content, summary: `${name} aus cmx-netscan erstellt (${doku.geraete} Geräte, ${doku.hinweise} Hinweise)` });
  return { fileId, name, devices: doku.geraete, findings: doku.hinweise };
}

/** alle Netzwerkdokumentationen, auch die am Kontakt erstellten */
export async function netscanReports(q: Queryable): Promise<NetscanReport[]> {
  const rows = (
    await q.query(
      `SELECT f.id, f.name, f.created_at FROM file f JOIN folder d ON d.id = f.folder_id
       WHERE d.area = 'files' AND d.parent_id IS NULL AND d.name = $1 AND f.mime_type = 'application/pdf' AND f.deleted_at IS NULL AND NOT f.archived
       ORDER BY f.created_at DESC LIMIT 100`,
      [NETSCAN_FOLDER],
    )
  ).rows;
  return rows.map((r) => ({ id: r.id, name: r.name, createdAt: new Date(r.created_at).toISOString() }));
}
