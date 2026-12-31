/**
 * Datensicherung je Liste (G37): Datensätze einer Listen-ZIP einspielen. Die Datei kann von derselben oder von einer
 * anderen Installation stammen:
 *  - Auswahlwerte, Personen, Adressbücher und Zusatzfelder werden über den Namen zugeordnet.
 *  - Verweise auf Datensätze, die es hier nicht gibt, entfallen und werden gemeldet (`lost`), statt den Datensatz abzulehnen.
 *  - Bezüge innerhalb der Datei (Person → Organisation, Stücklisten) lösen sich unabhängig von der Reihenfolge auf.
 */
import { ApiError, can, contactListName, CUSTOM_FIELD_TYPE_LABEL, type LostLink, type PortableImportResult } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { mapDbError, withTx, type Db, type Tx } from '../db/pool';
import { advanceSequences } from '../db/sequences';
import { resolveImportedLookups } from '../engine/lookups';
import { accessSql, archiveRecordTx, q, requirePerm, restoreRecordTx, saveRecordTx } from '../engine/repo';
import type { Actor, ChildDef, EntityDef } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { byResource, ENTITIES, LINK_RE } from '../entities';
import type { Router } from '../http/http';

type Rec = Record<string, unknown>;
type Def = EntityDef<never, never>;

const META = ['id', 'version', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'deletedAt', 'archived', 'isMe'];

/** Zieltabelle → Art in der Rückmeldung (LOST_KINDS) */
const KIND: Record<string, string> = {
  contact: 'contact', address: 'contact', article: 'article', article_variant: 'article', receipt: 'receipt', bank_account: 'bankAccount', payment_transaction: 'transaction',
  project: 'project', task: 'task', ticket: 'ticket', time_entry: 'timeEntry', work_item: 'workItem', server: 'server', instance: 'instance', ssh_public_key: 'sshKey', inventory_item: 'inventory',
  inventory_device: 'device', file: 'file', app_user: 'user',
};
const KIND_ONE: Record<string, string> = { contact: 'Der Kontakt', article: 'Der Artikel', receipt: 'Der Beleg', project: 'Das Projekt', task: 'Die Aufgabe', ticket: 'Das Ticket', server: 'Der Server', instance: 'Die Instanz', user: 'Die Person' };

interface Fk {
  table: string;
  required: boolean;
}
/** Fremdschlüssel aus dem Datenbankschema: „tabelle.spalte“ → Zieltabelle; so sind auch künftige Felder abgedeckt */
async function foreignKeys(db: Db): Promise<Map<string, Fk>> {
  const r = await db.query(
    `SELECT s.relname AS src, a.attname AS col, t.relname AS dst, a.attnotnull AS required
       FROM pg_constraint c JOIN pg_class s ON s.oid = c.conrelid JOIN pg_class t ON t.oid = c.confrelid JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
      WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1`,
  );
  return new Map(r.rows.map((x) => [`${x.src}.${x.col}`, { table: x.dst as string, required: !!x.required }]));
}

/** Ein Verweis im Datensatz; `set(null)` entfernt ihn (Pflichtverweis einer Unterzeile: die ganze Zeile) */
interface Ref {
  id: string;
  table: string;
  required: boolean;
  set: (id: string | null) => void;
}

const uuid = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v);

/** Verrechnete Leistungen einer Belegposition: ohne sie bleibt der Beleg gleich, darum im Zweifel weglassen */
const SERVICE_REFS = ['timeEntryId', 'workItemId', 'fixedProjectId'] as const;

