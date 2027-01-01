import { regionTimeZone, LIGHT_HTML_SQL, ApiError, can, customValueIssue, mergeSecretValues, SECRET_FIELD_PERMISSION, type CustomFieldType, type CustomFieldValue, type FieldError, type ListQuery, type ListResult, type LookupType, type RecordMeta, type SaveCommand } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { audit } from '../audit';
import { open, seal } from '../auth/seal';
import { withTx, type Db, type Queryable, type Tx } from '../db/pool';
import { checkLookupTypes, resolvePendingLookups } from './lookups';
import type { Actor, ChildDef, Col, EntityDef, Row, SetDef } from './types';
import { fromDb, isRecord, toDb, UUID_RE } from './values';

/** Bezeichner stammen ausschliesslich aus statischen Definitionen; Quoting zusätzlich als Absicherung. */
export const q = (ident: string) => {
  if (!/^[a-z_][a-z0-9_]*$/.test(ident)) throw new Error(`Ungültiger Bezeichner ${ident}`);
  return `"${ident}"`;
};

const MAX_CHILDREN = 1000;
export const MAX_PAGE_SIZE = 1000;

const META_SQL = 'id, version, created_at, updated_at, created_by, updated_by, deleted_at, archived';

function metaFromRow(r: Row): RecordMeta {
  return {
    id: r.id as string,
    version: r.version as number,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
    createdBy: (r.created_by as string) ?? null,
    updatedBy: (r.updated_by as string) ?? null,
    deletedAt: (r.deleted_at as string) ?? null,
    archived: r.archived as boolean,
  };
}

function fixedWhere(fixed: Record<string, string> | undefined, startIdx: number): { sql: string; params: string[] } {
  const params: string[] = [];
  let sql = '';
  for (const [c, v] of Object.entries(fixed ?? {})) {
    params.push(v);
    sql += ` AND ${q(c)} = $${startIdx + params.length - 1}`;
  }
  return { sql, params };
}

/* ======================================================================== Laden */

async function loadChildren(qx: Queryable, cd: ChildDef, parentIds: string[]): Promise<Map<string, Row[]>> {
  const out = new Map<string, Row[]>();
  if (!parentIds.length) return out;
  const fw = fixedWhere(cd.fixed, 2);
  const order = cd.position ? `${q(cd.position)}, id` : 'id';
  const cols = ['id', cd.fk, ...cd.cols.filter((c) => c.f !== 'id').map((c) => c.c)];
  const r = await qx.query(`SELECT ${[...new Set(cols)].map(q).join(', ')} FROM ${q(cd.table)} WHERE ${q(cd.fk)} = ANY($1::uuid[])${fw.sql} ORDER BY ${order}`, [parentIds, ...fw.params]);
  const nested = new Map<string, Map<string, Row[]>>();
  for (const sub of cd.children ?? []) nested.set(sub.f, await loadChildren(qx, sub, r.rows.map((x) => x.id as string)));
  for (const row of r.rows) {
    const obj: Row = { id: row.id };
    for (const c of cd.cols) if (c.f !== 'id') obj[c.f] = fromDb(c, row[c.c]);
    for (const sub of cd.children ?? []) obj[sub.f] = nested.get(sub.f)!.get(row.id as string) ?? [];
    const k = row[cd.fk] as string;
    if (!out.has(k)) out.set(k, []);
    out.get(k)!.push(obj);
  }
  return out;
}

async function loadSet(qx: Queryable, sd: SetDef, ids: string[]): Promise<Map<string, unknown[]>> {
  const out = new Map<string, unknown[]>();
  const fw = fixedWhere(sd.fixed, 2);
  const order = sd.position ? `${q(sd.position)}, ${q(sd.vc)}` : q(sd.vc);
  const r = await qx.query(`SELECT ${q(sd.fk)} AS k, ${q(sd.vc)} AS v FROM ${q(sd.table)} WHERE ${q(sd.fk)} = ANY($1::uuid[])${fw.sql} ORDER BY ${order}`, [ids, ...fw.params]);
  for (const row of r.rows) {
    if (!out.has(row.k)) out.set(row.k, []);
    out.get(row.k)!.push(row.v);
  }
  return out;
}

const secretAad = (fieldId: string, recordId: string) => `custom_field_value:value:${fieldId}:${recordId}`;

async function loadCustomFields(qx: Queryable, ids: string[], module: 'contacts' | 'articles', actor: Actor | null): Promise<Map<string, CustomFieldValue[]>> {
  const out = new Map<string, CustomFieldValue[]>();
  const r = await qx.query(
    `SELECT v.record_id, v.field_id, d.type, v.value_text, v.value_num, v.value_date, v.value_bool, v.value_enc
     FROM custom_field_value v JOIN custom_field_definition d ON d.id = v.field_id
     WHERE v.record_id = ANY($1::uuid[]) AND d.module = $2 ORDER BY d.sort_order, d.label`,
    [ids, module],
  );
  const mayRead = !actor || can(actor.user, SECRET_FIELD_PERMISSION);
  for (const row of r.rows) {
    let entry: CustomFieldValue;
    if (row.type === 'secret') {
      // Altversion: geschützte Werte nur mit Berechtigung; ohne Recht nur „vorhanden“
      if (!mayRead || !actor?.keys) entry = { fieldId: row.field_id, value: '', redacted: true };
      else entry = { fieldId: row.field_id, value: row.value_enc ? open(actor.keys.sharedKey(), row.value_enc, secretAad(row.field_id, row.record_id)).toString('utf8') : '' };
    } else {
      const value = row.type === 'number' || row.type === 'integer' ? String(row.value_num ?? '') : row.type === 'date' ? (row.value_date ?? '') : row.type === 'checkbox' ? String(!!row.value_bool) : (row.value_text ?? '');
      entry = { fieldId: row.field_id, value };
    }
    if (!out.has(row.record_id)) out.set(row.record_id, []);
    out.get(row.record_id)!.push(entry);
  }
  return out;
}

