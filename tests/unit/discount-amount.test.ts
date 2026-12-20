import { describe, expect, it } from 'vitest';
import { positionTotal, receiptTotals, type ReceiptPosition } from '@cmx/contracts';

/** Issue 9 (20.12.2026): Rabatt pro Position als Betrag („50“) oder in Prozent („10%“). */
const pos = (patch: Partial<ReceiptPosition>): ReceiptPosition => ({ id: 'p', kind: 'article', title: '', articleId: null, variantId: null, serverId: null, quantity: 12, unitPrice: 49, discountPercent: null, vatPercent: 8.1, note: '', ...patch });

describe('Rabatt als Betrag oder Prozent', () => {
  it('Betrag wird vom Positionsbetrag abgezogen, Prozent wie bisher', () => {
    expect(positionTotal(pos({}))).toBe(588);
    expect(positionTotal(pos({ discountAmount: 50 }))).toBe(538);
    expect(positionTotal(pos({ discountPercent: 10 }))).toBe(529.2);
    expect(positionTotal(pos({ discountAmount: 0.05 }))).toBe(587.95);
  });
  it('Summen und MWST rechnen mit dem Betragsrabatt', () => {
    const t = receiptTotals({ partialPayments: [], positions: [pos({ discountAmount: 88 })] });
    expect(t.vatLines).toEqual([{ rate: 8.1, base: 500, vat: 40.5 }]);
    expect(t).toMatchObject({ net: 500, vat: 40.5, gross: 540.5 });
  });
});
