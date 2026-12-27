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
const ADDRESSES = 'data/address.json';
const DEVICES = 'data/display_device.json';

/** Hell oder Dunkel je Display (25.12.2026, Migration 0155): Vorher stand es an der Vorlage, es gilt das der ersten */
function deviceDesigns(entries: ZipEntry[], read: (name: string) => Row[] | null): ZipEntry[] {
  const devices = read(DEVICES);
  if (!devices?.some((d) => d.design === undefined)) return entries;
  const designs = new Map((read('data/display_template.json') ?? []).map((t) => [t.id, t.design]));
  const steps = (read('data/display_device_template.json') ?? []).sort((a, b) => Number(a.position) - Number(b.position));
  const next = devices.map((d) => ({ ...d, design: d.design ?? designs.get(steps.find((s) => s.device_id === d.id)?.template_id) ?? 'dark' }));
  return entries.map((e) => (e.name === DEVICES ? { ...e, data: new TextEncoder().encode(JSON.stringify(next)) } : e));
}

/** Art der Adresse statt Häkchen „Standard“ und „Rechnungsadresse“ (27.12.2026, Migration 0161): dieselbe Übernahme wie dort */
async function addressKinds(q: Queryable, entries: ZipEntry[], read: (name: string) => Row[] | null): Promise<ZipEntry[]> {
  const rows = read(ADDRESSES);
  if (!rows?.some((a) => a.is_billing !== undefined)) return entries;
  const res = await q.query(
    'SELECT id::text, position, kind, label, is_delivery FROM address_kinds_from_flags($1::uuid[], $2::uuid[], $3::int[], $4::text[], $5::text[], $6::boolean[], $7::boolean[])',
    ['id', 'contact_id', 'position', 'kind', 'label', 'is_default', 'is_billing'].map((c) => rows.map((a) => a[c] ?? null)),
  );
  const changed = new Map(res.rows.map((r) => [r.id as string, r as Row]));
  const next = rows.map((a) => ({ ...a, is_delivery: false, ...changed.get(String(a.id)) }));
  return entries.map((e) => (e.name === ADDRESSES ? { ...e, data: new TextEncoder().encode(JSON.stringify(next)) } : e));
}

export async function upgradeEntries(q: Queryable, entries: ZipEntry[], mode: 'replace' | 'merge'): Promise<ZipEntry[]> {
  const read = (name: string): Row[] | null => {
    const e = entries.find((x) => x.name === name);
    return e ? (JSON.parse(new TextDecoder().decode(e.data)) as Row[]) : null;
  };
  entries = await addressKinds(q, deviceDesigns(entries, read), read);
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
