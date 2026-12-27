import * as fx from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { buildReceiptPdf, canDun } from '../../apps/web/src/modules/receipts/receiptPdf';

const inv = fx.receipts.find((r) => r.type === 'invoice' && r.area !== 'purchase' && r.number)!;
const ctx = { contacts: fx.contacts, banks: fx.bankAccounts, servers: fx.servers, instances: [], articles: fx.articles, lookupLabel: () => '', date: (v: string | null | undefined) => v ?? '', print: undefined, logo: null };

describe('Mahnung als PDF (Altversion)', () => {
  it('nur bei eigener, nummerierter, überfälliger Rechnung mit offenem Betrag', () => {
    expect(canDun({ ...inv, dueDate: '2026-11-01' }, '2026-11-30')).toBe(true);
    expect(canDun({ ...inv, dueDate: '2026-12-31' }, '2026-11-30')).toBe(false);
    expect(canDun({ ...inv, dueDate: '2026-11-01', paymentStatus: 'paid' }, '2026-11-30')).toBe(false);
    expect(canDun({ ...inv, dueDate: '2026-11-01', area: 'purchase' }, '2026-11-30')).toBe(false);
    expect(canDun({ ...inv, dueDate: '2026-11-01', type: 'quote' }, '2026-11-30')).toBe(false);
  });
  it('Titel, Betreff, Mahntext mit offenem Betrag und Daten', () => {
    const { data, fileName } = buildReceiptPdf({ ...inv, dueDate: '2026-11-01' }, { ...ctx, dunning: { date: '2026-11-30', days: 10 } });
    expect(data.title).toBe(`Mahnung zu Rechnung ${inv.number}`);
    expect(data.subject).toBe(`Mahnung: ${inv.subject}`);
    expect(data.introText).toContain(`Unsere Rechnung ${inv.number} vom ${inv.receiptDate}`);
    expect(data.introText).toContain('innerhalb von 10 Tagen');
    expect(data.meta.map((m) => m.label)).toEqual(['Datum', 'Rechnung vom', 'Fällig seit']);
    expect(fileName).toBe(`Mahnung-${inv.number}.pdf`);
  });
});
