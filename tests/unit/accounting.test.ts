import { abacusArchive, accountingItems, accountingPayments, bananaFile, EMPTY_ACCOUNTING, plainNumber, readZip, type AbacusSource, type AccountingSource, type Contact, type PaymentTransaction, type Receipt } from '@cmx/contracts';
import { contacts, receipts as seed } from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';

const firma = contacts.find((c) => c.kind === 'organization')!;
const position = (net: number, vat: number) => ({ ...seed[1]!.positions[0]!, id: `p${net}-${vat}`, kind: 'article' as const, quantity: 1, unitPrice: net, discountPercent: 0, discountAmount: null, vatPercent: vat });
const receipt = (id: string, over: Partial<Receipt> = {}): Receipt => ({ ...seed[1]!, id, number: `RE-260310-10000${id}`, area: 'sales', origin: 'created', type: 'invoice', status: 'sent', subject: 'Wartung', currency: 'CHF', receiptDate: '2026-03-10', dueDate: '2026-04-09', servicePeriod: '', serviceFrom: null, serviceTo: null, filingYear: null, contactId: firma.id, positions: [position(1000, 8.1)], manualAmount: null, vatIncluded: false, partialPayments: [], originalFileId: null, fileIds: [], sentFileIds: [], deletedAt: null, ...over });
const settings = { ...EMPTY_ACCOUNTING, program: 'banana' as const, receivables: '1100', payables: '2000', revenue: '3400', expense: '4400', vatCodes: [{ rate: 8.1, sales: 'V81', purchase: 'M81' }, { rate: 2.6, sales: 'V26', purchase: 'M26' }] };
const source = (receipts: Receipt[], over: Partial<AccountingSource> = {}): AccountingSource => ({ year: 2026, receipts, settings, currency: 'CHF', contactName: () => 'Muster AG', done: new Map(), scope: 'new', ...over });
const rows = (x: AccountingSource) => bananaFile(accountingItems(x).items, [], settings, () => '').trim().split('\r\n').slice(1).map((l) => l.split('\t').slice(0, 1).concat(l.split('\t').slice(4, 8)));
const texts = (x: AccountingSource) => accountingItems(x).notes.map((n) => n.text);

