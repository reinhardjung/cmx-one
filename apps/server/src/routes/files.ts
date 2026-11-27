import { ApiError, type FileArea, type FileRecord } from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx } from '../db/pool';
import { checkLookupTypes } from '../engine/lookups';
import { loadRecords, requirePerm } from '../engine/repo';
import { UUID_RE } from '../engine/values';
import { files, writeFileLinks } from '../entities';
import { RawResponse, type Router } from '../http/http';

/** Aus Sicherheitsgründen nicht angenommene Dateitypen (wie Mock-Adapter, R08). */
export const BLOCKED_EXT = /\.(exe|bat|cmd|sh|ps1|msi|com|scr|js|jar|vbs|hta|dll)$/i;
const AREAS: FileArea[] = ['files', 'images', 'videos', 'projects', 'support', 'emails', 'business', 'office', 'dms'];
const MIME_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/i;

/** Objektpfad ausschliesslich aus serverseitig erzeugtem Schlüssel – nie aus Benutzereingaben. */
export const objectPath = (storageDir: string, key: string) => {
  if (!UUID_RE.test(key)) throw new Error('Ungültiger Objektschlüssel');
  return join(storageDir, 'objects', key.slice(0, 2), key);
};

export function sanitizeFileName(raw: string): string {
  const name = raw.normalize('NFC').replace(/[\u0000-\u001f\u007f/\\]/g, '_').replace(/^\.+/, '').trim().slice(0, 255);
  if (!name) throw new ApiError('validation', 'Dateiname fehlt.');
  return name;
}

export function registerFileRoutes(r: Router, { db, config }: AppDeps): void {
  r.post('/api/v1/files/upload', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'files.write');
    let name: string;
    try {
      name = sanitizeFileName(decodeURIComponent(String(req.raw.headers['x-file-name'] ?? '')));
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError('validation', 'Ungültiger Dateiname.');
    }
    if (BLOCKED_EXT.test(name)) throw new ApiError('validation', `${name}: Dateityp ist aus Sicherheitsgründen nicht erlaubt.`);
    const declared = Number(req.raw.headers['content-length'] ?? NaN);
    if (Number.isFinite(declared) && declared > config.maxUploadBytes) throw new ApiError('validation', `${name}: Datei ist grösser als ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB.`);
    const ct = String(req.raw.headers['content-type'] ?? '').split(';')[0]!.trim();
    const mime = MIME_RE.test(ct) ? ct.toLowerCase() : 'application/octet-stream';
    const areaParam = req.query.get('area');
    const area: FileArea = areaParam && AREAS.includes(areaParam as FileArea) ? (areaParam as FileArea) : mime.startsWith('image/') ? 'images' : mime.startsWith('video/') ? 'videos' : 'files';
    const folderId = req.query.get('folderId') || null;
    if (folderId && !UUID_RE.test(folderId)) throw new ApiError('validation', 'Ungültiger Ordner.');
    const links = req.query.getAll('link');
    const tagIds = req.query.getAll('tag');
    if (tagIds.some((t) => !UUID_RE.test(t))) throw new ApiError('validation', 'Ungültiger Tag.');

    // Streamen mit Grössenlimit und Prüfsumme; erst nach erfolgreicher DB-Transaktion an den Zielort verschieben
    const key = randomUUID();
    const tmpDir = join(config.storageDir, 'tmp');
    await mkdir(tmpDir, { recursive: true });
    const tmp = join(tmpDir, key);
    const hash = createHash('sha256');
    let size = 0;
    const guard = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        size += chunk.length;
        if (size > config.maxUploadBytes) return cb(new ApiError('validation', `${name}: Datei ist grösser als ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB.`));
        hash.update(chunk);
        cb(null, chunk);
      },
    });
    try {
      await pipeline(req.raw, guard, createWriteStream(tmp, { flags: 'wx', mode: 0o600 }));
    } catch (e) {
      await rm(tmp, { force: true });
      if (e instanceof ApiError) throw e;
      throw new ApiError('unavailable', 'Upload abgebrochen.');
    }
    const final = objectPath(config.storageDir, key);
    try {
      const rec = await withTx(db, async (tx) => {
        const errs = await checkLookupTypes(tx, tagIds.map((id) => ({ id, type: 'file.tag' as const, path: 'tagIds' })));
        if (errs.length) throw new ApiError('validation', 'Ungültiger Tag.', errs);
        // G37: Wiederherstellung mit fester ID aus einer Datensicherung
        const wanted = req.query.get('id');
        if (wanted && !UUID_RE.test(wanted)) throw new ApiError('validation', 'Ungültige Datei-ID.');
        if (wanted && (await tx.query('SELECT 1 FROM file WHERE id = $1', [wanted])).rowCount) throw new ApiError('conflict', `${name}: Datei mit dieser ID existiert bereits.`);
        const id = wanted ? wanted.toLowerCase() : randomUUID();
        await tx.query(
          `INSERT INTO file (id, name, mime_type, size_bytes, sha256, storage_key, area, folder_id, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
          [id, name, mime, size, hash.digest(), key, area, folderId, actor.user.id],
        );
        for (const t of new Set(tagIds)) await tx.query('INSERT INTO file_tag (file_id, lookup_id) VALUES ($1, $2)', [id, t]);
        if (links.length) await writeFileLinks(tx, id, links);
        await audit(tx, actor, 'file', id, 'create', `${name} hochgeladen`);
        await mkdir(join(config.storageDir, 'objects', key.slice(0, 2)), { recursive: true });
        await rename(tmp, final);
        const [f] = await loadRecords<FileRecord>(tx, files as never, [id], actor);
        return f;
      });
      return rec;
    } catch (e) {
      await rm(tmp, { force: true });
      await rm(final, { force: true });
      throw e;
    }
  });

  r.get('/api/v1/files/:id/content', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'files.read');
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Datei nicht gefunden.');
    const row = (await db.query('SELECT name, mime_type, size_bytes, storage_key FROM file WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
    if (!row) throw new ApiError('not_found', 'Datei nicht gefunden.');
    const path = objectPath(config.storageDir, row.storage_key);
    await stat(path).catch(() => {
      throw new ApiError('not_found', 'Dateiinhalt fehlt im Speicher.');
    });
    const inline = /^image\/(png|jpe?g|gif|webp|avif)$/.test(row.mime_type);
    const encoded = encodeURIComponent(row.name);
    return new RawResponse(
      200,
      {
        'Content-Type': inline ? row.mime_type : 'application/octet-stream',
        'Content-Length': String(row.size_bytes),
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encoded}`,
        'Cache-Control': 'private, no-store',
      },
      createReadStream(path),
    );
  });
}