/** Vollständige Datensätze in der Reihenfolge der IDs laden (Hauptzeile + Unterdatensätze + Zuordnungen). */
export async function loadRecords<T extends RecordMeta>(qx: Queryable, def: EntityDef<T, never>, ids: string[], actor: Actor): Promise<T[]> {
  if (!ids.length) return [];
  const cols = def.cols.map((c) => q(c.c)).join(', ');
  const r = await qx.query(`SELECT ${META_SQL}, ${cols} FROM ${q(def.table)} WHERE id = ANY($1::uuid[])`, [ids]);
  const byId = new Map(r.rows.map((row) => [row.id as string, row]));
  const found = ids.filter((id) => byId.has(id));
  const children = new Map<string, Map<string, Row[]>>();
  for (const cd of def.children ?? []) children.set(cd.f, await loadChildren(qx, cd, found));
  const sets = new Map<string, Map<string, unknown[]>>();
  for (const sd of def.sets ?? []) sets.set(sd.f, await loadSet(qx, sd, found));
  const custom = def.customFieldsModule ? await loadCustomFields(qx, found, def.customFieldsModule, actor) : null;
  const recs = found.map((id) => {
    const row = byId.get(id)!;
    const obj: Row = { ...metaFromRow(row) };
    for (const c of def.cols) obj[c.f] = fromDb(c, row[c.c]);
    for (const cd of def.children ?? []) obj[cd.f] = children.get(cd.f)!.get(id) ?? [];
    for (const sd of def.sets ?? []) obj[sd.f] = sets.get(sd.f)!.get(id) ?? [];
    if (custom) obj.customFields = custom.get(id) ?? [];
    return obj as unknown as T;
  });
  await def.decorate?.(recs, { tx: qx as Tx, actor });
  return recs;
}

/* ======================================================================== Liste */

/** Lesbarer Text eines Felds aus dem einfachen Editor (Regel 102); reiner Text bleibt unverändert. */
export const lightTextSql = (e: string) =>
  `(CASE WHEN ${e} ~ '${LIGHT_HTML_SQL}' THEN replace(replace(replace(replace(regexp_replace(regexp_replace(${e}, '</?(strong|em|a|code)( [^>]*)?>', '', 'g'), '<[^>]*>', ' ', 'g'), '&nbsp;', ' '), '&lt;', '<'), '&gt;', '>'), '&amp;', '&') ELSE ${e} END)`;

/** Erlaubte Filter-/Sortierschlüssel: skalare Spalten + entitätsspezifische Ausdrücke. Unbekannte Schlüssel werden abgewiesen. */
export function listExpressions(def: EntityDef<never, never>): Record<string, string> {
  const m: Record<string, string> = { id: 't.id::text', createdAt: "to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS')", updatedAt: "to_char(t.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS')" };
  for (const c of def.cols) if (!c.f.startsWith('_') && c.t !== 'bytes') m[c.f] = c.light ? lightTextSql(`t.${q(c.c)}`) : `t.${q(c.c)}::text`;
  // Interne Notizen (Regel 106) sind bei jedem Datensatz durchsuchbar
  const nc = notesChild(def);
  if (nc) m.internalNotes = `(SELECT string_agg(${lightTextSql('n.text')}, ' ') FROM note n WHERE n.owner_type = '${nc.fixed!.owner_type}' AND n.owner_id = t.id)`;
  return { ...m, ...(def.listExpr ?? {}) };
}

const notesChild = (def: EntityDef<never, never>) => def.children?.find((c) => c.table === 'note');
/** Suchschlüssel eines Datensatztyps einschliesslich seiner internen Notizen */
export const searchKeysOf = (def: EntityDef<never, never>): string[] => [...def.searchKeys, ...(notesChild(def) ? ['internalNotes'] : [])];

const likeParam = (v: string) => `%${v.replace(/[\\%_]/g, (x) => `\\${x}`)}%`;

