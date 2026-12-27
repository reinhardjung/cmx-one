import { parseCsv, recordsToTables, tablesToRecords, toCsv, toPortableLookups, usedLookups } from '@cmx/contracts';
import * as fx from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';

describe('Listen-ZIP: Auswahlwerte (lookups.csv)', () => {
  const all = toPortableLookups(fx.lookups, []);
  it('enthält genau die Werte, auf die die Datensätze verweisen, mit Namen', () => {
    const used = usedLookups(fx.articles, all);
    expect(used.length).toBeGreaterThan(0);
    expect(used.length).toBeLessThan(all.length);
    const text = JSON.stringify(fx.articles);
    for (const l of all.filter((x) => !x.parentId)) expect(used.includes(l)).toBe(text.includes(l.id));
  });
  it('nimmt zur Unterkategorie die Kategorie mit und übersteht den Weg über CSV', () => {
    const base = { category: null, description: '', slaTimes: null };
    const cat = { ...base, id: 'k', type: 'inventory.category' as const, label: 'Netz; "Büro"', parentId: null };
    const sub = { ...base, id: 'u', type: 'inventory.subcategory' as const, label: 'Switch', parentId: 'k' };
    const used = usedLookups([{ x: { y: ['u'] } }], [sub, cat]);
    expect(used).toEqual([cat, sub]);
    const t = recordsToTables('lookups', used as never)[0]!;
    expect(parseCsv(toCsv(t.header, t.rows))).toHaveLength(3);
    expect(tablesToRecords('lookups', () => toCsv(t.header, t.rows))).toEqual(used);
  });
});
