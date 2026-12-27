import { ApiError, can, cleanLight, clipLight, HOURLY_RATE_RE, isKindLookup, isStatusLookup, LOOKUP_DESCRIBED, LOOKUP_KIND_TEXT, LOOKUP_TYPES, normalizeLookupLabel, SLA_DEFAULT_TIMES, SLA_PRIORITIES, slaTimesIssues, STATUS_CATEGORY_TEXT, type LookupType, type LookupValue, type PendingLookup, type SlaTime } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { audit } from '../audit';
import type { Queryable, Tx } from '../db/pool';
import type { Actor } from './types';

export const cleanLabel = (s: string) => s.normalize('NFC').trim().replace(/\s+/g, ' ');

export function rowToLookup(r: Record<string, unknown>): LookupValue {
  return { id: r.id as string, type: r.type as LookupType, label: r.label as string, normalized: r.normalized as string, sortOrder: r.sort_order as number, active: r.active as boolean, description: (r.description as string | undefined) ?? '', parentId: (r.parent_id as string | null | undefined) ?? null, ...(r.category ? { category: r.category as string } : {}) };
}

/**
 * Nachschlagewert anlegen oder gleichwertigen wiederverwenden (R13).
 * Konkurrenzschutz: UNIQUE (type, normalized) + ON CONFLICT DO NOTHING; parallele Anlagen liefern dieselbe ID.
 * Ein deaktivierter gleicher Wert wird wieder aktiviert, statt unwählbar zu bleiben (`revived`).
 */
