import { ApiError, ticketTiming, type Contact, type FieldError, type ListQuery, type PendingLookup, type SortDirection, type TicketStatusChange } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Db, type Queryable, type Tx } from '../db/pool';
import { archiveRecord, checkRowAccess, duplicateRecord, getRecord, listRecords, loadRecords, removeRecord, requirePerm, restoreRecord, saveRecord, saveRecordTx } from '../engine/repo';
import { decField } from '../auth/keys';
import type { Actor, EntityDef } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { contactNameSql, contacts, credentials, ENTITIES, tickets } from '../entities';
import { addVideoActivity } from './meetings';
import { checkMailscan } from '../mail/spam';
import type { Req, Router } from '../http/http';

export function parseListQuery(qs: URLSearchParams): ListQuery {
  const filters: Record<string, string> = {};
  for (const [k, v] of qs) if (k.startsWith('f.') && v) filters[k.slice(2)] = v.slice(0, 200);
  const sortField = qs.get('sort');
  const dir = qs.get('dir');
  return {
    page: Number(qs.get('page') ?? 1),
    pageSize: Number(qs.get('pageSize') ?? 25),
    sort: sortField ? { field: sortField, direction: (dir === 'desc' ? 'desc' : 'asc') as SortDirection } : undefined,
    filters,
    search: qs.get('q')?.slice(0, 200) ?? undefined,
    includeArchived: qs.get('archived') === '1',
    archivedOnly: qs.get('archived') === 'only',
    orFilters: (qs.get('or') ?? '').split(',').filter((k) => /^[a-zA-Z0-9_]{1,40}$/.test(k)).slice(0, 30),
  };
}

