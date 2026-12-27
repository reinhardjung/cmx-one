import * as fx from '@cmx/fixtures';
import { assignArticleNumbers, buildMaterialListPdf, buildReceiptPdf, completeArticle, convertBlocked, duplicateVariant, marginPercent, materialRows, partIssues, partsSum, positionEdited, positionParts, switchedVariant, variantLabel, variantWithParts, withPartQuantity, type Article, type ArticleNumberRow, type ArticlePart, type ArticleVariant, type ReceiptPosition } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

let n = 0;
const newId = () => `x${++n}`;
const art = (id: string, title: string, over: Partial<Article>, prices: { ek?: number; effort?: number; vk?: number | null }, parts: ArticlePart[] = []): Article => ({
  ...fx.articles[0]!, id, title, number: id.toUpperCase(), kind: 'product', billing: 'once', ...over,
  variants: [{ ...fx.articles[0]!.variants[0]!, id: `${id}-v`, isDefault: true, name: '', number: id.toUpperCase(), unitId: over.billing === 'effort' ? 'h' : 'stk', purchasePrice: prices.ek ?? null, effort: prices.effort ?? null, costPrice: null, salesPrice: prices.vk ?? null, parts, partsPrice: 'calculated' }],
});
const all = [
  art('n', 'Notebook', {}, { ek: 980, vk: 1190 }),
  art('k', 'Kabel <2 m>', {}, { ek: 3.5, vk: 8 }),
  art('z', 'Arbeitszeit Techniker', { kind: 'service', billing: 'effort' }, { effort: 65, vk: 140 }),
  art('o', 'Ohne Preis', {}, { ek: 5 }),
];
const part = (articleId: string, quantity: number) => ({ id: `p-${articleId}`, articleId, variantId: `${articleId}-v`, quantity });
const set = art('a', 'Arbeitsplatz', {}, { ek: 1, vk: 1 }, [part('n', 1), part('k', 2), part('z', 2)]);
const sv = set.variants[0]!;
const byId = (id: string) => [...all, set].find((a) => a.id === id);
const position = (over: Partial<ReceiptPosition> = {}): ReceiptPosition => ({ id: 'pos', kind: 'article', title: set.title, articleId: 'a', variantId: 'a-v', serverId: null, quantity: 3, unitPrice: 1486, discountPercent: null, vatPercent: 8.1, note: '', ...positionParts(sv, byId, newId)!, ...over });
const label = (id: string | null | undefined) => ({ stk: 'Stück', h: 'Stunde' })[id ?? ''] ?? '';
const ctx = { contacts: fx.contacts, banks: [], servers: [], instances: [], articles: [...all, set], lookupLabel: label, date: (v: string | null | undefined) => v ?? '', print: undefined, logo: null };