function refsOf(def: Def, data: Rec, fks: Map<string, Fk>): Ref[] {
  const out: Ref[] = [];
  const cols = (table: string, list: Def['cols'], obj: Rec, dropRow?: () => void, self?: string) => {
    for (const c of list) {
      const v = obj[c.f];
      const fk = fks.get(`${table}.${c.c}`);
      if (c.f === 'id' || c.lookup || c.readOnly || c.f === self || !fk || !uuid(v)) continue;
      out.push({ id: v.toLowerCase(), table: fk.table, required: fk.required && !dropRow, set: (id) => (id === null && fk.required && dropRow ? dropRow() : void (obj[c.f] = id)) });
    }
  };
  const children = (list: ChildDef[] | undefined, obj: Rec) => {
    for (const cd of list ?? []) {
      if (!Array.isArray(obj[cd.f])) continue;
      for (const row of (obj[cd.f] as unknown[]).filter(isRecord)) {
        cols(cd.table, cd.cols, row, () => void (obj[cd.f] = (obj[cd.f] as unknown[]).filter((x) => x !== row)), cd.self?.f);
        children(cd.children, row);
      }
    }
  };
  const values = (f: string, table: string) => {
    if (!Array.isArray(data[f])) return;
    for (const v of data[f] as unknown[])
      if (uuid(v)) out.push({ id: v.toLowerCase(), table, required: false, set: (id) => void (data[f] = (data[f] as unknown[]).flatMap((x) => (x !== v ? [x] : id === null ? [] : [id]))) });
  };
  cols(def.table, def.cols, data);
  children(def.children, data);
  for (const sd of def.sets ?? []) {
    const fk = fks.get(`${sd.table}.${sd.vc}`);
    if (fk && sd.t === 'uuid' && !sd.lookup) values(sd.f, fk.table);
  }
  if (def.entity === 'device') values('componentIds', 'inventory_item');
  return out;
}

/** Alle IDs eines Datensatzes samt Unterzeilen (Ziele für Verweise innerhalb der Datei) */
function idsIn(v: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => idsIn(x, out));
  else if (isRecord(v)) {
    if (uuid(v.id)) out.add(v.id.toLowerCase());
    for (const x of Object.values(v)) if (x && typeof x === 'object') idsIn(x, out);
  }
  return out;
}

const listOf = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter(isRecord) : []);
const instant = (v: unknown): string | null => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) && Date.parse(v) <= Date.now() ? new Date(v).toISOString() : null);
const norm = (s: unknown) => String(s ?? '').trim().toLocaleLowerCase('de-CH');

function titleOf(def: Def, rec: Rec): string {
  try {
    const t = def.entity === 'contact' ? contactListName(rec as never) : def.title(rec as never);
    if (t.trim()) return t.trim().slice(0, 120);
  } catch {
    /* unvollständiger Datensatz */
  }
  return typeof rec.id === 'string' ? `Eintrag ${rec.id}` : 'Eintrag ohne Namen';
}

function reason(e: unknown): string {
  const x = e instanceof ApiError ? e : mapDbError(e);
  if (!x) {
    console.error('[import]', e);
    return 'Der Eintrag konnte nicht gespeichert werden.';
  }
  const parts = [...new Set(x.fieldErrors.map((f) => f.message))];
  return parts.length ? parts.join(' ') : x.message;
}

