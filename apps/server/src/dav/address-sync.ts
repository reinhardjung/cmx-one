import {
  ApiError,
  applyRemoteCard,
  cardUid,
  contactToVCard,
  emptyContactInput,
  mergeForeignProperties,
  parseSingleCard,
  permissionsForRole,
  syncCanonical,
  type Contact,
  type ContactInput,
  type ImportedVCardContact,
  type LookupType,
  type SyncResolution,
  type SyncRunResult,
} from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { audit } from '../audit';
import { deletedRecords } from '../platform/auto-entry';
import { decField, type KeyRing } from '../auth/keys';
import { withTx, type Db, type Queryable } from '../db/pool';
import { contacts } from '../entities';
import { loadModuleCountries } from '../engine/countries';
import { loadRecords, removeRecord, restoreRecord, saveRecordTx } from '../engine/repo';
import type { Actor } from '../engine/types';
import { CardDavClient, DavError, type DavCard } from './carddav';

/**
 * 1.12 Abgleich eines Adressbuchs mit einer Stalwart-Sammlung (CardDAV).
 * Grundsatz: nie still überschreiben. Geändert hat, wessen gemeinsamer Inhalt (syncCanonical) vom Stand des letzten
 * Abgleichs (fingerprint) abweicht. Nur eine Seite geändert → übertragen; beide unterschiedlich → Konflikt bis zum
 * Entscheid. Schreiben in Stalwart nur bedingt (If-Match/If-None-Match), fremde Eigenschaften bleiben erhalten.
 */
export const davAllowHttp = () => process.env.NODE_ENV !== 'production' && process.env.CMX_DAV_ALLOW_HTTP === '1';
/** nur Tests: eigener Client (z. B. mit kurzer Zeitgrenze) */
export const syncHooks: { client?: (cfg: { url: string; username: string; password: string }) => CardDavClient } = {};

const LEASE_MINUTES = 10;

interface SyncRow {
  book_id: string;
  enabled: boolean;
  url: string;
  username: string;
  password: Buffer | null;
  run_as: string;
}
interface Binding {
  contact_id: string;
  href: string;
  uid: string;
  etag: string | null;
  fingerprint: string;
  remote_card: string | null;
  state: 'synced' | 'pending' | 'conflict' | 'failed';
  conflict_kind: 'changed' | 'remote_deleted' | 'local_deleted' | null;
  conflict_etag: string | null;
  conflict_card: string | null;
  /** ISO-Text (Typparser timestamptz) */
  synced_at: string | null;
}

/** Änderungen des Abgleichs laufen im Namen dessen, der ihn eingerichtet hat (Privat: der Eigentümer). */
export const syncActor = (userId: string): Actor => ({
  user: { id: userId, displayName: 'Stalwart-Abgleich', email: '', role: 'admin', permissions: permissionsForRole('admin') },
  ip: null,
});

export const syncPassword = (keys: KeyRing, bookId: string, sealed: Buffer | null) => (sealed ? decField(keys.sharedKey(), 'address_book_sync', 'password', bookId, sealed) : '');

export function davClient(keys: KeyRing, s: Pick<SyncRow, 'book_id' | 'url' | 'username' | 'password'>): CardDavClient {
  const cfg = { url: s.url, username: s.username, password: syncPassword(keys, s.book_id, s.password) };
  return syncHooks.client?.(cfg) ?? new CardDavClient(cfg, davAllowHttp());
}

/* ------------------------------------------------------------------------------- Karten aus CMX */
export interface CardCtx {
  labels: Map<string, string>;
  lookups: { id: string; type: LookupType; normalized: string }[];
  orgNames: Map<string, string>;
  defaultCountry: string;
}

