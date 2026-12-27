import * as fx from '@cmx/fixtures';
import { buildMaterialListPdf, buildReceiptPdf, marginPercent, materialRows, partIssues, partsSum, positionParts, variantsWithParts, withPartQuantity, type Article, type ReceiptPosition } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

let n = 0;
const newId = () => `x${++n}`;
const art = (id: string, title: string, over: Partial<Article>, prices: { ek?: number; effort?: number; vk?: number | null }): Article => ({
  ...fx.articles[0]!, id, title, number: id.toUpperCase(), kind: 'product', billing: 'once', parts: [], ...over,
  variants: [{ ...fx.articles[0]!.variants[0]!, id: `${id}-v`, isDefault: true, name: '', number: id.toUpperCase(), unitId: over.billing === 'effort' ? 'h' : 'stk', purchasePrice: prices.ek ?? null, effort: prices.effort ?? null, costPrice: null, salesPrice: prices.vk ?? null }],
});
const all = [
  art('n', 'Notebook', {}, { ek: 980, vk: 1190 }),
  art('k', 'Kabel <2 m>', {}, { ek: 3.5, vk: 8 }),
  art('z', 'Arbeitszeit Techniker', { kind: 'service', billing: 'effort' }, { effort: 65, vk: 140 }),
  art('o', 'Ohne Preis', {}, { ek: 5 }),
];
const part = (articleId: string, quantity: number) => ({ id: `p-${articleId}`, articleId, variantId: `${articleId}-v`, quantity });
const set = art('a', 'Arbeitsplatz', { parts: [part('n', 1), part('k', 2), part('z', 2)], partsPrice: 'calculated' }, { ek: 1, vk: 1 });
const byId = (id: string) => [...all, set].find((a) => a.id === id);
const position = (over: Partial<ReceiptPosition> = {}): ReceiptPosition => ({ id: 'pos', kind: 'article', title: set.title, articleId: 'a', variantId: 'a-v', serverId: null, quantity: 3, unitPrice: 1486, discountPercent: null, vatPercent: 8.1, note: '', ...positionParts(set, byId, newId)!, ...over });
const label = (id: string | null | undefined) => ({ stk: 'Stück', h: 'Stunde' })[id ?? ''] ?? '';
const ctx = { contacts: fx.contacts, banks: [], servers: [], instances: [], articles: [...all, set], lookupLabel: label, date: (v: string | null | undefined) => v ?? '', print: undefined, logo: null };

/** Reiny 27.12.2026, Regel 147 */
describe('Stücklisten: Artikel', () => {
  it('füllt EK, Aufwand und VK aus den Teilen; ein fester Preis bleibt', () => {
    expect(variantsWithParts(set, byId)[0]).toMatchObject({ purchasePrice: 987, effort: 130, costPrice: 1117, salesPrice: 1486 });
    expect(variantsWithParts({ ...set, partsPrice: 'fixed' }, byId)[0]).toMatchObject({ costPrice: 1117, salesPrice: 1 });
    expect(marginPercent(1117, 1486)).toBe(24.8);
  });
  it('rechnet nicht mit 0, wenn einem Teil der Verkaufspreis fehlt', () => {
    expect(variantsWithParts({ ...set, parts: [part('n', 1), part('o', 1)] }, byId)[0]).toMatchObject({ purchasePrice: 985, salesPrice: null });
  });
  it('verhindert Kreise, zweite Ebenen, fremde Währung und leere Zeilen', () => {
    const issues = (parts: Article['parts'], id = 'neu', usedIn: string[] = [], currency = 'CHF') => partIssues({ currency, parts }, id, byId, usedIn).map((e) => `${e.field}: ${e.message}`);
    expect(issues([part('n', 1)])).toEqual([]);
    expect(issues([part('n', 1)], 'n')[0]).toContain('von sich selbst');
    expect(issues([part('a', 1)])[0]).toContain('selbst eine Stückliste');
    expect(issues([part('n', 1)], 'neu', ['Set'])[0]).toMatch(/^parts: .*«Set»/);
    expect(issues([part('n', 1)], 'neu', [], 'EUR')[0]).toContain('CHF');
    expect(issues([{ id: 'l', articleId: null, variantId: null, quantity: 0 }])).toHaveLength(2);
  });
});

describe('Stücklisten: Beleg', () => {
  it('Einzelpreis folgt der Menge eines Teils, nicht aber ein fester oder von Hand geänderter', () => {
    const p = position();
    const z = p.parts!.find((x) => x.title.startsWith('Arbeitszeit'))!.id;
    expect(withPartQuantity(p, z, 2.5).unitPrice).toBe(1556);
    expect(partsSum(withPartQuantity(p, z, 2.5).parts!).cost).toBe(1149.5);
    expect(withPartQuantity({ ...p, unitPrice: 1400 }, z, 2.5).unitPrice).toBe(1400);
    expect(withPartQuantity({ ...p, partsCalculated: false }, z, 2.5).unitPrice).toBe(1486);
    // beim Tippen kurz leer: der Preis kommt danach zurück
    const empty = { ...p, ...withPartQuantity(p, z, null) };
    expect(withPartQuantity(empty, z, 2).unitPrice).toBe(1486);
  });
  it('PDF: eine Zeile, Teile nur auf Wunsch und ohne Preise', () => {
    const rows = (p: ReceiptPosition) => buildReceiptPdf({ ...fx.receipts[0]!, positions: [p] }, ctx).data.rows;
    expect(JSON.stringify(rows(position()))).not.toContain('Notebook');
    const [row] = rows(position({ showParts: true, quantity: 1.25 }));
    expect(rows(position({ showParts: true }))).toHaveLength(1);
    expect(row!.details.join()).toContain('<ul><li>1.25 × Notebook</li><li>2.5 × Kabel &lt;2 m&gt;</li><li>2.5 Stunden Arbeitszeit Techniker</li></ul>');
    expect(JSON.stringify(row)).not.toMatch(/980|1190/);
  });
  it('Materialliste zählt Teile und übrige Artikel zusammen, ohne Preise', () => {
    const positions = [position(), position({ id: 'k', title: 'Kabel', articleId: 'k', variantId: 'k-v', quantity: 4, parts: [], unitId: 'stk' }), position({ id: 't', kind: 'text', parts: [] })];
    expect(materialRows(positions, byId).map((x) => [x.group, x.title, x.quantity])).toEqual([['material', 'Notebook', 3], ['material', 'Kabel <2 m>', 10], ['work', 'Arbeitszeit Techniker', 6]]);
    const { data, fileName } = buildMaterialListPdf({ ...fx.receipts[0]!, number: 'AB-1', positions }, ctx);
    expect(data).toMatchObject({ title: 'Materialliste zu AB-1', prices: false, totals: null, payment: null, bankLines: null });
    expect(data.rows.map((x) => x.label)).toEqual(['Material', 'Notebook', 'Kabel <2 m>', 'Arbeitszeit', 'Arbeitszeit Techniker']);
    expect(fileName).toBe('Materialliste-AB-1.pdf');
  });
});