export async function listRecords<T extends RecordMeta>(db: Db, def: EntityDef<T, never>, query: ListQuery, actor: Actor): Promise<ListResult<T>> {
  requirePerm(actor, `${def.module}.read`);
  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(Number(query.pageSize) || 25)));
  const exprs = listExpressions(def as never);
  const where: string[] = ['t.deleted_at IS NULL'];
  const params: unknown[] = [];
  if (query.archivedOnly) where.push('t.archived');
  else if (!query.includeArchived) where.push('NOT t.archived');
  const acc = accessSql(def as never, actor, 'read', params);
  if (acc) where.push(acc);
  const orKeys = new Set(Array.isArray(query.orFilters) ? query.orFilters : []);
  const anyOf: string[] = [];
  for (const [k, v] of Object.entries(query.filters ?? {})) {
    if (typeof v !== 'string' || !v.trim()) continue;
    const e = exprs[k];
    if (!e) throw new ApiError('validation', `Unbekannter Filter „${k}“.`);
    if (def.anyOfFilters?.includes(k)) {
      params.push(v.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean));
      (orKeys.has(k) ? anyOf : where).push(`lower(coalesce(${e}, '')) = ANY($${params.length}::text[])`);
      continue;
    }
    params.push(likeParam(v.trim()));
    (orKeys.has(k) ? anyOf : where).push(`coalesce(${e}, '') ILIKE $${params.length} ESCAPE '\\'`);
  }
  if (anyOf.length) where.push(`(${anyOf.join(' OR ')})`);
  if (query.search?.trim()) {
    params.push(likeParam(query.search.trim()));
    const n = params.length;
    where.push(`(${searchKeysOf(def as never).map((k) => `coalesce(${exprs[k]}, '') ILIKE $${n} ESCAPE '\\'`).join(' OR ')})`);
  }
  let order = 't.created_at DESC, t.id';
  if (query.sort) {
    const e = def.sortExpr?.[query.sort.field] ?? exprs[query.sort.field];
    if (!e) throw new ApiError('validation', `Unbekannte Sortierung „${query.sort.field}“.`);
    order = `${e} COLLATE cmx_sort ${query.sort.direction === 'desc' ? 'DESC' : 'ASC'} NULLS LAST, t.id`;
  }
  const w = where.join(' AND ');
  const total = (await db.query(`SELECT count(*)::int AS n FROM ${q(def.table)} t WHERE ${w}`, params)).rows[0].n as number;
  const idsRes = await db.query(`SELECT t.id FROM ${q(def.table)} t WHERE ${w} ORDER BY ${order} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, params);
  const items = await loadRecords(db, def, idsRes.rows.map((x) => x.id as string), actor);
  return { items, total, page, pageSize };
}

export async function getRecord<T extends RecordMeta>(qx: Queryable, def: EntityDef<T, never>, id: string, actor: Actor): Promise<T> {
  requirePerm(actor, `${def.module}.read`);
  if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
  await checkRowAccess(qx, def as never, id, actor, 'read');
  const [rec] = await loadRecords(qx, def, [id], actor);
  if (!rec) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
  return rec;
}

/* ======================================================================== Speichern */

interface ChildPlanRow {
  id: string;
  values: Row;
  children: ChildPlan[];
}
interface ChildPlan {
  def: ChildDef;
  rows: ChildPlanRow[];
}
interface LookupRef {
  id: string;
  type: LookupType;
  path: string;
}

function convertCols(cols: Col[], src: Record<string, unknown>, path: string, errs: FieldError[], refs: LookupRef[], mode: 'create' | 'update' | 'child'): Row {
  const out: Row = {};
  for (const c of cols) {
    if (c.f === 'id' || c.readOnly) continue;
    if (mode === 'update' && c.createOnly) continue;
    const v = toDb(c, src[c.f], path ? `${path}.${c.f}` : c.f, errs);
    out[c.c] = v;
    if (c.lookup && typeof v === 'string') refs.push({ id: v, type: c.lookup, path: path ? `${path}.${c.f}` : c.f });
  }
  return out;
}

function convertChildren(cd: ChildDef, items: unknown, path: string, errs: FieldError[], refs: LookupRef[]): ChildPlan {
  const plan: ChildPlan = { def: cd, rows: [] };
  if (items === undefined || items === null) return plan;
  if (!Array.isArray(items)) {
    errs.push({ field: path, message: 'Liste erwartet.' });
    return plan;
  }
  if (items.length > MAX_CHILDREN) {
    errs.push({ field: path, message: 'Zu viele Einträge.' });
    return plan;
  }
  const seen = new Set<string>();
  items.forEach((it, i) => {
    const p = `${path}.${i}`;
    if (!isRecord(it)) {
      errs.push({ field: p, message: 'Eintrag erwartet.' });
      return;
    }
    let id = typeof it.id === 'string' && UUID_RE.test(it.id) ? it.id.toLowerCase() : randomUUID();
    if (seen.has(id)) id = randomUUID();
    seen.add(id);
    const values = convertCols(cd.cols, it, p, errs, refs, 'child');
    const children = (cd.children ?? []).map((sub) => convertChildren(sub, it[sub.f], `${p}.${sub.f}`, errs, refs));
    plan.rows.push({ id, values, children });
  });
  return plan;
}

function convertSet(sd: SetDef, v: unknown, path: string, errs: FieldError[], refs: LookupRef[]): unknown[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) {
    errs.push({ field: path, message: 'Liste erwartet.' });
    return [];
  }
  const out: string[] = [];
  for (const x of v) {
    if (typeof x !== 'string' || (sd.t === 'uuid' && !UUID_RE.test(x)) || (sd.t === 'text' && (!x.trim() || x.length > 200))) {
      errs.push({ field: path, message: 'Ungültiger Eintrag.' });
      continue;
    }
    const val = sd.t === 'uuid' ? x.toLowerCase() : x.trim();
    if (!out.includes(val)) out.push(val);
  }
  if (sd.lookup) for (const id of out) refs.push({ id, type: sd.lookup, path });
  return out;
}

/** Fehlende Textfelder → '', fehlende Listen → [] (damit Fachvalidierung nie auf undefined trifft). */
function fillDefaults(cols: Col[], children: ChildDef[] | undefined, sets: SetDef[] | undefined, obj: Record<string, unknown>): void {
  for (const c of cols) if ((c.t === 'text' || c.t === 'textnull' || c.t === 'inet' || c.t === 'time') && (obj[c.f] === undefined || obj[c.f] === null)) obj[c.f] = '';
  for (const s of sets ?? []) if (obj[s.f] === undefined || obj[s.f] === null) obj[s.f] = [];
  for (const cd of children ?? []) {
    if (obj[cd.f] === undefined || obj[cd.f] === null) obj[cd.f] = [];
    if (Array.isArray(obj[cd.f])) for (const it of obj[cd.f] as unknown[]) if (isRecord(it)) fillDefaults(cd.cols, cd.children, undefined, it);
  }
}

/** Anzahl gesetzter Wahrheitswerte – Zeilen ohne Kennzeichen zuerst schreiben (partielle Unique-Indizes wie „ein Standard“). */
const flagWeight = (values: Row) => Object.values(values).filter((v) => v === true).length;

async function writeChildren(tx: Tx, plan: ChildPlan, parentId: string, actor: Actor): Promise<void> {
  const cd = plan.def;
  const fw = fixedWhere(cd.fixed, 3);
  const keep = plan.rows.map((r) => r.id);
  await tx.query(`DELETE FROM ${q(cd.table)} WHERE ${q(cd.fk)} = $1 AND NOT (id = ANY($2::uuid[]))${fw.sql}`, [parentId, keep, ...fw.params]);
  const existing = new Set(
    (await tx.query(`SELECT id FROM ${q(cd.table)} WHERE ${q(cd.fk)} = $1${fixedWhere(cd.fixed, 2).sql}`, [parentId, ...fixedWhere(cd.fixed, 2).params])).rows.map((r) => r.id as string),
  );
  // IDs, die bereits zu einem anderen Elterndatensatz gehören (z. B. kopierte Positionen), erhalten neue IDs
  const foreign = plan.rows.filter((r) => !existing.has(r.id)).map((r) => r.id);
  if (foreign.length) {
    const taken = new Set((await tx.query(`SELECT id FROM ${q(cd.table)} WHERE id = ANY($1::uuid[])`, [foreign])).rows.map((r) => r.id as string));
    const moved = new Map<string, string>();
    for (const r of plan.rows) if (taken.has(r.id)) moved.set(r.id, (r.id = randomUUID()));
    if (cd.self && moved.size) for (const r of plan.rows) r.values[cd.self.c] = moved.get(r.values[cd.self.c] as string) ?? r.values[cd.self.c];
  }
  const rows = plan.rows.map((r, i) => ({ ...r, values: cd.position ? { ...r.values, [cd.position]: i } : r.values }));
  const updates = rows.filter((r) => existing.has(r.id)).sort((a, b) => flagWeight(a.values) - flagWeight(b.values));
  const inserts = rows.filter((r) => !existing.has(r.id)).sort((a, b) => flagWeight(a.values) - flagWeight(b.values));
  for (const r of updates) {
    const keys = Object.keys(r.values);
    if (keys.length) {
      await tx.query(`UPDATE ${q(cd.table)} SET ${keys.map((k, i) => `${q(k)} = $${i + 3}`).join(', ')} WHERE id = $1 AND ${q(cd.fk)} = $2`, [r.id, parentId, ...keys.map((k) => r.values[k])]);
    }
  }
  for (const r of inserts) {
    const values: Row = { ...r.values, ...(cd.fixed ?? {}), [cd.fk]: parentId, id: r.id };
    if (cd.stampCreatedBy) values[cd.stampCreatedBy] = actor.user.id;
    const keys = Object.keys(values);
    await tx.query(`INSERT INTO ${q(cd.table)} (${keys.map(q).join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, keys.map((k) => values[k]));
  }
  for (const r of rows) for (const sub of r.children) await writeChildren(tx, sub, r.id, actor);
}