export function registerPortabilityRoutes(r: Router, { db }: AppDeps): void {
  const portDef = (res: string): Def => {
    const def = byResource.get(res);
    if (!def || def.resource === 'files') throw new ApiError('not_found', 'Unbekannte Ressource.');
    if (def.entity === 'credential') throw new ApiError('validation', 'Zugangsdaten werden nicht exportiert oder importiert.');
    return def as never;
  };

  r.post('/api/v1/portability/:res/existing', async (req) => {
    const actor = actorOf(req);
    // Dateien: nur für die Frage, welche schon da sind (der Inhalt kommt über den Upload)
    const def = req.params.res === 'files' ? (byResource.get('files') as unknown as Def) : portDef(req.params.res!);
    requirePerm(actor, `${def.module}.${def.resource === 'files' ? 'write' : 'import'}`);
    const b = await req.body();
    const list = isRecord(b) ? b.ids : null;
    if (!Array.isArray(list) || list.length > 10_000 || !list.every(uuid)) throw new ApiError('validation', 'Ungültige ID-Liste.');
    if (!list.length) return [];
    const params: unknown[] = [list.map((x) => (x as string).toLowerCase())];
    const acc = accessSql(def, actor, 'read', params);
    const rows = (await db.query(`SELECT t.id, ${def.titleExpr} AS title, t.deleted_at IS NOT NULL AS deleted FROM ${q(def.table)} t WHERE t.id = ANY($1::uuid[])${acc ? ` AND ${acc}` : ''}`, params)).rows;
    return rows.map((x) => ({ id: x.id as string, title: String(x.title ?? ''), deleted: !!x.deleted }));
  });

  /** Verknüpfungen importierter Dateien: erst nach den Datensätzen möglich, nur zusätzlich, nur auf Vorhandenes */
  r.post('/api/v1/portability/files/links', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'files.write');
    const b = await req.body();
    const list = isRecord(b) ? b.files : null;
    if (!Array.isArray(list) || list.length > 10_000) throw new ApiError('validation', 'Erwartet { files }.');
    const byEntity = new Map((ENTITIES as unknown as Def[]).map((d) => [d.entity.toLowerCase(), d]));
    let linked = 0;
    await withTx(db, async (tx) => {
      for (const f of listOf(list)) {
        if (!uuid(f.id) || !Array.isArray(f.links)) throw new ApiError('validation', 'Ungültige Dateiverknüpfung.');
        for (const l of f.links as unknown[]) {
          const m = LINK_RE.exec(String(l));
          const def = m && uuid(m[2]) ? byEntity.get(m[1]!.toLowerCase()) : undefined;
          if (!def || !can(actor.user, `${def.module}.write` as never)) continue;
          const params: unknown[] = [f.id, def.entity, m![2]!.toLowerCase()];
          const acc = accessSql(def, actor, 'write', params);
          const res = await tx.query(
            `INSERT INTO file_link (file_id, entity_type, entity_id, position)
             SELECT $1, $2, t.id, (SELECT coalesce(max(position) + 1, 0) FROM file_link WHERE entity_type = $2 AND entity_id = t.id)
               FROM ${q(def.table)} t WHERE t.id = $3 AND EXISTS (SELECT 1 FROM file WHERE id = $1) AND NOT EXISTS (SELECT 1 FROM file_link x WHERE x.file_id = $1 AND x.entity_type = $2 AND x.entity_id = t.id)${acc ? ` AND ${acc}` : ''}`,
            params,
          );
          linked += res.rowCount ?? 0;
        }
      }
    });
    return { linked };
  });

  r.post('/api/v1/portability/:res/import', async (req): Promise<PortableImportResult> => {
    const actor = actorOf(req);
    const def = portDef(req.params.res!);
    requirePerm(actor, `${def.module}.import`);
    requirePerm(actor, `${def.module}.write`);
    const b = await req.body();
    if (!isRecord(b) || !Array.isArray(b.records) || (b.mode !== 'overwrite' && b.mode !== 'skip')) throw new ApiError('validation', 'Erwartet { records, mode }.');
    if (b.records.length > 10_000) throw new ApiError('validation', 'Höchstens 10 000 Datensätze je Import.');
    const res = await importRecords(db, def, actor, listOf(b.records), b.mode, listOf(b.lookups), isRecord(b.origin) ? b.origin : {});
    await audit(db, actor, def.entity, 'import', 'import', `Datensicherung importiert: ${res.created} neu, ${res.updated} überschrieben, ${res.skipped} übersprungen, ${res.errors.length} Fehler`);
    return res;
  }, { stepUp: (p) => p.res === 'ssh-keys' });
}

