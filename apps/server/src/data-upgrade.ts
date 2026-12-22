/**
 * System → Daten: ältere Datensicherungen an das heutige Datenmodell anpassen, bevor die Tabellen eingespielt werden.
 *
 * Verträge mit mehreren Artikeln (22.12.2026, Migration 0128): Vorher standen Artikel, Menge, Preis und MWST direkt am
 * Vertrag. Fehlt in der ZIP-Datei die Tabelle der Positionen, entsteht je Vertrag eine – gleich wie in der Migration.
 * Beim Ergänzen behält ein schon vorhandener Vertrag seine Artikel: Seither entfernte dürfen nicht wieder auftauchen,
 * sie würden sonst verrechnet.
 */
import type { ZipEntry } from '@cmx/contracts';
import type { Queryable } from './db/pool';

type Row = Record<string, unknown>;
const AGREEMENTS = 'data/agreement.json';
const POSITIONS = 'data/agreement_position.json';

export async function upgradeEntries(q: Queryable, entries: ZipEntry[], mode: 'replace' | 'merge'): Promise<ZipEntry[]> {
  const read = (name: string): Row[] | null => {
    const e = entries.find((x) => x.name === name);
    return e ? (JSON.parse(new TextDecoder().decode(e.data)) as Row[]) : null;
  };
  let positions =
    read(POSITIONS) ??
    (read(AGREEMENTS) ?? [])
      .filter((a) => a.monthly_price !== undefined)
      .map((a) => ({ id: a.id, agreement_id: a.id, position: 0, title: a.title, article_id: a.article_id, quantity: a.quantity, monthly_price: a.monthly_price, vat_percent: a.vat_percent }));
  if (!positions.length) return entries;
  if (mode === 'merge') {
    const known = new Set((await q.query('SELECT id::text FROM agreement')).rows.map((r) => r.id as string));
    positions = positions.filter((p) => !known.has(String(p.agreement_id)));
  }
  return [...entries.filter((e) => e.name !== POSITIONS), { name: POSITIONS, data: new TextEncoder().encode(JSON.stringify(positions)) }];
}
