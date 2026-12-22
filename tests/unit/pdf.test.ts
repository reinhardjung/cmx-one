import { describe, expect, it } from 'vitest';
import { buildPaymentPart, creditorReference, DEFAULT_RECEIPT_PRINT, isQrIban, isValidBic, isValidCreditorReference, isValidIban, isValidQrReference, mod10Recursive, qrReference, qrStandardOptions, receiptPrintFor, receiptTotals, renderReceiptPdf, resolveQrStandard, round5Rappen, servicePeriodLabel, swissNumber, textWidth, wrapText, type ReceiptPdfData, type ReceiptPdfRow } from '@cmx/contracts';

const ascii = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');

const item = (pos: number, label: string, extra: Partial<ReceiptPdfRow> = {}): ReceiptPdfRow => ({ kind: 'item', pos, sku: '', label, details: [], quantity: '12.00', unit: '', unitPrice: '49.00', discount: '', total: '588.00', ...extra });
const base: ReceiptPdfData = {
  title: 'Rechnung RE-261126-100000',
  profile: 'dl_left',
  letterhead: { lines: ['Eigener Betrieb GmbH', 'Werkstrasse 5', 'CH 8049 Zürich'], contact: [{ text: '+41 44 123 45 67', uri: 'tel:+41441234567' }, { text: 'info@example.invalid' }, { text: 'www.example.invalid', uri: 'https://example.invalid' }], logo: null },
  senderLine: 'Eigener Betrieb GmbH • Werkstrasse 5 • CH 8049 Zürich',
  recipientLines: ['Bergwerk Studio AG', 'Postgasse 7', 'CH 8049 Zürich'],
  meta: [{ label: 'Datum', value: '26.11.2026' }, { label: 'Fällig bis', value: '26.12.2026' }],
  subject: 'Hosting (Übersicht)',
  introText: 'Leistungen „November“ – inkl. Support €',
  currency: 'CHF',
  prices: true,
  rows: [item(1, 'Managed Hosting')],
  totals: { subtotal: '588.00', vat: ['zzgl. 8.1% MwSt. 47.65'], total: '635.65' },
  payments: null,
  bankLines: null,
  notes: { mwst: 'MWST-Nr: CHE-123.456.789 MWST', paymentTerms: 'Zahlbar innert 30 Tagen netto.', footer: '**Vielen Dank für den Auftrag**', terms: '' },
};
const pageCount = (pdf: string) => Number(/\/Count (\d+)/.exec(pdf)![1]);

