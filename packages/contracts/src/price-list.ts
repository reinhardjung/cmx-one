import type { Id } from './common';
import type { Article } from './domain';
import { csvText } from './bookkeeping';
import { articleVariantTitle, variantName } from './parts';
import { toCsv } from './portability/tables';
import { regionSeparators } from './region';
import { richTextToPlain } from './rich-text';
import { DEFAULT_VAT_PERCENT, round2 } from './rules';

/**
 * Preisliste aus der Artikelliste (29.12.2026, Reiny, Regel 168): CSV für Partner, PDF für Kunden.
 * Sie verlässt das Haus: Nur was in PriceListArticle steht, kommt hinein – nie EK, Aufwand, Marge, Lieferanten oder Notizen.
 */
export interface PriceListRow {
  number: string;
  /** Bezeichnung der Variante; leer, wenn der Artikel nur eine hat und sie keine trägt */
  name: string;
  unit: string;
  price: number;
}
export interface PriceListArticle {
  id: Id;
  title: string;
  description: string;
  categories: string[];
  currency: string;
  vatPercent: number;
  /** Titel samt Variante, wenn nur eine von mehreren in der Liste steht */
  fullTitle: string;
  rows: PriceListRow[];
}
export interface PriceList {
  articles: PriceListArticle[];
  /** Preise in der Liste */
  prices: number;
  /** weggelassen, weil ohne Verkaufspreis bzw. ausgelaufen */
  withoutPrice: number;
  discontinued: number;
}

/** „Stück“, bei Abos mit dem Zeitraum: „Monat“, „Stück pro Monat“ */
function unitText(a: Pick<Article, 'billing' | 'billingUnit'>, unit: string): string {
  const per = a.billing !== 'subscription' ? '' : a.billingUnit === 'year' ? 'Jahr' : 'Monat';
  return !per || new RegExp(per, 'i').test(unit) ? unit : [unit, `pro ${per}`].filter(Boolean).join(' ');
}

const byText = (a: string, b: string) => a.localeCompare(b, 'de-CH', { numeric: true, sensitivity: 'base' });

/** discount: Rabatt in Prozent auf alle Preise, null = normale Preise */
export function priceList(articles: Article[], o: { lookupLabel: (id: Id | null | undefined) => string; discount?: number | null }): PriceList {
  const factor = (100 - (o.discount ?? 0)) / 100;
  const out: PriceList = { articles: [], prices: 0, withoutPrice: 0, discontinued: 0 };
  for (const a of articles) {
    const rows: PriceListRow[] = [];
    const listed = a.variants.filter((v) => {
      if (!a.active || v.status === 'discontinued') return void out.discontinued++;
      if (v.salesPrice == null) return void out.withoutPrice++;
      rows.push({ number: v.number.trim() || a.number, name: variantName(v), unit: unitText(a, o.lookupLabel(v.unitId)), price: round2(v.salesPrice * factor) });
      return true;
    });
    if (!rows.length) continue;
    out.prices += rows.length;
    out.articles.push({
      id: a.id,
      title: a.title,
      fullTitle: rows.length === 1 ? articleVariantTitle(a, listed[0]) : a.title,
      description: richTextToPlain(a.description).replace(/\s+/g, ' ').trim(),
      categories: a.categoryIds.map(o.lookupLabel).filter(Boolean),
      currency: a.currency,
      vatPercent: a.vatPercent ?? DEFAULT_VAT_PERCENT,
      rows,
    });
  }
  out.articles.sort((x, y) => byText(x.title, y.title));
  return out;
}

export const priceListFileName = (date: string, type: 'csv' | 'pdf'): string => `Preisliste-${date}.${type}`;

/** Eine Zeile je Variante; Zahlen ohne Tausendertrennzeichen, mit dem Dezimalzeichen des Landes, damit Excel und Numbers damit rechnen */
export function priceListCsv(l: PriceList): string {
  const num = (n: string) => n.replace('.', regionSeparators().decimal);
  return toCsv(
    ['Artikel-Nummer', 'Titel', 'Bezeichnung', 'Beschreibung', 'Kategorie', 'Einheit', 'Preis', 'Währung', 'MWST-Satz %'],
    l.articles.flatMap((a) => a.rows.map((r) => [...[r.number, a.title, r.name, a.description, a.categories.join(', '), r.unit].map(csvText), num(r.price.toFixed(2)), a.currency, num(String(a.vatPercent))])),
  );
}

/** Artikel nach Kategorie; mehrfach Zugeordnete stehen nur bei ihrer ersten, ohne Kategorie zuletzt */
export function priceListGroups(l: PriceList): { category: string; articles: PriceListArticle[] }[] {
  const groups = new Map<string, PriceListArticle[]>();
  for (const a of l.articles) groups.set(a.categories[0] ?? '', [...(groups.get(a.categories[0] ?? '') ?? []), a]);
  return [...groups].map(([category, articles]) => ({ category, articles })).sort((x, y) => Number(!x.category) - Number(!y.category) || byText(x.category, y.category));
}