async function importRecords(db: Db, def: Def, actor: Actor, records: Rec[], mode: 'overwrite' | 'skip', lookupList: Rec[], origin: Rec): Promise<PortableImportResult> {
  const res: PortableImportResult = { created: 0, updated: 0, skipped: 0, errors: [], failed: [], lost: [], notes: [] };
  const lookups = new Map(lookupList.map((l) => [String(l.id).toLowerCase(), l]));
  const originUsers = new Map(listOf(origin.users).map((u) => [String(u.id).toLowerCase(), String(u.displayName ?? '')]));
  const originBooks = new Map(listOf(origin.addressBooks).map((x) => [String(x.id).toLowerCase(), x]));
  const originFields = new Map(listOf(origin.customFields).map((x) => [String(x.id).toLowerCase(), x]));
  const fks = await foreignKeys(db);

  /* ------------------------------------------------------------------ was es hier schon gibt */
  const idOf = (rec: Rec) => (uuid(rec.id) ? rec.id.toLowerCase() : null);
  const ids = records.map(idOf).filter(uuid);
  const before = new Map((await db.query(`SELECT id::text, deleted_at IS NOT NULL AS deleted FROM ${q(def.table)} WHERE id = ANY($1::uuid[])`, [ids])).rows.map((x) => [x.id as string, !!x.deleted]));
  let pending = records.filter((rec) => {
    if (mode !== 'skip' || !before.has(idOf(rec) ?? '')) return true;
    res.skipped++;
    return false;
  });

  const known = new Map<string, Set<string>>();
  const trashed = new Set<string>();
  const softDelete = new Set((ENTITIES as unknown as Def[]).map((d) => d.table));
  {
    const wanted = new Map<string, Set<string>>();
    for (const rec of pending) for (const x of refsOf(def, rec, fks)) wanted.set(x.table, (wanted.get(x.table) ?? new Set()).add(x.id));
    for (const [table, set] of wanted) {
      const rows = (await db.query(`SELECT id::text, ${softDelete.has(table) ? 'deleted_at IS NOT NULL' : 'false'} AS deleted FROM ${q(table)} WHERE id = ANY($1::uuid[])`, [[...set]])).rows;
      known.set(table, new Set(rows.map((x) => x.id as string)));
      for (const x of rows) if (x.deleted) trashed.add(x.id as string);
    }
  }
  const isKnown = (x: Ref) => !!known.get(x.table)?.has(x.id);

  /* ------------------------------------------------------------------ Personen, Adressbücher, Zusatzfelder */
  const users = new Map<string, string | null>();
  const localUser = async (id: string): Promise<string | null> => {
    if (!users.has(id)) {
      const name = originUsers.get(id);
      const hits = name ? (await db.query('SELECT id::text FROM app_user WHERE active AND lower(btrim(display_name)) = lower(btrim($1))', [name])).rows : [];
      users.set(id, hits.length === 1 ? (hits[0].id as string) : null);
    }
    return users.get(id)!;
  };

  const placeBook = async (tx: Tx, data: Rec) => {
    if (!uuid(data.addressBookId)) return;
    const id = data.addressBookId.toLowerCase();
    if ((await tx.query('SELECT 1 FROM address_book WHERE id = $1', [id])).rowCount) return;
    const from = originBooks.get(id);
    const own = from
      ? (await tx.query(`SELECT id::text FROM address_book b WHERE ${from.isDefault ? 'b.is_default' : 'NOT b.is_default AND lower(btrim(b.name)) = $3'} AND book_visible(b.id, $1::uuid, $2)`, [actor.user.id, actor.user.role === 'admin', ...(from.isDefault ? [] : [norm(from.name)])])).rows
      : [];
    // nie ins Firmenadressbuch ausweichen: private Kontakte würden für alle sichtbar
    if (own.length !== 1) throw new ApiError('validation', from ? `Das Adressbuch „${String(from.name)}“ gibt es hier nicht. Bitte zuerst anlegen und dann noch einmal importieren.` : 'Das Adressbuch des Kontakts gibt es hier nicht.');
    data.addressBookId = own[0].id;
  };

  const placeCustomFields = async (tx: Tx, data: Rec, lose: (l: Pick<LostLink, 'kind' | 'target' | 'name'>) => void) => {
    if (!def.customFieldsModule || !Array.isArray(data.customFields)) return;
    const own = (await tx.query('SELECT id::text, label, type FROM custom_field_definition WHERE module = $1', [def.customFieldsModule])).rows as { id: string; label: string; type: string }[];
    const out: Rec[] = [];
    for (const cf of listOf(data.customFields)) {
      const id = String(cf.fieldId).toLowerCase();
      const from = originFields.get(id);
      let hit = own.find((d) => d.id === id) ?? own.find((d) => from && norm(d.label) === norm(from.label) && d.type === from.type);
      if (!hit && !String(cf.value ?? '').trim()) continue;
      if (!hit && from && from.module === def.customFieldsModule && String(from.label ?? '').trim() && String(from.type) in CUSTOM_FIELD_TYPE_LABEL && can(actor.user, 'settings.manage')) {
        const label = String(from.label).trim().slice(0, 200);
        hit = { id, label, type: String(from.type) };
        await tx.query('INSERT INTO custom_field_definition (id, module, label, type, sort_order) VALUES ($1, $2, $3, $4, $5)', [id, def.customFieldsModule, label, hit.type, Number.isInteger(from.sortOrder) ? from.sortOrder : 0]);
        await audit(tx, actor, 'settings', id, 'create', `Zusatzfeld „${label}“ gespeichert`);
        own.push(hit);
      }
      if (hit) out.push({ ...cf, fieldId: hit.id });
      else lose({ kind: 'customField', target: id, name: from ? String(from.label) : undefined });
    }
    data.customFields = out;
  };

  /* ------------------------------------------------------------------ ein Datensatz */
  const col = (f: string) => def.cols.find((c) => c.f === f)?.c;
  /** Was sonst der Server vergibt: Anlagedatum, Archivstand, Nummer (nur solange sie frei ist) und Kennungen */
  const createValues = async (tx: Tx, rec: Rec): Promise<Rec> => {
    const out: Rec = typeof rec.archived === 'boolean' ? { archived: rec.archived } : {};
    const created = instant(rec.createdAt);
    if (created) out.created_at = created;
    const free = async (c: string, v: string) => !(await tx.query(`SELECT 1 FROM ${q(def.table)} WHERE ${q(c)} = $1`, [v])).rowCount;
    const no = def.cols.find((c) => c.readOnly && ['number', 'inventoryNumber', 'setNumber'].includes(c.f));
    if (no && typeof rec[no.f] === 'string' && /^[A-Z]{1,5}-[0-9A-Z-]{1,30}$/.test(rec[no.f] as string) && (await free(no.c, rec[no.f] as string))) out[no.c] = rec[no.f];
    // Adresse der Geräteseite: gedruckte QR-Etiketten bleiben gültig
    if (def.entity === 'inventory' && typeof rec.pageKey === 'string' && /^[0-9a-f]{12}$/.test(rec.pageKey) && (await free('page_key', rec.pageKey))) out.page_key = rec.pageKey;
    if (def.entity === 'inventory' && uuid(rec.deviceId) && (await tx.query('SELECT 1 FROM inventory_device WHERE id = $1', [rec.deviceId])).rowCount) out.device_id = rec.deviceId;
    // Kennung der Bank: derselbe Zahlungseingang kommt mit dem nächsten Kontoauszug nicht doppelt
    if (def.entity === 'transaction') for (const f of ['counterpartyIban', 'externalRef']) if (typeof rec[f] === 'string') out[col(f)!] = (rec[f] as string).slice(0, 500);
    return out;
  };

  /** Verfasser und Zeitpunkt der eben angelegten Notizen wie im Original */
  const noteAuthors = async (tx: Tx, ownerId: string, notes: unknown) => {
    for (const n of listOf(notes)) {
      const at = instant(n.createdAt);
      if (!uuid(n.id) || !at) continue;
      const author = uuid(n.authorUserId) ? n.authorUserId.toLowerCase() : null;
      const local = author && ((await tx.query('SELECT 1 FROM app_user WHERE id = $1', [author])).rowCount ? author : await localUser(author));
      await tx.query('UPDATE note SET created_by = $3, created_at = $4 WHERE id = $1 AND owner_id = $2 AND created_at = now()', [n.id, ownerId, local, at]);
    }
  };

  /** `drop`: welche Verweise wegzulassen sind. Liefert die weggefallenen. */
  const write = async (rec: Rec, drop: (x: Ref) => boolean): Promise<{ lost: LostLink[]; action: 'created' | 'updated' | 'skipped' }> => {
    const id = idOf(rec);
    const title = titleOf(def, rec);
    const lost: LostLink[] = [];
    const lose = (l: Pick<LostLink, 'kind' | 'target' | 'name'>) => void lost.push({ recordId: id ?? '', record: title, ...l });
    const data = structuredClone(Object.fromEntries(Object.entries(rec).filter(([k]) => !META.includes(k)))) as Rec;
    for (const x of refsOf(def, data, fks)) {
      const kind = KIND[x.table] ?? 'other';
      if (x.table === 'address_book') continue;
      if (x.table === 'app_user' && !isKnown(x)) {
        const local = await localUser(x.id);
        if (local) {
          x.set(local);
          continue;
        }
      }
      if (!drop(x)) continue;
      const name = x.table === 'app_user' ? originUsers.get(x.id) : undefined;
      if (x.required) throw new ApiError('validation', `${KIND_ONE[kind] ?? 'Ein zugehöriger Eintrag'}${name ? ` „${name}“` : ''} fehlt hier. Ohne diese Angabe geht der Eintrag nicht.`);
      lose({ kind, target: x.id, name });
      x.set(null);
    }
    if (def.entity === 'timeEntry' && rec.runningSince && !rec.minutes) throw new ApiError('validation', 'Diese Zeit lief beim Export noch und hat keine Dauer. Bitte stoppen und neu exportieren.');

    const action = await withTx(db, async (tx): Promise<'created' | 'updated' | 'skipped'> => {
      const ex = id ? (await tx.query(`SELECT deleted_at IS NOT NULL AS deleted, archived${def.entity === 'timeEntry' ? ', receipt_id' : def.entity === 'agreement' ? ', auto_invoice' : ''} FROM ${q(def.table)} WHERE id = $1`, [id])).rows[0] : undefined;
      // verrechnete Zeit steht fest; sie ist schon da und bleibt, wie sie ist
      if (ex?.receipt_id) return 'skipped';
      // Mitgelieferte Beiträge hat jede Installation mit eigener Kennung: gleicher Titel und Text heisst schon da
      if (def.entity === 'knowledge' && !ex && (await tx.query('SELECT 1 FROM knowledge_entry WHERE title = $1 AND body = $2 AND deleted_at IS NULL', [data.title, data.body])).rowCount) return 'skipped';
      // „Das bin ich“ ist benutzergebunden: aktuelle Zuordnung des Importierenden bleibt, wird nie aus der Sicherung übernommen
      if (def.entity === 'contact') {
        data.isMe = !!id && !!(await tx.query('SELECT 1 FROM user_self_contact WHERE user_id = $1 AND contact_id = $2', [actor.user.id, id])).rowCount;
        await placeBook(tx, data);
      }
      // Bestehende Verbindungen zu verrechneten Leistungen bleiben, auch wenn die Datei älter ist
      if (def.entity === 'receipt' && ex) {
        const by = new Map((await tx.query('SELECT id::text, time_entry_id AS "timeEntryId", work_item_id AS "workItemId", fixed_project_id AS "fixedProjectId" FROM receipt_position WHERE receipt_id = $1', [id])).rows.map((x) => [x.id as string, x]));
        for (const p of listOf(data.positions)) for (const f of SERVICE_REFS) p[f] = by.get(String(p.id).toLowerCase())?.[f] ?? p[f] ?? null;
      }
      await placeCustomFields(tx, data, lose);
      // Zuordnung und Datensatz in einer Transaktion: scheitert der Datensatz, bleibt kein neuer Auswahlwert zurück
      const resolved = await resolveImportedLookups(tx, actor, data, lookups);
      if (def.entity === 'agreement' && resolved.autoInvoice && !ex?.auto_invoice) {
        Object.assign(resolved, { autoInvoice: false, autoSend: false });
        agreementsOff.set(id ?? title, title);
      }
      const cmd = { data: resolved, pendingLookups: [], ...(ex ? { id: id! } : {}) };
      if (ex?.deleted) await restoreRecordTx(tx, def, id!, actor);
      const saved = (await saveRecordTx(tx, def as never, cmd as never, actor, ex ? { takeover: true, restore: true } : { takeover: true, restore: true, createId: id ?? undefined, createValues: await createValues(tx, rec) })) as unknown as Rec;
      const own = saved.id as string;
      if (ex && typeof rec.archived === 'boolean' && ex.archived !== rec.archived) await archiveRecordTx(tx, def, own, actor, rec.archived);
      if (def.children?.some((c) => c.table === 'note')) await noteAuthors(tx, own, rec.notes);
      const closed = def.entity === 'ticket' && !ex && saved.status === 'closed' ? instant(rec.closedAt) : null;
      if (closed) await tx.query("UPDATE ticket_status_history SET at = $2 WHERE ticket_id = $1 AND status = 'closed' AND at = now()", [own, closed]);
      if (def.entity === 'timeEntry' && uuid(rec.receiptId)) {
        const ok = await tx.query('UPDATE time_entry SET receipt_id = $2 WHERE id = $1 AND EXISTS (SELECT 1 FROM receipt WHERE id = $2 AND deleted_at IS NULL)', [own, rec.receiptId]);
        if (!ok.rowCount) lose({ kind: 'receipt', target: rec.receiptId.toLowerCase() });
      }
      return ex ? 'updated' : 'created';
    }).catch((e: unknown) => {
      agreementsOff.delete(id ?? title);
      // Auswahlwert steht in der Datei, darf aber nicht angelegt werden: sagen, welcher und warum
      if (e instanceof ApiError && e.fieldErrors.some((f) => f.message === 'Ungültiger Auswahlwert.') && !can(actor.user, 'lookups.write')) {
        const json = JSON.stringify(data).toLowerCase();
        const names = [...lookups].filter(([k]) => json.includes(k)).map(([, l]) => l);
        return missingLookupNames(db, names).then((xs) => {
          throw xs.length ? new ApiError('validation', `Auswahlwerte fehlen hier: ${xs.join(', ')}. Dir fehlt das Recht, sie anzulegen.`) : e;
        });
      }
      throw e;
    });
    return { lost, action };
  };
  const agreementsOff = new Map<string, string>();

  /* ------------------------------------------------------------------ Durchgänge */
  const own = new Map(pending.map((rec) => [rec, idsIn(rec)]));
  const all = new Set([...own.values()].flatMap((s) => [...s]));
  const again: { rec: Rec; lost: LostLink[] }[] = [];
  const failed = new Map<Rec, unknown>();
  const done = (rec: Rec, r: Awaited<ReturnType<typeof write>>, count = true) => {
    failed.delete(rec);
    if (count) res[r.action]++;
    if (r.action === 'skipped') return;
    for (const id of own.get(rec)!) {
      trashed.delete(id);
      for (const t of tables(def)) known.set(t, (known.get(t) ?? new Set()).add(id));
    }
  };
  // Erst der Reihe nach, wobei jeder auf seine Bezüge in derselben Datei wartet; hängen sie im Kreis, einmal ohne den Bezug
  // anlegen und ihn danach nachtragen.
  let lenient = false;
  for (;;) {
    const waiting = new Set(pending.flatMap((rec) => [...own.get(rec)!]));
    let progress = false;
    let deferred = false;
    const rest: Rec[] = [];
    for (const rec of pending) {
      const mine = own.get(rec)!;
      const gone = (x: Ref) => !mine.has(x.id) && !isKnown(x);
      const later = refsOf(def, rec, fks).some((x) => waiting.has(x.id) && !mine.has(x.id) && (!isKnown(x) || trashed.has(x.id)));
      if (later && !lenient) {
        deferred = true;
        rest.push(rec);
        continue;
      }
      try {
        const r = await write(rec, gone);
        done(rec, r);
        for (const id of mine) waiting.delete(id);
        progress = true;
        if (r.lost.some((l) => all.has(l.target))) again.push({ rec, lost: r.lost });
        else res.lost.push(...r.lost);
      } catch (e) {
        failed.set(rec, e);
        rest.push(rec);
      }
    }
    pending = rest;
    if (!pending.length || (!progress && (lenient || !deferred))) break;
    lenient = !progress;
  }
  // Letzter Versuch: ohne Verweise auf Datensätze im Papierkorb und ohne verrechnete Leistungen
  for (const rec of pending) {
    const mine = own.get(rec)!;
    const services = new Set(listOf(rec.positions).flatMap((p) => SERVICE_REFS.map((f) => p[f])).filter(uuid).map((x) => x.toLowerCase()));
    const soft = (x: Ref) => !mine.has(x.id) && (!isKnown(x) || trashed.has(x.id) || (def.entity === 'receipt' && services.has(x.id)));
    const first = failed.get(rec);
    try {
      if (!refsOf(def, rec, fks).some((x) => soft(x) && isKnown(x))) throw first;
      const r = await write(rec, soft);
      done(rec, r);
      res.lost.push(...r.lost);
    } catch {
      res.errors.push(`${titleOf(def, rec)}: ${reason(first)}`);
      res.failed.push(idOf(rec) ?? '');
    }
  }
  for (const x of again) {
    try {
      const mine = own.get(x.rec)!;
      const r = await write(x.rec, (y) => !mine.has(y.id) && !isKnown(y));
      done(x.rec, r, false);
      res.lost.push(...r.lost);
    } catch {
      res.lost.push(...x.lost);
    }
  }

  if (res.created) await advanceSequences(db, [def.table]);
  if (agreementsOff.size) res.notes.push(`Automatisch verrechnen ist ausgeschaltet bei: ${[...agreementsOff.values()].join(', ')}. So stellen nicht zwei Installationen dieselbe Rechnung. Im Vertrag wieder einschalten, wenn er hier verrechnet werden soll.`);
  return res;
}

const tables = (def: Def): string[] => {
  const walk = (cs: ChildDef[] | undefined): string[] => (cs ?? []).flatMap((c) => [c.table, ...walk(c.children)]);
  return [def.table, ...walk(def.children)];
};

async function missingLookupNames(db: Db, list: Rec[]): Promise<string[]> {
  const out: string[] = [];
  for (const l of list) if (!(await db.query("SELECT 1 FROM lookup_value WHERE type = $1 AND (id::text = $2 OR lower(btrim(label)) = lower(btrim($3)))", [l.type, String(l.id).toLowerCase(), l.label])).rowCount) out.push(`„${String(l.label)}“`);
  return out;
}