async function writeSet(tx: Tx, sd: SetDef, parentId: string, values: unknown[]): Promise<void> {
  const fw = fixedWhere(sd.fixed, 2);
  await tx.query(`DELETE FROM ${q(sd.table)} WHERE ${q(sd.fk)} = $1${fw.sql}`, [parentId, ...fw.params]);
  if (!values.length) return;
  const fixedCols = Object.keys(sd.fixed ?? {});
  const cols = [sd.fk, sd.vc, ...fixedCols, ...(sd.position ? [sd.position] : [])];
  const params: unknown[] = [];
  const tuples = values.map((v, i) => {
    const row = [parentId, v, ...fixedCols.map((c) => sd.fixed![c]), ...(sd.position ? [i] : [])];
    return `(${row.map((x) => (params.push(x), `$${params.length}`)).join(', ')})`;
  });
  await tx.query(`INSERT INTO ${q(sd.table)} (${cols.map(q).join(', ')}) VALUES ${tuples.join(', ')}`, params);
}

async function writeCustomFields(tx: Tx, module: 'contacts' | 'articles', recordId: string, input: unknown, errs: FieldError[], dryRun: boolean, actor: Actor): Promise<void> {
  const raw = Array.isArray(input) ? input : [];
  const defList = (await tx.query('SELECT id, type FROM custom_field_definition WHERE module = $1', [module])).rows as { id: string; type: CustomFieldType }[];
  const defs = new Map(defList.map((r) => [r.id, r.type]));
  const list: CustomFieldValue[] = [];
  raw.forEach((cf, i) => {
    if (!isRecord(cf) || typeof cf.fieldId !== 'string' || typeof cf.value !== 'string') return void errs.push({ field: `customFields.${i}`, message: 'Ungültiges Zusatzfeld.' });
    if (!defs.has(cf.fieldId)) return void errs.push({ field: `customFields.${i}`, message: 'Zusatzfeld existiert nicht.' });
    const issue = customValueIssue(defs.get(cf.fieldId)!, cf.value);
    if (issue) return void errs.push({ field: `customFields.${i}`, message: issue });
    list.push({ fieldId: cf.fieldId, value: cf.value, redacted: cf.redacted === true });
  });
  // geschützte Werte: ausgeblendete unverändert übernehmen, ohne Berechtigung nicht änderbar
  const hasSecret = defList.some((d) => d.type === 'secret');
  const previous = hasSecret && !dryRun ? (await loadCustomFields(tx, [recordId], module, null)).get(recordId) ?? [] : [];
  const prevPlain = hasSecret && !dryRun && actor.keys ? await decryptSecrets(tx, recordId, actor, previous) : previous;
  const { values, denied } = mergeSecretValues(list, prevPlain, defList, can(actor.user, SECRET_FIELD_PERMISSION));
  if (denied.length) throw new ApiError('forbidden', 'Keine Berechtigung, geschützte Werte zu ändern.');
  if (dryRun) return;
  await tx.query('DELETE FROM custom_field_value WHERE record_id = $1 AND field_id IN (SELECT id FROM custom_field_definition WHERE module = $2)', [recordId, module]);
  for (const cf of values) {
    const type = defs.get(cf.fieldId)!;
    const v = cf.value.trim();
    if (!v) continue;
    const row: [string | null, number | null, string | null, boolean | null, Buffer | null] =
      type === 'number' || type === 'integer' ? [null, Number(v), null, null, null]
      : type === 'date' ? [null, null, v, null, null]
      : type === 'checkbox' ? [null, null, null, v === 'true', null]
      : type === 'secret' ? [null, null, null, null, seal(requireKeys(actor).sharedKey(), v, secretAad(cf.fieldId, recordId))]
      : [v.slice(0, 10_000), null, null, null, null];
    await tx.query('INSERT INTO custom_field_value (field_id, record_id, value_text, value_num, value_date, value_bool, value_enc) VALUES ($1, $2, $3, $4, $5, $6, $7)', [cf.fieldId, recordId, ...row]);
  }
}

