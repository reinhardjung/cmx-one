import { businessCharts, businessHints, changePercent, expectedFlows, invoicesByAge, largestOpen, newCustomers, openQuotes, perDay, ticketsPerDay } from '@cmx/contracts';
import { axisTicks, tileLook } from '@cmx/core';
import { describe, expect, it } from 'vitest';

const TODAY = '2026-11-26';
let n = 0;
const receipt = (net: number, o: Record<string, unknown> = {}) =>
  ({
    id: `r${++n}`, version: 1, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', createdBy: null, updatedBy: null, deletedAt: null, archived: false,
    number: `R-${n}`, subject: '', area: 'sales', type: 'invoice', status: 'sent', currency: 'CHF', contactId: 'k1', vatIncluded: false, manualAmount: null, partialPayments: [], assignedPayments: [], paymentStatus: 'open', receiptDate: '2026-11-02', dueDate: '2026-12-02', validUntil: null, paidOn: null,
    positions: [{ id: 'p', kind: 'article', title: 'x', articleId: null, variantId: null, serverId: null, quantity: 1, unitPrice: net, discountPercent: null, vatPercent: 10, note: '' }],
    ...o,
  }) as never;

describe('Business-Dashboard (Regel 112)', () => {
  it('Einnahmen, Ausgaben und Gewinn ohne MWST, nur eine Währung, Gutschriften negativ, Storno zählt nicht', () => {
    const c = businessCharts(
      [
        receipt(1000), receipt(200, { type: 'credit_note' }), receipt(300, { area: 'purchase' }), receipt(50, { area: 'purchase', type: 'receipt', receiptDate: '2026-10-05' }),
        receipt(9999, { currency: 'EUR' }), receipt(9999, { status: 'cancelled' }), receipt(9999, { type: 'quote' }), receipt(9999, { archived: true }),
        receipt(400, { receiptDate: '2025-11-10' }), receipt(70, { receiptDate: '2025-11-28' }), receipt(60, { receiptDate: '2025-12-31' }),
      ],
      TODAY,
      'CHF',
    );
    expect(c.month).toEqual({ income: 800, expenses: 300, profit: 500 });
    // Vorjahr nur bis zum gleichen Tag
    expect(c.monthBefore).toEqual({ income: 400, expenses: 0, profit: 400 });
    expect(c.current.income[10]).toBe(800);
    expect(c.current.expenses.slice(9, 11)).toEqual([50, 300]);
    expect(c.previous.income.slice(10)).toEqual([470, 60]);
    expect(c.trail.income).toEqual([60, ...Array<number>(10).fill(0), 800]);
    expect(changePercent(800, 400)).toBe(100);
    expect(changePercent(800, 0)).toBeNull();
  });

  it('offene Rechnungen nach Alter und grösste Posten je Kontakt', () => {
    const list = [receipt(100), receipt(200, { dueDate: '2026-11-25' }), receipt(300, { dueDate: '2026-10-20', contactId: 'k2' }), receipt(400, { dueDate: '2026-08-01' }), receipt(500, { paymentStatus: 'paid' })];
    expect(invoicesByAge(list, TODAY, 'CHF')).toEqual([110, 220, 330, 440]);
    expect(largestOpen(list, 'CHF')).toEqual([{ contactId: 'k1', amount: 770 }, { contactId: 'k2', amount: 330 }]);
  });

  it('Offerten: abgelaufene und angenommene sind nicht mehr offen, 7 Tage gelten als bald', () => {
    const q = (validUntil: string | null, status = 'sent') => receipt(100, { type: 'quote', validUntil, status });
    const r = openQuotes([q('2026-12-03'), q('2026-12-04'), q(null), q('2026-11-25'), q('2026-12-01', 'accepted')], TODAY);
    expect(r.open).toHaveLength(3);
    expect(r.soon.map((x) => x.validUntil)).toEqual(['2026-12-03']);
  });

  it('erwartete Ein- und Ausgänge: überfällig zuerst, danach je Monat, Verträge nach Zahlungsfrist', () => {
    const agreement = { id: 'a', archived: false, deletedAt: null, nextInvoiceDate: '2026-12-20', interval: 'month', periodAmount: 50, paymentDays: 10, endDate: '2027-01-31' } as never;
    const f = expectedFlows([receipt(100, { dueDate: '2026-11-01' }), receipt(200), receipt(300, { area: 'purchase', dueDate: '2027-01-15' })], [agreement], TODAY, 'CHF');
    expect(f.months).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(f.incoming).toEqual([110, 0, 270, 50, 0]);
    expect(f.outgoing).toEqual([0, 0, 0, 330, 0]);
  });

  it('Hinweise: überfällige zuerst, Offerten und Zahlungen behalten ihren Platz', () => {
    const late = Array.from({ length: 8 }, (_, i) => receipt(10, { dueDate: `2026-11-${String(10 + i)}` }));
    const h = businessHints([...late, receipt(1, { type: 'quote', validUntil: '2026-11-28' }), receipt(1, { paymentStatus: 'paid', paidOn: TODAY })], TODAY);
    expect(h.map((x) => x.kind)).toEqual(['overdue', 'overdue', 'overdue', 'overdue', 'quote', 'paid']);
    expect(h[0]).toMatchObject({ days: 16, state: 'crit' });
    expect(h[4]).toMatchObject({ days: 2, state: 'warn' });
  });

  it('neue Kunden je Monat, Tickets je Tag', () => {
    const c = (customerSince: string | null) => ({ customerSince, archived: false, deletedAt: null }) as never;
    expect(newCustomers([c('2026-11-01'), c('2026-11-26'), c('2026-10-03'), c('2026-12-01'), c(null)], TODAY)).toMatchObject({ month: 2, before: 1 });
    expect(perDay(['2026-11-26T09:00:00', '2026-11-25T09:00:00', '2026-11-25T12:00:00', '2026-11-01T09:00:00', null], TODAY, 3)).toEqual({ days: ['2026-11-24', '2026-11-25', '2026-11-26'], counts: [0, 2, 1] });
    const t = (status: string, closedAt: string | null) => ({ status, closedAt, createdAt: '2026-11-26T08:00:00', deletedAt: null }) as never;
    // wieder geöffnete Tickets zählen nicht als erledigt
    expect(ticketsPerDay([t('closed', '2026-11-26T10:00:00'), t('open', '2026-11-26T10:00:00')], TODAY, 1)).toMatchObject({ opened: [2], closed: [1] });
  });
});

describe('Kacheln und Diagramme', () => {
  it('Achse mit runden Schritten, immer mit null', () => {
    expect(axisTicks(0, 765)).toEqual([0, 200, 400, 600, 800]);
    expect(axisTicks(0, 2)).toEqual([0, 1, 2]);
    expect(axisTicks(-30, 90)).toEqual([-50, 0, 50, 100]);
    expect(axisTicks(0, 0)).toEqual([0, 1]);
  });
  it('gleiches Thema, gleiche Farbe; unbekannte Bezeichnung bleibt immer gleich', () => {
    expect(tileLook('Offene Tickets').color).toBe(tileLook('Tickets gesamt').color);
    expect(tileLook('Überfällige Aufgaben').color).not.toBe(tileLook('Umsatz').color);
    expect(tileLook('Xyz')).toEqual(tileLook('Xyz'));
  });
});