describe('Regel 135: Auswahl und Buchungen', () => {
  it('teilt nach MWST-Satz und trifft den gerundeten Rechnungsbetrag genau', () => {
    const { items } = accountingItems(source([receipt('1', { positions: [position(99.99, 8.1), position(10.01, 2.6)] })]));
    // 108.09 + 10.27 = 118.36, auf 5 Rappen 118.35
    expect(items[0]).toMatchObject({ gross: 118.35, lines: [{ rate: 8.1, gross: 108.08, code: 'V81' }, { rate: 2.6, gross: 10.27, code: 'V26' }] });
  });
  it('Verkauf, Einkauf und Gutschrift', () => {
    expect(rows(source([receipt('1'), receipt('2', { type: 'credit_note' }), receipt('3', { area: 'purchase', origin: 'received', status: 'accepted' })]))).toEqual([
      ['2026-03-10', '1100', '3400', '1081.00', 'V81'],
      ['2026-03-10', '3400', '1100', '1081.00', '-V81'],
      ['2026-03-10', '4400', '2000', '1081.00', 'M81'],
    ]);
  });
  it('bucht immer im Jahr der Ablage', () => {
    const jan = receipt('1', { receiptDate: '2027-01-08', filingYear: 2026 });
    expect(accountingItems(source([jan])).items[0]!.bookedOn).toBe('2026-12-31');
    expect(accountingItems(source([jan], { year: 2027 })).items).toEqual([]);
  });
  it('rät nie: Fremdwährung, fehlender Code, Entwurf und Änderungen werden genannt', () => {
    expect(texts(source([receipt('1', { currency: 'EUR' })]))).toEqual(['lautet auf EUR, bitte von Hand erfassen']);
    expect(texts(source([receipt('1', { positions: [position(100, 3.8)] })]))).toEqual(['für 3.8 % MWST ist kein Code hinterlegt']);
    expect(texts(source([receipt('1', { status: 'draft' })]))).toEqual(['noch Entwurf oder in Prüfung, darum nicht übergeben']);
    const flat = accountingItems(source([receipt('1', { positions: [], manualAmount: 54 })]));
    expect(flat.items[0]!.lines).toEqual([{ rate: null, gross: 54, code: '' }]);
    expect(flat.notes[0]!.text).toContain('ohne MWST');
    const done = (gross: number) => new Map([['1', { gross, bookedOn: '2026-03-10', at: '2026-03-11T00:00:00Z' }]]);
    expect(accountingItems(source([receipt('1')], { done: done(1081) }))).toEqual({ items: [], notes: [] });
    expect(texts(source([receipt('1')], { done: done(900) }))[0]).toContain('nach der Übergabe geändert');
    expect(texts(source([receipt('1', { status: 'cancelled' })], { done: done(1081) }))).toEqual(['nach der Übergabe storniert']);
  });
  it('Abacus und bexio brauchen einen Kontakt, Gutschriften nimmt bexio nicht an', () => {
    const at = (program: 'abacus' | 'bexio', o: Partial<Receipt>) => texts(source([receipt('1', o)], { settings: { ...settings, program } }));
    expect(at('abacus', { contactId: null })[0]).toContain('keinen Kunden');
    expect(at('bexio', { type: 'credit_note' })[0]).toContain('Gutschriften');
    expect(at('abacus', { type: 'credit_note', area: 'purchase' })[0]).toContain('Gutschrift eines Lieferanten');
  });
  it('Zahlungen nur für Bankkonten mit Konto, mit dem Vorzeichen der Zahlung', () => {
    const pay = (id: string, amount: number, bankAccountId: string) => ({ id, bankAccountId, bookingDate: '2026-04-01', amount, currency: 'CHF', counterparty: 'Muster AG', deletedAt: null, allocations: [{ id, receiptId: '1', amount }] }) as unknown as PaymentTransaction;
    const x = { ...source([receipt('1')], { settings: { ...settings, banks: [{ bankAccountId: 'k', account: '1020' }, { bankAccountId: 'ohne', account: '' }] } }), transactions: [pay('z1', 1081, 'k'), pay('z2', 5, 'ohne'), pay('z3', -81, 'k')], donePayments: new Set<string>() };
    const lines = bananaFile([], accountingPayments(x), settings, () => '').trim().split('\r\n').slice(1).map((l) => l.split('\t').slice(4, 7));
    expect(lines).toEqual([['1020', '1100', '1081.00'], ['1100', '1020', '81.00']]);
  });
});

