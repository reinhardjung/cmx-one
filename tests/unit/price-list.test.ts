import { newArticleVariant, priceList, priceListCsv, priceListGroups, priceListNote, renderPriceListPdf, type Article, type ArticleVariant, type PriceListPdfContext } from '@cmx/contracts';
import * as fx from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { oneNumber, withNumber } from '../../apps/web/src/modules/articles/ArticleVariants';
import { articlePrice, variantFilterHit } from '../../apps/web/src/modules/articles/variant-rows';

const labels: Record<string, string> = { stk: 'Stück', mt: 'Monat', web: 'Web', netz: 'Netzwerk' };
const lookupLabel = (id: string | null | undefined) => (id ? (labels[id] ?? '') : '');
const variant = (id: string, over: Partial<ArticleVariant>) => newArticleVariant(id, { unitId: 'stk', ...over });
const article = (title: string, variants: ArticleVariant[], over: Partial<Article> = {}): Article => ({ ...fx.articles[0]!, id: title, title, number: 'A-1', description: '', categoryIds: [], active: true, billing: 'once', billingUnit: null, currency: 'CHF', vatPercent: 8.1, variants, ...over });
const ascii = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');
const ctx: PriceListPdfContext = { issuer: null, logo: null, lookupLabel, date: '29.12.2026', print: undefined };

const shirt = article('T-Shirt', [variant('s', { name: 'S', number: 'A-1-01', salesPrice: 20, purchasePrice: 7.77, effort: 3.33 }), variant('m', { name: 'M', number: 'A-1-02', salesPrice: 24.99, purchasePrice: 7.77 }), variant('l', { name: 'L', number: 'A-1-03', status: 'discontinued', salesPrice: 30 })], { description: '<p>Baumwolle;<br>weich</p>', categoryIds: ['web', 'netz'], notes: [{ id: 'n', text: 'GEHEIM' }] as never });

describe('Preisliste (Regel 168)', () => {
  it('eine Zeile je Variante; ohne Preis und ausgelaufen fehlen und werden gezählt', () => {
    const l = priceList([shirt, article('Ohne Preis', [variant('x', {})]), article('Aus', [variant('y', { salesPrice: 5 })], { active: false }), article('Gratis', [variant('z', { salesPrice: 0 })])], { lookupLabel });
    expect(l).toMatchObject({ prices: 3, withoutPrice: 1, discontinued: 2 });
    expect(l.articles.map((a) => a.title)).toEqual(['Gratis', 'T-Shirt']);
    // ohne eigene Nummer gilt die des Artikels
    expect(l.articles[0]!.rows).toEqual([{ number: 'A-1', name: '', unit: 'Stück', price: 0 }]);
  });
  it('Rabatt wird auf Rappen gerundet; Abos nennen den Zeitraum einmal', () => {
    expect(priceList([shirt], { lookupLabel, discount: 10 }).articles[0]!.rows.map((r) => r.price)).toEqual([18, 22.49]);
    const abo = (unitId: string) => priceList([article('Abo', [variant('a', { unitId, salesPrice: 1 })], { billing: 'subscription', billingUnit: 'month' })], { lookupLabel }).articles[0]!.rows[0]!.unit;
    expect([abo('stk'), abo('mt'), abo('')]).toEqual(['Stück pro Monat', 'Monat', 'pro Monat']);
  });
  it('CSV: Spalten, Trennzeichen maskiert, keine Formeln, nichts Internes', () => {
    const csv = priceListCsv(priceList([shirt, article('=1+1', [variant('f', { salesPrice: 1234.5 })])], { lookupLabel }));
    const lines = csv.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    expect(lines[0]).toBe('Artikel-Nummer;Titel;Bezeichnung;Beschreibung;Kategorie;Einheit;Preis;Währung;MWST-Satz %');
    expect(lines).toContain('A-1-02;T-Shirt;M;"Baumwolle; weich";Web, Netzwerk;Stück;24.99;CHF;8.1');
    expect(lines.find((x) => x.includes('1234.50'))).toContain("'=1+1");
    expect(csv).not.toMatch(/7[.,]77|3[.,]33|GEHEIM/);
  });
  it('PDF: nach erster Kategorie, Folgeseiten mit Kopf, keine internen Angaben, MWST-Hinweis', () => {
    const many = Array.from({ length: 60 }, (_, i) => article(`Artikel ${i}`, [variant(`v${i}`, { salesPrice: i + 1 })], { categoryIds: i % 2 ? ['netz'] : [] }));
    const l = priceList([shirt, ...many], { lookupLabel });
    expect(priceListGroups(l).map((g) => g.category)).toEqual(['Netzwerk', 'Web', '']);
    const pdf = ascii(renderPriceListPdf(l, ctx));
    const pages = Number(/\/Count (\d+)/.exec(pdf)![1]);
    expect(pages).toBeGreaterThan(1);
    expect(pdf.match(/\(Artikel-Nr\.\)/g)).toHaveLength(pages);
    expect(pdf.match(/\(T-Shirt\)/g)).toHaveLength(1);
    expect(pdf).toContain('(Weitere Artikel)');
    expect(pdf).toContain('(Alle Preise in CHF, zuz\\374glich 8.1 % MWST.)');
    expect(pdf).not.toMatch(/\((7[.,]77|3[.,]33|[^)]*GEHEIM)/);
  });
  it('MWST-Hinweis bei gemischten Sätzen und Währungen', () => {
    const l = (...a: Partial<Article>[]) => priceListNote(priceList(a.map((x, i) => article(`T${i}`, [variant('v', { salesPrice: 1 })], x)), { lookupLabel }));
    expect(l({}, { vatPercent: 2.6 })).toBe('Alle Preise in CHF, ohne MWST.');
    expect(l({ vatPercent: 0 })).toBe('Alle Preise in CHF, ohne MWST.');
    expect(l({}, { currency: 'EUR' })).toBe('Alle Preise, zuzüglich 8.1 % MWST.');
  });
});

