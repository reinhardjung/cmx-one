import * as fx from '@cmx/fixtures';
import { receiptTotals } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { markPaidInput, receiptOverview } from '../../apps/web/src/modules/receipts/ReceiptDashboard';

const base = fx.receipts.find((r) => r.type === 'invoice' && r.positions.some((p) => (p.unitPrice ?? 0) > 0))!;
const rec = (over: Partial<typeof base>) => ({ ...base, partialPayments: [], ...over });

describe('Beleg-Dashboard (Altversion)', () => {
  it('zuletzt bearbeitet: sechs Belege ohne Archiv, neueste zuerst', () => {
    const list = Array.from({ length: 8 }, (_, i) => rec({ id: `r${i}`, updatedAt: `2026-11-0${i + 1}T10:00:00.000Z`, archived: i === 7 }));
    expect(receiptOverview(list).recent.map((r) => r.id)).toEqual(['r6', 'r5', 'r4', 'r3', 'r2', 'r1']);
  });
  it('offene Rechnungen: nur Rechnungen mit Restbetrag, ohne Storno/Bezahlt, älteste Fälligkeit zuerst', () => {
    const ov = receiptOverview([
      rec({ id: 'a', paymentStatus: 'open', dueDate: '2026-12-10' }),
      rec({ id: 'b', paymentStatus: 'overdue', dueDate: '2026-11-01' }),
      rec({ id: 'c', paymentStatus: 'paid' }),
      rec({ id: 'd', paymentStatus: 'open', status: 'cancelled' }),
      rec({ id: 'e', paymentStatus: 'open', type: 'quote' }),
      rec({ id: 'f', paymentStatus: 'partial', dueDate: null }),
    ]);
    expect(ov.unpaid.map((r) => r.id)).toEqual(['b', 'a', 'f']);
  });
  it('als bezahlt erfassen bucht genau den Restbetrag von heute', () => {
    const r = rec({ partialPayments: [{ id: 'p', date: '2026-11-01', amount: 10, note: '' }] });
    const { open, data } = markPaidInput(r);
    expect(open).toBe(receiptTotals(r).open);
    expect(receiptTotals({ ...r, ...data }).open).toBe(0);
    expect(data.paymentStatus).toBe('paid');
    expect(data).not.toHaveProperty('version');
  });
});
