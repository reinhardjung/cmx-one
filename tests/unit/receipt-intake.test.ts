import { filingYear, isUnconfirmedIntake, matchBills, parseSwicoBillInfo, parseSwissQr, readAmount, readDate, readReceipt, receiptFolderPath, receiptTotals, senderDomain, validIban, type OpenBill, type Receipt } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

const spc = (over: Record<number, string> = {}) => {
  const l = ['SPC', '0200', '1', 'CH4431999123000889012', 'S', 'Muster Hosting AG', 'Bahnhofstrasse', '7', '8001', 'Zürich', 'CH', '', '', '', '', '', '', '', '108.10', 'CHF', 'S', 'Meine Firma GmbH', 'Weg', '1', '6300', 'Zug', 'CH', 'QRR', '210000000003139471430009017', '', 'EPD', '//S1/10/R-4711/11/261224/30/106017086/31/261201261231/32/8.1/40/0:30'];
  for (const [i, v] of Object.entries(over)) l[Number(i)] = v;
  return l.join('\r\n');
};

const INVOICE = `
Muster Hosting AG                                         Meine Firma GmbH
Bahnhofstrasse 7                                          Weg 1
8001 Zürich                                               6300 Zug

Rechnung

Rechnungsnummer:      R-4711
Rechnungsdatum:       24.12.2026
Leistungszeitraum:    01.12.2026 – 31.12.2026
Zahlbar innert 30 Tagen netto

Pos   Bezeichnung                Menge    Preis      Betrag
1     Hosting Dezember               1   100.00      100.00

Zwischensumme                                 CHF    100.00
MWST 8.1 %                                    CHF      8.10
Gesamtbetrag                                  CHF    108.10

CHE-106.017.086 MWST
Empfangsschein                 Zahlteil                     Konto / Zahlbar an
CH44 3199 9123 0008 8901 2
Annahmestelle       Quittung
`;

describe('Schweizer QR-Rechnung', () => {
  it('liest Empfänger, IBAN, Betrag und Referenz', () => {
    expect(parseSwissQr(spc())).toMatchObject({ iban: 'CH4431999123000889012', creditor: 'Muster Hosting AG', creditorAddress: ['Bahnhofstrasse 7', '8001 Zürich'], amount: 108.1, currency: 'CHF', reference: '210000000003139471430009017' });
    expect(parseSwissQr(spc({ 18: '', 27: 'NON', 28: '' }))).toMatchObject({ amount: null, reference: '' });
    expect(parseSwissQr(spc({ 3: 'CH4431999123000889013' }))).toBeNull();
    expect(parseSwissQr('https://example.ch')).toBeNull();
  });
  it('liest Rechnungsinformationen nach Swico', () => {
    expect(parseSwicoBillInfo('//S1/10/A\\/7/11/261224/30/106017086/31/261201261231/32/8.1/40/2:10;0:30')).toEqual({ number: 'A/7', date: '2026-12-24', uid: 'CHE-106.017.086', serviceFrom: '2026-12-01', serviceTo: '2026-12-31', vatRates: [8.1], termDays: 30 });
    expect(parseSwicoBillInfo('Freitext')).toEqual({});
  });
  it('prüft die IBAN', () => {
    expect(validIban('CH44 3199 9123 0008 8901 2')).toBe(true);
    expect(validIban('CH45 3199 9123 0008 8901 2')).toBe(false);
  });
});