describe('Varianten in der Artikelliste (Regel 167)', () => {
  it('«ab» nur bei verschiedenen Preisen, ausgelaufene zählen nicht', () => {
    expect(articlePrice(shirt)).toEqual({ price: 20, from: true });
    expect(articlePrice(article('x', [variant('a', { salesPrice: 9 }), variant('b', { salesPrice: 9 })]))).toEqual({ price: 9, from: false });
    expect(articlePrice(article('x', [variant('a', { salesPrice: 5, status: 'discontinued' }), variant('b', { salesPrice: 9 })]))).toEqual({ price: 9, from: false });
    expect(articlePrice(article('x', [variant('a', {})]))).toEqual({ price: null, from: false });
  });
  it('klappt nur auf, wenn der Filter die Variante und nicht den Artikel trifft', () => {
    const a = article('SSL', [variant('a', { name: 'hosttech', number: 'CMX-S-CH' }), variant('b', { name: 'Sectigo' })]);
    expect(variantFilterHit(a, { title: 'HOSTTECH' })).toBe(true);
    expect(variantFilterHit(a, { number: 'cmx-s' })).toBe(true);
    expect(variantFilterHit(a, { title: 'ssl' })).toBe(false);
    expect(variantFilterHit(a, {})).toBe(false);
  });
});

describe('Eine Nummer für Artikel und einzige Variante (Regel 147)', () => {
  const one = (main: string, own: string) => article('x', [variant('a', { number: own })], { number: main });
  it('läuft mit, solange beide gleich gespeichert sind', () => {
    expect(withNumber(one('', ''), 'K-1', null)).toMatchObject({ number: 'K-1', variants: [{ number: 'K-1' }] });
    expect(withNumber(one('K', 'K'), 'K-1', one('K', 'K'))).toMatchObject({ number: 'K-1', variants: [{ number: 'K-1' }] });
    expect(withNumber(one('K', 'K-02'), 'K-1', one('K', 'K-02'))).toEqual({ number: 'K-1' });
    expect(oneNumber(shirt, null)).toBe(false);
  });
});