const requireKeys = (actor: Actor) => {
  if (!actor.keys) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
  return actor.keys;
};

/** Gespeicherte geschützte Werte im Klartext (nur serverintern zum unveränderten Übernehmen). */
async function decryptSecrets(tx: Tx, recordId: string, actor: Actor, previous: CustomFieldValue[]): Promise<CustomFieldValue[]> {
  const enc = new Map((await tx.query('SELECT field_id, value_enc FROM custom_field_value WHERE record_id = $1 AND value_enc IS NOT NULL', [recordId])).rows.map((r) => [r.field_id as string, r.value_enc as Buffer]));
  return previous.map((p) => (p.redacted ? { fieldId: p.fieldId, value: enc.has(p.fieldId) ? open(requireKeys(actor).sharedKey(), enc.get(p.fieldId)!, secretAad(p.fieldId, recordId)).toString('utf8') : '' } : p));
}

/** Datensatzrecht als SQL-Bedingung (mit gebundenem Parameter für den Benutzer) oder null. */
export function accessSql(def: EntityDef<never, never>, actor: Actor, mode: 'read' | 'write' | 'comment', params: unknown[]): string | null {
  const cond = def.rowAccess?.(actor, mode);
  if (!cond) return null;
  params.push(actor.user.id);
  return `(${cond.replaceAll('$UID', `$${params.length}::uuid`)})`;
}

/** Prüft Sicht- und ggf. Schreibrecht auf einen Datensatz: unsichtbar → 404, nur lesbar → 403. */
export async function checkRowAccess(qx: Queryable, def: EntityDef<never, never>, id: string, actor: Actor, mode: 'read' | 'write' | 'comment'): Promise<void> {
  if (!def.rowAccess) return;
  for (const m of mode === 'read' ? (['read'] as const) : (['read', mode] as const)) {
    const params: unknown[] = [id];
    const cond = accessSql(def, actor, m, params);
    if (!cond) continue;
    const r = await qx.query(`SELECT 1 FROM ${q(def.table)} t WHERE t.id = $1 AND ${cond}`, params);
    if (!r.rowCount)
      throw m === 'read'
        ? new ApiError('not_found', 'Datensatz nicht gefunden.')
        : new ApiError('forbidden', def.entity === 'credential' ? 'Nur der Besitzer darf diesen Datensatz ändern.' : m === 'comment' ? 'Für diesen Eintrag fehlt die Freigabe zum Kommentieren.' : 'Für diesen Eintrag fehlt die Freigabe zum Bearbeiten.');
  }
}

export function requirePerm(actor: Actor, perm: string): void {
  if (!can(actor.user, perm as never)) throw new ApiError('forbidden', 'Für diese Aktion fehlt die Berechtigung.');
}

/** Vor der Zeilensperre: umgekehrt könnten sich zwei Vorgänge gegenseitig blockieren */
const serialize = async (tx: Tx, def: EntityDef<never, never>) => {
  if (def.serialize) await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`cmx.${def.serialize}`]);
};

