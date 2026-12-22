import { budgetDueIn, budgetIssues, budgetMonth, budgetState, emptyBudgetItem, type BudgetItem } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

const TODAY = '2026-12-10';
let n = 0;
const item = (o: Partial<BudgetItem>): BudgetItem => ({ id: `b${++n}`, version: 1, createdAt: `2026-01-01T00:00:${String(n).padStart(2, '0')}Z`, updatedAt: '', createdBy: null, updatedBy: null, deletedAt: null, archived: false, ...emptyBudgetItem('2026-01-01'), title: `Posten ${n}`, amount: 100, ...o }) as BudgetItem;
const receipt = (net: number, o: Record<string, unknown> = {}) =>
  ({
    id: `r${++n}`, deletedAt: null, archived: false, area: 'purchase', type: 'invoice', status: 'sent', currency: 'CHF', contactId: 'k1', vatIncluded: false, manualAmount: null, partialPayments: [], assignedPayments: [], paymentStatus: 'open', receiptDate: '2026-12-02', dueDate: null, paidOn: null,
    positions: [{ id: 'p', kind: 'article', title: 'x', articleId: null, variantId: null, serverId: null, quantity: 1, unitPrice: net, discountPercent: null, vatPercent: 10, note: '' }],
    ...o,
  }) as never;
const run = (items: BudgetItem[], receipts: never[] = [], agreements: never[] = [], today = TODAY) => budgetMonth(items, receipts, agreements, today, 'CHF');

describe('Budget (Regel 114)', () => {
  it('Fälligkeit je Monat, Quartal und Jahr, Monatsende und Ende', () => {
    const due = (interval: BudgetItem['interval'], startDate: string, month: string, endDate: string | null = null) => budgetDueIn({ interval, startDate, endDate }, month);
    expect(due('month', '2026-01-31', '2026-02')).toBe('2026-02-28');
    expect(due('month', '2026-03-01', '2026-02')).toBeNull();
    expect(due('quarter', '2025-11-15', '2026-02')).toBe('2026-02-15');
    expect(due('quarter', '2025-11-15', '2026-03')).toBeNull();
    expect(due('year', '2025-12-05', '2026-12')).toBe('2026-12-05');
    expect(due('month', '2026-01-15', '2026-12', '2026-12-10')).toBeNull();
  });

  it('Status: im Plan, knapp darüber bis 10 %, über Budget, noch offen', () => {
    expect([budgetState(100, 100), budgetState(100, 40), budgetState(100, 110), budgetState(100, 111), budgetState(100, 0), budgetState(0, 50), budgetState(100, 100.4)]).toEqual(['plan', 'plan', 'near', 'over', 'open', 'over', 'plan']);
  });

  it('Ist aus Belegen der Kontakte, ohne Beleg am Fälligkeitstag, Rest beim Auffangposten', () => {
    const b = run(
      [item({ title: 'Miete', source: 'none', amount: 2400 }), item({ title: 'Löhne', source: 'none', amount: 5000, startDate: '2026-01-25' }), item({ title: 'Telefon', contactIds: ['k1'], amount: 290 }), item({ title: 'Einkauf', source: 'rest', amount: 1000 })],
      [receipt(312), receipt(700, { contactId: 'k2' }), receipt(50, { contactId: null }), receipt(9999, { currency: 'EUR' }), receipt(9999, { status: 'cancelled' }), receipt(9999, { receiptDate: '2026-11-30' })],
    );
    expect(b.rows.map((r) => [r.item.title, r.plan, r.actual, r.forecast, r.state])).toEqual([
      ['Miete', 2400, 2400, 2400, 'plan'],
      ['Löhne', 5000, 0, 5000, 'open'],
      ['Telefon', 290, 312, 312, 'near'],
      ['Einkauf', 1000, 750, 1000, 'plan'],
    ]);
    expect(b.expense).toEqual({ plan: 8690, actual: 3462, forecast: 8712 });
    expect(b.unplanned).toBe(0);
    expect(b.profit).toEqual({ plan: -8690, actual: -3462, forecast: -8712 });
  });

  it('Belege ohne Posten zählen im Total, die Summe geht immer auf', () => {
    const b = run([item({ contactIds: ['k1'] })], [receipt(80), receipt(40, { contactId: 'k9' })]);
    expect(b.expense).toEqual({ plan: 100, actual: 120, forecast: 140 });
    expect(b.unplanned).toBe(40);
  });

  it('nicht fällige Posten fehlen, ausser es gibt eine Buchung', () => {
    const quarter = item({ interval: 'quarter', startDate: '2026-01-05', contactIds: ['k1'] });
    expect(run([quarter]).rows).toEqual([]);
    expect(run([quarter], [receipt(30)]).rows[0]).toMatchObject({ plan: 0, actual: 30, forecast: 30, state: 'over' });
    expect(run([{ ...quarter, archived: true }], [receipt(30)]).unplanned).toBe(30);
  });

  it('Forecast der Einnahmen: Verträge und künftige Belege, nie doppelt zum Plan', () => {
    const sale = (net: number, o = {}) => receipt(net, { area: 'sales', ...o });
    // Rechnung für Januar entsteht am 20. Dezember, die für Februar erst im Januar
    const contract = { id: 'a', archived: false, deletedAt: null, nextInvoiceDate: '2027-01-01', interval: 'month', periodAmount: 500, endDate: null, contactId: 'k5' } as never;
    const plan = item({ kind: 'income', source: 'rest', amount: 1000 });
    expect(run([plan], [sale(400)], [contract]).income).toEqual({ plan: 1000, actual: 400, forecast: 1000 });
    expect(run([plan], [sale(800), sale(100, { receiptDate: '2026-12-28' })], [contract]).income).toEqual({ plan: 1000, actual: 800, forecast: 1400 });
    // ohne passenden Posten kommt der Vertrag dazu
    expect(run([item({ kind: 'income', contactIds: ['k1'], amount: 1000 })], [sale(400)], [contract]).income).toEqual({ plan: 1000, actual: 400, forecast: 1500 });
  });

  it('Pflichtfelder, und jeder Beleg zählt nur bei einem Posten', () => {
    const fields = (b: Partial<BudgetItem>, others: BudgetItem[] = []) => budgetIssues(item(b), others).map((e) => e.field);
    expect(fields({ title: ' ', amount: 0, startDate: '' })).toEqual(['title', 'amount', 'startDate', 'contactIds']);
    expect(fields({ source: 'none', endDate: '2025-12-31' })).toEqual(['endDate']);
    const phone = item({ contactIds: ['k1'], endDate: '2026-06-30' });
    expect(fields({ contactIds: ['k2', 'k1'] }, [phone])).toEqual(['contactIds']);
    expect(fields({ contactIds: ['k1'], startDate: '2026-07-01' }, [phone])).toEqual([]);
    expect(fields({ contactIds: ['k1'], kind: 'income' }, [phone])).toEqual([]);
    expect(fields({ source: 'rest' }, [item({ source: 'rest' })])).toEqual(['source']);
  });
});
