import * as fx from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { RECEIPT_TYPE_LABEL, renderReceiptPdf, type ReceiptType } from '@cmx/contracts';
import { buildReceiptPdf } from '../../apps/web/src/modules/receipts/receiptPdf';

const inv = fx.receipts.find((r) => r.type === 'invoice' && r.area !== 'purchase' && r.number)!;
const ctx = { contacts: fx.contacts, banks: fx.bankAccounts, servers: fx.servers, instances: fx.instances, articles: fx.articles, lookupLabel: () => '', date: (v: string | null | undefined) => v ?? '', print: undefined, logo: null };
const printed = (subject: string, extra: Partial<typeof inv> = {}) => buildReceiptPdf({ ...inv, number: 'RE-261227-080000', subject, ...extra }, ctx).data;

/** Reiny 27.12.2026: Betreff nur drucken, wenn er nicht bloss die Belegnummer wiederholt (steht schon im Titel). */
describe('Betreff auf dem Beleg', () => {
  it.each(Object.keys(RECEIPT_TYPE_LABEL) as ReceiptType[])('entfällt bei jeder Belegart, wenn er der Belegnummer entspricht (%s)', (type) => {
    expect(printed('RE-261227-080000', { type }).subject).toBe('');
    expect(printed(`${RECEIPT_TYPE_LABEL[type]} RE-261227-080000`, { type }).subject).toBe('');
  });
  it('Leerzeichen und Gross-/Kleinschreibung zählen nicht', () => {
    expect(printed('  re-261227-080000 ').subject).toBe('');
    expect(printed('rechnung  RE-261227-080000').subject).toBe('');
  });
  it('ein eigener Betreff bleibt unverändert, auch mit Nummer darin', () => {
    for (const s of ['Hosting 2027', 'Hosting RE-261227-080000', 'RE-261227-080000-2', 'OF-261227-080000', 'Rechnung']) expect(printed(s).subject).toBe(s);
  });
  it('Mahnung: ohne Betreffzeile, wenn der Betreff nur die Nummer ist', () => {
    const dun = (subject: string) => buildReceiptPdf({ ...inv, number: 'RE-261227-080000', subject }, { ...ctx, dunning: { date: '2026-12-27', days: 10 } }).data.subject;
    expect(dun('RE-261227-080000')).toBe('');
    expect(dun('Hosting 2027')).toBe('Mahnung: Hosting 2027');
  });
  it('hinterlässt keine leere Zeile: gleiche Datei wie ganz ohne Betreff', () => {
    const now = Array.from(renderReceiptPdf(printed('RE-261227-080000')), (c) => String.fromCharCode(c)).join('');
    const none = Array.from(renderReceiptPdf({ ...printed('Hosting 2027'), subject: '' }), (c) => String.fromCharCode(c)).join('');
    const strip = (s: string) => s.replace(/\/CreationDate \([^)]*\)/g, '');
    expect(strip(now)).toBe(strip(none));
  });
});