describe('Beleg aus dem Text lesen', () => {
  it('Rechnung mit allen Angaben', () => {
    expect(readReceipt({ text: INVOICE })).toMatchObject({ type: 'invoice', number: 'R-4711', date: '2026-12-24', dueDate: '2027-01-23', gross: 108.1, currency: 'CHF', vatPercent: 8.1, serviceFrom: '2026-12-01', serviceTo: '2026-12-31', uids: ['CHE-106.017.086'], ibans: ['CH4431999123000889012'], sure: true });
  });
  it('QR-Code geht vor und macht eine Rechnung ohne Titel eindeutig', () => {
    const r = readReceipt({ text: 'Muster Hosting AG\n24.12.2026', qr: parseSwissQr(spc()) });
    expect(r).toMatchObject({ type: 'invoice', number: 'R-4711', date: '2026-12-24', gross: 108.1, supplier: 'Muster Hosting AG', reference: '210000000003139471430009017', sure: true });
  });
  it.each([
    ['Lieferschein Nr. 88123\nDatum: 03.12.2026\nPos Artikel Menge', 'delivery_note', '88123'],
    ['Offerte OF-2026-17\nDatum 1.12.2026\nTotal CHF 500.00', 'quote', 'OF-2026-17'],
    ['Auftragsbestätigung\nAuftragsbestätigung Nr. AB-9\nDatum 01.12.2026\nTotal CHF 20.00', 'order_confirmation', 'AB-9'],
    ['Gutschrift\nGutschrift-Nr.: GS-5\nDatum: 01.12.2026\nTotal CHF 20.00', 'credit_note', 'GS-5'],
    ['Receipt\nReceipt number 2031-5521\nDate paid December 3, 2026\nAmount paid $12.00', 'receipt', '2031-5521'],
    ['Facture\nFacture n° F-88\nDate de facture : 3 décembre 2026\nTotal TTC   1’250.00 CHF', 'invoice', 'F-88'],
  ])('erkennt den Typ: %s', (text, type, number) => {
    expect(readReceipt({ text })).toMatchObject({ type, number, sure: true });
  });
  it('englische Rechnung in Dollar', () => {
    const r = readReceipt({ text: 'Invoice\nInvoice number   A1B2C3-0004\nDate of issue    December 24, 2026\nDate due         January 8, 2027\n\nSubtotal    $20.00\nTotal    $20.00\nAmount due    $20.00 USD' });
    expect(r).toMatchObject({ type: 'invoice', number: 'A1B2C3-0004', date: '2026-12-24', dueDate: '2027-01-08', gross: 20, currency: 'USD', sure: true });
  });
  it('Werte unter der Bezeichnung (Tabellenkopf)', () => {
    const r = readReceipt({ text: 'RECHNUNG\n\nRechnungsnummer    Rechnungsdatum    Kundennummer\n2026-1881          24.12.2026        55120\n\nTotal EUR 1.234,50' });
    expect(r).toMatchObject({ number: '2026-1881', date: '2026-12-24', gross: 1234.5, currency: 'EUR', sure: true });
  });
  it('Lieferschein-Nummer auf einer Rechnung macht sie nicht zum Lieferschein', () => {
    expect(readReceipt({ text: `${INVOICE}\nLieferschein Nr. 5` }).type).toBe('invoice');
  });
  it('Mahnung ist keine neue Rechnung', () => {
    expect(readReceipt({ text: '2. Mahnung\nRechnung Nr. R-4711\nTotal CHF 108.10' })).toMatchObject({ type: null, reminder: true, sure: false });
  });
  it('Unklares bleibt unsicher', () => {
    expect(readReceipt({ text: 'Allgemeine Geschäftsbedingungen\nDer Kunde zahlt jede Rechnung innert 30 Tagen.' })).toMatchObject({ type: null, sure: false });
    expect(readReceipt({ text: 'Rechnung\nTotal CHF 20.00' })).toMatchObject({ type: 'invoice', sure: false });
    expect(readReceipt({ text: '' }).type).toBeNull();
  });
  it('Datum und Betrag in vielen Schreibweisen', () => {
    for (const s of ['24.12.2026', '24. Dezember 2026', '2026-12-24', '24/12/2026', '12/24/2026', '24 décembre 2026', '24 dicembre 2026', 'Dec 24, 2026', '24.12.26']) expect(readDate(s), s).toBe('2026-12-24');
    expect(readDate('31.02.2026')).toBeNull();
    for (const s of ["1'234.50", '1’234.50', '1.234,50', '1,234.50', '1 234.50', '1234.50']) expect(readAmount(s), s).toBe(1234.5);
    expect(readAmount('20.-')).toBe(20);
  });
  it('Absender-Domain nur, wenn sie etwas aussagt', () => {
    expect(senderDomain('rechnung@muster.ch')).toBe('muster.ch');
    expect(senderDomain('peter@gmail.com')).toBeNull();
  });
});

const receipt = (o: Partial<Receipt>) => ({ area: 'purchase', type: 'invoice', origin: 'received', status: 'accepted', receiptDate: '2027-01-05', servicePeriod: '', serviceFrom: null, serviceTo: null, positions: [], partialPayments: [], manualAmount: 100, currency: 'CHF', ...o }) as Receipt;

