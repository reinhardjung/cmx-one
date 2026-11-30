import { defaultVariant, variantPrices, withVariantCost, type ArticleVariant } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

const v = (p: Partial<ArticleVariant>): ArticleVariant => ({
  id: 'v', isDefault: false, name: '', number: '', quantity: null, size: '', color: '', unitId: null,
  purchasePrice: null, effort: null, salesPrice: null, costPrice: null, status: 'available', receiptDescription: '', onlineShop: false, ...p,
});

describe('Artikelpreise wie Altversion', () => {
  it('SK = EK + Aufwand (leerer Aufwand = 0), DB = VK − SK, Marge in % vom VK', () => {
    expect(variantPrices(v({ purchasePrice: 100, effort: 20, salesPrice: 150 }))).toEqual({ cost: 120, contribution: 30, margin: 20 });
    expect(variantPrices(v({ purchasePrice: 80.1, salesPrice: 100 }))).toEqual({ cost: 80.1, contribution: 19.9, margin: 19.9 });
  });
  it('ohne EK und Aufwand bleibt eine erfasste SK; ohne VK keine DB/Marge', () => {
    expect(variantPrices(v({ costPrice: 50, salesPrice: 40 }))).toEqual({ cost: 50, contribution: -10, margin: -25 });
    expect(variantPrices(v({ purchasePrice: 10 }))).toEqual({ cost: 10, contribution: null, margin: null });
    expect(variantPrices(v({}))).toEqual({ cost: null, contribution: null, margin: null });
  });
  it('Speichern leitet SK ab; Standardvariante bevorzugt isDefault', () => {
    expect(withVariantCost(v({ purchasePrice: 5, effort: 2.5, costPrice: 99 })).costPrice).toBe(7.5);
    expect(defaultVariant({ variants: [v({ id: 'a' }), v({ id: 'b', isDefault: true })] })?.id).toBe('b');
    expect(defaultVariant({ variants: [] })).toBeUndefined();
  });
});
