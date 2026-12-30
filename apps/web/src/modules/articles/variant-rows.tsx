import { hasParts, VARIANT_STATUS_TEXT, variantLabel, variantName, variantPrices, type Article, type ArticleVariant, type Id } from '@cmx/contracts';
import { HoverHint, ListOrdered, StatusChip, type SubRow } from '@cmx/core';
import { VARIANT_STATUS } from './ArticleVariants';

/** Varianten in der Artikelliste (29.12.2026, Reiny, Regel 167) */

/** Verkaufspreis des Hauptartikels: bei Varianten mit verschiedenen Preisen der tiefste, mit „ab“. Ausgelaufene zählen nur, wenn alle ausgelaufen sind. */
export function articlePrice(a: Pick<Article, 'variants'>): { price: number | null; from: boolean } {
  const current = a.variants.filter((v) => v.status !== 'discontinued');
  const prices = (current.length ? current : a.variants).flatMap((v) => (v.salesPrice == null ? [] : [v.salesPrice]));
  if (!prices.length) return { price: null, from: false };
  const price = Math.min(...prices);
  return { price, from: prices.some((x) => x !== price) };
}

const has = (text: string, needle: string) => text.toLocaleLowerCase('de-CH').includes(needle.trim().toLocaleLowerCase('de-CH'));
/** Trifft ein Filter eine Variante, aber nicht den Hauptartikel selbst? Dann klappt er auf, damit der Treffer sichtbar ist. */
export function variantFilterHit(a: Article, filters: Record<string, string>): boolean {
  const { title = '', number = '' } = filters;
  return (!!title.trim() && !has(a.title, title) && a.variants.some((v) => has(variantName(v), title))) || (!!number.trim() && !has(a.number, number) && a.variants.some((v) => has(v.number, number)));
}

export function variantSubRows(a: Article, o: { money: (n: number | null | undefined) => string; unit: (id: Id | null | undefined) => string; open: (v: ArticleVariant) => void; href: (v: ArticleVariant) => string }): SubRow[] {
  if (a.variants.length < 2) return [];
  return a.variants.map((v) => {
    const st = VARIANT_STATUS.find((x) => x.value === (a.active ? v.status : 'discontinued'));
    const { cost, contribution, margin } = variantPrices(v);
    return {
      key: v.id,
      label: variantLabel(v) || 'Variante',
      href: o.href(v),
      onOpen: () => o.open(v),
      summary: v.salesPrice == null ? '' : o.money(v.salesPrice),
      cells: {
        number: v.number,
        structure: hasParts(v) ? (
          <HoverHint label="Mit Stückliste">
            <ListOrdered size={14} aria-hidden />
          </HoverHint>
        ) : null,
        // gleich eingerückt wie der anklickbare Status des Hauptartikels
        status: <span className="inline-flex px-1 py-0.5">{st ? <StatusChip tone={st.tone} dot>{VARIANT_STATUS_TEXT[st.value]}</StatusChip> : null}</span>,
        purchase: o.money(v.purchasePrice),
        price: o.money(v.salesPrice),
        cost: o.money(cost),
        contribution: o.money(contribution),
        margin: margin == null ? '–' : `${margin.toFixed(1)} %`,
        unit: o.unit(v.unitId),
        shop: v.onlineShop ? <StatusChip tone="success">im Shop</StatusChip> : '–',
      },
    };
  });
}
