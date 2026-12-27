import * as fx from '@cmx/fixtures';
import { positionIssues, receiptTotals, type ReceiptPosition } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { buildReceiptPdf } from '../../apps/web/src/modules/receipts/receiptPdf';

const pos = (p: Partial<ReceiptPosition>): ReceiptPosition => ({ id: 'p1', kind: 'article', title: '', articleId: null, variantId: null, serverId: null, quantity: 1, unitPrice: 100, discountPercent: null, vatPercent: 8.1, note: '', ...p });

/** Reiny 27.12.2026, Regel 137 */
describe('Belegpositionen: nur Ausgewähltes, Instanz wie Server', () => {
  it('meldet freie Artikel, Server und Instanzen am Feld; Texte und Leistungen bleiben frei', () => {
    const list = [pos({ title: 'Susi' }), pos({ kind: 'server' }), pos({ kind: 'instance' }), pos({ kind: 'text', title: 'frei' }), pos({ kind: 'section' }), pos({ timeEntryId: 't1', title: 'Analyse' }), pos({ articleId: 'a1' }), pos({ kind: 'server', serverId: 's1' }), pos({ kind: 'instance', instanceId: 'i1' })];
    expect(positionIssues(list).map((e) => e.field)).toEqual(['positions.0.variantId', 'positions.1.serverId', 'positions.2.instanceId']);
  });
  it('lässt schon gespeicherte freie Positionen gelten, aber keine geleerten', () => {
    const free = pos({ title: 'Alt' });
    expect(positionIssues([{ ...free, unitPrice: 5 }], [free])).toEqual([]);
    expect(positionIssues([free], [{ ...free, articleId: 'a1' }])).toHaveLength(1);
  });
  it('Instanz zählt in Summe und MWST und steht mit Name, Domain und Einheit auf dem PDF', () => {
    const receipt = { ...fx.receipts[0]!, partialPayments: [], positions: [pos({ kind: 'instance', instanceId: 'i1', quantity: 2, unitId: 'stk' })] };
    expect(receiptTotals(receipt)).toMatchObject({ net: 200, vat: 16.2 });
    const { data } = buildReceiptPdf(receipt, { contacts: fx.contacts, banks: [], servers: [], instances: [{ id: 'i1', name: 'Kundenportal', domain: 'portal.example.ch' }], articles: [], lookupLabel: (id) => (id === 'stk' ? 'Stück' : ''), date: (v) => v ?? '', print: undefined, logo: null });
    expect(data.rows[0]).toMatchObject({ pos: 1, label: 'Instanz Kundenportal', details: ['portal.example.ch'], unit: 'Stück', total: '200.00' });
    expect(data.totals).not.toBeNull();
  });
});