/** G03: echtes PDF ohne Fremdbibliothek – Struktur muss für jeden PDF-Viewer gültig sein. */
describe('PDF-Erzeuger', () => {
  it('druckt formatierte Texte (Regel 102): fett, Listen, Links – ohne HTML im Dokument', () => {
    const rich = '<p>Bitte <strong>beachten</strong> und <em>pruefen</em></p><ul><li>Punkt eins</li><li>Punkt zwei</li></ul><p><a href="https://example.invalid/agb">Bedingungen</a></p>';
    const pdf = ascii(renderReceiptPdf({ ...base, introText: rich, rows: [item(1, 'Hosting', { details: [rich] })], notes: { ...base.notes, paymentTerms: rich } }));
    expect(pdf).not.toMatch(/<(strong|li|p|a)\b/);
    expect(pdf.match(/\(beachten\)/g)).toHaveLength(3);
    expect(pdf.match(/\(Punkt zwei\)/g)).toHaveLength(3);
    expect(pdf).toContain('/URI (https://example.invalid/agb)');
    // sehr langes Wort und schmale Spalte brechen um, ohne Text zu verlieren
    const long = ascii(renderReceiptPdf({ ...base, rows: [item(1, 'X', { details: [`<p><strong>${'W'.repeat(200)}</strong></p>`] })] }));
    expect((long.match(/\(W+\)/g) ?? []).join('').replace(/[()]/g, '')).toHaveLength(200);
  });
  it('erzeugt gültiges PDF mit korrekten xref-Offsets', () => {
    const pdf = ascii(renderReceiptPdf(base));
    expect(pdf.startsWith('%PDF-1.4\n')).toBe(true);
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    const startxref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(startxref, startxref + 4)).toBe('xref');
    const offsets = [...pdf.slice(startxref).matchAll(/(\d{10}) 00000 n /g)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(pdf.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    for (const m of pdf.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) {
      const start = m.index! + m[0].length;
      expect(pdf.slice(start + Number(m[1]), start + Number(m[1]) + 10)).toBe('\nendstream');
    }
  });
  it('kodiert Sonderzeichen (WinAnsi) und maskiert Klammern', () => {
    const pdf = ascii(renderReceiptPdf(base));
    expect(pdf).toContain('(CH 8049 Z\\374rich)');
    expect(pdf).toContain('(Hosting \\(\\334bersicht\\))');
    expect(pdf).toContain('\\204November\\223');
    expect(pdf).toContain('\\226');
    expect(pdf).toContain('\\200');
    expect(pdf).toContain('\\225'); // • in der Rücksendezeile
    expect(/[^\x00-\x7f]/.test(pdf)).toBe(false);
  });
  it('Textbreite und Umbruch', () => {
    expect(textWidth('0000', 10)).toBeCloseTo(22.24, 2);
    // Mittelpunkt im Positionstext der Verträge („Hosting · 1.4.2027–30.4.2027“): 278/1000 em statt Ersatzzeichen „?“
    expect(textWidth('·', 10)).toBeCloseTo(2.78, 2);
    expect(textWidth('Ä', 10, 'bold')).toBeCloseTo(textWidth('A', 10, 'bold'), 5);
    const lines = wrapText('Ein sehr langer Satz der umgebrochen werden muss', 60, 10);
    expect(lines.length).toBeGreaterThan(1);
    lines.forEach((l) => expect(textWidth(l, 10)).toBeLessThanOrEqual(60));
  });
});

/** G40: Regeln der Originalvorlage (vorlage_mit_QR.php). */
describe('Beleg-PDF wie Original', () => {
  it('Briefkopf, Rücksendezeile, Datumsblock, Titel; Links für Telefon und Website', () => {
    const pdf = ascii(renderReceiptPdf(base));
    expect(pdf).toContain('(Eigener Betrieb GmbH \\225 Werkstrasse 5 \\225 CH 8049 Z\\374rich)');
    expect(pdf).toContain('(Rechnung RE-261126-100000)');
    expect(pdf).toContain('(F\\344llig bis)');
    expect(pdf).toContain('/URI (tel:+41441234567)');
    expect(pdf).toContain('/URI (https://example.invalid)');
    expect(pdf).toContain('(Summe CHF)');
    expect(pdf).toContain('(Zwischensumme 588.00)');
    expect(pdf).toContain('(zzgl. 8.1% MwSt. 47.65)');
    expect(pdf).toContain('(Total 635.65)');
    expect(pdf).toContain('(MWST-Nr: CHE-123.456.789 MWST)');
    expect(pdf).toMatch(/\/F2 [\d.]+ Tf [^(]*\(Vielen Dank f\\374r den Auftrag\)/); // **fett**
    expect(pdf).not.toContain('Seite 1'); // Original ohne Seitenzahlen
  });
  it('Spalten nur bei Bedarf: Pos. ab zwei Positionen, SKU/Einheit/Rabatt nur mit Werten', () => {
    const one = ascii(renderReceiptPdf(base));
    for (const h of ['(Pos.)', '(SKU)', '(Einheit)', '(Rabatt)']) expect(one).not.toContain(h);
    const two = ascii(renderReceiptPdf({ ...base, rows: [item(1, 'A', { sku: 'ART-1', unit: 'Stk.', discount: '10.00' }), item(2, 'B')] }));
    for (const h of ['(Pos.)', '(SKU)', '(Einheit)', '(Rabatt)', '(ART-1)', '(Stk.)', '(10.00)']) expect(two).toContain(h);
  });
  it('Lieferschein ohne Preise, Summen und Zahlungsbedingungen', () => {
    const pdf = ascii(renderReceiptPdf({ ...base, title: 'Lieferschein LS-1', prices: false, notes: { ...base.notes, mwst: '' } }));
    for (const h of ['(Einzelpreis)', '(Summe CHF)', '(Total 635.65)', '(588.00)', 'Zahlbar innert']) expect(pdf).not.toContain(h);
    expect(pdf).toContain('(Menge)');
  });
  it('Teilzahlungen und offener Betrag; Eingangsbeleg mit Buchungshinweis', () => {
    const pdf = ascii(renderReceiptPdf({ ...base, bookingNote: true, payments: { rows: [{ date: '01.12.2026', amount: '100.00' }], sum: '100.00', open: '535.65' } }));
    expect(pdf).toContain('/F3'); // kursiv
    expect(pdf).toContain('(Bereits erhaltene Zahlungen)');
    expect(pdf).toContain('(- 100.00)');
    expect(pdf).toContain('(Offener Betrag: 535.65)');
    expect(pdf).toContain('(Buchungsbeleg \\(Org. im Anhang\\))');
  });
  it('Folgeseiten mit Belegtitel als Kopf und Tabellenkopf; über 5 Seiten Wechsel auf C4', () => {
    const rows = Array.from({ length: 30 }, (_, i) => item(i + 1, `Position ${i + 1}`, { details: ['Notiz'] }));
    const pdf = ascii(renderReceiptPdf({ ...base, rows }));
    const pages = pageCount(pdf);
    expect(pages).toBeGreaterThan(1);
    expect((pdf.match(/\(Rechnung RE-261126-100000\)/g) ?? []).length).toBe(pages + 1); // Titel S. 1, Kopf je Folgeseite, Dokumenttitel
    expect((pdf.match(/\(Artikel\)/g) ?? []).length).toBe(pages); // Tabellenkopf je Seite
    // DL-Fenster links: Empfänger bei x ≈ 22,5 pt + 22,77 mm
    const many = Array.from({ length: 200 }, (_, i) => item(i + 1, `Position ${i + 1}`));
    const big = ascii(renderReceiptPdf({ ...base, rows: many }));
    expect(pageCount(big)).toBeGreaterThan(5);
    const dlY = /([\d.]+) Td \(Bergwerk Studio AG\)/.exec(ascii(renderReceiptPdf(base)))![1];
    const c4Y = /([\d.]+) Td \(Bergwerk Studio AG\)/.exec(big)![1];
    expect(Number(dlY) - Number(c4Y)).toBeCloseTo((10 * 72) / 25.4, 0); // C4-Fenster 10 mm tiefer
  });
  it('Fenster rechts: Empfänger rechts, Datumsblock links', () => {
    const left = ascii(renderReceiptPdf(base));
    const right = ascii(renderReceiptPdf({ ...base, profile: 'dl_right' }));
    const x = (pdf: string, t: string) => Number(new RegExp(`([\\d.]+) [\\d.]+ Td \\(${t}\\)`).exec(pdf)![1]);
    expect(x(right, 'Bergwerk Studio AG') - x(left, 'Bergwerk Studio AG')).toBeCloseTo((85 * 72) / 25.4, 0);
    expect(x(right, 'Datum')).toBeLessThan(100);
    expect(x(left, 'Datum')).toBeGreaterThan(400);
  });
  it('Abschlussgruppe ab 6 Positionen: letzte Position, Summen und Fusstext auf derselben Seite', () => {
    // So viele Positionen, dass die letzte knapp noch auf Seite 1 passen würde, die Summen aber nicht
    for (let n = 6; n < 40; n++) {
      const rows = Array.from({ length: n }, (_, i) => item(i + 1, `Position ${i + 1}`));
      const pdf = ascii(renderReceiptPdf({ ...base, rows }));
      const pages = pdf.split('/Type /Page /Parent');
      const streams = [...pdf.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((m) => m[1]!);
      const withLast = streams.findIndex((st) => st.includes(`(Position ${n})`));
      const withTotal = streams.findIndex((st) => st.includes('(Total 635.65)'));
      const withFooter = streams.findIndex((st) => st.includes('Vielen Dank'));
      expect(withLast).toBe(withTotal);
      expect(withTotal).toBe(withFooter);
      void pages;
    }
  });
  it('JPEG-Logo wird eingebettet (ASCIIHex + DCT) und verlinkt', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const pdf = ascii(renderReceiptPdf({ ...base, letterhead: { ...base.letterhead, logo: { jpeg, width: 2, height: 1, widthMm: 56, heightMm: 28 }, logoUri: 'https://example.invalid' } }));
    expect(pdf).toContain('/Subtype /Image /Width 2 /Height 1');
    expect(pdf).toContain('/Filter [/ASCIIHexDecode /DCTDecode]');
    expect(pdf).toContain('ffd8ffd9>');
    expect(pdf).toMatch(/\/Im1 Do/);
  });
  it('Zahlteil: Swiss QR am Seitenende, EPC-Block mit Überschrift', () => {
    const creditor = { name: 'Eigener Betrieb GmbH', street: 'Werkstrasse', houseNumber: '5', postalCode: '8049', town: 'Zürich', country: 'CH' };
    const swiss = buildPaymentPart({ receiptNumber: 'RE-1', message: 'Rechnung RE-1', amount: 635.65, currency: 'CHF', iban: 'CH93 0076 2011 6238 5295 7', creditor, debtor: null });
    expect(ascii(renderReceiptPdf({ ...base, payment: swiss.part }))).toContain('(Zahlteil)');
    const epc = buildPaymentPart({ receiptNumber: 'RE-1', message: 'Rechnung RE-1', amount: 635.65, currency: 'EUR', iban: 'DE89 3704 0044 0532 0130 00', creditor, debtor: null });
    expect(ascii(renderReceiptPdf({ ...base, payment: epc.part }))).toContain('(SEPA-\\334berweisung \\(EUR\\))');
  });
});

describe('Belegregeln G40', () => {
  it('Zahlen mit Apostroph, CHF-Total steuerpflichtig auf 5 Rappen', () => {
    expect(swissNumber(1949.75)).toBe("1'949.75");
    expect(swissNumber(1234567)).toBe("1'234'567.00");
    expect(swissNumber(1.5)).toBe('1.50');
    expect(swissNumber(0.125)).toBe('0.125');
    expect(swissNumber(8.1, 0)).toBe('8.1');
    expect(swissNumber(-12)).toBe('-12.00');
    const pos = { id: 'p', kind: 'article' as const, title: '', articleId: null, variantId: null, serverId: null, quantity: 1, unitPrice: 10.01, discountPercent: null, vatPercent: 8.1, note: '' };
    expect(receiptTotals({ positions: [pos], partialPayments: [], currency: 'CHF' }).gross).toBe(10.8); // 10.82 → 10.80
    expect(receiptTotals({ positions: [pos], partialPayments: [], currency: 'EUR' }).gross).toBe(10.82);
    expect(receiptTotals({ positions: [{ ...pos, vatPercent: 0 }], partialPayments: [], currency: 'CHF' }).gross).toBe(10.01);
    expect(round5Rappen(10.825)).toBe(10.85);
  });
  it('Leistungsmonat und Fusstext-Rückfall', () => {
    expect(servicePeriodLabel('2026-11', '2026-11-27')).toBe('November');
    expect(servicePeriodLabel('2025-12', '2026-01-05')).toBe('Dezember 2025');
    expect(receiptPrintFor(undefined, 'order_confirmation').footer).toBe(DEFAULT_RECEIPT_PRINT.types.invoice.footer);
    expect(receiptPrintFor({ ...DEFAULT_RECEIPT_PRINT, types: { ...DEFAULT_RECEIPT_PRINT.types, quote: { profile: 'c5_right', footer: 'Danke' } } }, 'quote')).toMatchObject({ profile: 'c5_right', footer: 'Danke' });
  });
});

/** G03 Schritt 2: Zahlungs-QR – Prüfungen gegen die offiziellen Beispielwerte. */
describe('Zahlungs-QR', () => {
  const creditor = { name: 'Eigener Betrieb GmbH', street: 'Werkstrasse', houseNumber: '5', postalCode: '8049', town: 'Zürich', country: 'CH' };
  it('IBAN-Prüfung und QR-IBAN-Erkennung', () => {
    expect(isValidIban('CH44 3199 9123 0008 8901 2')).toBe(true);
    expect(isValidIban('CH93 0000 0000 0000 0000 0')).toBe(false);
    expect(isQrIban('CH44 3199 9123 0008 8901 2')).toBe(true);
    expect(isQrIban('CH93 0076 2011 6238 5295 7')).toBe(false);
  });
  it('QR-Referenz: Prüfziffer Modulo 10 rekursiv (SIX-Beispiel 21 00000 00003 13947 14300 09017)', () => {
    expect(mod10Recursive('21000000000313947143000901')).toBe(7);
    expect(qrReference('RE-261126-100000')).toMatch(/^\d{27}$/);
    expect(qrReference('RE-261126-100000').slice(0, 26)).toBe('00000000000000261126100000');
  });
  it('Creditor Reference nach ISO 11649 (Beispiel RF18 5390 0754 7034)', () => {
    expect(creditorReference('539007547034')).toBe('RF18539007547034');
    expect(creditorReference('RE-261126-100000')).toMatch(/^RF\d{2}RE261126100000$/);
  });
  const base = { receiptNumber: 'RE-261126-100000', message: 'Rechnung RE-261126-100000', amount: 1949.75, creditor, debtor: null };
  it('QR-IBAN → Swiss QR mit QRR; normale CH-IBAN CHF → Swiss QR mit SCOR; DE-IBAN EUR → EPC', () => {
    const qrr = buildPaymentPart({ ...base, currency: 'CHF', iban: 'CH44 3199 9123 0008 8901 2' });
    expect(qrr.error).toBeNull();
    expect(qrr.part?.kind).toBe('swiss');
    expect(qrr.part?.referenceType).toBe('QRR');
    const lines = qrr.part!.payload.split('\n');
    expect(lines.slice(0, 4)).toEqual(['SPC', '0200', '1', 'CH4431999123000889012']);
    expect(lines[18]).toBe('1949.75');
    expect(lines.at(-1)).toBe('EPD');
    expect(lines.length).toBe(31);
    expect(qrr.part!.amount).toBe('1 949.75');
    const scor = buildPaymentPart({ ...base, currency: 'CHF', iban: 'CH93 0076 2011 6238 5295 7' });
    expect(scor.part?.kind === 'swiss' && scor.part.referenceType === 'SCOR').toBe(true);
    const epc = buildPaymentPart({ ...base, currency: 'EUR', iban: 'DE89 3704 0044 0532 0130 00' });
    expect(epc.part?.kind).toBe('epc');
    expect(epc.part!.payload.startsWith('BCD\n002\n1\nSCT\n')).toBe(true);
    expect(buildPaymentPart({ ...base, currency: 'CHF', iban: 'CH93 0000 0000 0000 0000 0' }).error).toContain('ungültig');
  });
});

/** G03: Auswahl des QR-Standards nach IBAN-Land, Währung und SEPA-Fähigkeit – nicht nur nach Währung. */
describe('QR-Standard-Auswahl', () => {
  const creditor = { name: 'Eigener Betrieb GmbH', street: 'Werkstrasse', houseNumber: '5', postalCode: '8049', town: 'Zürich', country: 'CH' };
  const base = { receiptNumber: 'RE-261126-100000', message: 'Rechnung RE-261126-100000', amount: 100, creditor, debtor: null };
  const CH = 'CH93 0076 2011 6238 5295 7';
  const QR = 'CH44 3199 9123 0008 8901 2';
  const DE = 'DE89 3704 0044 0532 0130 00';
  const BIC = 'CMXTCHZZXXX';
  const US_LIKE = 'BR15 0000 0000 0000 1093 2840 814P2'; // gültige IBAN ausserhalb SEPA
  it('CH-/LI-IBAN in CHF: nur Swiss QR (plus „ohne QR“)', () => {
    const o = qrStandardOptions({ iban: CH, currency: 'CHF', sepaEnabled: true });
    expect(o.suggested).toBe('swiss');
    expect(o.allowed).toEqual(['swiss', 'none']);
    expect(o.blocked.epc).toContain('nur in EUR');
  });
  it('CH-IBAN in EUR, SEPA-fähig: Swiss QR und EPC wählbar; Vorschlag nach Zahlerland', () => {
    const o = qrStandardOptions({ iban: CH, currency: 'EUR', sepaEnabled: true, bic: BIC });
    expect(o.allowed).toEqual(['swiss', 'epc', 'none']);
    expect(o.suggested).toBe('swiss');
    expect(qrStandardOptions({ iban: CH, currency: 'EUR', sepaEnabled: true, bic: BIC, debtorCountry: 'DE' }).suggested).toBe('epc');
    const epc = buildPaymentPart({ ...base, currency: 'EUR', iban: CH, sepaEnabled: true, bic: BIC, standard: 'epc' });
    expect(epc.part?.kind).toBe('epc');
    expect(epc.part!.payload.split('\n')[4]).toBe(BIC);
    expect(buildPaymentPart({ ...base, currency: 'EUR', iban: CH, sepaEnabled: true, bic: BIC, standard: 'swiss' }).part?.kind).toBe('swiss');
  });
  it('EPC-QR ausserhalb des EWR (CH) verlangt eine gültige BIC; im EWR optional', () => {
    expect(qrStandardOptions({ iban: CH, currency: 'EUR', sepaEnabled: true }).blocked.epc).toContain('BIC');
    expect(qrStandardOptions({ iban: CH, currency: 'EUR', sepaEnabled: true, bic: 'XX' }).blocked.epc).toContain('ungültig');
    expect(buildPaymentPart({ ...base, currency: 'EUR', iban: CH, sepaEnabled: true, standard: 'epc' }).error).toContain('BIC');
    expect(qrStandardOptions({ iban: DE, currency: 'EUR', sepaEnabled: true }).allowed).toContain('epc');
    expect(isValidBic('UBSWCHZH80A')).toBe(true);
    expect(isValidBic('UBSWCHZH')).toBe(true);
    expect(isValidBic('UBSW1HZH')).toBe(false);
  });
  it('CH-IBAN in EUR ohne SEPA-Fähigkeit bzw. QR-IBAN: nur Swiss QR, EPC abgewiesen', () => {
    const o = qrStandardOptions({ iban: CH, currency: 'EUR', sepaEnabled: false });
    expect(o.allowed).toEqual(['swiss', 'none']);
    expect(o.blocked.epc).toContain('SEPA-fähig');
    expect(qrStandardOptions({ iban: QR, currency: 'EUR', sepaEnabled: true }).blocked.epc).toContain('QR-IBAN');
    const r = buildPaymentPart({ ...base, currency: 'EUR', iban: CH, sepaEnabled: false, standard: 'epc' });
    expect(r.part).toBeNull();
    expect(r.error).toContain('EPC-QR');
  });
  it('andere SEPA-IBAN in EUR: EPC; ohne SEPA-Fähigkeit oder in CHF: klassisch ohne QR', () => {
    expect(qrStandardOptions({ iban: DE, currency: 'EUR', sepaEnabled: true })).toMatchObject({ suggested: 'epc', allowed: ['epc', 'none'] });
    expect(qrStandardOptions({ iban: DE, currency: 'EUR', sepaEnabled: false })).toMatchObject({ suggested: 'none', allowed: ['none'] });
    const chf = qrStandardOptions({ iban: DE, currency: 'CHF', sepaEnabled: true });
    expect(chf.suggested).toBe('none');
    expect(chf.blocked.swiss).toContain('Schweiz oder Liechtenstein');
    const r = buildPaymentPart({ ...base, currency: 'CHF', iban: DE });
    expect(r).toMatchObject({ standard: 'none', part: null, error: null });
  });
  it('nicht unterstützte Kombinationen: klassische Bankverbindung ohne QR', () => {
    expect(isValidIban(US_LIKE)).toBe(true);
    expect(qrStandardOptions({ iban: US_LIKE, currency: 'EUR', sepaEnabled: true }).allowed).toEqual(['none']);
    expect(qrStandardOptions({ iban: CH, currency: 'USD', sepaEnabled: true }).allowed).toEqual(['none']);
    expect(buildPaymentPart({ ...base, currency: 'USD', iban: CH }).part).toBeNull();
  });
  it('manuelle Wahl wird vor der Erzeugung geprüft; „ohne QR“ ist immer möglich', () => {
    expect(resolveQrStandard('epc', qrStandardOptions({ iban: CH, currency: 'CHF', sepaEnabled: true })).error).toContain('nicht möglich');
    expect(buildPaymentPart({ ...base, currency: 'CHF', iban: CH, standard: 'none' })).toMatchObject({ standard: 'none', part: null, error: null });
    expect(buildPaymentPart({ ...base, currency: 'CHF', iban: CH, standard: 'auto' }).part?.kind).toBe('swiss');
  });
  it('Referenzen: QRR und RF werden geprüft (Prüfziffer, Belegnummer ohne Ziffern)', () => {
    expect(isValidQrReference('210000000003139471430009017')).toBe(true);
    expect(isValidQrReference('210000000003139471430009018')).toBe(false);
    expect(isValidQrReference('0'.repeat(27))).toBe(false);
    expect(isValidCreditorReference('RF18539007547034')).toBe(true);
    expect(isValidCreditorReference('RF19539007547034')).toBe(false);
    expect(buildPaymentPart({ ...base, currency: 'CHF', iban: QR, receiptNumber: 'ENTWURF' }).error).toContain('QR-Referenz');
  });
  it('Betrag und Pflichtangaben', () => {
    expect(buildPaymentPart({ ...base, currency: 'CHF', iban: CH, amount: 0 }).error).toContain('Kein offener Betrag');
    expect(buildPaymentPart({ ...base, currency: 'CHF', iban: CH, amount: 1e10 }).error).toContain('zu hoch');
    expect(buildPaymentPart({ ...base, currency: 'CHF', iban: CH, creditor: { ...creditor, country: 'Schweiz' } }).error).toContain('Ländercode');
  });
});