/** Reiny 27.12.2026, Regel 147 */
describe('Stücklisten: Artikel', () => {
  it('füllt EK, Aufwand und VK aus den Komponenten; ein fester Preis bleibt', () => {
    expect(variantWithParts(sv, byId)).toMatchObject({ purchasePrice: 987, effort: 130, costPrice: 1117, salesPrice: 1486 });
    expect(variantWithParts({ ...sv, partsPrice: 'fixed' }, byId)).toMatchObject({ costPrice: 1117, salesPrice: 1 });
    expect(marginPercent(1117, 1486)).toBe(24.8);
  });
  it('rechnet nicht mit 0, wenn einer Komponente der Verkaufspreis fehlt', () => {
    expect(variantWithParts({ ...sv, parts: [part('n', 1), part('o', 1)] }, byId)).toMatchObject({ purchasePrice: 985, salesPrice: null });
  });
  it('erlaubt Stücklisten in Stücklisten, verhindert Kreise über alle Stufen, fremde Währung und leere Zeilen', () => {
    const b = art('b', 'B', {}, {}, [part('a', 1)]);
    const c = art('c', 'C', {}, {}, [part('b', 1)]);
    const get = (id: string) => [b, c].find((x) => x.id === id) ?? byId(id);
    const issues = (parts: ArticlePart[], id = 'neu', currency = 'CHF') => partIssues({ currency, variants: [{ ...sv, parts }] }, id, get).map((e) => `${e.field}: ${e.message}`);
    expect(issues([part('n', 1), part('a', 1), part('c', 1)])).toEqual([]);
    expect(issues([part('n', 1)], 'n')[0]).toContain('von sich selbst');
    expect(issues([part('b', 1)], 'a')[0]).toBe('variants.0.parts.0.variantId: «B» enthält diesen Artikel bereits. Ein Artikel kann sich nicht selbst enthalten.');
    expect(issues([part('c', 1)], 'a')[0]).toContain('(über «B»)');
    expect(issues([part('n', 1)], 'neu', 'EUR')[0]).toContain('CHF');
    expect(issues([{ ...part('n', 1), variantId: 'fremd' }])[0]).toContain('Variante von «Notebook»');
    expect(issues([{ id: 'l', articleId: null, variantId: null, quantity: 0 }])).toHaveLength(2);
  });
  it('Bezeichnung: Name, sonst «Grösse · Farbe», sonst Nummer', () => {
    const v = (over: Partial<ArticleVariant>) => variantLabel({ name: '', size: '', color: '', number: '10001-01', ...over });
    expect([v({ name: 'Pro', size: 'M' }), v({ size: 'M', color: 'Rot' }), v({ color: 'Rot' }), v({})]).toEqual(['Pro', 'M · Rot', 'Rot', '10001-01']);
  });
  it('Duplikat einer Variante: eigene Stückliste, ohne Nummer, nicht Standard, nicht im Shop', () => {
    const copy = duplicateVariant({ ...sv, name: 'M', onlineShop: true }, 'M', newId);
    expect(copy).toMatchObject({ name: 'M Kopie', number: '', isDefault: false, onlineShop: false, salesPrice: 1 });
    expect(copy.parts!.map((p) => p.quantity)).toEqual([1, 2, 2]);
    expect(copy.parts!.some((p) => sv.parts!.some((x) => x.id === p.id || x === p))).toBe(false);
  });
  it('Umwandeln: in eine Stückliste nur mit genau einer Variante, die eine hat', () => {
    expect(convertBlocked(set, 'parts')).toBeNull();
    expect(convertBlocked(all[0]!, 'parts')).toContain('keine Stückliste');
    expect(convertBlocked({ variants: [sv, sv] }, 'parts')).toContain('genau einer Variante');
    expect(convertBlocked(set, 'variants')).toBeNull();
  });
  it('ältere Formate: Stückliste am Artikel, fehlende Varianten, fehlende Angaben', () => {
    const bare = { title: 'Alt', number: 'X-1', active: false } as Partial<Article>;
    completeArticle(bare, null, byId, newId);
    expect(bare).toMatchObject({ structure: 'variants', variants: [{ number: 'X-1', isDefault: true, status: 'discontinued', parts: [] }] });
    const legacy = (count: number) => {
      const variants = Array.from({ length: count }, (_, i) => ({ ...all[0]!.variants[0]!, id: `v${i}`, isDefault: false, parts: undefined, partsPrice: undefined }));
      const a = { title: 'Alt', variants, parts: [{ ...part('k', 2), variantId: null }], partsPrice: 'fixed' } as Partial<Article>;
      completeArticle(a, null, byId, newId);
      return a;
    };
    expect(legacy(1)).toMatchObject({ structure: 'parts', variants: [{ isDefault: true, partsPrice: 'fixed', salesPrice: 1190, purchasePrice: 7, parts: [{ articleId: 'k', variantId: 'k-v', quantity: 2 }] }] });
    const two = legacy(2);
    expect(two).toMatchObject({ structure: 'variants', variants: [{ parts: [{ variantId: 'k-v' }] }, { parts: [{ variantId: 'k-v' }] }] });
    expect(two.variants![0]!.parts![0]!.id).not.toBe(two.variants![1]!.parts![0]!.id);
    const known: Partial<Article> = { variants: [{ ...sv, parts: undefined }] };
    completeArticle(known, { ...set, structure: 'parts' }, byId, newId);
    expect(known).toMatchObject({ structure: 'parts', variants: [{ parts: [{}, {}, {}] }] });
  });
});

