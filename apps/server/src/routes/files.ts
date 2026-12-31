import { ApiError, type FileArea, type FileRecord, type FileRevision, type Folder } from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { copyFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { actorOf, type AppDeps } from '../app';
import type { Actor } from '../engine/types';
import { audit } from '../audit';
import { withTx, type Db, type Tx } from '../db/pool';
import { checkLookupTypes } from '../engine/lookups';
import { loadRecords, requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import { files, writeFileLinks } from '../entities';
import { RawResponse, type Router } from '../http/http';
import { enqueueText, notifyText, processingOf } from '../documents/worker';
import { guardFile, isQuarantined, releaseFile, virusStateOf, type VirusContext } from '../virus/guard';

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


/** Request-Body mit Grössenlimit und SHA-256 in eine temporäre Datei streamen und auf Viren prüfen (Schlüssel serverseitig erzeugt). */
export async function receiveObject(body: NodeJS.ReadableStream, name: string, config: { storageDir: string; maxUploadBytes: number }, virus: VirusContext) {
  const key = randomUUID();
  const tmpDir = join(config.storageDir, 'tmp');
  await mkdir(tmpDir, { recursive: true });
  const tmp = join(tmpDir, key);
  const hash = createHash('sha256');
  let size = 0;
  const tooBig = () => new ApiError('validation', `${name}: Datei ist grösser als ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB.`);
  const guard = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length;
      if (size > config.maxUploadBytes) return cb(tooBig());
      hash.update(chunk);
      cb(null, chunk);
    },
  });
  try {
    await pipeline(body, guard, createWriteStream(tmp, { flags: 'wx', mode: 0o600 }));
  } catch (e) {
    await rm(tmp, { force: true });
    if (e instanceof ApiError) throw e;
    throw new ApiError('unavailable', 'Upload abgebrochen.');
  }
  await guardFile(virus, tmp, key, name).catch(async (e) => {
    await rm(tmp, { force: true });
    throw e;
  });
  return { key, tmp, size, sha256: hash.digest() };
}

/** Temporäre Datei an ihren endgültigen Objektpfad verschieben. */
export async function placeObject(storageDir: string, tmp: string, key: string) {
  await mkdir(join(storageDir, 'objects', key.slice(0, 2)), { recursive: true });
  await rename(tmp, objectPath(storageDir, key));
}

const INLINE_MIME = /^(image\/(png|jpe?g|gif|webp|avif)|video\/(mp4|webm|ogg|quicktime)|audio\/(mpeg|mp4|ogg|webm|wav|x-wav|flac|aac))$/;
/** 6.4 Höchstens so viele frühere Versionen je Datei; ältere werden endgültig entfernt. */
export const MAX_FILE_REVISIONS = 20;

/** Einfacher „Range: bytes=a-b“ (ein Bereich, RFC 9110); ungültig → null, nicht erfüllbar → 'unsatisfiable'. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'unsatisfiable' {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start: number;
  let end: number;
  if (m[1] === '') {
    const n = Number(m[2]);
    if (!n) return 'unsatisfiable';
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    if (start >= size) return 'unsatisfiable';
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
    if (end < start) return null;
  }
  if (start >= size || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return 'unsatisfiable';
  return { start, end };
}

/** Objekt als Download bzw. inline (Bilder, Videos, Audio) mit Range-Unterstützung ausliefern. */
export async function serveObject(storageDir: string, key: string, meta: { name: string; mimeType: string; sizeBytes: number }, rangeHeader: string | undefined, forceDownload = false): Promise<RawResponse> {
  const path = objectPath(storageDir, key);
  const st = await stat(path).catch(async () => {
    if (await isQuarantined(storageDir, key)) throw new ApiError('forbidden', 'Diese Datei ist gesperrt: Der Virenschutz hat darin einen Virus gefunden.');
    throw new ApiError('not_found', 'Dateiinhalt fehlt im Speicher.');
  });
  const size = st.size;
  const inline = !forceDownload && INLINE_MIME.test(meta.mimeType);
  const headers: Record<string, string> = {
    'Content-Type': inline ? meta.mimeType : 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
    'Cache-Control': 'private, no-store',
    'Accept-Ranges': 'bytes',
    // Direkt geöffnete Inhalte laufen ohne Skripte und ohne Zugriff auf CMX
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox",
  };
  const range = parseRange(rangeHeader, size);
  if (range === 'unsatisfiable') return new RawResponse(416, { ...headers, 'Content-Range': `bytes */${size}` }, null);
  if (range) {
    return new RawResponse(206, { ...headers, 'Content-Length': String(range.end - range.start + 1), 'Content-Range': `bytes ${range.start}-${range.end}/${size}` }, createReadStream(path, { start: range.start, end: range.end }));
  }
  return new RawResponse(200, { ...headers, 'Content-Length': String(size) }, createReadStream(path));
}