/** If-Match: <version> (optimistische Sperre). */
export function ifMatch(req: Req): number | undefined {
  const h = req.raw.headers['if-match'];
  if (h === undefined) return undefined;
  const n = Number(String(h).replace(/^W\//, '').replace(/"/g, ''));
  if (!Number.isInteger(n) || n < 1) throw new ApiError('validation', 'Ungültige Versionsangabe (If-Match).');
  return n;
}

async function saveBody(req: Req): Promise<{ data: unknown; pendingLookups: PendingLookup[] }> {
  const body = await req.body();
  if (!isRecord(body) || !isRecord(body.data)) throw new ApiError('validation', 'Erwartet { data, pendingLookups }.');
  const pl = body.pendingLookups ?? [];
  if (!Array.isArray(pl) || pl.length > 50) throw new ApiError('validation', 'Ungültige vorgemerkte Auswahlwerte.');
  return { data: body.data, pendingLookups: pl as PendingLookup[] };
}

const validId = (id: string) => {
  if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
  return id.toLowerCase();
};

/** Prüfungen gegen fremde Server vor dem Speichern: Sie dürfen keine Transaktion offen halten */
const BEFORE_SAVE: Record<string, (db: Db, actor: Actor, id: string | null, data: Record<string, unknown>) => Promise<void>> = { mailscans: checkMailscan };

/** Heikel (Regel 182): Passwörter ändern oder löschen, SSH-Keys hinzufügen, ändern oder löschen */
const STEP_UP: Record<string, { create: boolean; change: boolean }> = { credentials: { create: false, change: true }, 'ssh-keys': { create: true, change: true } };

export function registerResourceRoutes(r: Router, { db }: AppDeps): void {
  /* R16: kontaktgestartete Videokonferenz → nicht verrechenbare Tätigkeit */
  r.post('/api/v1/contacts/:id/video-conference', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    const id = validId(req.params.id!);
    const body = await req.body();
    if (!isRecord(body) || typeof body.startedAt !== 'string' || typeof body.durationMinutes !== 'number' || body.durationMinutes < 0 || body.durationMinutes > 24 * 60) throw new ApiError('validation', 'Ungültige Konferenzdaten.');
    const started = new Date(body.startedAt);
    if (Number.isNaN(started.getTime())) throw new ApiError('validation', 'Ungültiger Startzeitpunkt.');
    const minutes = body.durationMinutes;
    return withTx(db, async (tx) => {
      const c = await tx.query('SELECT 1 FROM contact WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      if (!c.rowCount) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
      await checkRowAccess(tx, contacts as never, id, actor, 'write');
      await addVideoActivity(tx, actor, id, started, minutes);
      const [rec] = await loadRecords<Contact>(tx, contacts as never, [id], actor);
      return rec;
    });
  });

  /* Altversion: mögliche Dubletten – gleiche E-Mail, gleicher Name, gleiche Telefonnummer (nur Ziffern, ab 7) */
  r.get('/api/v1/contacts/duplicates', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.read');
    const rows = (
      await db.query(
        `WITH c AS (SELECT id, ${contactNameSql('t')} AS name FROM contact t WHERE t.deleted_at IS NULL AND book_visible(t.address_book_id, $1::uuid, $2)),
              ch AS (SELECT p.contact_id, x.type, x.value FROM communication_channel x JOIN contact_person p ON p.id = x.contact_person_id JOIN c ON c.id = p.contact_id
                     UNION ALL SELECT x.contact_id, x.type, x.value FROM contact_channel x JOIN c ON c.id = x.contact_id)
         SELECT 'email' AS reason, lower(trim(value)) AS value, array_agg(DISTINCT contact_id::text) AS ids FROM ch
           WHERE type = 'email' AND trim(value) <> '' GROUP BY 1, 2 HAVING count(DISTINCT contact_id) > 1
         UNION ALL
         SELECT 'name', lower(regexp_replace(trim(name), '\s+', ' ', 'g')), array_agg(id::text) FROM c
           WHERE trim(coalesce(name, '')) <> '' GROUP BY 1, 2 HAVING count(*) > 1
         UNION ALL
         SELECT 'phone', regexp_replace(value, '\D', '', 'g'), array_agg(DISTINCT contact_id::text) FROM ch
           WHERE type IN ('phone', 'mobile') AND length(regexp_replace(value, '\D', '', 'g')) >= 7 GROUP BY 1, 2 HAVING count(DISTINCT contact_id) > 1
         ORDER BY 1, 2 LIMIT 200`,
        [actor.user.id, actor.user.role === 'admin'],
      )
    ).rows as { reason: 'email' | 'name' | 'phone'; value: string; ids: string[] }[];
    const allIds = [...new Set(rows.flatMap((r) => r.ids))];
    const names = new Map(
      allIds.length ? (await db.query(`SELECT id::text, ${contactNameSql('t')} AS name FROM contact t WHERE id = ANY($1::uuid[])`, [allIds])).rows.map((x) => [x.id as string, x.name as string]) : [],
    );
    return rows.map((r) => ({ reason: r.reason, value: r.value, contacts: r.ids.map((id) => ({ id, name: names.get(id) ?? '' })) }));
  });

  /* Altversion: Ansprechpartner als verknüpfte Personenkontakte einer Organisation */
  const orgPeople = async (qx: Queryable, orgId: string, actor: Actor) => {
    const ids = (
      await qx.query(
        "SELECT id::text FROM contact WHERE organization_id = $1 AND kind = 'person' AND deleted_at IS NULL AND book_visible(address_book_id, $2::uuid, $3) ORDER BY org_position NULLS LAST, display_name COLLATE cmx_sort, id",
        [orgId, actor.user.id, actor.user.role === 'admin'],
      )
    ).rows.map((x) => x.id as string);
    const recs = ids.length ? await loadRecords<Contact>(qx as Tx, contacts as never, ids, actor) : [];
    return ids.map((id) => recs.find((c) => c.id === id)).filter((c): c is Contact => !!c);
  };
  r.get('/api/v1/contacts/:id/people', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.read');
    return orgPeople(db, validId(req.params.id!), actor);
  });
  r.put('/api/v1/contacts/:id/people', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    const orgId = validId(req.params.id!);
    const b = await req.body();
    if (!isRecord(b) || !Array.isArray(b.personIds) || b.personIds.length > 500 || b.personIds.some((x) => typeof x !== 'string' || !UUID_RE.test(x)))
      throw new ApiError('validation', 'Erwartet { personIds: UUID[] }.');
    const want = (b.personIds as string[]).map((x) => x.toLowerCase());
    if (new Set(want).size !== want.length) throw new ApiError('validation', 'Eine Person ist doppelt aufgeführt.');
    return withTx(db, async (tx) => {
      const org = (await tx.query('SELECT kind, deleted_at FROM contact WHERE id = $1 FOR UPDATE', [orgId])).rows[0];
      if (!org || org.deleted_at) throw new ApiError('not_found', 'Organisation nicht gefunden.');
      await checkRowAccess(tx, contacts as never, orgId, actor, 'write');
      if (org.kind !== 'organization') throw new ApiError('validation', 'Ansprechpartner lassen sich nur einer Organisation zuordnen.');
      // nur sichtbare Personen: fremde private Ansprechpartner bleiben unberührt
      const cur = (
        await tx.query("SELECT id::text, org_position FROM contact WHERE organization_id = $1 AND kind = 'person' AND deleted_at IS NULL AND book_visible(address_book_id, $2::uuid, $3) ORDER BY id FOR UPDATE", [
          orgId,
          actor.user.id,
          actor.user.role === 'admin',
        ])
      ).rows as { id: string; org_position: number | null }[];
      const people = want.length ? (await tx.query(`SELECT id::text, kind, deleted_at, organization_id::text AS org, ${contactNameSql('t')} AS name FROM contact t WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE`, [want])).rows : [];
      const errs: FieldError[] = [];
      want.forEach((id, i) => {
        const p = people.find((x) => x.id === id);
        if (!p || p.deleted_at) errs.push({ field: `personIds.${i}`, message: 'Person nicht gefunden.' });
        else if (p.kind !== 'person') errs.push({ field: `personIds.${i}`, message: `„${p.name}“ ist keine Person.` });
      });
      if (errs.length) throw new ApiError('validation', 'Ansprechpartner ungültig.', errs);
      for (const pid of want) await checkRowAccess(tx, contacts as never, pid, actor, 'write');
      const linked: string[] = [];
      const unlinked: string[] = [];
      for (const [i, id] of want.entries()) {
        const p = people.find((x) => x.id === id)!;
        if (p.org !== orgId) {
          await tx.query('UPDATE contact SET organization_id = $2, org_position = $3, version = version + 1, updated_at = now(), updated_by = $4 WHERE id = $1', [id, orgId, i, actor.user.id]);
          await audit(tx, actor, 'contact', id, 'update', 'Als Ansprechpartner mit Organisation verknüpft');
          linked.push(p.name);
        } else if (cur.find((x) => x.id === id)?.org_position !== i) {
          // reine Sortierung: Personenversion bleibt unverändert (wie Altversion)
          await tx.query('UPDATE contact SET org_position = $2 WHERE id = $1', [id, i]);
        }
      }
      for (const c of cur.filter((x) => !want.includes(x.id))) {
        await tx.query('UPDATE contact SET organization_id = NULL, org_position = NULL, version = version + 1, updated_at = now(), updated_by = $2 WHERE id = $1', [c.id, actor.user.id]);
        await audit(tx, actor, 'contact', c.id, 'update', 'Verknüpfung als Ansprechpartner gelöst (Kontakt bleibt erhalten)');
        unlinked.push(c.id);
      }
      const what = [linked.length ? `verknüpft: ${linked.join(', ')}` : '', unlinked.length ? `${unlinked.length} gelöst` : ''].filter(Boolean).join('; ');
      await audit(tx, actor, 'contact', orgId, 'update', `Ansprechpartner ${what || 'neu sortiert'}`);
      return orgPeople(tx, orgId, actor);
    });
  });

  /* Altversion CMX Projects: Durchlauf- und Wartezeit eines Tickets */
  r.get('/api/v1/tickets/:id/timing', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'tickets.read');
    const id = validId(req.params.id!);
    const t = (await db.query('SELECT created_at, updated_at, status, time_spent_minutes, now() AS now FROM ticket WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
    if (!t) throw new ApiError('not_found', 'Ticket nicht gefunden.');
    await checkRowAccess(db, tickets as never, id, actor, 'read');
    const iso = (d: Date) => new Date(d).toISOString();
    let h: TicketStatusChange[] = (await db.query('SELECT status, at, user_id::text FROM ticket_status_history WHERE ticket_id = $1 ORDER BY at, seq', [id])).rows.map((x) => ({ status: x.status, at: iso(x.at), userId: x.user_id ?? null }));
    // ohne Historie (z. B. direkt eingespielte Daten): wie Migration 0024 – offen ab Erstellung, aktueller Status ab letzter Änderung
    if (!h.length) h = [{ status: 'open', at: iso(t.created_at) }, ...(t.status !== 'open' ? [{ status: t.status, at: iso(t.updated_at) }] : [])];
    return ticketTiming(iso(t.created_at), h, t.time_spent_minutes, iso(t.now));
  });

  /* Rohdaten eines System-Tickets, z. B. aus Wazuh (Regel 163) */
  r.get('/api/v1/tickets/:id/raw', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'tickets.read');
    const id = validId(req.params.id!);
    const t = (await db.query('SELECT r.text FROM ticket t LEFT JOIN ticket_raw r ON r.ticket_id = t.id WHERE t.id = $1 AND t.deleted_at IS NULL', [id])).rows[0];
    if (!t) throw new ApiError('not_found', 'Ticket nicht gefunden.');
    await checkRowAccess(db, tickets as never, id, actor, 'read');
    return { text: t.text as string | null };
  });

  /* Altversion „Kontakte zusammenführen“: A erhält die gewählten Werte, alle Verweise auf B zeigen auf A, B → Papierkorb */
  r.post('/api/v1/contacts/:id/merge', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.write');
    requirePerm(actor, 'contacts.delete');
    const keepId = validId(req.params.id!);
    const body = await req.body();
    if (!isRecord(body) || typeof body.removeId !== 'string' || !isRecord(body.data) || typeof body.expectedVersion !== 'number') throw new ApiError('validation', 'Erwartet { removeId, expectedVersion, data }.');
    const removeId = validId(body.removeId);
    if (removeId === keepId) throw new ApiError('validation', 'Ein Kontakt kann nicht mit sich selbst zusammengeführt werden.');
    const pl = body.pendingLookups ?? [];
    if (!Array.isArray(pl) || pl.length > 50) throw new ApiError('validation', 'Ungültige vorgemerkte Auswahlwerte.');
    return withTx(db, async (tx) => {
      const both = await tx.query('SELECT id::text, deleted_at FROM contact WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [[keepId, removeId]]);
      if (both.rowCount !== 2 || both.rows.some((x) => x.deleted_at)) throw new ApiError('not_found', 'Einer der Kontakte ist nicht mehr vorhanden.');
      for (const cid of [keepId, removeId]) await checkRowAccess(tx, contacts as never, cid, actor, 'write');
      // Untergeordnete Einträge aus B bekommen neue IDs (B behält seine eigenen bis zur endgültigen Löschung)
      const data = body.data as Record<string, unknown>;
      const owned = new Set(
        (
          await tx.query(
            `SELECT id::text FROM contact_person WHERE contact_id = $1 UNION SELECT id::text FROM address WHERE contact_id = $1
             UNION SELECT id::text FROM activity WHERE contact_id = $1 UNION SELECT id::text FROM contact_relation WHERE contact_id = $1
             UNION SELECT x.id::text FROM communication_channel x JOIN contact_person p ON p.id = x.contact_person_id WHERE p.contact_id = $1
             UNION SELECT id::text FROM contact_channel WHERE contact_id = $1
             UNION SELECT id::text FROM note WHERE owner_type = 'contact' AND owner_id = $1`,
            [removeId],
          )
        ).rows.map((x) => x.id as string),
      );
      const renamed: [string, string][] = [];
      const fresh = (v: unknown): unknown => {
        if (Array.isArray(v)) return v.map(fresh);
        if (!isRecord(v)) return v;
        const o: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(v)) {
          const old = k === 'id' && typeof x === 'string' && owned.has(x.toLowerCase());
          o[k] = old ? randomUUID() : fresh(x);
          if (old) renamed.push([(x as string).toLowerCase(), o[k] as string]);
        }
        return o;
      };
      for (const k of ['persons', 'addresses', 'activities', 'relations', 'notes']) if (Array.isArray(data[k])) data[k] = fresh(data[k]);
      // Beziehungen A → B entfallen (A und B sind danach derselbe Kontakt)
      if (Array.isArray(data.relations)) data.relations = (data.relations as Record<string, unknown>[]).filter((x) => String(x.relatedContactId).toLowerCase() !== removeId);
      if (data.organizationId === removeId) data.organizationId = null;
      await saveRecordTx(tx, contacts as never, { id: keepId, expectedVersion: body.expectedVersion, data, pendingLookups: pl as PendingLookup[] } as never, actor, { requireVersion: true });
      // Übernommene Notizen behalten Verfasser und Zeitpunkt
      await tx.query('UPDATE note n SET created_by = o.created_by, created_at = o.created_at FROM unnest($1::uuid[], $2::uuid[]) AS m(a, b) JOIN note o ON o.id = m.a WHERE n.id = m.b', [renamed.map((x) => x[0]), renamed.map((x) => x[1])]);
      // Alle Fremdschlüssel auf contact(id) ohne Kaskade (= Verweise anderer Datensätze) von B auf A umhängen
      const fks = (
        await tx.query(
          `SELECT c.conrelid::regclass::text AS tbl, a.attname AS col
             FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
            WHERE c.contype = 'f' AND c.confrelid = 'contact'::regclass AND c.confdeltype <> 'c' AND array_length(c.conkey, 1) = 1`,
        )
      ).rows as { tbl: string; col: string }[];
      const moved: string[] = [];
      for (const { tbl, col } of fks) {
        const t = `"${tbl.replace(/"/g, '')}"`;
        const cName = `"${col.replace(/"/g, '')}"`;
        if (tbl === 'contact_relation') await tx.query(`DELETE FROM contact_relation WHERE ${cName} = $2 AND contact_id = $1`, [keepId, removeId]);
        // G25: beide Kontakte im selben Termin → nur einmal teilnehmend
        if (tbl === 'appointment_contact') await tx.query('DELETE FROM appointment_contact x WHERE x.contact_id = $2 AND EXISTS (SELECT 1 FROM appointment_contact y WHERE y.appointment_id = x.appointment_id AND y.contact_id = $1)', [keepId, removeId]);
        if (tbl === 'user_self_contact') {
          const has = await tx.query('SELECT 1 FROM user_self_contact WHERE contact_id = $1', [keepId]);
          if (has.rowCount) {
            await tx.query('DELETE FROM user_self_contact WHERE contact_id = $1', [removeId]);
            continue;
          }
        }
        const res = await tx.query(`UPDATE ${t} SET ${cName} = $1 WHERE ${cName} = $2${tbl === 'contact' ? ' AND id <> $1' : ''}`, [keepId, removeId]);
        if (res.rowCount) moved.push(`${tbl}.${col}: ${res.rowCount}`);
      }
      // Visitenkarte (Regel 116) bleibt beim eigenen Kontakt
      await tx.query('UPDATE business_card SET contact_id = $1 WHERE contact_id = $2', [keepId, removeId]);
      const removed = (await loadRecords<Contact>(tx, contacts as never, [removeId], actor))[0];
      await tx.query('UPDATE contact SET deleted_at = now(), version = version + 1, updated_at = now(), updated_by = $2 WHERE id = $1', [removeId, actor.user.id]);
      await audit(tx, actor, 'contact', removeId, 'delete', `Mit Kontakt zusammengeführt und in den Papierkorb verschoben`);
      const [rec] = await loadRecords<Contact>(tx, contacts as never, [keepId], actor);
      await audit(tx, actor, 'contact', keepId, 'update', `Kontakt „${removed ? contacts.title(removed as never) : removeId}“ zusammengeführt${moved.length ? ` (Verweise: ${moved.join(', ')})` : ''}`);
      return rec;
    });
  });

  /* O10/O14: Passwort nur auf ausdrücklichen Abruf, jeder Abruf protokolliert */
  r.post('/api/v1/credentials/:id/reveal', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'credentials.read');
    const id = validId(req.params.id!);
    const body = await req.body();
    const purpose = isRecord(body) && body.purpose === 'copy' ? 'copy' : 'show';
    return withTx(db, async (tx) => {
      await checkRowAccess(tx, credentials as never, id, actor, 'read');
      const row = (await tx.query('SELECT title, owner_user_id, password_enc FROM credential WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
      if (!row) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
      if (!actor.keys) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
      const password = decField(await actor.keys.userKey(tx, row.owner_user_id), 'credential', 'password', id, row.password_enc);
      const who = row.owner_user_id === actor.user.id ? '' : actor.user.role === 'admin' ? ' (Admin-Zugriff)' : ' (Freigabe)';
      await audit(tx, actor, 'credential', id, 'access', `Passwort von „${row.title}“ ${purpose === 'copy' ? 'kopiert' : 'angezeigt'}${who}`);
      return { password };
    });
  }, { stepUp: true });

  for (const def of ENTITIES as EntityDef[]) {
    const base = `/api/v1/${def.resource}`;
    const d = def as EntityDef<never, never>;
    r.get(base, (req) => listRecords(db, d, parseListQuery(req.query), actorOf(req)));
    r.get(`${base}/:id`, (req) => getRecord(db, d, validId(req.params.id!), actorOf(req)));
    const stepUp = STEP_UP[def.resource];
    const before = BEFORE_SAVE[def.resource];
    r.post(base, async (req) => {
      const body = await saveBody(req);
      await before?.(db, actorOf(req), null, body.data as Record<string, unknown>);
      return saveRecord(db, d, body as never, actorOf(req), { manual: true });
    }, { stepUp: stepUp?.create });
    r.put(`${base}/:id`, async (req) => {
      const body = await saveBody(req);
      const expectedVersion = ifMatch(req);
      await before?.(db, actorOf(req), validId(req.params.id!), body.data as Record<string, unknown>);
      return saveRecord(db, d, { id: validId(req.params.id!), expectedVersion, ...body } as never, actorOf(req), { requireVersion: true, manual: true });
    }, { stepUp: stepUp?.change });
    r.delete(`${base}/:id`, async (req) => {
      await removeRecord(db, d, validId(req.params.id!), actorOf(req), ifMatch(req));
    }, { stepUp: stepUp?.change });
    r.post(`${base}/:id/restore`, (req) => restoreRecord(db, d, validId(req.params.id!), actorOf(req)));
    r.post(`${base}/:id/archive`, async (req) => {
      const body = await req.body();
      if (!isRecord(body) || typeof body.archived !== 'boolean') throw new ApiError('validation', 'Erwartet { archived: boolean }.');
      return archiveRecord(db, d, validId(req.params.id!), actorOf(req), body.archived);
    });
    r.post(`${base}/:id/duplicate`, (req) => duplicateRecord(db, def as EntityDef<never, unknown>, validId(req.params.id!), actorOf(req)));
  }
}
