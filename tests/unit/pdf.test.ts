import { describe, expect, it } from 'vitest';
import { buildPaymentPart, creditorReference, isQrIban, isValidIban, mod10Recursive, qrReference, renderReceiptPdf, textWidth, wrapText, type ReceiptPdfData } from '@cmx/contracts';

const ascii = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');

const base: ReceiptPdfData = {
  typeLabel: 'Rechnung',
  number: 'RE-261126-100000',
  receiptDate: '26.11.2026',
  dueDate: '26.12.2026',
  issuer: { name: 'Eigener Betrieb GmbH', lines: ['Werkstrasse 5', 'CH 8049 Zürich'], vatNumber: 'CHE-123.456.789 MWST' },
  recipientLines: ['Bergwerk Studio AG', 'Postgasse 7', 'CH 8049 Zürich'],
  subject: 'Hosting (Übersicht)',
  introText: 'Leistungen „November“ – inkl. Support €',
  rows: [{ kind: 'item', pos: 1, label: 'Managed Hosting', sub: [], quantity: '12', unitPrice: '49.00', total: '588.00' }],
  net: '588.00',
  vatLines: [{ label: 'MWST 8.1 % auf 588.00', amount: '47.65' }],
  totalLabel: 'Total CHF',
  total: '635.65',
  paymentTerms: 'Zahlbar innert 30 Tagen netto.',
  bankLine: null,
};

/** G03: echtes PDF ohne Fremdbibliothek – Struktur muss für jeden PDF-Viewer gültig sein. */
describe('PDF-Erzeuger', () => {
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
    expect(/[^\x00-\x7f]/.test(pdf)).toBe(false);
  });
  it('bricht viele Positionen auf mehrere Seiten um und nummeriert sie', () => {
    const rows = Array.from({ length: 80 }, (_, i) => ({ kind: 'item' as const, pos: i + 1, label: `Position ${i + 1} mit etwas längerer Bezeichnung`, sub: ['Notiz'], quantity: '1', unitPrice: '10.00', total: '10.00' }));
    const pdf = ascii(renderReceiptPdf({ ...base, rows }));
    const pages = Number(/\/Count (\d+)/.exec(pdf)![1]);
    expect(pages).toBeGreaterThan(1);
    expect(pdf).toContain(`(Seite ${pages} von ${pages})`);
    expect((pdf.match(/\(Bezeichnung\)/g) ?? []).length).toBe(pages); // Tabellenkopf je Seite
  });
  it('Textbreite und Umbruch', () => {
    expect(textWidth('0000', 10)).toBeCloseTo(22.24, 2);
    expect(textWidth('Ä', 10, 'bold')).toBeCloseTo(textWidth('A', 10, 'bold'), 5);
    const lines = wrapText('Ein sehr langer Satz der umgebrochen werden muss', 60, 10);
    expect(lines.length).toBeGreaterThan(1);
    lines.forEach((l) => expect(textWidth(l, 10)).toBeLessThanOrEqual(60));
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
  it('QR-IBAN → Swiss QR mit QRR; normale IBAN CHF → Swiss QR mit SCOR; EUR → EPC', () => {
    const base = { receiptNumber: 'RE-261126-100000', message: 'Rechnung RE-261126-100000', amount: 1949.75, creditor, debtor: null };
    const qrr = buildPaymentPart({ ...base, currency: 'CHF', iban: 'CH44 3199 9123 0008 8901 2' });
    expect('part' in qrr && qrr.part.kind === 'swiss' && qrr.part.referenceType === 'QRR').toBe(true);
    if ('part' in qrr) {
      const lines = qrr.part.payload.split('\n');
      expect(lines.slice(0, 4)).toEqual(['SPC', '0200', '1', 'CH4431999123000889012']);
      expect(lines[18]).toBe('1949.75');
      expect(lines.at(-1)).toBe('EPD');
      expect(lines.length).toBe(31);
      expect(qrr.part.amount).toBe('1 949.75');
    }
    const scor = buildPaymentPart({ ...base, currency: 'CHF', iban: 'CH93 0076 2011 6238 5295 7' });
    expect('part' in scor && scor.part.kind === 'swiss' && scor.part.referenceType === 'SCOR').toBe(true);
    const epc = buildPaymentPart({ ...base, currency: 'EUR', iban: 'DE89 3704 0044 0532 0130 00' });
    expect('part' in epc && epc.part.kind === 'epc' && epc.part.payload.startsWith('BCD\n002\n1\nSCT\n')).toBe(true);
    expect(buildPaymentPart({ ...base, currency: 'CHF', iban: 'CH93 0000 0000 0000 0000 0' })).toMatchObject({ error: expect.stringContaining('ungültig') });
  });
});
