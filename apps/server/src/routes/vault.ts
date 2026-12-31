import { ApiError, cleanLight, E2E_TOKEN_RE, type VaultE2ESetup, type VaultFolder, type VaultItem, type VaultNote } from '@cmx/contracts';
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
import { guardBuffer, VirusFound } from '../virus/guard';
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
  e2e: boolean;
  folder_id: string | null;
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
    e2e: r.e2e,
    folderId: r.folder_id ?? null,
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

function noteInput(body: unknown): { title: string; text: string; e2e: boolean } {
  const d = isRecord(body) && isRecord(body.data) ? body.data : null;
  if (!d || typeof d.title !== 'string' || typeof d.text !== 'string') throw new ApiError('validation', 'Titel und Text erwartet.');
  const e2e = d.e2e === true;
  const errs = [];
  if (e2e) {
    // Ende-zu-Ende: nur Chiffretext annehmen (verhindert, dass Klartext als „verschlüsselt“ gespeichert wird)
    if (!E2E_TOKEN_RE.test(d.title) || d.title.length > 2000) errs.push({ field: 'title', message: 'Verschlüsselter Titel erwartet.' });
    if (!E2E_TOKEN_RE.test(d.text) || d.text.length > MAX_NOTE * 2) errs.push({ field: 'text', message: 'Verschlüsselter Text erwartet.' });
    if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
    return { title: d.title, text: d.text, e2e };
  }
  if (!d.title.trim()) errs.push({ field: 'title', message: 'Titel ist erforderlich.' });
  if (d.title.length > 300) errs.push({ field: 'title', message: 'Titel ist zu lang.' });
  if (d.text.length > MAX_NOTE) errs.push({ field: 'text', message: 'Text ist zu lang.' });
  if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
  return { title: d.title.trim(), text: cleanLight(d.text), e2e };
}