export async function upsertLookup(tx: Tx, actor: Actor, type: LookupType, label: string, category: string | null = null): Promise<{ value: LookupValue; created: boolean; revived: boolean }> {
  const clean = cleanLabel(label);
  if (!clean) throw new ApiError('validation', 'Leerer Auswahlwert.');
  if (clean.length > 200) throw new ApiError('validation', 'Auswahlwert ist zu lang.');
  const n = normalizeLookupLabel(clean);
  const ins = await tx.query(
    `INSERT INTO lookup_value (id, type, label, normalized, sort_order, created_by, category)
     VALUES ($1, $2, $3, $4, (SELECT coalesce(max(sort_order) + 1, 0) FROM lookup_value WHERE type = $2), $5, $6)
     ON CONFLICT (type, normalized) DO NOTHING RETURNING *`,
    [randomUUID(), type, clean, n, actor.user.id, category],
  );
  if (ins.rows[0]) {
    const value = rowToLookup(ins.rows[0]);
    // SLAs (20.12.2026): neue Service-Level-Stufe startet mit den Vorgabezeiten (änderbar in der Nachschlagetabelle)
    if (type === 'ticket.slaLevel')
      for (const t of SLA_DEFAULT_TIMES) await tx.query('INSERT INTO ticket_sla_time (level_id, priority, response_minutes, resolve_minutes) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [value.id, t.priority, t.responseMinutes, t.resolveMinutes]);
    await audit(tx, actor, 'lookup', value.id, 'create', `Auswahlwert „${clean}“ (${LOOKUP_TYPES[type]}) angelegt`);
    return { value, created: true, revived: false };
  }
  const back = (await tx.query('UPDATE lookup_value SET active = true WHERE type = $1 AND normalized = $2 AND NOT active RETURNING *', [type, n])).rows[0];
  if (back) {
    await audit(tx, actor, 'lookup', back.id as string, 'update', `Auswahlwert „${back.label}“ aktiviert`);
    return { value: rowToLookup(back), created: false, revived: true };
  }
  const ex = await tx.query('SELECT * FROM lookup_value WHERE type = $1 AND normalized = $2', [type, n]);
  return { value: rowToLookup(ex.rows[0]), created: false, revived: false };
}

/**
 * Vorgemerkte Nachschlagewerte (tmp:-IDs) atomar auflösen. Nur tatsächlich verwendete Werte werden angelegt.
 */
export async function resolvePendingLookups<I>(tx: Tx, actor: Actor, data: I, pending: PendingLookup[] | undefined): Promise<I> {
  let json = JSON.stringify(data);
  for (const p of pending ?? []) {
    if (typeof p?.tempId !== 'string' || !p.tempId.startsWith('tmp:') || typeof p.label !== 'string') throw new ApiError('validation', 'Ungültiger vorgemerkter Auswahlwert.');
    if (!(p.type in LOOKUP_TYPES) || isStatusLookup(p.type)) throw new ApiError('validation', `Nachschlagetyp „${p.type}“ ist nicht erweiterbar.`);
    const needle = JSON.stringify(p.tempId);
    if (!json.includes(needle)) continue;
    if (!can(actor.user, 'lookups.write')) throw new ApiError('forbidden', 'Keine Berechtigung, neue Auswahlwerte anzulegen.');
    const { value } = await upsertLookup(tx, actor, p.type as LookupType, p.label);
    json = json.split(needle).join(JSON.stringify(value.id));
  }
  if (json.includes('"tmp:')) throw new ApiError('validation', 'Unaufgelöster vorgemerkter Auswahlwert.');
  return JSON.parse(json) as I;
}

const UUID_G = /"([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})"/gi;

/**
 * Import einer Listen-ZIP von einer anderen Installation: IDs der mitgelieferten Auswahlwerte durch die hiesigen ersetzen.
 * Reihenfolge: gleiche ID und Typ → gleicher Name (samt Typ) → neu anlegen (nur mit Recht `lookups.write`, sonst meldet
 * die Prüfung des Datensatzes den fehlenden Wert). Bestehende Werte bleiben unverändert.
 */
export async function resolveImportedLookups<I>(tx: Tx, actor: Actor, data: I, lookups: Map<string, Record<string, unknown>>): Promise<I> {
  if (!lookups.size) return data;
  const map = new Map<string, string>();
  const resolve = async (id: string): Promise<string | null> => {
    if (map.has(id)) return map.get(id)!;
    const l = lookups.get(id);
    if (!l || typeof l.type !== 'string' || !(l.type in LOOKUP_TYPES) || typeof l.label !== 'string' || !cleanLabel(l.label)) return null;
    const type = l.type as LookupType;
    const label = cleanLabel(l.label);
    const found = (await tx.query('SELECT id::text FROM lookup_value WHERE type = $2 AND (id = $1 OR normalized = $3) ORDER BY (id = $1) DESC LIMIT 1', [id, type, normalizeLookupLabel(label)])).rows[0];
    let target = found?.id as string | undefined;
    if (!target) {
      if (!can(actor.user, 'lookups.write')) return null;
      const kinds: Record<string, string> | null = isStatusLookup(type) ? STATUS_CATEGORY_TEXT[type] : isKindLookup(type) ? LOOKUP_KIND_TEXT[type] : null;
      const category = kinds && typeof l.category === 'string' && l.category in kinds ? l.category : null;
      if ((isStatusLookup(type) && !category) || (type === 'time.hourlyRate' && !HOURLY_RATE_RE.test(label))) return null;
      target = (await upsertLookup(tx, actor, type, label, category)).value.id;
      if (LOOKUP_DESCRIBED.includes(type) && typeof l.description === 'string' && l.description.trim()) await tx.query('UPDATE lookup_value SET description = $2 WHERE id = $1', [target, clipLight(cleanLight(l.description.trim()), 4000)]);
      if (type === 'inventory.subcategory' && typeof l.parentId === 'string') {
        const parent = await resolve(l.parentId.toLowerCase());
        if (parent) await tx.query("UPDATE lookup_value SET parent_id = $2 WHERE id = $1 AND EXISTS (SELECT 1 FROM lookup_value WHERE id = $2 AND type = 'inventory.category')", [target, parent]);
      }
      if (type === 'ticket.slaLevel' && Array.isArray(l.slaTimes) && l.slaTimes.length === SLA_PRIORITIES.length && !slaTimesIssues(l.slaTimes).length)
        for (const t of l.slaTimes as SlaTime[]) await tx.query('UPDATE ticket_sla_time SET response_minutes = $3, resolve_minutes = $4 WHERE level_id = $1 AND priority = $2', [target, t.priority, t.responseMinutes, t.resolveMinutes]);
    }
    map.set(id, target);
    return target;
  };
  const json = JSON.stringify(data);
  for (const id of new Set([...json.matchAll(UUID_G)].map((m) => m[1]!.toLowerCase()))) await resolve(id);
  return JSON.parse(json.replace(UUID_G, (all, id: string) => (map.has(id.toLowerCase()) ? JSON.stringify(map.get(id.toLowerCase())) : all))) as I;
}

/** Prüft, dass Nachschlage-IDs existieren und zum erwarteten Typ gehören. */
export async function checkLookupTypes(q: Queryable, refs: { id: string; type: LookupType; path: string }[]): Promise<{ field: string; message: string }[]> {
  if (!refs.length) return [];
  const ids = [...new Set(refs.map((r) => r.id))];
  const r = await q.query<{ id: string; type: string }>('SELECT id, type FROM lookup_value WHERE id = ANY($1::uuid[])', [ids]);
  const types = new Map(r.rows.map((x) => [x.id, x.type]));
  return refs.filter((x) => types.get(x.id) !== x.type).map((x) => ({ field: x.path, message: 'Ungültiger Auswahlwert.' }));
}
