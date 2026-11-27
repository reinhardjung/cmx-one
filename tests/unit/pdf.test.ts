import { describe, expect, it } from 'vitest';
import { renderReceiptPdf, textWidth, wrapText, type ReceiptPdfData } from '@cmx/contracts';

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