const e2eRow = (r: Record<string, unknown>): VaultE2ESetup => ({ salt: r.salt as string, iterations: r.iterations as number, wrappedKey: r.wrapped_key as string, version: r.version as number });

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

  /* ----------------------------------------------------------------- Ordner (15.12.2026) */
  const folderList = async (q: Queryable, actor: Actor, owner: string): Promise<VaultFolder[]> => {
    const k = await keysOf(actor).userKey(q, owner);
    const rows = (await q.query('SELECT id, parent_id, name_enc FROM vault_folder WHERE owner_user_id = $1', [owner])).rows;
    return rows
      .map((x) => ({ id: x.id as string, parentId: (x.parent_id as string | null) ?? null, name: decField(k, 'vault_folder', 'name', x.id as string, x.name_enc as Buffer) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'de-CH', { numeric: true }));
  };
  const ownFolder = async (q: Queryable, actor: Actor, id: string | null): Promise<void> => {
    if (id === null) return;
    if (!UUID_RE.test(id) || !(await q.query('SELECT 1 FROM vault_folder WHERE id = $1 AND owner_user_id = $2', [id, actor.user.id])).rowCount) throw new ApiError('validation', 'Ordner nicht gefunden.');
  };
  r.get('/api/v1/vault/folders', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'vault.read');
    const owner = req.query.get('owner') || actor.user.id;
    if (!UUID_RE.test(owner)) throw new ApiError('validation', 'Ungültiger Besitzer.');
    if (owner !== actor.user.id && actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur Admins dürfen fremde Tresore einsehen.');
    return folderList(db, actor, owner);
  });
  r.post('/api/v1/vault/folders', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'vault.write');
    const b = await req.body();
    if (!isRecord(b) || typeof b.name !== 'string' || !b.name.trim() || b.name.length > 120) throw new ApiError('validation', 'Ordnername (1–120 Zeichen) ist erforderlich.', [{ field: 'name', message: 'Ordnername (1–120 Zeichen) ist erforderlich.' }]);
    const parentId = typeof b.parentId === 'string' ? b.parentId : null;
    const id = typeof b.id === 'string' ? b.id : null;
    return withTx(db, async (tx) => {
      await ownFolder(tx, actor, parentId);
      const k = await keysOf(actor).userKey(tx, actor.user.id);
      if (id) {
        await ownFolder(tx, actor, id);
        // nicht in sich selbst oder einen Unterordner verschieben
        if (parentId) {
          const loop = (await tx.query(`WITH RECURSIVE up AS (SELECT id, parent_id FROM vault_folder WHERE id = $1 UNION ALL SELECT f.id, f.parent_id FROM vault_folder f JOIN up ON f.id = up.parent_id) SELECT 1 FROM up WHERE id = $2`, [parentId, id])).rowCount;
          if (loop) throw new ApiError('validation', 'Ein Ordner kann nicht in sich selbst verschoben werden.');
        }
        await tx.query('UPDATE vault_folder SET name_enc = $2, parent_id = $3, version = version + 1, updated_at = now() WHERE id = $1', [id, encField(k, 'vault_folder', 'name', id, (b.name as string).trim()), parentId]);
        await audit(tx, actor, 'vault', id, 'update', 'Tresor-Ordner geändert');
        return { id, parentId, name: (b.name as string).trim() } satisfies VaultFolder;
      }
      const nid = randomUUID();
      await tx.query('INSERT INTO vault_folder (id, owner_user_id, parent_id, name_enc) VALUES ($1, $2, $3, $4)', [nid, actor.user.id, parentId, encField(k, 'vault_folder', 'name', nid, (b.name as string).trim())]);
      await audit(tx, actor, 'vault', nid, 'create', 'Tresor-Ordner angelegt');
      return { id: nid, parentId, name: (b.name as string).trim() } satisfies VaultFolder;
    });
  });
  r.delete('/api/v1/vault/folders/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'vault.write');
    const id = req.params.id!;
    return withTx(db, async (tx) => {
      await ownFolder(tx, actor, id);
      // Einträge des Ordners und seiner Unterordner nach oben, dann Ordner (mit Unterordnern) löschen
      await tx.query(`WITH RECURSIVE sub AS (SELECT id FROM vault_folder WHERE id = $1 UNION ALL SELECT f.id FROM vault_folder f JOIN sub ON f.parent_id = sub.id) UPDATE vault_item SET folder_id = NULL WHERE folder_id IN (SELECT id FROM sub)`, [id]);
      await tx.query('DELETE FROM vault_folder WHERE id = $1', [id]);
      await audit(tx, actor, 'vault', id, 'delete', 'Tresor-Ordner gelöscht (Einträge auf oberste Ebene)');
      return { ok: true };
    });
  });
  r.post('/api/v1/vault/move', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'vault.write');
    const b = await req.body();
    if (!isRecord(b) || !Array.isArray(b.ids) || b.ids.length > 500 || b.ids.some((x) => typeof x !== 'string' || !UUID_RE.test(x))) throw new ApiError('validation', 'Einträge erwartet.');
    const folderId = typeof b.folderId === 'string' ? b.folderId : null;
    return withTx(db, async (tx) => {
      await ownFolder(tx, actor, folderId);
      const n = (await tx.query('UPDATE vault_item SET folder_id = $2 WHERE id = ANY($1::uuid[]) AND owner_user_id = $3 AND deleted_at IS NULL', [b.ids, folderId, actor.user.id])).rowCount ?? 0;
      await audit(tx, actor, 'vault', folderId ?? actor.user.id, 'update', `${n} Tresoreinträge verschoben`);
      return { moved: n };
    });
  });

  r.get('/api/v1/vault/notes/:id', async (req): Promise<VaultNote> => {
    const actor = actorOf(req);
    requirePerm(actor, 'vault.read');
    const row = await loadReadable(db, actor, req.params.id!, 'Notiz');
    if (row.kind !== 'note') throw new ApiError('not_found', 'Notiz nicht gefunden.');
    const k = await keysOf(actor).userKey(db, row.owner_user_id);
    return { ...(await toItem(db, actor, row)), kind: 'note', text: decField(k, 'vault_item', 'body', row.id, row.body_enc) };
  }, { stepUp: true });

  r.post('/api/v1/vault/notes', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'vault.write');
    const n = noteInput(await req.body());
    return withTx(db, async (tx) => {
      const k = await keysOf(actor).userKey(tx, actor.user.id);
      const id = randomUUID();
      const row = (
        await tx.query<Row>('INSERT INTO vault_item (id, owner_user_id, kind, title_enc, body_enc, e2e) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *', [
          id,
          actor.user.id,
          'note',
          encField(k, 'vault_item', 'title', id, n.title),
          encField(k, 'vault_item', 'body', id, n.text) ?? seal(k, '', `vault_item:body:${id}`),
          n.e2e,
        ])
      ).rows[0]!;
      if (n.e2e && !(await tx.query('SELECT 1 FROM vault_e2e_key WHERE user_id = $1', [actor.user.id])).rowCount) throw new ApiError('validation', 'Zuerst den Ende-zu-Ende-Tresor einrichten.');
      await audit(tx, actor, 'vault', id, 'create', n.e2e ? 'Tresornotiz (Ende-zu-Ende) angelegt' : 'Tresornotiz angelegt');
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
      if (cur.e2e !== n.e2e) throw new ApiError('validation', 'Die Verschlüsselungsart einer Notiz kann nicht geändert werden.');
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
    // Ende-zu-Ende: Dateiname und Inhalt sind im Browser verschlüsselt; der Server sieht nur Chiffretext
    const e2eTitle = String(req.raw.headers['x-vault-e2e-title'] ?? '');
    const e2e = e2eTitle !== '';
    if (e2e) {
      if (!E2E_TOKEN_RE.test(e2eTitle) || e2eTitle.length > 2000) throw new ApiError('validation', 'Verschlüsselter Dateiname erwartet.');
      if (!(await db.query('SELECT 1 FROM vault_e2e_key WHERE user_id = $1', [actor.user.id])).rowCount) throw new ApiError('validation', 'Zuerst den Ende-zu-Ende-Tresor einrichten.');
      name = e2eTitle;
    } else {
      try {
        name = sanitizeFileName(decodeURIComponent(String(req.raw.headers['x-file-name'] ?? '')));
      } catch (e) {
        throw e instanceof ApiError ? e : new ApiError('validation', 'Ungültiger Dateiname.');
      }
      if (BLOCKED_EXT.test(name)) throw new ApiError('validation', `${name}: Dateityp ist aus Sicherheitsgründen nicht erlaubt.`);
    }
    const plain = await readBody(req.raw, config.maxUploadBytes).catch((e) => {
      throw e instanceof ApiError ? new ApiError('validation', `${name}: Datei ist grösser als ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB.`) : e;
    });
    const ct = String(req.raw.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    const mime = !e2e && /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/.test(ct) ? ct : 'application/octet-stream';
    if (e2e && !(plain.length > 36 && plain.subarray(0, 8).toString('latin1') === 'CMXE2E1\n')) throw new ApiError('validation', 'Verschlüsselter Dateiinhalt erwartet.');
    // Ende-zu-Ende verschlüsselte Inhalte kann der Server nicht prüfen; das Ticket nennt keine Namen aus dem Tresor
    if (!e2e)
      await guardBuffer({ db, config, source: 'Tresor', by: actor.user.displayName }, plain, 'Datei im Tresor').catch((e) => {
        throw e instanceof VirusFound ? new VirusFound(name, e.signature) : e;
      });
    const id = randomUUID();
    const key = randomUUID();
    const path = objectPath(config.storageDir, key);
    try {
      return await withTx(db, async (tx) => {
        const k = await keysOf(actor).userKey(tx, actor.user.id);
        await mkdir(join(config.storageDir, 'objects', key.slice(0, 2)), { recursive: true });
        await writeFile(path, seal(k, plain, `vault_item:content:${id}`), { flag: 'wx', mode: 0o600 });
        const row = (
          await tx.query<Row>('INSERT INTO vault_item (id, owner_user_id, kind, title_enc, storage_key, mime_type, size_bytes, e2e) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *', [
            id,
            actor.user.id,
            'file',
            encField(k, 'vault_item', 'title', id, name),
            key,
            mime,
            plain.length,
            e2e,
          ])
        ).rows[0]!;
        await audit(tx, actor, 'vault', id, 'create', e2e ? 'Tresordatei (Ende-zu-Ende) hochgeladen' : 'Tresordatei hochgeladen');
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
    const name = row.e2e ? 'verschluesselt.cmxe2e' : decField(k, 'vault_item', 'title', row.id, row.title_enc);
    return new RawResponse(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(plain.length), 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`, 'Cache-Control': 'private, no-store' }, plain);
  }, { stepUp: true });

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
  }, { stepUp: true });

  /* ------------------------------------------------------------ Ende-zu-Ende: nur eigener Tresor */
  r.get('/api/v1/vault/e2e', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'vault.read');
    const row = (await db.query('SELECT * FROM vault_e2e_key WHERE user_id = $1', [actor.user.id])).rows[0];
    return row ? e2eRow(row) : null;
  });

  r.put('/api/v1/vault/e2e', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'vault.write');
    const b = await req.body();
    if (!isRecord(b) || typeof b.salt !== 'string' || typeof b.wrappedKey !== 'string' || typeof b.iterations !== 'number' || !Number.isInteger(b.iterations)) throw new ApiError('validation', 'Ungültige Tresor-Einrichtung.');
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(b.salt) || !/^[A-Za-z0-9_-]{40,200}$/.test(b.wrappedKey) || b.iterations < 100_000 || b.iterations > 10_000_000) throw new ApiError('validation', 'Ungültige Tresor-Einrichtung.');
    const expected = typeof b.expectedVersion === 'number' ? b.expectedVersion : undefined;
    return withTx(db, async (tx) => {
      const cur = (await tx.query('SELECT version FROM vault_e2e_key WHERE user_id = $1 FOR UPDATE', [actor.user.id])).rows[0];
      if (cur && expected === undefined) throw new ApiError('conflict', 'Der Ende-zu-Ende-Tresor ist bereits eingerichtet.');
      if (cur && cur.version !== expected) throw new ApiError('conflict', 'Die Passphrase wurde inzwischen geändert. Bitte neu laden.');
      if (!cur && expected !== undefined) throw new ApiError('not_found', 'Kein Ende-zu-Ende-Tresor eingerichtet.');
      const row = cur
        ? (await tx.query('UPDATE vault_e2e_key SET salt = $2, iterations = $3, wrapped_key = $4, version = version + 1, updated_at = now() WHERE user_id = $1 RETURNING *', [actor.user.id, b.salt, b.iterations, b.wrappedKey])).rows[0]
        : (await tx.query('INSERT INTO vault_e2e_key (user_id, salt, iterations, wrapped_key) VALUES ($1, $2, $3, $4) RETURNING *', [actor.user.id, b.salt, b.iterations, b.wrappedKey])).rows[0];
      await audit(tx, actor, 'vault', actor.user.id, 'update', cur ? 'Tresor-Passphrase geändert (Ende-zu-Ende)' : 'Ende-zu-Ende-Tresor eingerichtet');
      return e2eRow(row);
    });
  }, { stepUp: true });

  /* Passphrase vergessen: E2E-Inhalte sind nicht wiederherstellbar → endgültig löschen und neu beginnen */
  r.delete('/api/v1/vault/e2e', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'vault.delete');
    const { keys: storageKeys, removed } = await withTx(db, async (tx) => {
      const rows = (await tx.query<{ id: string; storage_key: string | null }>('DELETE FROM vault_item WHERE owner_user_id = $1 AND e2e RETURNING id, storage_key', [actor.user.id])).rows;
      await tx.query('DELETE FROM vault_e2e_key WHERE user_id = $1', [actor.user.id]);
      await audit(tx, actor, 'vault', actor.user.id, 'delete', `Ende-zu-Ende-Tresor zurückgesetzt (${rows.length} Einträge gelöscht)`);
      return { keys: rows.map((x) => x.storage_key).filter((x): x is string => !!x), removed: rows.length };
    });
    for (const k of storageKeys) await rm(objectPath(config.storageDir, k), { force: true });
    return { removed };
  }, { stepUp: true });
}
