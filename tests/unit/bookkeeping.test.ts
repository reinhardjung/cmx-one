import { exemptPayments, lacksProof, paymentProof, readZip, writeZip, yearArchive, yearFilePath, yearReceipts, type BudgetBankTransaction, type BudgetItem, type PaymentProofContext, type PaymentTransaction, type Receipt } from '@cmx/contracts';
import { receipts as seed } from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';

const receipt = (id: string, over: Partial<Receipt> = {}): Receipt => ({ ...seed[1]!, id, number: `B-${id}`, area: 'purchase', origin: 'received', type: 'invoice', status: 'accepted', receiptDate: '2026-12-10', servicePeriod: '', serviceFrom: null, serviceTo: null, contactId: null, positions: [], manualAmount: 100, vatIncluded: true, originalFileId: `f-${id}`, fileIds: [], ...over });
const payment = (id: string, amount: number, over: Partial<PaymentTransaction> = {}) =>
  ({ id, bankAccountId: 'k', bookingDate: '2026-12-20', amount, currency: 'CHF', counterparty: 'Muster AG', counterpartyIban: '', reference: '', purpose: '', allocations: [], receiptId: null, reversalOfId: null, deletedAt: null, ...over }) as unknown as PaymentTransaction;
const to = (receiptId: string, amount: number) => ({ allocations: [{ id: receiptId, receiptId, amount }] });
const context = (receipts: Receipt[], over: Partial<PaymentProofContext> = {}): PaymentProofContext => ({ receipts: new Map(receipts.map((r) => [r.id, r])), ownIbans: new Set(['CH9300762011623852957']), exempt: new Set(), ...over });

describe('Regel 133: Zahlungen ohne Beleg', () => {
  it('fehlend, teilweise, ohne PDF und vollständig', () => {
    const c = context([receipt('a'), receipt('b', { originalFileId: null }), receipt('s', { area: 'sales', origin: 'created', originalFileId: null })]);
    expect(paymentProof(payment('1', -100), c)).toBe('missing');
    expect(paymentProof(payment('2', -100, to('a', -60)), c)).toBe('partial');
    expect(paymentProof(payment('3', -100, to('b', -100)), c)).toBe('pdf');
    expect(paymentProof(payment('4', -100, to('a', -100)), c)).toBe('ok');
    // eigene Rechnungen kann CMX One jederzeit als PDF erzeugen
    expect(paymentProof(payment('5', 100, to('s', 100)), c)).toBe('ok');
    // Beleg inzwischen gelöscht
    expect(paymentProof(payment('6', -100, to('weg', -100)), c)).toBe('missing');
  });
  it('Umbuchungen, Rückbuchungen und Budgetposten ohne Beleg brauchen keinen', () => {
    const c = context([], { exempt: new Set(['2']) });
    expect(paymentProof(payment('1', -100, { counterpartyIban: 'CH93 0076 2011 6238 5295 7' }), c)).toBe('none');
    expect(paymentProof(payment('2', -100), c)).toBe('none');
    expect(paymentProof(payment('3', -100, { reversalOfId: 'x' }), c)).toBe('none');
    expect(lacksProof(payment('2', -100), c)).toBe(false);
    const tx = (id: string, booking: unknown) => ({ id, booking, amount: -100, bookingDate: '2026-12-20', allocations: [], reversalOfId: null }) as unknown as BudgetBankTransaction;
    const items = [{ id: 'lohn', source: 'none' }, { id: 'hosting', source: 'contacts' }] as BudgetItem[];
    const share = (budgetItemId: string) => ({ state: 'assigned', origin: 'manual', sourceTransactionId: null, shares: [{ budgetItemId, amount: -100 }] });
    expect([...exemptPayments([tx('t', { state: 'transfer', shares: [] }), tx('l', share('lohn')), tx('h', share('hosting')), tx('n', null)], items)]).toEqual(['t', 'l']);
  });
});

describe('Regel 133: Download pro Jahr', () => {
  it('nimmt Belege des Jahres und in diesem Jahr bezahlte, aber keine Entwürfe', () => {
    const list = [receipt('a'), receipt('vor', { receiptDate: '2025-12-31' }), receipt('bez', { receiptDate: '2025-11-30' }), receipt('jan', { receiptDate: '2027-01-08', serviceTo: '2026-12-31' }), receipt('e', { status: 'draft' }), receipt('weg', { deletedAt: '2026-12-11' })];
    expect(yearReceipts(list, [payment('1', -100, to('bez', -100))], 2026).map((r) => r.id)).toEqual(['a', 'bez', 'jan']);
  });
  it('Dateinamen sind eindeutig und ohne Pfadzeichen', () => {
    const used = new Set<string>();
    const r = receipt('a');
    expect(yearFilePath(r, '../x/Rechnung.pdf', used)).toBe('2026/Lieferanten/Rechnungen/B-a -x-Rechnung.pdf');
    expect(yearFilePath(r, 'Rechnung.pdf', used)).toBe('2026/Lieferanten/Rechnungen/B-a Rechnung.pdf');
    expect(yearFilePath(r, 'rechnung.pdf', used)).toBe('2026/Lieferanten/Rechnungen/B-a rechnung (2).pdf');
  });
  it('Übersichten nennen zu jeder Zahlung Beleg und Datei; Formeln bleiben Text', async () => {
    const own = receipt('s', { area: 'sales', origin: 'created', originalFileId: null });
    const gone = receipt('g', { originalFileId: 'weg' });
    const list = [receipt('a', { subject: '=HYPERLINK("x")' }), own, gone];
    const { entries, receipts } = await yearArchive({
      year: 2026,
      receipts: list,
      transactions: [payment('1', -100, to('a', -100)), payment('2', -50, { counterparty: '+41 Unbekannt' }), payment('3', -5, { bookingDate: '2027-01-02' })],
      accounts: [{ id: 'k', label: 'Geschäftskonto' }],
      contactName: () => '',
      proof: context(list),
      readFile: async (id) => (id === 'f-a' ? { name: 'Rechnung.pdf', data: new Uint8Array([1, 2]) } : null),
      render: async (r) => ({ name: `${r.number}.pdf`, data: new Uint8Array([3]) }),
    });
    expect(receipts).toBe(3);
    const zip = await readZip(await writeZip(entries));
    expect(zip.map((e) => e.name)).toEqual(['Zahlungen 2026.csv', 'Belege 2026.csv', '2026/Lieferanten/Rechnungen/B-a Rechnung.pdf', '2026/Kunden/Rechnungen/B-s.pdf']);
    const [pay, rec] = zip.map((e) => new TextDecoder().decode(e.data));
    const rows = pay!.trim().split('\r\n');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toBe('20.12.2026;Geschäftskonto;Muster AG;;-100.00;CHF;B-a;;;-100.00;Beleg vorhanden;2026/Lieferanten/Rechnungen/B-a Rechnung.pdf');
    expect(rows[2]).toContain("'+41 Unbekannt");
    expect(rows[2]).toContain('Beleg fehlt');
    expect(rec).toContain("'=HYPERLINK");
    expect(rec).toMatch(/B-g;.*Datei nicht gefunden/);
    expect(rec).toMatch(/B-s;.*PDF beim Download erzeugt/);
  });
});
