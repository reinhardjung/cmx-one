import { receiptTotals, type ReceiptPosition } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

const pos = (unitPrice: number, vatPercent: number, quantity = 1): ReceiptPosition => ({ id: String(unitPrice) + vatPercent, kind: 'article', title: '', articleId: null, variantId: null, serverId: null, quantity, unitPrice, discountPercent: null, vatPercent, note: '' });

describe('MWST inkl./exkl. und Belegbetrag (Altversion)', () => {
  it('exkl.: MWST wird zugeschlagen', () => {
    const t = receiptTotals({ positions: [pos(100, 8.1)], partialPayments: [], currency: 'EUR' });
    expect(t).toMatchObject({ net: 100, vat: 8.1, gross: 108.1, vatIncluded: false });
  });
  it('inkl.: MWST wird je Satz herausgerechnet, Gesamtsumme = Summe der Positionen', () => {
    const t = receiptTotals({ positions: [pos(108.1, 8.1), pos(102.6, 2.6)], partialPayments: [], currency: 'EUR', vatIncluded: true });
    expect(t.vatLines).toEqual([
      { rate: 8.1, base: 100, vat: 8.1 },
      { rate: 2.6, base: 100, vat: 2.6 },
    ]);
    expect(t).toMatchObject({ net: 200, vat: 10.7, gross: 210.7, vatIncluded: true });
  });
  it('inkl. in CHF: auf 5 Rappen gerundet', () => {
    expect(receiptTotals({ positions: [pos(10.02, 8.1)], partialPayments: [], currency: 'CHF', vatIncluded: true }).gross).toBe(10);
  });
  it('ohne Betragspositionen gilt der Belegbetrag; mit Positionen nicht', () => {
    const t = receiptTotals({ positions: [], partialPayments: [{ id: 'p', date: '2026-11-01', amount: 20, note: '' }], currency: 'CHF', manualAmount: 75.5 });
    expect(t).toMatchObject({ gross: 75.5, vat: 0, paid: 20, open: 55.5, manual: true });
    expect(receiptTotals({ positions: [pos(10, 0)], partialPayments: [], manualAmount: 999 }).gross).toBe(10);
  });
});