describe('Artikelnummern', () => {
  const v = (id: string, number = ''): ArticleVariant => ({ ...sv, id, number });
  const run = (number: string, variants: ArticleVariant[], existing: Pick<Article, 'number' | 'variants'> | null = null, rows: ArticleNumberRow[] = [], locked = false) => {
    const r = assignArticleNumbers({ number, variants }, existing, { id: 'a', rows, nextMain: '10001', locked });
    return [r.number, r.variants.map((x) => x.number).join(' '), r.issues.map((x) => `${x.field}: ${x.message}`).join(' ')];
  };
  const row = (key: string, articleId: string, title: string | null = null): ArticleNumberRow => ({ key, articleId, ownerId: `${articleId}-v`, title });
  const saved = (number: string, ...vs: ArticleVariant[]) => ({ number, variants: vs });

  it('vergibt fehlende: eine Variante trägt die Hauptnummer, ab zwei wird gezählt', () => {
    expect(run('', [v('1')])).toEqual(['10001', '10001', '']);
    expect(run('', [v('1'), v('2'), v('3')])).toEqual(['10001', '10001-01 10001-02 10001-03', '']);
    expect(run('', [v('1', 'EIGEN')])).toEqual(['EIGEN', 'EIGEN', '']);
  });
  it('zweite Variante: die Hauptnummer wird -01, eine eigene bleibt; auch wenn der Artikel auf einem Beleg steht', () => {
    expect(run('10001', [v('1', '10001'), v('2')], saved('10001', v('1', '10001')), [], true)).toEqual(['10001', '10001-01 10001-02', '']);
    expect(run('10001', [v('1', 'ROT'), v('2')], saved('10001', v('1', 'ROT')))).toEqual(['10001', 'ROT 10001-01', '']);
  });
  it('zählt nach dem Löschen weiter; zurück auf eine Variante bleibt deren Nummer', () => {
    const was = saved('10001', v('1', '10001-01'), v('2', '10001-02'));
    const rows = ['10001', '10001-01', '10001-02', '10001-03'].map((k) => row(k, 'a'));
    expect(run('10001', [...was.variants, v('4')], was, rows)[1]).toBe('10001-01 10001-02 10001-04');
    expect(run('10001', [v('2', '10001-02')], was, rows)).toEqual(['10001', '10001-02', '']);
  });
  it('lehnt vergebene und frühere Nummern ab, bestehende Doppelte blockieren nicht, auf Belegen ist gesperrt', () => {
    expect(run('abc', [v('1', 'abc')], null, [row('abc', 'b', 'Kabel')])[2]).toBe('variants.0.number: Die Nummer «abc» gehört bereits zum Artikel «Kabel».');
    expect(run('abc', [v('1', 'abc')], null, [row('abc', 'b')])[2]).toContain('war schon vergeben');
    expect(run('abc', [v('1', 'abc')], saved('abc', v('1', 'abc')), [row('abc', 'b', 'Kabel')])[2]).toBe('');
    expect(run('neu', [v('1', 'neu')], saved('abc', v('1', 'abc')), [], true)[2]).toContain('Gesperrt');
    expect(run('A', [v('1', 'X'), v('2', 'x')])[2]).toContain('steht schon bei einer anderen Variante');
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

  it('Stückliste in der Stückliste: nichts doppelt gezählt, Unterteile nur auf der Materialliste', () => {
    const shirtV = (id: string, name: string, vk: number) => ({ ...all[0]!.variants[0]!, id, name, number: `T-${name}`, purchasePrice: 10, salesPrice: vk, isDefault: name === 'S' });
    const shirt = { ...all[0]!, id: 't', title: 'T-Shirt', variants: [shirtV('t-s', 'S', 20), shirtV('t-m', 'M', 25)] };
    const pack = art('w', 'Willkommenspaket', {}, {}, [{ ...part('t', 1), variantId: 't-m' }, part('k', 2), part('a', 1)]);
    const priced = (id: string) => (id === 'a' ? { ...set, variants: [variantWithParts(sv, byId)] } : id === 't' ? shirt : byId(id));
    const v = variantWithParts(pack.variants[0]!, priced);
    expect(v).toMatchObject({ salesPrice: 25 + 16 + 1486, costPrice: 10 + 7 + 1117 });
    const p = position({ articleId: 'w', variantId: v.id, quantity: 2, showParts: true, unitPrice: v.salesPrice, ...positionParts(v, priced, newId), });
    expect(p.parts).toHaveLength(6);
    expect(partsSum(p.parts!).salesPrice).toBe(v.salesPrice);
    p.parts!.find((x) => x.title === 'Arbeitsplatz')!.quantity = 3;
    expect(materialRows([p], priced).map((x) => [x.number, x.title, x.quantity])).toEqual([['T-M', 'T-Shirt · M', 2], ['K', 'Kabel <2 m>', 4 + 12], ['N', 'Notebook', 6], ['Z', 'Arbeitszeit Techniker', 12]]);
    const [row] = buildReceiptPdf({ ...fx.receipts[0]!, positions: [{ ...p, showParts: true }] }, { ...ctx, articles: [...ctx.articles, pack, shirt] }).data.rows;
    expect(row!.details.join()).toContain('<ul><li>2 × T-Shirt · M</li><li>4 × Kabel &lt;2 m&gt;</li><li>6 × Arbeitsplatz</li></ul>');
  });
  it('Variante wechseln: Nummer, Bezeichnung, Einheit, Preis und Stückliste neu, der Rest bleibt', () => {
    const second: ArticleVariant = { ...sv, id: 'a-2', name: 'Pro', number: 'A-2', isDefault: false, unitId: 'h', salesPrice: 2000, parts: [part('n', 2)] };
    const a = { ...set, variants: [{ ...sv, salesPrice: 1486, name: 'Basis' }, second] };
    const p = position({ articleNumber: 'A', discountPercent: 10, note: 'Notiz', showParts: true });
    expect(positionEdited(p, a.variants[0])).toBe(false);
    expect(positionEdited({ ...p, unitPrice: 1400 }, a.variants[0])).toBe(true);
    expect(positionEdited({ ...p, ...withPartQuantity(p, p.parts![2]!.id, 5) }, a.variants[0])).toBe(true);
    const parts = positionParts(second, byId, newId)!;
    const next = switchedVariant(p, a, second, parts, false);
    expect(next).toMatchObject({ variantId: 'a-2', articleNumber: 'A-2', title: 'Arbeitsplatz · Pro', unitId: 'h', unitPrice: 2000, quantity: 3, discountPercent: 10, vatPercent: 8.1, note: 'Notiz', showParts: true, parts: [{ articleId: 'n', quantity: 2 }] });
    expect(switchedVariant({ ...p, unitPrice: 1400 }, a, second, parts, true)).toMatchObject({ unitPrice: 1400, parts: [{ quantity: 2 }] });
  });
});
