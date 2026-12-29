import { bankText, buildPain001, checkPaymentOrder, compactIban, cleanPaymentDetails, debtorIssue, executionDateIssue, paymentIssues, paymentKind, paymentWarnings, similarBills, suggestPayment, withPaymentDetails, type BankAccount, type PaymentCandidate, type PaymentDetails } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

const OWN = 'CH93 0076 2011 6238 5295 7';
const QR = 'CH44 3199 9123 0008 8901 2';
const QRR = '21 00000 00003 13947 14300 09017';
const base: PaymentDetails = { name: 'Muster & Söhne AG', street: 'Beispielweg', houseNumber: '5', postalCode: '8000', town: 'Zürich', country: 'CH', iban: 'CH56 0483 5012 3456 7800 9', reference: '', message: 'Rechnung 4711' };
const d = (o: Partial<PaymentDetails> = {}) => ({ ...base, ...o });
const ctx = { executionDate: '2027-01-05', debtorIban: OWN };
const issues = (o: Partial<PaymentDetails>, currency = 'CHF', executionDate = ctx.executionDate) => paymentIssues({ currency, amount: 10, details: d(o) }, { ...ctx, executionDate }).map((i) => i.field);

describe('pain.001 (Regel 155)', () => {
  it('schreibt die Datei nach den Swiss Payment Standards, je Währung und Zahlungsart ein Block', () => {
    const xml = buildPain001({
      messageId: 'CMX-20261228-0A1B2C3D4E', createdAt: '2026-12-28T09:30:15.123Z', softwareVersion: '1.0.79', debtor: { name: 'Beispiel GmbH', iban: OWN }, executionDate: '2027-01-05',
      payments: [
        { amount: 0.1, currency: 'CHF', details: d({ iban: QR, reference: QRR }) },
        { amount: 1234.5, currency: 'CHF', details: d() },
        { amount: 0.2, currency: 'CHF', details: d({ reference: 'RF18 5390 0754 7034' }) },
        { amount: 99, currency: 'EUR', details: d({ iban: 'DE89 3704 0044 0532 0130 00', country: 'de', town: 'Köln' }) },
      ],
    });
    expect(xml).toMatchSnapshot();
  });
  it('erlaubt nur Zahlungen, die sicher über die Datei gehen', () => {
    expect([paymentKind('CHF', base.iban), paymentKind('EUR', QR), paymentKind('EUR', base.iban), paymentKind('CHF', 'DE89370400440532013000'), paymentKind('USD', base.iban)]).toEqual(['D', 'D', 'S', null, null]);
    expect(issues({})).toEqual([]);
    expect(issues({}, 'USD')).toEqual(['currency']);
    expect(issues({ iban: '' })).toEqual(['iban']);
    expect(issues({ iban: 'CH56 0483 5012 3456 7800 8' })).toEqual(['iban']);
    expect(issues({ iban: OWN })).toEqual(['iban']);
    expect(issues({ iban: 'DE89370400440532013000' })).toEqual(['iban']);
    // QR-IBAN und QR-Referenz gehören zusammen
    expect(issues({ iban: QR })).toEqual(['reference']);
    expect(issues({ iban: QR, reference: 'RF18539007547034' })).toEqual(['reference']);
    expect(issues({ reference: QRR })).toEqual(['reference']);
    expect(issues({ iban: QR, reference: QRR })).toEqual([]);
    expect(issues({ iban: QR, reference: QRR.replace(/7$/, '8') })).toEqual(['reference']);
    expect(issues({ reference: 'RF19539007547034' })).toEqual(['reference']);
    // euroSIC endet im November 2027
    expect(issues({ iban: QR, reference: QRR }, 'EUR')).toEqual([]);
    expect(issues({ iban: QR, reference: QRR }, 'EUR', '2027-11-02')).toEqual(['iban']);
    expect(issues({ name: ' ', town: '', country: 'Schweiz' })).toEqual(['name', 'town', 'country']);
  });
  it('bringt Texte auf den Zeichensatz der Banken und schützt das XML', () => {
    expect(bankText('  „Žluťoučký“ – 😀 Zürich\n’s  日本 ', 140)).toBe('"Žluťoučký" - Zürich \'s');
    expect(bankText('x'.repeat(200), 70)).toHaveLength(70);
    const xml = buildPain001({ messageId: 'A1', createdAt: '2026-12-28T00:00:00.000Z', softwareVersion: '1', debtor: { name: 'A', iban: OWN }, executionDate: '2027-01-05', payments: [{ amount: 1, currency: 'CHF', details: d({ name: '</Nm><IBAN>x' }) }] });
    expect(xml).toContain('<Nm>&lt;/Nm&gt;&lt;IBAN&gt;x</Nm>');
  });
  it('Summen stimmen auf den Rappen; ungeprüfte Zahlungen brechen ab', () => {
    const make = (payments: { amount: number; currency: string; details: PaymentDetails }[]) => buildPain001({ messageId: 'A1', createdAt: '2026-12-28T00:00:00.000Z', softwareVersion: '1', debtor: { name: 'A', iban: OWN }, executionDate: '2027-01-05', payments });
    expect(make(Array.from({ length: 30 }, () => ({ amount: 0.1, currency: 'CHF', details: d() })))).toContain('<CtrlSum>3.00</CtrlSum>');
    expect(make([{ amount: 1.15, currency: 'CHF', details: d() }])).toContain('<InstdAmt Ccy="CHF">1.15</InstdAmt>');
    expect(() => make([])).toThrow();
    expect(() => make([{ amount: 1, currency: 'CHF', details: d({ iban: '' }) }])).toThrow();
  });
  it('Konto und Datum', () => {
    expect(debtorIssue({ iban: OWN, active: true })).toBeNull();
    for (const a of [{ iban: QR, active: true }, { iban: OWN, active: false }, { iban: 'DE89370400440532013000', active: true }]) expect(debtorIssue(a)).toBeTruthy();
    expect(executionDateIssue('2026-12-28', '2026-12-28')).toBeNull();
    for (const x of ['2026-12-27', '2028-01-05', '2027-02-30', '']) expect(executionDateIssue(x, '2026-12-28'), x).toBeTruthy();
  });
  it('Vorschlag: Beleg vor letzter Zahlung vor Kontakt; eine alte Referenz wird nie übernommen', () => {
    const bill = { number: 'LR-1', externalNumber: '4711', iban: '', reference: '', supplier: '' };
    const contact = { name: 'Muster AG', address: { street: 'Weg', houseNumber: '1', postalCode: '3000', city: 'Bern', countryCode: 'CH' } as never };
    expect(suggestPayment(bill, null, contact)).toMatchObject({ name: 'Muster AG', town: 'Bern', iban: '', message: 'Rechnung 4711' });
    expect(suggestPayment(bill, d({ iban: compactIban(QR), reference: compactIban(QRR) }), contact)).toMatchObject({ name: base.name, town: 'Zürich', iban: compactIban(QR), reference: '' });
    // andere IBAN auf der Rechnung: Adresse nicht vom alten Konto
    expect(suggestPayment({ ...bill, iban: compactIban(base.iban) }, d({ iban: compactIban(QR), town: 'Alt' }), contact)).toMatchObject({ iban: compactIban(base.iban), town: 'Bern' });
  });
  it('warnt bei neuer IBAN und bei doppelter Rechnung', () => {
    const iban = compactIban(base.iban);
    expect(paymentWarnings({ knownIbans: [], similar: [] }, iban)).toEqual([]);
    expect(paymentWarnings({ knownIbans: [iban], similar: [] }, base.iban)).toEqual([]);
    expect(paymentWarnings({ knownIbans: [compactIban(QR)], similar: ['LR-9'] }, iban)).toHaveLength(2);
    const b = { receiptId: 'a', contactId: 'k', number: 'LR-1', externalNumber: 'R-47 11', iban: '', reference: '' };
    expect(similarBills(b, [b, { ...b, receiptId: 'b', number: 'LR-2', externalNumber: 'r4711' }, { ...b, receiptId: 'c', number: 'LR-3', contactId: 'x' }, { ...b, receiptId: 'd', number: 'LR-4', externalNumber: '4712' }])).toEqual(['LR-2']);
  });
  it('letzte Prüfung: Betrag, Sperre, Doppelwahl und Bestätigung', () => {
    const acc = { id: 'k', iban: OWN, active: true, deletedAt: null } as unknown as BankAccount;
    const c: PaymentCandidate = { receiptId: 'a', number: 'LR-1', externalNumber: '', subject: '', dueDate: null, amount: 10, currency: 'CHF', paymentMethod: '', details: d(), knownIbans: [compactIban(QR)], similar: [], inFile: null };
    const item = { receiptId: 'a', amount: 10, details: d(), confirmed: true };
    const run = (items: (typeof item)[], open = [c]) => {
      try {
        return checkPaymentOrder({ bankAccountId: 'k', executionDate: '2026-12-28', items }, acc, open, '2026-12-28');
      } catch (e) {
        return (e as { code: string }).code;
      }
    };
    expect(run([item])).toMatchObject([{ amount: 10, overruled: true, details: cleanPaymentDetails(d()) }]);
    expect(run([])).toBe('validation');
    expect(run([item, item])).toBe('validation');
    expect(run([{ ...item, confirmed: false }])).toBe('validation');
    expect(run([{ ...item, amount: 9.5 }])).toBe('conflict');
    expect(run([{ ...item, receiptId: 'weg' }])).toBe('conflict');
    expect(run([item], [{ ...c, inFile: { orderId: 'o', fileName: 'x.xml', createdAt: '' } }])).toBe('duplicate');
  });
  it('Bankabgleich nimmt die Angaben aus der Zahlungsdatei', () => {
    const bill = { id: 'a', iban: 'ALT', reference: 'ALT' } as never;
    expect(withPaymentDetails([bill], new Map([['a', { iban: 'NEU', reference: '', message: 'Rechnung 1' }]]))[0]).toMatchObject({ iban: 'NEU', reference: 'Rechnung 1' });
    expect(withPaymentDetails([bill], new Map())[0]).toBe(bill);
  });
});