describe('Regel 135: Abacus', () => {
  const abacus = (receipts: Receipt[], over: Partial<AbacusSource> = {}): AbacusSource => ({
    ...source(receipts, { settings: { ...settings, program: 'abacus', vatCodes: [{ rate: 8.1, sales: '311', purchase: '111' }] } }), transactions: [], donePayments: new Set(), contacts: new Map(contacts.map((c) => [c.id, c])), knownPartners: new Map(), knownNumbers: new Map(),
    readFile: async (id) => ({ name: `${id}.PDF`, data: new TextEncoder().encode(id) }), render: async () => ({ name: 'Rechnung.pdf', data: new Uint8Array([1]) }), ...over,
  });
  const parse = (data: Uint8Array) => {
    const doc = new DOMParser().parseFromString(new TextDecoder().decode(data), 'application/xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    return doc;
  };
  const values = (e: Element | null, ...tags: string[]) => tags.map((t) => [...(e?.children ?? [])].find((c) => c.tagName === t)?.textContent ?? null);

  it('eindeutige Nummern aus der Nummer von CMX One', () => {
    const taken = new Set<number>();
    const a = plainNumber('RE-260310-100001', '2026-01-01T00:00:00Z', taken);
    expect(a).toBe((Date.UTC(2026, 2, 10, 10, 0, 1) - Date.UTC(2000, 0, 1)) / 1000);
    expect(plainNumber('GS-260310-100001', '2026-01-01T00:00:00Z', taken)).toBe(a + 1);
    expect(plainNumber('1001', '2026-01-01T00:00:00Z', taken)).toBe((Date.UTC(2026, 0, 1) - Date.UTC(2000, 0, 1)) / 1000);
    expect(String(a)).toMatch(/^\d{9}$/);
  });
  it('Kunden, Rechnungen, PDFs und Lieferantenrechnungen in einzelnen Teilen', async () => {
    const kunde = { ...firma, companyName: 'Müller & Söhne <AG>' } as Contact;
    const x = await abacusArchive(abacus([receipt('1', { subject: 'Wartung & <Pflege>' }), receipt('2', { type: 'credit_note' }), receipt('3', { area: 'purchase', origin: 'received', status: 'accepted', originalFileId: 'beleg', intake: { externalNumber: 'L-77' } as never })], { contacts: new Map([[firma.id, kunde]]) }));
    expect(x.entries.map((e) => e.name)).toEqual(['Anleitung.txt', '1 Kunden.xml', '2 Kundenrechnungen.xml', '3 PDF zu Kundenrechnungen.zip', 'Neue Lieferanten.csv', '4 Lieferantenrechnungen.zip']);
    const get = (n: string) => x.entries.find((e) => e.name === n)!.data;
    const partner = String(x.partners.get(firma.id));
    const customers = parse(get('1 Kunden.xml'));
    expect([customers.querySelector('Application')!.textContent, customers.querySelector('Id')!.textContent, customers.querySelector('Version')!.textContent]).toEqual(['DEBI', 'Kunden', '2021.00']);
    expect(values(customers.querySelector('AddressData'), 'AddressNumber', 'Name')).toEqual([partner, 'Müller & Söhne <AG>']);
    const docs = [...parse(get('2 Kundenrechnungen.xml')).querySelectorAll("Transaction > Document[mode='SAVE']")];
    expect(docs.map((d) => values(d, 'DocumentCode', 'CustomerNumber', 'Reference', 'Amount', 'Text'))).toEqual([['F', partner, 'RE-260310-100001', '1081.00', 'Wartung & <Pflege>'], ['G', partner, 'RE-260310-100002', '-1081.00', 'Wartung']]);
    expect(values(docs[0]!.querySelector('LineItem'), 'Number', 'Amount', 'CreditAccount', 'TaxCode', 'TaxIncluded')).toEqual(['1', '1081.00', '3400', '311', '2']);
    expect(values(docs[0]!.querySelector('PaymentTerm'), 'Number', 'CopyFromTable', 'DeadlineAsDate')).toEqual(['0', 'false', '2026-04-09']);
    for (const [name, inner, tag, count] of [['3 PDF zu Kundenrechnungen.zip', 'PDF zu Kundenrechnungen.xml', 'Filename', 2], ['4 Lieferantenrechnungen.zip', 'Lieferantenrechnungen.xml', 'FileName', 1]] as const) {
      const zip = await readZip(get(name));
      const names = [...parse(zip.find((e) => e.name === inner)!.data).querySelectorAll(tag)].map((e) => e.textContent!);
      expect(names).toHaveLength(count);
      for (const n of names) expect(zip.some((e) => e.name === `bindata/${n}`)).toBe(true);
    }
    const bill = parse((await readZip(get('4 Lieferantenrechnungen.zip')))[0]!.data).querySelector('Document')!;
    expect(values(bill, 'DocumentCode', 'SupplierNumber', 'ReferenceNumber', 'Amount', 'CustomDocumentDeadLine')).toEqual(['F', partner, 'L-77', '1081.00', '30']);
    expect(values(bill.querySelector('LineItem'), 'Account', 'TaxCategory', 'TaxCode', 'TaxType')).toEqual(['4400', '2', '111', '2']);
  });
  it('bekannte Kunden bleiben unberührt, Nummern gleich', async () => {
    const x = await abacusArchive(abacus([receipt('1')], { knownPartners: new Map([[firma.id, 5]]), knownNumbers: new Map([['1', 9]]) }));
    expect(x.entries.map((e) => e.name)).not.toContain('1 Kunden.xml');
    expect([x.partners.get(firma.id), x.numbers.get('1')]).toEqual([5, 9]);
    expect(await abacusArchive(abacus([]))).toMatchObject({ entries: [], items: [] });
  });
});
