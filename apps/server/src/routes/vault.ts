import { ApiError, type VaultItem, type VaultNote } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { decField, encField } from '../auth/keys';
import { open, seal } from '../auth/seal';
import { withTx, type Queryable } from '../db/pool';
import { requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { RawResponse, readBody, type Req, type Router } from '../http/http';
import { BLOCKED_EXT, objectPath, sanitizeFileName } from './files';
import { ifMatch } from './resources';

/**
 * Persönlicher Tresor (Entscheidung O14): Notizen und Dateien, serverseitig verschlüsselt mit dem Schlüssel des Besitzers.
 * Lesen: Besitzer und Admins (jeder Admin-Zugriff wird protokolliert). Ändern/Löschen: nur der Besitzer.
 */
interface Row {
  id: string;
  owner_user_id: string;
  kind: 'note' | 'file';
  title_enc: Buffer;
  body_enc: Buffer | null;
  storage_key: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  version: number;
  created_at: string;
  updated_at: string;
}

const MAX_NOTE = 100_000;

function keysOf(actor: Actor) {
  if (!actor.keys?.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
  return actor.keys;
}

async function toItem(q: Queryable, actor: Actor, r: Row): Promise<VaultItem> {
  const k = await keysOf(actor).userKey(q, r.owner_user_id);
  return {
    id: r.id,
    version: r.version,
    kind: r.kind,
    title: decField(k, 'vault_item', 'title', r.id, r.title_enc),
    ownerUserId: r.owner_user_id,
    mimeType: r.mime_type,
    sizeBytes: r.size_bytes === null ? null : Number(r.size_bytes),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/** Lesezugriff: Besitzer oder Admin; fremde Admin-Zugriffe werden protokolliert. */
async function loadReadable(q: Queryable, actor: Actor, id: string, what: string): Promise<Row> {
  if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
  const r = (await q.query<Row>('SELECT * FROM vault_item WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
  if (!r || (r.owner_user_id !== actor.user.id && actor.user.role !== 'admin')) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
  if (r.owner_user_id !== actor.user.id) await audit(q, actor, 'vault', id, 'access', `Admin-Zugriff auf Tresor (${what})`);
  return r;
}

async function loadOwned(q: Queryable, actor: Actor, id: string, expectedVersion?: number): Promise<Row> {
  if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
  const r = (await q.query<Row>('SELECT * FROM vault_item WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0];
  if (!r || (r.owner_user_id !== actor.user.id && actor.user.role !== 'admin')) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
  if (r.owner_user_id !== actor.user.id) throw new ApiError('forbidden', 'Nur der Besitzer darf Tresoreinträge ändern.');
  if (expectedVersion !== undefined && r.version !== expectedVersion) throw new ApiError('conflict', 'Der Eintrag wurde inzwischen geändert. Bitte neu laden.');
  return r;
}

function noteInput(body: unknown): { title: string; text: string } {
  const d = isRecord(body) && isRecord(body.data) ? body.data : null;
  if (!d || typeof d.title !== 'string' || typeof d.text !== 'string') throw new ApiError('validation', 'Titel und Text erwartet.');
  const errs = [];
  if (!d.title.trim()) errs.push({ field: 'title', message: 'Titel ist erforderlich.' });
  if (d.title.length > 300) errs.push({ field: 'title', message: 'Titel ist zu lang.' });
  if (d.text.length > MAX_NOTE) errs.push({ field: 'text', message: 'Text ist zu lang.' });
  if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
  return { title: d.title.trim(), text: d.text };
}

export function registerVaultRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/vault/items', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'vault.read');
    const owner = req.query.get('owner') || actor.user.id;
    if (!UUID_RE.test(owner)) throw new ApiError('validation', 'Ungültiger Besitzer.');
    if (owner !== actor.user.id) {
      if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur Admins dürfen fremde Tresore einsehen.');
      await audit(db, actor, 'vault', owner, 'access', 'Admin-Zugriff auf Tresor (Übersicht)');
    }
    const rows = (await db.query<Row>('SELECT * FROM vault_item WHERE owner_user_id = $1 AND deleted_at IS NULL', [owner])).rows;
    const items = await Promise.all(rows.map((x) => toItem(db, actor, x)));
    return items.sort((a, b) => a.title.localeCompare(b.title, 'de-CH', { numeric: true }));
  });

  r.get('/api/v1/vault/notes/:id', async (req): Promise<VaultNote> => {
    const actor = actorOf(req);
    requirePerm(actor, 'vault.read');
    const row = await loadReadable(db, actor, req.params.id!, 'Notiz');
    if (row.kind !== 'note') throw new ApiError('not_found', 'Notiz nicht gefunden.');
    const k = await keysOf(actor).userKey(db, row.owner_user_id);
    return { ...(await toItem(db, actor, row)), kind: 'note', text: decField(k, 'vault_item', 'body', row.id, row.body_enc) };
  });

  r.post('/api/v1/vault/notes', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'vault.write');
    const n = noteInput(await req.body());
    return withTx(db, async (tx) => {
      const k = await keysOf(actor).userKey(tx, actor.user.id);
      const id = randomUUID();
      const row = (
        await tx.query<Row>('INSERT INTO vault_item (id, owner_user_id, kind, title_enc, body_enc) VALUES ($1, $2, $3, $4, $5) RETURNING *', [
          id,
          actor.user.id,
          'note',
          encField(k, 'vault_item', 'title', id, n.title),
          encField(k, 'vault_item', 'body', id, n.text) ?? seal(k, '', `vault_item:body:${id}`),
        ])
      ).rows[0]!;
      await audit(tx, actor, 'vault', id, 'create', 'Tresornotiz angelegt');
      return { ...(await toItem(tx, actor, row)), kind: 'note', text: n.text };
    });
  });

  r.put('/api/v1/vault/notes/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'vault.write');
    const n = noteInput(await req.body());
    const expected = ifMatch(req);
    if (expected === undefined) throw new ApiError('conflict', 'Versionsangabe (If-Match) fehlt.');
    return withTx(db, async (tx) => {
      const cur = await loadOwned(tx, actor, req.params.id!, expected);
      if (cur.kind !== 'note') throw new ApiError('not_found', 'Notiz nicht gefunden.');
      const k = await keysOf(actor).userKey(tx, actor.user.id);
      const row = (
        await tx.query<Row>('UPDATE vault_item SET title_enc = $2, body_enc = $3, version = version + 1, updated_at = now() WHERE id = $1 RETURNING *', [
          cur.id,
          encField(k, 'vault_item', 'title', cur.id, n.title),
          encField(k, 'vault_item', 'body', cur.id, n.text) ?? seal(k, '', `vault_item:body:${cur.id}`),
        ])
      ).rows[0]!;
      await audit(tx, actor, 'vault', cur.id, 'update', 'Tresornotiz geändert');
      return { ...(await toItem(tx, actor, row)), kind: 'note', text: n.text };
    });
  });

  /** Datei-Upload: Inhalt wird vor dem Schreiben verschlüsselt (AES-256-GCM, an den Eintrag gebunden). */
  r.post('/api/v1/vault/files', async (req: Req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'vault.write');
    let name: string;
    try {
      name = sanitizeFileName(decodeURIComponent(String(req.raw.headers['x-file-name'] ?? '')));
    } catch (e) {
      throw e instanceof ApiError ? e : new ApiError('validation', 'Ungültiger Dateiname.');
    }
    if (BLOCKED_EXT.test(name)) throw new ApiError('validation', `${name}: Dateityp ist aus Sicherheitsgründen nicht erlaubt.`);
    const plain = await readBody(req.raw, config.maxUploadBytes).catch((e) => {
      throw e instanceof ApiError ? new ApiError('validation', `${name}: Datei ist grösser als ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB.`) : e;
    });
    const ct = String(req.raw.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    const mime = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/.test(ct) ? ct : 'application/octet-stream';
    const id = randomUUID();
    const key = randomUUID();
    const path = objectPath(config.storageDir, key);
    try {
      return await withTx(db, async (tx) => {
        const k = await keysOf(actor).userKey(tx, actor.user.id);
        await mkdir(join(config.storageDir, 'objects', key.slice(0, 2)), { recursive: true });
        await writeFile(path, seal(k, plain, `vault_item:content:${id}`), { flag: 'wx', mode: 0o600 });
        const row = (
          await tx.query<Row>('INSERT INTO vault_item (id, owner_user_id, kind, title_enc, storage_key, mime_type, size_bytes) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *', [
            id,
            actor.user.id,
            'file',
            encField(k, 'vault_item', 'title', id, name),
            key,
            mime,
            plain.length,
          ])
        ).rows[0]!;
        await audit(tx, actor, 'vault', id, 'create', 'Tresordatei hochgeladen');
        return toItem(tx, actor, row);
      });
    } catch (e) {
      await rm(path, { force: true });
      throw e;
    }
  });

  r.get('/api/v1/vault/files/:id/content', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'vault.read');
    const row = await loadReadable(db, actor, req.params.id!, 'Datei');
    if (row.kind !== 'file' || !row.storage_key) throw new ApiError('not_found', 'Datei nicht gefunden.');
    const k = await keysOf(actor).userKey(db, row.owner_user_id);
    let plain: Buffer;
    try {
      // vollständig entschlüsseln und Echtheit prüfen, bevor etwas ausgeliefert wird
      plain = open(k, await readFile(objectPath(config.storageDir, row.storage_key)), `vault_item:content:${row.id}`);
    } catch {
      throw new ApiError('internal', 'Tresordatei ist beschädigt oder fehlt.');
    }
    const name = decField(k, 'vault_item', 'title', row.id, row.title_enc);
    return new RawResponse(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(plain.length), 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, 'Cache-Control': 'private, no-store' }, plain);
  });

  r.delete('/api/v1/vault/items/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'vault.delete');
    const storageKey = await withTx(db, async (tx) => {
      const cur = await loadOwned(tx, actor, req.params.id!, ifMatch(req));
      await tx.query('DELETE FROM vault_item WHERE id = $1', [cur.id]);
      await audit(tx, actor, 'vault', cur.id, 'delete', cur.kind === 'file' ? 'Tresordatei gelöscht' : 'Tresornotiz gelöscht');
      return cur.storage_key;
    });
    if (storageKey) await rm(objectPath(config.storageDir, storageKey), { force: true });
  });
}