const IF_MATCH = (h: string | string[] | undefined) => {
  const v = String(Array.isArray(h) ? h[0] : (h ?? '')).replace(/^W\//, '').replace(/"/g, '').trim();
  return /^\d{1,9}$/.test(v) ? Number(v) : null;
};

/** 6.4 WebDAV-Sperre eines anderen Clients auf der Datei (oder einem Ordner darüber mit Tiefe „unendlich“) → 423 wie Altversion */
export async function assertNotDavLocked(tx: Tx, fileId: string): Promise<void> {
  const locked = await tx.query(
    `WITH RECURSIVE f AS (SELECT id, area, folder_id FROM file WHERE id = $1),
       up AS (SELECT fo.id, fo.parent_id FROM folder fo JOIN f ON fo.id = f.folder_id UNION ALL SELECT fo.id, fo.parent_id FROM folder fo JOIN up ON fo.id = up.parent_id)
     SELECT 1 FROM dav_lock l, f WHERE l.expires_at > now() AND (l.file_id = f.id OR (l.depth_infinity AND (l.folder_id IN (SELECT id FROM up) OR (l.folder_id IS NULL AND l.file_id IS NULL AND l.area = f.area)))) LIMIT 1`,
    [fileId],
  );
  if (locked.rowCount) throw new ApiError('conflict', 'Die Datei ist durch einen WebDAV-Client gesperrt (z. B. in Office geöffnet). Bitte später erneut versuchen.');
}

/**
 * 6.4 Inhalt ersetzen (neue Version) bzw. früheren Inhalt wiederherstellen – immer in einer Transaktion.
 * expectedVersion null: ohne Versionsprüfung (WebDAV, Prüfung dort über ETag/Sperren). Rückgabe true = Inhalt unverändert.
 */
export async function newFileRevision(
  db: Db,
  storageDir: string,
  actor: Actor,
  id: string,
  expectedVersion: number | null,
  next: { key: string; mime: string | null; size: number; sha256: Buffer },
  summary: (n: number) => string,
  opts: { davLocksChecked?: boolean } = {},
): Promise<boolean> {
  const outcome = await withTx(db, async (tx) => {
    const cur = (await tx.query('SELECT * FROM file WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0];
    if (!cur) throw new ApiError('not_found', 'Datei nicht gefunden.');
    if (expectedVersion !== null && cur.version !== expectedVersion) throw new ApiError('conflict', `„${cur.name}“ wurde inzwischen geändert. Bitte neu laden und erneut versuchen.`);
    if (!opts.davLocksChecked) await assertNotDavLocked(tx, id);
    if (Buffer.compare(cur.sha256, next.sha256) === 0) return { unchanged: true, removed: [] as string[] };
    // WebDAV legt Dateien vor dem Schreiben leer an (LOCK auf neue Adresse): die leere erste Fassung wird ersetzt, nicht versioniert
    if (cur.revision === 1 && Number(cur.size_bytes) === 0 && cur.created_by === actor.user.id && Date.now() - new Date(cur.uploaded_at).getTime() < 3_600_000) {
      await tx.query('UPDATE file SET storage_key = $2, mime_type = $3, size_bytes = $4, sha256 = $5, version = version + 1, modified_at = now(), updated_at = now(), updated_by = $6 WHERE id = $1', [
        id,
        next.key,
        next.mime ?? cur.mime_type,
        next.size,
        next.sha256,
        actor.user.id,
      ]);
      await enqueueText(tx, id, 1);
      return { unchanged: false, removed: [cur.storage_key as string] };
    }
    const since = (await tx.query('SELECT replaced_at, replaced_by FROM file_revision WHERE file_id = $1 ORDER BY revision DESC LIMIT 1', [id])).rows[0];
    await tx.query(
      `INSERT INTO file_revision (file_id, revision, mime_type, size_bytes, sha256, storage_key, created_at, created_by, replaced_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, cur.revision, cur.mime_type, cur.size_bytes, cur.sha256, cur.storage_key, since?.replaced_at ?? cur.uploaded_at, since ? since.replaced_by : cur.created_by, actor.user.id],
    );
    await tx.query(
      'UPDATE file SET storage_key = $2, mime_type = $3, size_bytes = $4, sha256 = $5, revision = revision + 1, version = version + 1, modified_at = now(), updated_at = now(), updated_by = $6 WHERE id = $1',
      [id, next.key, next.mime ?? cur.mime_type, next.size, next.sha256, actor.user.id],
    );
    // Älteste Versionen über der Grenze endgültig entfernen (Inhalt nach erfolgreicher Transaktion)
    const removed = (
      await tx.query(
        'DELETE FROM file_revision WHERE file_id = $1 AND revision NOT IN (SELECT revision FROM file_revision WHERE file_id = $1 ORDER BY revision DESC LIMIT $2) RETURNING storage_key',
        [id, MAX_FILE_REVISIONS],
      )
    ).rows.map((x) => x.storage_key as string);
    await audit(tx, actor, 'file', id, 'update', summary(cur.revision + 1));
    await enqueueText(tx, id, cur.revision + 1);
    return { unchanged: false, removed };
  });
  if (!outcome.unchanged) notifyText();
  for (const k of outcome.removed) {
    const still = await db.query('SELECT 1 FROM file WHERE storage_key = $1 UNION ALL SELECT 1 FROM file_revision WHERE storage_key = $1 LIMIT 1', [k]);
    if (!still.rowCount) await rm(objectPath(storageDir, k), { force: true });
  }
  return outcome.unchanged;
}

/** Datei anlegen (Upload, WebDAV); Inhalt liegt bereits unter `key` bzw. wird vom Aufrufer nach Erfolg platziert. */
export async function insertFile(
  tx: Tx,
  actor: Actor,
  f: { id?: string; name: string; mime: string; size: number; sha256: Buffer; key: string; area: FileArea; folderId: string | null; tagIds?: string[]; links?: string[]; summary?: string },
): Promise<string> {
  const id = f.id ?? randomUUID();
  await tx.query(
    `INSERT INTO file (id, name, mime_type, size_bytes, sha256, storage_key, area, folder_id, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
    [id, f.name, f.mime, f.size, f.sha256, f.key, f.area, f.folderId, actor.user.id],
  );
  for (const t of new Set(f.tagIds ?? [])) await tx.query('INSERT INTO file_tag (file_id, lookup_id) VALUES ($1, $2)', [id, t]);
  if (f.links?.length) await writeFileLinks(tx, id, f.links);
  await audit(tx, actor, 'file', id, 'create', f.summary ?? `${f.name} hochgeladen`);
  await enqueueText(tx, id, 1);
  return id;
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
    const { key, tmp, size, sha256 } = await receiveObject(req.raw, name, config, { db, config, source: 'Hochgeladen', by: actor.user.displayName });
    const final = objectPath(config.storageDir, key);
    try {
      const rec = await withTx(db, async (tx) => {
        const errs = await checkLookupTypes(tx, tagIds.map((id) => ({ id, type: 'file.tag' as const, path: 'tagIds' })));
        if (errs.length) throw new ApiError('validation', 'Ungültiger Tag.', errs);
        // G37: Wiederherstellung mit fester ID aus einer Datensicherung
        const wanted = req.query.get('id');
        if (wanted && !UUID_RE.test(wanted)) throw new ApiError('validation', 'Ungültige Datei-ID.');
        if (wanted && (await tx.query('SELECT 1 FROM file WHERE id = $1', [wanted])).rowCount) throw new ApiError('conflict', `${name}: Datei mit dieser ID existiert bereits.`);
        const id = await insertFile(tx, actor, { id: wanted ? wanted.toLowerCase() : undefined, name, mime, size, sha256, key, area, folderId, tagIds, links });
        await placeObject(config.storageDir, tmp, key);
        const [f] = await loadRecords<FileRecord>(tx, files as never, [id], actor);
        return f;
      });
      notifyText();
      return rec;
    } catch (e) {
      await rm(tmp, { force: true });
      await rm(final, { force: true });
      throw e;
    }
  });

  /* Altversion CMX Files: Ordner */
  const rowToFolder = (x: Record<string, unknown>): Folder => ({ id: x.id as string, name: x.name as string, parentId: (x.parent_id as string | null) ?? null, area: x.area as FileArea });
  r.get('/api/v1/folders', async (req) => {
    requirePerm(actorOf(req), 'files.read');
    const area = req.query.get('area');
    if (!area || !AREAS.includes(area as FileArea)) throw new ApiError('validation', 'Ungültiger Bereich.');
    return (await db.query('SELECT * FROM folder WHERE area = $1 ORDER BY lower(name)', [area])).rows.map(rowToFolder);
  });
  r.post('/api/v1/folders', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'files.write');
    const b = await req.body();
    if (!isRecord(b) || typeof b.name !== 'string' || typeof b.area !== 'string' || !AREAS.includes(b.area as FileArea)) throw new ApiError('validation', 'Name und Bereich sind erforderlich.');
    const name = b.name.normalize('NFC').replace(/[\u0000-\u001f\u007f/\\]/g, '').trim();
    if (!name || name.length > 120) throw new ApiError('validation', 'Ordnername (1–120 Zeichen) ist erforderlich.', [{ field: 'name', message: 'Ordnername ist erforderlich.' }]);
    const parentId = typeof b.parentId === 'string' ? b.parentId.toLowerCase() : null;
    if (parentId && !UUID_RE.test(parentId)) throw new ApiError('validation', 'Ungültiger übergeordneter Ordner.');
    const id = typeof b.id === 'string' && UUID_RE.test(b.id) ? b.id.toLowerCase() : null;
    return withTx(db, async (tx) => {
      if (parentId) {
        const p = (await tx.query('SELECT area FROM folder WHERE id = $1', [parentId])).rows[0];
        if (!p || p.area !== b.area) throw new ApiError('validation', 'Übergeordneter Ordner nicht gefunden.');
        // keine Kreise: der neue Elternordner darf nicht unterhalb des Ordners liegen
        if (id) {
          const loop = await tx.query('WITH RECURSIVE up AS (SELECT id, parent_id FROM folder WHERE id = $1 UNION ALL SELECT f.id, f.parent_id FROM folder f JOIN up ON f.id = up.parent_id) SELECT 1 FROM up WHERE id = $2', [parentId, id]);
          if (loop.rowCount) throw new ApiError('validation', 'Ein Ordner kann nicht in sich selbst verschoben werden.');
        }
      }
      try {
        const res = id
          ? await tx.query('UPDATE folder SET name = $2, parent_id = $3 WHERE id = $1 AND area = $4 RETURNING *', [id, name, parentId, b.area])
          : await tx.query('INSERT INTO folder (id, name, parent_id, area, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING *', [randomUUID(), name, parentId, b.area, actor.user.id]);
        if (!res.rows[0]) throw new ApiError('not_found', 'Ordner nicht gefunden.');
        await audit(tx, actor, 'folder', res.rows[0].id, id ? 'update' : 'create', `Ordner „${name}“ ${id ? 'geändert' : 'angelegt'}`);
        return rowToFolder(res.rows[0]);
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new ApiError('duplicate', `Ein Ordner „${name}“ existiert hier bereits.`, [{ field: 'name', message: 'Name bereits vergeben.' }]);
        throw e;
      }
    });
  });
  r.delete('/api/v1/folders/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'files.delete');
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Ordner nicht gefunden.');
    await withTx(db, async (tx) => {
      const f = (await tx.query('SELECT name FROM folder WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!f) throw new ApiError('not_found', 'Ordner nicht gefunden.');
      const used = (await tx.query('SELECT (SELECT count(*) FROM folder WHERE parent_id = $1) + (SELECT count(*) FROM file WHERE folder_id = $1 AND deleted_at IS NULL) AS n', [id])).rows[0].n;
      if (Number(used) > 0) throw new ApiError('conflict', `Ordner „${f.name}“ ist nicht leer.`);
      // Dateien im Papierkorb verlieren nur den Ordnerbezug (Wiederherstellung auf oberster Ebene)
      await tx.query('UPDATE file SET folder_id = NULL WHERE folder_id = $1', [id]);
      await tx.query('DELETE FROM folder WHERE id = $1', [id]);
      await audit(tx, actor, 'folder', id, 'delete', `Ordner „${f.name}“ gelöscht`);
    });
  });
  r.post('/api/v1/files-move', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'files.write');
    const b = await req.body();
    if (!isRecord(b) || !Array.isArray(b.ids) || !b.ids.length || b.ids.length > 1000 || b.ids.some((x) => typeof x !== 'string' || !UUID_RE.test(x))) throw new ApiError('validation', 'Erwartet { ids, folderId }.');
    const folderId = typeof b.folderId === 'string' ? b.folderId.toLowerCase() : null;
    if (folderId && !UUID_RE.test(folderId)) throw new ApiError('validation', 'Ungültiger Ordner.');
    const ids = (b.ids as string[]).map((x) => x.toLowerCase());
    return withTx(db, async (tx) => {
      const folder = folderId ? (await tx.query('SELECT name, area FROM folder WHERE id = $1', [folderId])).rows[0] : null;
      if (folderId && !folder) throw new ApiError('validation', 'Ordner nicht gefunden.');
      const rows = (await tx.query('SELECT id, area FROM file WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY id FOR UPDATE', [ids])).rows;
      if (rows.length !== ids.length) throw new ApiError('not_found', 'Eine Datei ist nicht mehr vorhanden.');
      // Verschieben in einen Ordner übernimmt dessen Bereich (Ablage)
      const res = await tx.query(
        'UPDATE file SET folder_id = $2, area = coalesce($4, area), version = version + 1, updated_at = now(), updated_by = $3 WHERE id = ANY($1::uuid[]) AND (folder_id IS DISTINCT FROM $2 OR area IS DISTINCT FROM coalesce($4, area))',
        [ids, folderId, actor.user.id, folder?.area ?? null],
      );
      for (const x of rows) await audit(tx, actor, 'file', x.id, 'update', folder ? `In Ordner „${folder.name}“ verschoben` : 'Auf oberste Ebene verschoben');
      return res.rowCount ?? 0;
    });
  });

  const fileId = (raw: string | undefined) => {
    if (!raw || !UUID_RE.test(raw)) throw new ApiError('not_found', 'Datei nicht gefunden.');
    return raw.toLowerCase();
  };
  const revNo = (raw: string | undefined) => {
    if (!raw || !/^\d{1,9}$/.test(raw)) throw new ApiError('not_found', 'Version nicht gefunden.');
    return Number(raw);
  };
  const rangeOf = (req: { raw: { headers: Record<string, string | string[] | undefined> } }) => {
    const h = req.raw.headers.range;
    return Array.isArray(h) ? h[0] : h;
  };

  r.get('/api/v1/files/:id/content', async (req) => {
    requirePerm(actorOf(req), 'files.read');
    const id = fileId(req.params.id);
    const row = (await db.query('SELECT name, mime_type, size_bytes, storage_key FROM file WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
    if (!row) throw new ApiError('not_found', 'Datei nicht gefunden.');
    return serveObject(config.storageDir, row.storage_key, { name: row.name, mimeType: row.mime_type, sizeBytes: Number(row.size_bytes) }, rangeOf(req), req.query.get('download') === '1');
  });

  const loadFile = async (id: string, actor: ReturnType<typeof actorOf>) => (await loadRecords<FileRecord>(db, files as never, [id], actor))[0]!;

  /* 6.4 Neue Version hochladen (Office lokal bearbeiten): If-Match = aktuelle Datensatzversion */
  r.put('/api/v1/files/:id/content', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'files.write');
    const id = fileId(req.params.id);
    const expected = IF_MATCH(req.raw.headers['if-match']);
    if (expected === null) throw new ApiError('validation', 'Aktuelle Version (If-Match) fehlt.');
    const row = (await db.query('SELECT name FROM file WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
    if (!row) throw new ApiError('not_found', 'Datei nicht gefunden.');
    const declared = Number(req.raw.headers['content-length'] ?? NaN);
    if (Number.isFinite(declared) && declared > config.maxUploadBytes) throw new ApiError('validation', `${row.name}: Datei ist grösser als ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB.`);
    const ct = String(req.raw.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    const mime = MIME_RE.test(ct) && ct !== 'application/octet-stream' ? ct : null;
    const obj = await receiveObject(req.raw, row.name, config, { db, config, source: 'Hochgeladen', by: actor.user.displayName });
    let placed = false;
    try {
      await placeObject(config.storageDir, obj.tmp, obj.key);
      placed = true;
      const unchanged = await newFileRevision(db, config.storageDir, actor, id, expected, { key: obj.key, mime, size: obj.size, sha256: obj.sha256 }, (n) => `Neue Version ${n} hochgeladen`);
      if (unchanged) await rm(objectPath(config.storageDir, obj.key), { force: true });
    } catch (e) {
      await rm(obj.tmp, { force: true });
      if (placed) await rm(objectPath(config.storageDir, obj.key), { force: true });
      throw e;
    }
    return loadFile(id, actor);
  });

  r.get('/api/v1/files/:id/revisions', async (req): Promise<FileRevision[]> => {
    requirePerm(actorOf(req), 'files.read');
    const id = fileId(req.params.id);
    const cur = (await db.query('SELECT revision, mime_type, size_bytes, uploaded_at, created_by FROM file WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
    if (!cur) throw new ApiError('not_found', 'Datei nicht gefunden.');
    const old = (
      await db.query(
        `SELECT r.*, coalesce(u.display_name, '') AS by_name FROM file_revision r LEFT JOIN app_user u ON u.id = r.created_by WHERE r.file_id = $1 ORDER BY r.revision DESC`,
        [id],
      )
    ).rows;
    const latest = (await db.query(`SELECT r.replaced_at, coalesce(u.display_name, '') AS by_name FROM file_revision r LEFT JOIN app_user u ON u.id = r.replaced_by WHERE r.file_id = $1 ORDER BY r.revision DESC LIMIT 1`, [id])).rows[0];
    const creator = latest ? null : (await db.query(`SELECT coalesce(display_name, '') AS n FROM app_user WHERE id = $1`, [cur.created_by])).rows[0];
    return [
      { revision: cur.revision, current: true, mimeType: cur.mime_type, sizeBytes: Number(cur.size_bytes), createdAt: new Date(latest?.replaced_at ?? cur.uploaded_at).toISOString(), createdByName: latest?.by_name ?? creator?.n ?? '' },
      ...old.map((x) => ({ revision: x.revision, current: false, mimeType: x.mime_type, sizeBytes: Number(x.size_bytes), createdAt: new Date(x.created_at).toISOString(), createdByName: x.by_name })),
    ];
  });

  r.get('/api/v1/files/:id/revisions/:rev/content', async (req) => {
    requirePerm(actorOf(req), 'files.read');
    const id = fileId(req.params.id);
    const rev = revNo(req.params.rev);
    const row = (await db.query('SELECT f.name, r.mime_type, r.size_bytes, r.storage_key FROM file_revision r JOIN file f ON f.id = r.file_id WHERE r.file_id = $1 AND r.revision = $2 AND f.deleted_at IS NULL', [id, rev])).rows[0];
    if (!row) throw new ApiError('not_found', 'Version nicht gefunden.');
    const dot = row.name.lastIndexOf('.');
    const name = dot > 0 ? `${row.name.slice(0, dot)} (Version ${rev})${row.name.slice(dot)}` : `${row.name} (Version ${rev})`;
    return serveObject(config.storageDir, row.storage_key, { name, mimeType: row.mime_type, sizeBytes: Number(row.size_bytes) }, rangeOf(req), true);
  });

  r.post('/api/v1/files/:id/revisions/:rev/restore', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'files.write');
    const id = fileId(req.params.id);
    const rev = revNo(req.params.rev);
    const b = await req.body();
    if (!isRecord(b) || typeof b.expectedVersion !== 'number') throw new ApiError('validation', 'Erwartet { expectedVersion }.');
    const row = (await db.query('SELECT mime_type, size_bytes, sha256, storage_key FROM file_revision WHERE file_id = $1 AND revision = $2', [id, rev])).rows[0];
    if (!row) throw new ApiError('not_found', 'Version nicht gefunden.');
    if (await isQuarantined(config.storageDir, row.storage_key)) throw new ApiError('forbidden', 'Diese Version ist gesperrt: Der Virenschutz hat darin einen Virus gefunden.');
    // Kopie unter neuem Schlüssel: die frühere Version bleibt unverändert in der Liste
    const key = randomUUID();
    await mkdir(join(config.storageDir, 'objects', key.slice(0, 2)), { recursive: true });
    await copyFile(objectPath(config.storageDir, row.storage_key), objectPath(config.storageDir, key)).catch(() => {
      throw new ApiError('not_found', 'Inhalt der Version fehlt im Speicher.');
    });
    try {
      const unchanged = await newFileRevision(db, config.storageDir, actor, id, b.expectedVersion, { key, mime: row.mime_type, size: Number(row.size_bytes), sha256: row.sha256 }, (n) => `Version ${rev} wiederhergestellt (neue Version ${n})`);
      if (unchanged) await rm(objectPath(config.storageDir, key), { force: true });
    } catch (e) {
      await rm(objectPath(config.storageDir, key), { force: true });
      throw e;
    }
    return loadFile(id, actor);
  });

  /* 6.4 Texterkennung (OCR): Status der aktuellen Version, erneut verarbeiten */
  r.get('/api/v1/files/:id/processing', async (req) => {
    requirePerm(actorOf(req), 'files.read');
    const p = await processingOf(db, fileId(req.params.id));
    if (!p) throw new ApiError('not_found', 'Datei nicht gefunden.');
    return { ...p, virus: await virusStateOf(db, fileId(req.params.id)) };
  });
  /* Virenschutz (Regel 188): Sperre nach einem Fehlalarm aufheben */
  r.post('/api/v1/files/:id/release-virus', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    requirePerm(actor, 'files.write');
    const id = fileId(req.params.id);
    if (!(await releaseFile(db, config.storageDir, id))) throw new ApiError('conflict', 'Diese Datei ist nicht gesperrt.');
    await withTx(db, (tx) => audit(tx, actor, 'file', id, 'update', 'Sperre des Virenschutzes aufgehoben (Fehlalarm)'));
    return { ...(await processingOf(db, id))!, virus: await virusStateOf(db, id) };
  }, { stepUp: true });
  r.post('/api/v1/files/:id/processing', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'files.write');
    const id = fileId(req.params.id);
    const b = await req.body();
    const force = isRecord(b) && b.forceOcr === true;
    const p = await withTx(db, async (tx) => {
      const f = (await tx.query('SELECT name, revision FROM file WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0];
      if (!f) throw new ApiError('not_found', 'Datei nicht gefunden.');
      await enqueueText(tx, id, f.revision, force);
      await audit(tx, actor, 'file', id, 'update', force ? 'Texterkennung erzwungen' : 'Erneut verarbeiten');
      return processingOf(tx, id);
    });
    notifyText();
    return p;
  });
}
