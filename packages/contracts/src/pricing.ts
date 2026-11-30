import type { Article, ArticleVariant } from './domain';

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Altversion (CMX One Artikel): Selbstkosten SK = EK + Aufwand (leerer Aufwand gilt als 0), Deckungsbeitrag DB = VK − SK,
 * Marge in Prozent vom VK. Ohne EK und Aufwand bleibt eine bereits erfasste SK erhalten.
 */
export function variantPrices(v: Pick<ArticleVariant, 'purchasePrice' | 'effort' | 'salesPrice' | 'costPrice'>) {
  const cost = v.purchasePrice != null || v.effort != null ? round2((v.purchasePrice ?? 0) + (v.effort ?? 0)) : v.costPrice;
  const contribution = v.salesPrice != null && cost != null ? round2(v.salesPrice - cost) : null;
  const margin = contribution != null && v.salesPrice ? Math.round((contribution / v.salesPrice) * 1000) / 10 : null;
  return { cost, contribution, margin };
}

/** Speichern: SK aus EK + Aufwand ableiten (Server und Mock identisch). */
export const withVariantCost = <V extends ArticleVariant>(v: V): V => ({ ...v, costPrice: variantPrices(v).cost });

/** Standardvariante eines Artikels (Listen, Belegübernahme). */
export const defaultVariant = (a: Pick<Article, 'variants'>): ArticleVariant | undefined => a.variants.find((v) => v.isDefault) ?? a.variants[0];