export async function cardCtx(q: Queryable, recs: Contact[]): Promise<CardCtx> {
  const lk = (await q.query("SELECT id::text, type, label, normalized FROM lookup_value WHERE type LIKE 'contact.%'")).rows;
  const orgIds = [...new Set(recs.map((c) => c.organizationId).filter((x): x is string => !!x))];
  const orgs = orgIds.length
    ? (await q.query("SELECT id::text, coalesce(nullif(trim(company_name), ''), display_name) AS name FROM contact WHERE id = ANY($1::uuid[])", [orgIds])).rows
    : [];
  return {
    labels: new Map(lk.map((r) => [r.id as string, r.label as string])),
    lookups: lk.map((r) => ({ id: r.id as string, type: r.type as LookupType, normalized: r.normalized as string })),
    orgNames: new Map(orgs.map((r) => [r.id as string, r.name as string])),
    defaultCountry: (await loadModuleCountries(q)).contacts[0] ?? 'CH',
  };
}

export const renderCard = (c: Contact, uid: string, ctx: CardCtx) =>
  contactToVCard(c, { lookupLabel: (id) => (id ? ctx.labels.get(id) ?? '' : ''), organizationName: c.organizationId ? ctx.orgNames.get(c.organizationId) ?? '' : '', sync: true, uid });

const canonOf = (card: string) => {
  const imp = parseSingleCard(card);
  return imp ? syncCanonical(imp) : '';
};

const inputOf = (c: Contact): ContactInput => {
  const d = structuredClone(c) as Partial<Contact>;
  for (const k of ['id', 'version', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'deletedAt', 'archived', 'sync', 'myAccess'] as const) delete (d as Record<string, unknown>)[k];
  return d as ContactInput;
};

/** Stalwart-Stand auf einen Kontakt anwenden (oder neu anlegen); liefert den gespeicherten Kontakt. */
async function applyCard(db: Db, actor: Actor, bookId: string, imp: ImportedVCardContact, ctx: CardCtx, existing: Contact | null, createId?: string): Promise<Contact> {
  const base = existing ? inputOf(existing) : emptyContactInput(actor.user.id, imp.kind, bookId);
  const { data, pending } = applyRemoteCard(base, imp, { lookups: ctx.lookups, defaultCountry: ctx.defaultCountry, newId: randomUUID });
  data.addressBookId = bookId;
  return withTx(db, (tx) =>
    saveRecordTx(tx, contacts, { id: existing?.id, expectedVersion: existing?.version, data, pendingLookups: pending }, actor, createId ? { createId } : {}),
  );
}

const errText = (e: unknown) => (e instanceof DavError || e instanceof ApiError ? e.message : 'Unerwarteter Fehler.').slice(0, 300);

/* ------------------------------------------------------------------------------- Ein Durchlauf */
interface Counter {
  pulled: number;
  pushed: number;
  deleted: number;
  conflicts: number;
  failed: number;
  notes: string[];
}