async function lockRow(tx: Tx, def: EntityDef<never, never>, id: string, actor: Actor): Promise<{ version: number; deleted: boolean }> {
  if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
  const r = await tx.query(`SELECT version, deleted_at FROM ${q(def.table)} WHERE id = $1 FOR UPDATE`, [id]);
  if (!r.rows[0]) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
  await checkRowAccess(tx, def, id, actor, 'write');
  return { version: r.rows[0].version, deleted: r.rows[0].deleted_at !== null };
}

const CONFLICT_MSG = 'Der Datensatz wurde inzwischen von jemand anderem geändert. Bitte neu laden und Änderungen erneut anwenden.';

/**
 * Anlegen/Ändern in einer Transaktion: Rechte → Sperre/Version → Typprüfung → vorgemerkte Nachschlagewerte (R13)
 * → Fachvalidierung → Hauptzeile → Unterdatensätze/Zuordnungen → Folgeänderungen → Audit.
 */
export interface SaveOpts {
  /** PUT verlangt If-Match */
  requireVersion?: boolean;
  /** Nur Seed/Import: feste ID beim Anlegen (stabile IDs, R17) */
  createId?: string;
  /** Nur Import: Spalten, die beim Anlegen sonst der Server vergibt (Nummer, Archiv) */
  createValues?: Record<string, unknown>;
  /** Duplikat/Import: siehe HookCtx.takeover (mit createId immer) */
  takeover?: boolean;
  /** siehe HookCtx.manual */
  manual?: boolean;
  /** siehe HookCtx.restore */
  restore?: boolean;
}