describe('Ablage nach Jahr', () => {
  it('Rechnungsdatum, früherer Leistungszeitraum, von Hand', () => {
    expect(filingYear(receipt({}))).toBe(2027);
    expect(filingYear(receipt({ serviceFrom: '2026-12-01', serviceTo: '2026-12-31' }))).toBe(2026);
    expect(filingYear(receipt({ servicePeriod: '2026-12' }))).toBe(2026);
    // über den Jahreswechsel oder in der Zukunft: Rechnungsdatum
    expect(filingYear(receipt({ serviceFrom: '2026-12-15', serviceTo: '2027-01-14' }))).toBe(2027);
    expect(filingYear(receipt({ receiptDate: '2026-12-20', serviceFrom: '2027-01-01', serviceTo: '2027-12-31' }))).toBe(2026);
    expect(filingYear(receipt({ serviceTo: '2026-12-31', filingYear: 2027 }))).toBe(2027);
  });
  it('Ordner', () => {
    expect(receiptFolderPath(receipt({}))).toEqual(['2027', 'Lieferanten', 'Rechnungen']);
    expect(receiptFolderPath(receipt({ area: 'sales', origin: 'created', type: 'quote' }))).toEqual(['2027', 'Kunden', 'Offerten']);
  });
  it('Entwurf aus dem Postfach ist unbestätigt', () => {
    const intake = { receivedAt: '', sender: '', supplier: '', externalNumber: '', iban: '', reference: '', hints: [] };
    expect(isUnconfirmedIntake(receipt({ status: 'draft', intake }))).toBe(true);
    expect(isUnconfirmedIntake(receipt({ status: 'draft' }))).toBe(false);
    expect(isUnconfirmedIntake(receipt({ intake }))).toBe(false);
  });
});

describe('Zahlungen an Lieferanten', () => {
  const bill = (o: Partial<OpenBill> = {}): OpenBill => ({ id: 'a', number: 'RE-1', externalNumber: 'R-4711', currency: 'CHF', open: 108.1, receiptDate: '2026-12-24', iban: 'CH4431999123000889012', reference: '210000000003139471430009017', supplier: 'Muster Hosting AG', ...o });
  const tx = (o = {}) => ({ bookingDate: '2027-01-10', amount: -108.1, currency: 'CHF', counterparty: 'Muster Hosting AG', counterpartyIban: 'CH4431999123000889012', reference: '21 00000 00003 13947 14300 09017', purpose: '', ...o });
  const sure = (t: ReturnType<typeof tx>, b: OpenBill[]) => matchBills(t, b).filter((m) => m.sure).map((m) => m.bill.id);
  it('Referenz und Betrag sind eindeutig, auch neben gleichen Beträgen', () => {
    expect(sure(tx(), [bill(), bill({ id: 'b', reference: '000000000000000000000000017', externalNumber: 'R-4712' })])).toEqual(['a']);
  });
  it('anderer Betrag oder andere IBAN ist nur ein Vorschlag', () => {
    expect(matchBills(tx({ amount: -100 }), [bill()])).toMatchObject([{ reason: 'reference', sure: false }]);
    expect(matchBills(tx({ counterpartyIban: 'CH9300762011623852957' }), [bill()])).toMatchObject([{ sure: false }]);
  });
  it('gleiche IBAN und Betrag: nur bei genau einer Rechnung', () => {
    const t = tx({ reference: 'Hosting' });
    expect(sure(t, [bill()])).toEqual(['a']);
    expect(sure(t, [bill(), bill({ id: 'b', externalNumber: '' })])).toEqual([]);
    expect(matchBills(t, [bill({ receiptDate: '2027-01-11' })])).toEqual([]);
  });
  it('nur gleicher Betrag wird nie von selbst zugeordnet; Gutschriften gar nicht', () => {
    expect(matchBills(tx({ counterpartyIban: '', reference: '' }), [bill({ iban: '', reference: '' })])).toMatchObject([{ reason: 'amount', sure: false }]);
    expect(matchBills(tx({ amount: 108.1 }), [bill()])).toEqual([]);
    expect(matchBills(tx({ currency: 'EUR' }), [bill()])).toEqual([]);
  });
  it('eine Belastung begleicht die Lieferantenrechnung, eine Rückzahlung öffnet sie wieder', () => {
    const paid = [{ transactionId: 't', date: '2027-01-10', amount: -100, counterparty: '' }];
    expect(receiptTotals(receipt({ assignedPayments: paid })).open).toBe(0);
    expect(receiptTotals(receipt({ area: 'sales', assignedPayments: paid })).open).toBe(200);
    expect(receiptTotals(receipt({ area: 'sales', type: 'credit_note', assignedPayments: paid })).open).toBe(0);
  });
});
