/**
 * 1.12 Adressbücher (Global/Team/Privat) und Abgleich mit Stalwart.
 * Global/Team verwaltet die Administration, private Bücher nur ihr Eigentümer. Zugangsdaten für Stalwart liegen
 * verschlüsselt (Instanzschlüssel, an das Buch gebunden) und verlassen den Server nie.
 */
import {
  ADDRESS_BOOK_KINDS,
  ApiError,
  addressBookIssues,
  can,
  davCollectionUrl,
  syncInputIssues,
  type AddressBook,
  type AddressBookInput,
  type AddressBookKind,
  type AddressBookSyncInput,
  type Contact,
  type SyncResolution,
} from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { encField, type KeyRing } from '../auth/keys';
import { davAllowHttp, davClient, resolveConflict, runBookSync } from '../dav/address-sync';
import { withTx, type Queryable } from '../db/pool';
import { contacts } from '../entities';
import { checkRowAccess, getRecord, requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const validId = (id: string | undefined, what = 'Adressbuch') => {
  if (!id || !UUID_RE.test(id)) throw new ApiError('not_found', `${what} nicht gefunden.`);
  return id.toLowerCase();
};
const isAdmin = (a: Actor) => a.user.role === 'admin' || can(a.user, 'settings.manage');
const canManage = (a: Actor, b: { kind: string; owner_user_id: string | null }) => (b.kind === 'private' ? b.owner_user_id === a.user.id : isAdmin(a));

async function bookDtos(q: Queryable, actor: Actor, only?: string): Promise<AddressBook[]> {
  const rows = (
    await q.query(
      `SELECT b.*, s.book_id IS NOT NULL AS has_sync, s.enabled, s.url, s.username, s.password IS NOT NULL AS has_password, s.state, s.last_run_at, s.last_success_at,
              s.last_error, s.last_pulled, s.last_pushed, s.last_deleted, s.last_conflicts, s.last_failed, s.last_message,
              (SELECT count(*)::int FROM contact c WHERE c.address_book_id = b.id AND c.deleted_at IS NULL) AS contact_count,
              (SELECT count(*)::int FROM contact_sync cs WHERE cs.book_id = b.id AND cs.state = 'conflict') AS conflicts,
              (SELECT count(*)::int FROM contact_sync cs WHERE cs.book_id = b.id AND cs.state = 'failed') AS failed
         FROM address_book b LEFT JOIN address_book_sync s ON s.book_id = b.id
        WHERE book_visible(b.id, $1::uuid, $2) AND ($3::uuid IS NULL OR b.id = $3)
        ORDER BY b.is_default DESC, CASE b.kind WHEN 'global' THEN 0 WHEN 'team' THEN 1 ELSE 2 END, b.name COLLATE cmx_sort, b.id`,
      [actor.user.id, actor.user.role === 'admin', only ?? null],
    )
  ).rows;
  return rows.map((r) => {
    const manage = canManage(actor, r);
    return {
      id: r.id,
      name: r.name,
      kind: r.kind,
      groupId: r.group_id,
      ownerUserId: r.owner_user_id,
      isDefault: r.is_default,
      contactCount: r.contact_count,
      canManage: manage,
      version: r.version,
      sync: r.has_sync
        ? {
            enabled: r.enabled,
            // Adresse und Benutzername nur für die Verwaltung
            url: manage ? r.url : '',
            username: manage ? r.username : '',
            hasPassword: r.has_password,
            state: r.state,
            lastRunAt: iso(r.last_run_at),
            lastSuccessAt: iso(r.last_success_at),
            error: r.last_error || null,
            conflicts: r.conflicts,
            failed: r.failed,
            last: r.last_run_at && r.state !== 'running' ? { at: iso(r.last_run_at)!, pulled: r.last_pulled, pushed: r.last_pushed, deleted: r.last_deleted, conflicts: r.last_conflicts, failed: r.last_failed, message: r.last_message } : null,
          }
        : null,
    };
  });
}

async function loadBook(q: Queryable, actor: Actor, id: string, lock = false) {
  const b = (await q.query(`SELECT * FROM address_book WHERE id = $1 AND book_visible(id, $2::uuid, $3)${lock ? ' FOR UPDATE' : ''}`, [id, actor.user.id, actor.user.role === 'admin'])).rows[0];
  if (!b) throw new ApiError('not_found', 'Adressbuch nicht gefunden.');
  return b as { id: string; version: number; name: string; kind: AddressBookKind; group_id: string | null; owner_user_id: string | null; is_default: boolean };
}
const mustManage = (actor: Actor, b: { kind: string; owner_user_id: string | null }) => {
  if (!canManage(actor, b)) throw new ApiError('forbidden', b.kind === 'private' ? 'Nur der Eigentümer verwaltet ein privates Adressbuch.' : 'Globale und Team-Adressbücher verwaltet die Administration.');
};

function readBook(b: unknown): AddressBookInput {
  if (!isRecord(b)) throw new ApiError('validation', 'Adressbuch erwartet.');
  return {
    name: String(b.name ?? '').trim(),
    kind: (ADDRESS_BOOK_KINDS as string[]).includes(String(b.kind)) ? (b.kind as AddressBookKind) : ('' as AddressBookKind),
    groupId: typeof b.groupId === 'string' && b.groupId ? b.groupId.toLowerCase() : null,
  };
}

export function registerAddressBookRoutes(r: Router, { db, config }: AppDeps): void {
  const keysOf = (actor: Actor): KeyRing => {
    if (!actor.keys?.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    return actor.keys;
  };
  const log = config.env === 'test' ? undefined : (m: string) => console.log(m);

  r.get('/api/v1/address-books', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.read');
    return bookDtos(db, actor);
  });

  const save = async (actor: Actor, id: string | null, body: unknown, expectedVersion?: number) => {
    requirePerm(actor, 'contacts.write');
    const input = readBook(body);
    const errs = addressBookIssues(input);
    if (input.kind === 'team' && input.groupId && (!UUID_RE.test(input.groupId) || !(await db.query("SELECT 1 FROM lookup_value WHERE id = $1 AND type = 'project.group'", [input.groupId])).rowCount))
      errs.push({ field: 'groupId', message: 'Gruppe existiert nicht.' });
    if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
    return withTx(db, async (tx) => {
      if (!id) {
        if (input.kind !== 'private' && !isAdmin(actor)) throw new ApiError('forbidden', 'Globale und Team-Adressbücher legt die Administration an.');
        const newId = randomUUID();
        await tx.query('INSERT INTO address_book (id, name, kind, group_id, owner_user_id) VALUES ($1, $2, $3, $4, $5)', [
          newId,
          input.name,
          input.kind,
          input.kind === 'team' ? input.groupId : null,
          input.kind === 'private' ? actor.user.id : null,
        ]);
        await audit(tx, actor, 'address_book', newId, 'create', `Adressbuch „${input.name}“ angelegt`);
        return (await bookDtos(tx, actor, newId))[0]!;
      }
      const b = await loadBook(tx, actor, id, true);
      mustManage(actor, b);
      if (expectedVersion !== undefined && b.version !== expectedVersion) throw new ApiError('conflict', 'Das Adressbuch wurde inzwischen geändert. Bitte neu laden.');
      if (input.kind !== b.kind) throw new ApiError('validation', 'Die Art eines Adressbuchs lässt sich nicht ändern (Sichtbarkeit aller Kontakte). Bitte ein neues Buch anlegen und Kontakte verschieben.', [{ field: 'kind', message: 'Art ist fest.' }]);
      await tx.query('UPDATE address_book SET name = $2, group_id = $3, version = version + 1, updated_at = now() WHERE id = $1', [id, input.name, input.kind === 'team' ? input.groupId : null]);
      await audit(tx, actor, 'address_book', id, 'update', `Adressbuch „${input.name}“ geändert`);
      return (await bookDtos(tx, actor, id))[0]!;
    });
  };
  r.post('/api/v1/address-books', async (req) => save(actorOf(req), null, await req.body()));
  r.put('/api/v1/address-books/:id', async (req) => {
    const ifMatch = req.raw.headers['if-match'];
    return save(actorOf(req), validId(req.params.id), await req.body(), ifMatch ? Number(String(ifMatch).replace(/"/g, '')) : undefined);
  });

  /* Löschen: Kontakte wandern in das gewählte Zielbuch (nie stilles Löschen von Kontakten) */
  r.delete('/api/v1/address-books/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    const id = validId(req.params.id);
    const moveTo = validId(req.query.get('moveTo') ?? undefined, 'Zieladressbuch');
    await withTx(db, async (tx) => {
      const b = await loadBook(tx, actor, id, true);
      mustManage(actor, b);
      if (b.is_default) throw new ApiError('validation', 'Das Standardadressbuch kann nicht gelöscht werden.');
      if (moveTo === id) throw new ApiError('validation', 'Zielbuch muss ein anderes Adressbuch sein.');
      const target = await loadBook(tx, actor, moveTo);
      const n = (await tx.query('UPDATE contact SET address_book_id = $2, version = version + 1, updated_at = now(), updated_by = $3 WHERE address_book_id = $1', [id, target.id, actor.user.id])).rowCount;
      await tx.query('DELETE FROM address_book WHERE id = $1', [id]);
      await audit(tx, actor, 'address_book', id, 'delete', `Adressbuch „${b.name}“ gelöscht, ${n} Kontakt(e) nach „${target.name}“ verschoben`);
    });
  });

  /* ---------------------------------------------------------------- Abgleich einrichten */
  r.put('/api/v1/address-books/:id/sync', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    const id = validId(req.params.id);
    const body = await req.body();
    if (!isRecord(body)) throw new ApiError('validation', 'Einstellungen erwartet.');
    const input: AddressBookSyncInput = {
      enabled: body.enabled === true,
      url: String(body.url ?? '').trim(),
      username: String(body.username ?? '').trim(),
      password: typeof body.password === 'string' ? body.password : undefined,
    };
    return withTx(db, async (tx) => {
      const b = await loadBook(tx, actor, id, true);
      mustManage(actor, b);
      const cur = (await tx.query('SELECT url, password IS NOT NULL AS has_pw FROM address_book_sync WHERE book_id = $1', [id])).rows[0];
      const errs = syncInputIssues(input, !!cur?.has_pw, davAllowHttp());
      if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
      if (!input.enabled && !input.url) {
        await tx.query('DELETE FROM address_book_sync WHERE book_id = $1', [id]);
        await tx.query('DELETE FROM contact_sync WHERE book_id = $1', [id]);
        await audit(tx, actor, 'address_book', id, 'update', `Abgleich für „${b.name}“ entfernt`);
        return (await bookDtos(tx, actor, id))[0]!;
      }
      const url = davCollectionUrl(input.url);
      const pw = input.password === undefined ? undefined : input.password === '' ? null : encField(keysOf(actor).sharedKey(), 'address_book_sync', 'password', id, input.password);
      await tx.query(
        `INSERT INTO address_book_sync (book_id, enabled, url, username, password, run_as) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (book_id) DO UPDATE SET enabled = EXCLUDED.enabled, url = EXCLUDED.url, username = EXCLUDED.username,
           password = CASE WHEN $7 THEN EXCLUDED.password ELSE address_book_sync.password END, run_as = EXCLUDED.run_as, updated_at = now()`,
        [id, input.enabled, url, input.username, pw ?? null, actor.user.id, pw !== undefined],
      );
      // andere Sammlung: bisherige Bindungen gelten nicht mehr (neuer Erstabgleich)
      if (cur && cur.url !== url) {
        await tx.query('DELETE FROM contact_sync WHERE book_id = $1', [id]);
        await tx.query("UPDATE address_book_sync SET state = 'never', last_run_at = NULL, last_success_at = NULL, last_error = '', last_message = '' WHERE book_id = $1", [id]);
      }
      await audit(tx, actor, 'address_book', id, 'update', `Abgleich für „${b.name}“ ${input.enabled ? 'aktiviert' : 'gespeichert (inaktiv)'}`);
      return (await bookDtos(tx, actor, id))[0]!;
    });
  });

  r.post('/api/v1/address-books/:id/sync/test', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    const id = validId(req.params.id);
    const b = await loadBook(db, actor, id);
    mustManage(actor, b);
    const s = (await db.query('SELECT book_id, url, username, password FROM address_book_sync WHERE book_id = $1', [id])).rows[0];
    if (!s) throw new ApiError('validation', 'Bitte zuerst CardDAV-Adresse und Zugangsdaten speichern.');
    try {
      const name = await davClient(keysOf(actor), s).check();
      return { ok: true, message: `Verbindung in Ordnung${name ? `: Adressbuch „${name}“` : ''}.` };
    } catch (e) {
      if (e instanceof ApiError) throw e;
      return { ok: false, message: (e as Error).message };
    }
  });

  r.post('/api/v1/address-books/:id/sync/run', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    const id = validId(req.params.id);
    const b = await loadBook(db, actor, id);
    mustManage(actor, b);
    const s = (await db.query('SELECT enabled, lease_until > now() AS busy FROM address_book_sync WHERE book_id = $1', [id])).rows[0];
    if (!s?.enabled) throw new ApiError('validation', 'Der Abgleich ist für dieses Adressbuch nicht aktiv.');
    const res = await runBookSync(db, keysOf(actor), id, log);
    if (!res) throw new ApiError('conflict', 'Der Abgleich läuft bereits. Bitte kurz warten.');
    return (await bookDtos(db, actor, id))[0]!;
  });

  /* ---------------------------------------------------------------- Konflikt entscheiden */
  r.post('/api/v1/contacts/:id/sync-resolve', async (req): Promise<Contact | null> => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    const id = validId(req.params.id, 'Kontakt');
    const body = await req.body();
    const resolution = isRecord(body) ? (body.resolution as SyncResolution) : undefined;
    if (resolution !== 'local' && resolution !== 'remote') throw new ApiError('validation', 'Entscheid „local“ oder „remote“ erwartet.');
    if ((await db.query('SELECT deleted_at IS NULL AS alive FROM contact WHERE id = $1', [id])).rows[0]?.alive) await checkRowAccess(db, contacts as never, id, actor, 'write');
    const out = await resolveConflict(db, actor, id, resolution);
    // Entscheid gleich übertragen (läuft ein Abgleich, übernimmt ihn der nächste Durchlauf)
    if (actor.keys?.available) await runBookSync(db, actor.keys, out.bookId, log);
    if (!out.contactId) return null;
    const alive = (await db.query('SELECT deleted_at IS NULL AS alive FROM contact WHERE id = $1', [out.contactId])).rows[0]?.alive;
    return alive ? getRecord<Contact>(db, contacts as never, out.contactId, actor) : null;
  });

}