export async function saveRecordTx<T extends RecordMeta, I>(tx: Tx, def: EntityDef<T, I>, cmd: SaveCommand<I>, actor: Actor, opts: SaveOpts = {}): Promise<T> {
  requirePerm(actor, `${def.module}.write`);
  if (!isRecord(cmd.data)) throw new ApiError('validation', 'Datensatz fehlt.');
  const anyDef = def as unknown as EntityDef<never, never>;
  let existing: T | null = null;
  await serialize(tx, anyDef);
  if (cmd.id) {
    const lock = await lockRow(tx, anyDef, cmd.id, actor);
    if (lock.deleted) throw new ApiError('not_found', 'Datensatz liegt im Papierkorb.');
    if (cmd.expectedVersion === undefined && opts.requireVersion) throw new ApiError('conflict', 'Versionsangabe (If-Match) fehlt.');
    if (cmd.expectedVersion !== undefined && lock.version !== cmd.expectedVersion) throw new ApiError('conflict', CONFLICT_MSG);
    [existing] = await loadRecords(tx, anyDef, [cmd.id], actor) as unknown as T[];
  } else if (def.creatable === false) {
    throw new ApiError('validation', 'Dieser Datensatztyp kann hier nicht angelegt werden.');
  }
  const data = (await resolvePendingLookups(tx, actor, cmd.data, cmd.pendingLookups)) as unknown as Record<string, unknown>;
  const kept = new Set((def.children ?? []).filter((cd) => cd.keepIfMissing && (data[cd.f] === undefined || data[cd.f] === null)).map((cd) => cd.f));
  const id = existing?.id ?? (opts.createId && UUID_RE.test(opts.createId) ? opts.createId.toLowerCase() : randomUUID());
  const ctx = { tx, actor, recordId: id, takeover: !!(opts.takeover || opts.createId), manual: !!opts.manual, restore: !!opts.restore };
  await def.complete?.(data as Partial<I>, existing, ctx);
  fillDefaults(def.cols, def.children, def.sets, data);
  def.normalize?.(data as I);

  const errs: FieldError[] = [];
  const refs: LookupRef[] = [];
  const main = convertCols(def.cols, data, '', errs, refs, existing ? 'update' : 'create');
  const childPlans = (def.children ?? []).filter((cd) => !(existing && kept.has(cd.f))).map((cd) => convertChildren(cd, data[cd.f], cd.f, errs, refs));
  const setValues = (def.sets ?? []).map((sd) => [sd, convertSet(sd, data[sd.f], sd.f, errs, refs)] as const);
  if (def.customFieldsModule) await writeCustomFields(tx, def.customFieldsModule, '00000000-0000-0000-0000-000000000000', data.customFields, errs, true, actor);
  errs.push(...(await checkLookupTypes(tx, refs)));
  if (!errs.length && def.validate) errs.push(...(await def.validate(data as I, existing, ctx)));
  if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);

  const extra = (await def.prepare?.(data as I, existing, ctx)) ?? {};
  const values: Row = { ...main, ...extra };
  if (existing) {
    const keys = Object.keys(values);
    await tx.query(
      `UPDATE ${q(def.table)} SET ${[...keys.map((k, i) => `${q(k)} = $${i + 3}`), 'version = version + 1', 'updated_at = now()', 'updated_by = $2'].join(', ')} WHERE id = $1`,
      [id, actor.user.id, ...keys.map((k) => values[k])],
    );
  } else {
    const all: Row = { ...values, ...opts.createValues, id, created_by: actor.user.id, updated_by: actor.user.id };
    const keys = Object.keys(all);
    await tx.query(`INSERT INTO ${q(def.table)} (${keys.map(q).join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, keys.map((k) => all[k]));
  }
  for (const plan of childPlans) await writeChildren(tx, plan, id, actor);
  for (const [sd, vals] of setValues) await writeSet(tx, sd, id, vals);
  if (def.customFieldsModule) await writeCustomFields(tx, def.customFieldsModule, id, data.customFields, [], false, actor);

  let [rec] = (await loadRecords(tx, anyDef, [id], actor)) as unknown as T[];
  if (def.after) {
    await def.after(rec!, data as I, existing, ctx);
    [rec] = (await loadRecords(tx, anyDef, [id], actor)) as unknown as T[];
  }
  await audit(tx, actor, def.entity, id, existing ? 'update' : 'create', `${def.title(rec!)} ${existing ? 'geändert' : 'angelegt'}`);
  return rec!;
}

/**
 * Unterdatensätze ausserhalb von saveRecordTx (Meetings, Bildschirme): laden bzw. abgleichen.
 */
export const loadChildList = (qx: Queryable, cd: ChildDef, parentIds: string[]) => loadChildren(qx, cd, parentIds);
export async function saveChildList(tx: Tx, cd: ChildDef, parentId: string, items: unknown, actor: Actor): Promise<void> {
  const errs: FieldError[] = [];
  const refs: LookupRef[] = [];
  if (Array.isArray(items)) for (const it of items) if (isRecord(it)) fillDefaults(cd.cols, cd.children, undefined, it);
  const plan = convertChildren(cd, items, cd.f, errs, refs);
  errs.push(...(await checkLookupTypes(tx, refs)));
  if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
  await writeChildren(tx, plan, parentId, actor);
}

/** Kopierte Notizen behalten Verfasser und Zeitpunkt des Originals (gleiche Reihenfolge vorausgesetzt) */
export async function copyNoteAuthors(tx: Tx, ownerType: string, fromId: string, toId: string): Promise<void> {
  const ranked = (p: string) => `SELECT id, created_by, created_at, row_number() OVER (ORDER BY position, id) AS i FROM note WHERE owner_type = $1 AND owner_id = ${p}`;
  await tx.query(`UPDATE note n SET created_by = o.created_by, created_at = o.created_at FROM (${ranked('$2')}) o JOIN (${ranked('$3')}) c ON c.i = o.i WHERE n.id = c.id`, [ownerType, fromId, toId]);
}

/** Notiz vom System zuoberst in der Kachel „Interne Notizen“ (ohne Verfasser); die Version des Datensatzes erhöht der Aufrufer. */
export async function addSystemNote(qx: Queryable, ownerType: string, ownerId: string, text: string, at: Date = new Date()): Promise<void> {
  await qx.query(
    `INSERT INTO note (id, owner_type, owner_id, subject_id, noted_on, noted_at, text, position)
     VALUES ($1, $2, $3, NULL, ($6::timestamptz AT TIME ZONE $5)::date, date_trunc('minute', ($6::timestamptz AT TIME ZONE $5)::time), $4,
             (SELECT coalesce(min(position), 0) - 1 FROM note WHERE owner_type = $2 AND owner_id = $3))`,
    [randomUUID(), ownerType, ownerId, text, regionTimeZone(), at],
  );
}

/**
 * Interne Notizen mit der Freigabe „Kommentieren“ (Regel 106): eigene anlegen, ändern, löschen. Fremde Notizen gelten
 * wie gespeichert, egal was mitgeschickt wird; alle übrigen Felder bleiben unberührt.
 */
export async function saveOwnNotes(tx: Tx, def: EntityDef<never, never>, id: string, body: { notes: unknown; pendingLookups?: unknown }, actor: Actor, expectedVersion?: number): Promise<RecordMeta> {
  requirePerm(actor, `${def.module}.write`);
  const cd = notesChild(def);
  if (!cd || !UUID_RE.test(id)) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
  const row = (await tx.query(`SELECT version, deleted_at FROM ${q(def.table)} WHERE id = $1 FOR UPDATE`, [id])).rows[0];
  if (!row || row.deleted_at) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
  await checkRowAccess(tx, def, id, actor, 'comment');
  if (expectedVersion !== undefined && row.version !== expectedVersion) throw new ApiError('conflict', CONFLICT_MSG);
  if (!Array.isArray(body.notes)) throw new ApiError('validation', 'Notizen fehlen.');
  const { notes } = (await resolvePendingLookups(tx, actor, { notes: body.notes }, body.pendingLookups as never)) as { notes: unknown[] };
  const stored = (await loadChildren(tx, cd, [id])).get(id) ?? [];
  const foreign = new Map(stored.filter((n) => n.authorUserId !== actor.user.id).map((n) => [n.id as string, n]));
  const sent = notes.filter(isRecord);
  const ids = new Set(sent.map((n) => n.id));
  // weggelassene fremde Notizen bleiben erhalten
  const next = [...sent.map((n) => foreign.get(n.id as string) ?? n), ...[...foreign.values()].filter((n) => !ids.has(n.id))];
  await saveChildList(tx, cd, id, next, actor);
  await tx.query(`UPDATE ${q(def.table)} SET version = version + 1, updated_at = now(), updated_by = $2 WHERE id = $1`, [id, actor.user.id]);
  const [rec] = await loadRecords(tx, def, [id], actor);
  await audit(tx, actor, def.entity, id, 'update', `${def.title(rec as never)}: interne Notizen geändert`);
  return rec as RecordMeta;
}

export async function saveRecord<T extends RecordMeta, I>(db: Db, def: EntityDef<T, I>, cmd: SaveCommand<I>, actor: Actor, opts: SaveOpts = {}): Promise<T> {
  return withTx(db, (tx) => saveRecordTx(tx, def, cmd, actor, opts));
}

/* ======================================================================== Papierkorb, Archiv, Duplikat */

type TouchAction = 'delete' | 'restore' | 'archive';
async function touchTx(tx: Tx, def: EntityDef<never, never>, id: string, actor: Actor, perm: string, set: string, expectedVersion: number | undefined, action: TouchAction, summary: (title: string) => string, mustBeDeleted?: boolean): Promise<RecordMeta> {
  requirePerm(actor, perm);
  await serialize(tx, def);
  const lock = await lockRow(tx, def, id, actor);
  if (expectedVersion !== undefined && lock.version !== expectedVersion) throw new ApiError('conflict', CONFLICT_MSG);
  if (mustBeDeleted === true && !lock.deleted) throw new ApiError('validation', 'Datensatz liegt nicht im Papierkorb.');
  if (mustBeDeleted === false && lock.deleted) throw new ApiError('not_found', 'Datensatz liegt im Papierkorb.');
  await tx.query(`UPDATE ${q(def.table)} SET ${set}, version = version + 1, updated_at = now(), updated_by = $2 WHERE id = $1`, [id, actor.user.id]);
  const [rec] = await loadRecords(tx, def, [id], actor);
  await def.afterTouch?.(rec as never, action, { tx, actor });
  await audit(tx, actor, def.entity, id, action, summary(def.title(rec as never)));
  return rec as RecordMeta;
}

export const removeRecordTx = (tx: Tx, def: EntityDef<never, never>, id: string, actor: Actor, expectedVersion?: number) =>
  touchTx(tx, def, id, actor, `${def.module}.delete`, 'deleted_at = now()', expectedVersion, 'delete', (t) => `${t} in den Papierkorb verschoben`, false);
export const removeRecord = (db: Db, def: EntityDef<never, never>, id: string, actor: Actor, expectedVersion?: number) => withTx(db, (tx) => removeRecordTx(tx, def, id, actor, expectedVersion));

export const restoreRecordTx = (tx: Tx, def: EntityDef<never, never>, id: string, actor: Actor) =>
  touchTx(tx, def, id, actor, `${def.module}.write`, 'deleted_at = NULL', undefined, 'restore', (t) => `${t} wiederhergestellt`, true);
export const restoreRecord = (db: Db, def: EntityDef<never, never>, id: string, actor: Actor) => withTx(db, (tx) => restoreRecordTx(tx, def, id, actor));

export const archiveRecordTx = (tx: Tx, def: EntityDef<never, never>, id: string, actor: Actor, archived: boolean) =>
  touchTx(tx, def, id, actor, `${def.module}.write`, `archived = ${archived ? 'true' : 'false'}`, undefined, 'archive', (t) => `${t} ${archived ? 'archiviert' : 'aus Archiv geholt'}`, false);
export const archiveRecord = (db: Db, def: EntityDef<never, never>, id: string, actor: Actor, archived: boolean) => withTx(db, (tx) => archiveRecordTx(tx, def, id, actor, archived));

function regenerateChildIds(defs: ChildDef[] | undefined, obj: Row): void {
  for (const cd of defs ?? []) {
    const arr = obj[cd.f];
    if (!Array.isArray(arr)) continue;
    const moved = new Map<unknown, string>();
    for (const it of arr as Row[]) {
      moved.set(it.id, (it.id = randomUUID()));
      regenerateChildIds(cd.children, it);
    }
    if (cd.self) for (const it of arr as Row[]) it[cd.self.f] = moved.get(it[cd.self.f]) ?? null;
  }
}

/** Änderungen an der Kopie vor dem Speichern (z. B. Beleg als anderer Typ) und eigener Ablauf ums Speichern */
interface DuplicateOpts<T, I> {
  adjust?: (data: I) => I;
  saveWith?: (data: I, save: (data: I) => Promise<T>) => Promise<T>;
}

export async function duplicateRecordTx<T extends RecordMeta, I>(tx: Tx, def: EntityDef<T, I>, id: string, actor: Actor, opts: DuplicateOpts<T, I> = {}): Promise<T> {
  requirePerm(actor, `${def.module}.write`);
  if (def.creatable === false) throw new ApiError('validation', 'Dieser Datensatztyp kann nicht dupliziert werden.');
  const src = await getRecord(tx, def as never, id, actor);
  const data: Row = { ...(src as unknown as Row) };
  for (const k of ['id', 'version', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'deletedAt', 'archived']) delete data[k];
  regenerateChildIds(def.children, data);
  def.duplicate?.(data);
  const ownerType = notesChild(def as never)?.fixed?.owner_type;
  const input = opts.adjust ? opts.adjust(data as I) : (data as I);
  const save = (d: I) => saveRecordTx(tx, def, { data: d }, actor, { takeover: true });
  const rec = await (opts.saveWith ? opts.saveWith(input, save) : save(input));
  if (!ownerType || !Array.isArray(data.notes) || !data.notes.length) return rec;
  await copyNoteAuthors(tx, ownerType, id, rec.id);
  return (await getRecord(tx, def as never, rec.id, actor)) as T;
}
export const duplicateRecord = <T extends RecordMeta>(db: Db, def: EntityDef<T, unknown>, id: string, actor: Actor): Promise<T> => withTx(db, (tx) => duplicateRecordTx(tx, def, id, actor));
