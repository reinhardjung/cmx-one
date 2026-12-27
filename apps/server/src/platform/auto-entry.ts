/**
 * Gelöscht bleibt gelöscht (Regel 143): Was CMX von selbst anlegt, entsteht genau einmal. Der Vermerk steht in
 * `auto_entry` und überlebt Papierkorb und endgültiges Löschen.
 */
import type { Queryable } from '../db/pool';

/** true = noch nie angelegt; der Vermerk ist damit gesetzt (in derselben Transaktion wie der Eintrag aufrufen) */
export async function firstTime(tx: Queryable, key: string): Promise<boolean> {
  return ((await tx.query('INSERT INTO auto_entry (key) VALUES ($1) ON CONFLICT DO NOTHING', [key])).rowCount ?? 0) > 0;
}

/**
 * Wann wurde ein Datensatz gelöscht? Papierkorb: `deleted_at`; endgültig gelöscht: letzter Löschvermerk im Protokoll.
 * Datensätze, die leben oder nie gelöscht wurden, fehlen im Ergebnis.
 */
export async function deletedRecords(q: Queryable, table: 'contact' | 'appointment', ids: string[]): Promise<Map<string, Date>> {
  if (!ids.length) return new Map();
  const rows = (
    await q.query(
      `SELECT x.id::text AS id, coalesce(t.deleted_at, (SELECT max(a.at) FROM audit_log a WHERE a.entity = $2 AND a.entity_id = x.id::text AND a.action = 'delete')) AS at
         FROM unnest($1::uuid[]) AS x(id) LEFT JOIN ${table} t ON t.id = x.id
        WHERE t.id IS NULL OR t.deleted_at IS NOT NULL`,
      [[...new Set(ids)], table],
    )
  ).rows;
  return new Map(rows.filter((r) => r.at).map((r) => [r.id as string, new Date(r.at)]));
}

/** Vorfall läuft noch und wurde schon gemeldet: kein weiteres Ticket, auch nicht, wenn das Ticket gelöscht wurde. */
export const alreadyReported = (inc: { state?: string; t_status: string | null; t_deleted: string | null } | undefined): boolean =>
  !!inc && (inc.state ?? 'firing') === 'firing' && (inc.t_status !== 'closed' || !!inc.t_deleted);