async function syncBook(db: Db, dav: CardDavClient, bookId: string, runAs: string, n: Counter): Promise<void> {
  const actor = syncActor(runAs);
  const remote = new Map((await dav.list()).map((e) => [e.href, e.etag]));
  const binds = (await db.query('SELECT * FROM contact_sync WHERE book_id = $1', [bookId])).rows as Binding[];
  const byHref = new Map(binds.map((b) => [b.href, b]));
  const bookIds = (await db.query('SELECT id::text FROM contact WHERE address_book_id = $1 AND deleted_at IS NULL', [bookId])).rows.map((r) => r.id as string);
  const recs = new Map((await loadRecords<Contact>(db, contacts as never, [...new Set([...bookIds, ...binds.map((b) => b.contact_id)])], actor)).map((c) => [c.id, c]));
  const ctx = await cardCtx(db, [...recs.values()]);
  const alive = (id: string) => {
    const c = recs.get(id);
    return c && !c.deletedAt && c.addressBookId === bookId ? c : null;
  };

  const need = [...remote].filter(([href, etag]) => {
    const b = byHref.get(href);
    return !b || (b.state === 'conflict' ? b.conflict_etag !== etag : b.etag !== etag);
  });
  const cards = new Map<string, DavCard>((await dav.fetch(need.map(([h]) => h))).map((c) => [c.href, c]));

  const set = (b: Binding, fields: Record<string, unknown>) => {
    const keys = Object.keys(fields);
    return db.query(`UPDATE contact_sync SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')} WHERE book_id = $1 AND contact_id = $2`, [bookId, b.contact_id, ...keys.map((k) => fields[k])]);
  };
  const drop = (b: Binding) => db.query('DELETE FROM contact_sync WHERE book_id = $1 AND contact_id = $2', [bookId, b.contact_id]);
  const conflict = (b: Binding, kind: NonNullable<Binding['conflict_kind']>, etag: string | null, card: string | null, local: string | null) => {
    n.conflicts++;
    return set(b, { state: 'conflict', conflict_kind: kind, conflict_etag: etag, conflict_card: card, conflict_local: local, conflict_at: new Date(), error: null });
  };
  const fail = async (b: Binding | null, e: unknown) => {
    if (e instanceof DavError && e.status === 0) throw e; // Verbindung weg: ganzen Lauf abbrechen
    n.failed++;
    if (n.notes.length < 3) n.notes.push(errText(e));
    if (b) await set(b, { state: 'failed', error: errText(e) });
  };

  /* ---- gebundene Karten */
  for (const b of binds) {
    const c = alive(b.contact_id);
    const rEtag = remote.get(b.href) ?? null;
    try {
      if (b.state === 'conflict') {
        // wartet auf Entscheid; Stalwart-Seite aktuell halten
        if (!rEtag && !c) await drop(b);
        else if (!rEtag && b.conflict_kind !== 'remote_deleted') await set(b, { conflict_kind: 'remote_deleted', conflict_etag: null, conflict_card: null });
        else if (rEtag && rEtag !== b.conflict_etag && cards.has(b.href))
          await set(b, { conflict_kind: c ? 'changed' : 'local_deleted', conflict_etag: rEtag, conflict_card: cards.get(b.href)!.card });
        if (rEtag || c) n.conflicts++;
        continue;
      }
      const localCard = c ? renderCard(c, b.uid, ctx) : null;
      const localCanon = localCard ? canonOf(localCard) : null;
      const localChanged = !!c && (b.etag === null || localCanon !== b.fingerprint);

      if (!rEtag) {
        if (!c) await drop(b);
        else if (b.etag === null) {
          const etag = await dav.put(b.href, localCard!, { create: true });
          await set(b, { etag, fingerprint: localCanon, remote_card: null, state: 'synced', error: null, synced_at: new Date() });
          n.pushed++;
        } else if (!localChanged) {
          // in Stalwart gelöscht → Papierkorb (wiederherstellbar)
          await removeRecord(db, contacts as never, c.id, actor);
          await drop(b);
          n.deleted++;
        } else await conflict(b, 'remote_deleted', null, null, localCard);
        continue;
      }

      let imp: ImportedVCardContact | null = null;
      let remoteCanon: string | null = null;
      const fetched = cards.get(b.href);
      if (rEtag !== b.etag) {
        if (!fetched) throw new DavError('Karte konnte nicht aus Stalwart gelesen werden.', 404);
        imp = parseSingleCard(fetched.card);
        if (!imp) throw new DavError('Die Karte in Stalwart ist ungültig.', 422);
        remoteCanon = syncCanonical(imp);
        if (remoteCanon === b.fingerprint) {
          // nur fremde Eigenschaften geändert (Foto, Notiz …): Stand merken, nichts zu übernehmen
          await set(b, { etag: rEtag, remote_card: fetched.card });
          b.etag = rEtag;
          b.remote_card = fetched.card;
          imp = null;
        }
      }
      const remoteChanged = imp !== null;

      if (!c) {
        if (!remoteChanged) {
          await dav.remove(b.href, rEtag);
          await drop(b);
          n.deleted++;
        } else await conflict(b, 'local_deleted', rEtag, fetched!.card, recs.has(b.contact_id) ? renderCard(recs.get(b.contact_id)!, b.uid, ctx) : null);
        continue;
      }
      if (!localChanged && !remoteChanged) {
        // nur CMX-eigene Felder geändert (Kundennummer, Notizen …): gilt als abgeglichen
        if (b.state !== 'synced' || !b.synced_at || new Date(c.updatedAt) > new Date(b.synced_at)) await set(b, { state: 'synced', error: null, synced_at: new Date() });
        continue;
      }
      if (localChanged && !remoteChanged) {
        try {
          const etag = await dav.put(b.href, mergeForeignProperties(localCard!, b.remote_card), { ifMatch: rEtag });
          await set(b, { etag, fingerprint: localCanon, state: 'synced', error: null, synced_at: new Date() });
          n.pushed++;
        } catch (e) {
          if (!(e instanceof DavError && e.precondition)) throw e; // inzwischen geändert → nächster Lauf entscheidet
        }
        continue;
      }
      if (!localChanged || localCanon === remoteCanon) {
        if (localChanged) {
          await set(b, { etag: rEtag, fingerprint: remoteCanon, remote_card: fetched!.card, state: 'synced', error: null, synced_at: new Date() });
          continue;
        }
        await applyCard(db, actor, bookId, imp!, ctx, c);
        await set(b, { etag: rEtag, fingerprint: remoteCanon, remote_card: fetched!.card, state: 'synced', error: null, synced_at: new Date() });
        n.pulled++;
        continue;
      }
      await conflict(b, 'changed', rEtag, fetched!.card, localCard);
    } catch (e) {
      await fail(b, e);
    }
  }

  /* ---- neue Karten aus Stalwart */
  const boundIds = new Set(binds.map((b) => b.contact_id));
  for (const [href, etag] of remote) {
    if (byHref.has(href)) continue;
    const card = cards.get(href);
    try {
      if (!card) throw new DavError('Karte konnte nicht aus Stalwart gelesen werden.', 404);
      const imp = parseSingleCard(card.card);
      if (!imp) throw new DavError('Eine Karte in Stalwart ist ungültig und wurde übersprungen.', 422);
      const uid = cardUid(card.card) || `urn:uuid:${randomUUID()}`;
      const canon = syncCanonical(imp);
      // eigene Karte aus einer früheren Bindung (UID = urn:uuid:<Kontakt>) wieder zuordnen statt doppelt anzulegen
      const ownId = /^[0-9a-f-]{36}$/i.test(imp.uid) ? imp.uid.toLowerCase() : null;
      const own = ownId ? alive(ownId) : null;
      // in CMX gelöschter Kontakt: seine Karte aus einer früheren Bindung bringt ihn nicht zurück (Regel 143)
      if (ownId && !own && (await deletedRecords(db, 'contact', [ownId])).size) continue;
      if (own && !boundIds.has(own.id)) {
        const local = renderCard(own, uid, ctx);
        const same = canonOf(local) === canon;
        await db.query(
          `INSERT INTO contact_sync (book_id, contact_id, href, uid, etag, fingerprint, remote_card, state, conflict_kind, conflict_etag, conflict_card, conflict_local, conflict_at, synced_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [bookId, own.id, href, uid, etag, canon, card.card, same ? 'synced' : 'conflict', same ? null : 'changed', same ? null : etag, same ? null : card.card, same ? null : local, same ? null : new Date(), same ? new Date() : null],
        );
        boundIds.add(own.id);
        if (!same) n.conflicts++;
        continue;
      }
      const rec = await applyCard(db, syncActor(runAs), bookId, imp, ctx, null);
      await db.query('INSERT INTO contact_sync (book_id, contact_id, href, uid, etag, fingerprint, remote_card, state, synced_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())', [
        bookId,
        rec.id,
        href,
        uid,
        etag,
        canon,
        card.card,
        'synced',
      ]);
      boundIds.add(rec.id);
      n.pulled++;
    } catch (e) {
      await fail(null, e);
    }
  }

  /* ---- neue Kontakte aus CMX */
  for (const id of bookIds) {
    if (boundIds.has(id)) continue;
    const c = alive(id);
    if (!c) continue;
    let href = dav.hrefFor(c.id);
    if (remote.has(href)) href = dav.hrefFor(randomUUID());
    const uid = `urn:uuid:${c.id}`;
    const card = renderCard(c, uid, ctx);
    await db.query("INSERT INTO contact_sync (book_id, contact_id, href, uid, etag, fingerprint, state) VALUES ($1, $2, $3, $4, NULL, '', 'pending')", [bookId, c.id, href, uid]);
    const b = { contact_id: c.id } as Binding;
    try {
      const etag = await dav.put(href, card, { create: true });
      await set(b, { etag, fingerprint: canonOf(card), state: 'synced', error: null, synced_at: new Date() });
      n.pushed++;
    } catch (e) {
      await fail(b, e);
    }
  }
}

/** Ein Abgleich mit Sperre (Lease); null = läuft bereits oder ist nicht aktiv. */
export async function runBookSync(db: Db, keys: KeyRing, bookId: string, log?: (m: string) => void): Promise<SyncRunResult | null> {
  const s = (
    await db.query(
      `UPDATE address_book_sync SET state = 'running', lease_until = now() + make_interval(mins => ${LEASE_MINUTES}), last_run_at = now()
        WHERE book_id = $1 AND enabled AND (lease_until IS NULL OR lease_until < now()) RETURNING *`,
      [bookId],
    )
  ).rows[0] as SyncRow | undefined;
  if (!s) return null;
  const n: Counter = { pulled: 0, pushed: 0, deleted: 0, conflicts: 0, failed: 0, notes: [] };
  const at = new Date().toISOString();
  try {
    if (!keys.available) throw new DavError('Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    await syncBook(db, davClient(keys, s), bookId, s.run_as, n);
    const parts = [n.pulled && `${n.pulled} übernommen`, n.pushed && `${n.pushed} übertragen`, n.deleted && `${n.deleted} gelöscht`, n.conflicts && `${n.conflicts} Konflikt${n.conflicts === 1 ? '' : 'e'}`, n.failed && `${n.failed} fehlgeschlagen`].filter(Boolean);
    const message = [parts.join(', ') || 'Keine Änderungen', ...n.notes].join(' · ').slice(0, 500);
    await db.query(
      `UPDATE address_book_sync SET state = 'ok', lease_until = NULL, last_success_at = now(), last_error = '', last_pulled = $2, last_pushed = $3, last_deleted = $4,
              last_conflicts = $5, last_failed = $6, last_message = $7, updated_at = now() WHERE book_id = $1`,
      [bookId, n.pulled, n.pushed, n.deleted, n.conflicts, n.failed, message],
    );
    if (n.pulled || n.pushed || n.deleted || n.conflicts || n.failed) log?.(`[carddav] ${bookId}: ${message}`);
    return { at, ...n, message };
  } catch (e) {
    const message = errText(e);
    await db.query("UPDATE address_book_sync SET state = 'error', lease_until = NULL, last_error = $2, last_message = $2, updated_at = now() WHERE book_id = $1", [bookId, message]);
    log?.(`[carddav] ${bookId}: ${message}`);
    return { at, ...n, message };
  }
}

/* ------------------------------------------------------------------------------- Konfliktentscheid */
/**
 * Entscheid ohne Netzwerkzugriff: der Bindungsstand wird so gesetzt, dass der nächste Lauf genau die gewählte
 * Richtung überträgt. Ändert sich Stalwart bis dahin erneut, entsteht ehrlich ein neuer Konflikt.
 */
export async function resolveConflict(db: Db, actor: Actor, contactId: string, resolution: SyncResolution): Promise<{ bookId: string; contactId: string | null }> {
  const b = (
    await db.query(
      `SELECT s.*, a.kind, a.owner_user_id, a.group_id FROM contact_sync s JOIN address_book a ON a.id = s.book_id
        WHERE s.contact_id = $1 AND s.state = 'conflict' AND book_visible(a.id, $2::uuid, $3)`,
      [contactId, actor.user.id, actor.user.role === 'admin'],
    )
  ).rows[0] as (Binding & { book_id: string }) | undefined;
  if (!b) throw new ApiError('not_found', 'Kein offener Konflikt für diesen Kontakt.');
  const run = (await db.query('SELECT run_as FROM address_book_sync WHERE book_id = $1', [b.book_id])).rows[0];
  const sys = syncActor(run?.run_as ?? actor.user.id);
  const set = (fields: Record<string, unknown>) => {
    const keys = Object.keys({ ...fields, state: 0, conflict_kind: 0, conflict_etag: 0, conflict_card: 0, conflict_local: 0, conflict_at: 0, error: 0 });
    const vals: Record<string, unknown> = { state: 'synced', conflict_kind: null, conflict_etag: null, conflict_card: null, conflict_local: null, conflict_at: null, error: null, ...fields };
    return db.query(`UPDATE contact_sync SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')} WHERE book_id = $1 AND contact_id = $2`, [b.book_id, contactId, ...keys.map((k) => vals[k])]);
  };
  const imp = b.conflict_card ? parseSingleCard(b.conflict_card) : null;
  const what = { changed: 'geändert', remote_deleted: 'in Stalwart gelöscht', local_deleted: 'in CMX gelöscht' }[b.conflict_kind!];

  if (b.conflict_kind === 'changed') {
    if (!imp) throw new ApiError('validation', 'Der Stalwart-Stand ist nicht mehr lesbar.');
    if (resolution === 'remote') {
      const [c] = await loadRecords<Contact>(db, contacts as never, [contactId], actor);
      if (!c) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
      await applyCard(db, sys, b.book_id, imp, await cardCtx(db, [c]), c);
    }
    // local: Stalwart-Stand gilt als bekannt, CMX-Stand weicht ab → nächster Lauf überträgt ihn (If-Match)
    await set({ etag: b.conflict_etag, fingerprint: syncCanonical(imp), remote_card: b.conflict_card, ...(resolution === 'remote' ? { synced_at: new Date() } : {}) });
  } else if (b.conflict_kind === 'remote_deleted') {
    if (resolution === 'local') await set({ etag: null, remote_card: null }); // neu anlegen
    else {
      await removeRecord(db, contacts as never, contactId, sys);
      await db.query('DELETE FROM contact_sync WHERE book_id = $1 AND contact_id = $2', [b.book_id, contactId]);
    }
  } else {
    if (!imp) throw new ApiError('validation', 'Der Stalwart-Stand ist nicht mehr lesbar.');
    if (resolution === 'local') await set({ etag: b.conflict_etag, fingerprint: syncCanonical(imp), remote_card: b.conflict_card }); // Löschung folgt
    else {
      const row = (await db.query('SELECT deleted_at, address_book_id FROM contact WHERE id = $1', [contactId])).rows[0];
      if (row?.deleted_at) await restoreRecord(db, contacts as never, contactId, sys);
      const [c] = row ? await loadRecords<Contact>(db, contacts as never, [contactId], sys) : [];
      const saved = await applyCard(db, sys, b.book_id, imp, await cardCtx(db, c ? [c] : []), c ?? null, c ? undefined : contactId);
      await set({ etag: b.conflict_etag, fingerprint: syncCanonical(imp), remote_card: b.conflict_card, synced_at: new Date() });
      void saved;
    }
  }
  await audit(db, actor, 'contact', contactId, 'update', `Abgleichkonflikt (${what}) entschieden: ${resolution === 'local' ? 'CMX-Stand' : 'Stalwart-Stand'}`);
  const gone = b.conflict_kind === 'remote_deleted' && resolution === 'remote';
  return { bookId: b.book_id, contactId: gone ? null : contactId };
}

/* ------------------------------------------------------------------------------- Hintergrund */
/** Fällige Bücher abgleichen (Standard alle 5 Minuten je Buch). */
export function startAddressSyncWorker(db: Db, keys: KeyRing, log: (m: string) => void, everyMs = 60_000): () => void {
  const interval = Math.max(60, Number(process.env.CMX_CARDDAV_SYNC_SECONDS) || 300);
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const due = (await db.query('SELECT book_id FROM address_book_sync WHERE enabled AND (last_run_at IS NULL OR last_run_at < now() - make_interval(secs => $1)) ORDER BY last_run_at NULLS FIRST LIMIT 5', [interval])).rows;
      for (const r of due) await runBookSync(db, keys, r.book_id, log);
    } catch (e) {
      log(`[carddav] Worker-Fehler: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => clearInterval(t);
}
