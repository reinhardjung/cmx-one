import { ApiError, can, isStatusLookup, LOOKUP_TYPES, normalizeLookupLabel, SLA_DEFAULT_TIMES, type LookupType, type LookupValue, type PendingLookup } from '@cmx/contracts';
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
 */
export async function upsertLookup(tx: Tx, actor: Actor, type: LookupType, label: string, category: string | null = null): Promise<{ value: LookupValue; created: boolean }> {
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
    return { value, created: true };
  }
  const ex = await tx.query('SELECT * FROM lookup_value WHERE type = $1 AND normalized = $2', [type, n]);
  return { value: rowToLookup(ex.rows[0]), created: false };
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

/** Prüft, dass Nachschlage-IDs existieren und zum erwarteten Typ gehören. */
export async function checkLookupTypes(q: Queryable, refs: { id: string; type: LookupType; path: string }[]): Promise<{ field: string; message: string }[]> {
  if (!refs.length) return [];
  const ids = [...new Set(refs.map((r) => r.id))];
  const r = await q.query<{ id: string; type: string }>('SELECT id, type FROM lookup_value WHERE id = ANY($1::uuid[])', [ids]);
  const types = new Map(r.rows.map((x) => [x.id, x.type]));
  return refs.filter((x) => types.get(x.id) !== x.type).map((x) => ({ field: x.path, message: 'Ungültiger Auswahlwert.' }));
}
