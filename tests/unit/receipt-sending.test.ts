import { describe, expect, it } from 'vitest';
import {
  billingChannels, DEFAULT_RECEIPT_MAIL, defaultSendTime, fillReceiptMail, freeInvoiceStatus, isFreeInvoice, receiptEmails, receiptMail, receiptMailTemplate, renderReceiptPdf, sanitizeMailHtml, sendAt, tomorrowSendTime,
  type CommunicationChannel, type Receipt, type ReceiptMailData, type ReceiptPdfData,
} from '@cmx/contracts';

const TZ = 'Europe/Zurich';
const at = (s: string) => new Date(s);

describe('Versandzeit (Regel 151)', () => {
  it('vor 9:00 heute 9:00, ab 9:00 jetzt; Morgen = nächster Tag 9:00', () => {
    const night = at('2026-12-28T02:12:00Z'); // 03:12 in Zürich
    expect(defaultSendTime(TZ, night)).toEqual({ date: '2026-12-28', time: '09:00' });
    expect(sendAt(defaultSendTime(TZ, night), TZ, night)?.toISOString()).toBe('2026-12-28T08:00:00.000Z');
    const day = at('2026-12-28T08:00:30Z');
    expect(defaultSendTime(TZ, day)).toEqual({ date: '2026-12-28', time: '09:00' });
    expect(sendAt(defaultSendTime(TZ, day), TZ, day)).toBeNull();
    const eve = at('2026-12-31T20:00:00Z');
    expect(defaultSendTime(TZ, eve)).toEqual({ date: '2026-12-31', time: '21:00' });
    expect(tomorrowSendTime(TZ, eve)).toEqual({ date: '2027-01-01', time: '09:00' });
  });
});

describe('Empfänger', () => {
  const ch = (value: string, label: string, isDefault = false): CommunicationChannel => ({ id: value, type: 'email', value, label, isDefault });
  it('Art «Rechnung» vor dem Standard, sonst wie bisher', () => {
    const c = { channels: [ch('info@a.ch', 'Geschäftlich', true)], persons: [] as never[] };
    expect(receiptEmails(c)).toEqual(['info@a.ch']);
    c.channels.push(ch('buch@a.ch', 'rechnung'), ch('info@a.ch', 'Privat'));
    expect(receiptEmails(c)).toEqual(['buch@a.ch', 'info@a.ch']);
    expect(billingChannels(c)).toHaveLength(3);
    expect(receiptEmails(null)).toEqual([]);
  });
});

describe('Vorlage', () => {
  it('Platzhalter; Betreff ohne doppelte Nummer; leere Vorlage = Standard', () => {
    const t = DEFAULT_RECEIPT_MAIL.types.invoice;
    expect(fillReceiptMail(t, { type: 'invoice', number: 'RE-1', subject: 'RE-1' }).subject).toBe('Rechnung RE-1');
    expect(fillReceiptMail(t, { type: 'invoice', number: 'RE-1', subject: 'Webseite' }).subject).toBe('Rechnung RE-1 Webseite');
    expect(fillReceiptMail({ subject: 'x', body: '<p><strong>{Betreff}</strong></p>' }, { type: 'quote', number: '1', subject: 'A < B' }).body).toBe('<p><strong>A &lt; B</strong></p>');
    expect(receiptMailTemplate({ types: { ...DEFAULT_RECEIPT_MAIL.types, invoice: { subject: ' ', body: '' } } }, 'invoice')).toEqual(t);
  });
});

describe('HTML der E-Mail', () => {
  it('Signatur: nur harmlose Auszeichnung bleibt', () => {
    const s = sanitizeMailHtml('<style>a{}</style><table width="300" onload="x"><tr><td style="color:#111;background:url(http://x);position:fixed;padding:4px"><a href="java&#115;cript:alert(1)">A</a><a href="https://a.ch/?a=1&amp;b=2">B</a><img src="https://a.ch/l.png" width="80" onerror="x"><img src="http://a.ch/t.gif"></td></tr><iframe src="x">y</iframe>');
    expect(s).toBe('<table width="300"><tr><td style="color:#111;padding:4px"><a>A</a><a href="https://a.ch/?a=1&amp;b=2">B</a><img src="https://a.ch/l.png" width="80"></td></tr></table>');
    expect(sanitizeMailHtml(s)).toBe(s);
    expect(sanitizeMailHtml('Gruss\nReto <3')).toContain('Gruss');
  });
  it('Knopf nur mit Zahlungslink, kein Hintergrund am body, Text maskiert', () => {
    const d: ReceiptMailData = { type: 'invoice', title: 'Rechnung <1>', subject: '', rows: [{ label: 'Betrag', value: 'CHF 10.00', strong: true }], payUrl: null, viewUrl: null };
    const a = receiptMail('Hallo\nhttps://a.ch/x', d, '');
    expect(a.html).toContain('Rechnung &lt;1&gt;');
    expect(a.html).toContain('<a href="https://a.ch/x"');
    expect(a.html).not.toMatch(/Online bezahlen|online ansehen/);
    expect(a.html).toContain('<body style="margin:0;padding:0">');
    expect(a.text).toBe('Hallo\nhttps://a.ch/x\n\nRechnung <1>\nBetrag: CHF 10.00');
    expect(receiptMail('x', { ...d, type: 'quote', viewUrl: 'https://c.ch/beleg/1' }, '').text).toContain('Offerte online ansehen: https://c.ch/beleg/1');
    expect(receiptMail('x', { ...d, payUrl: 'https://p.ch/?a=1&b=2' }, '').html).toContain('href="https://p.ch/?a=1&amp;b=2"');
  });
});

describe('Rechnung über 0', () => {
  const r = (unitPrice: number | null, p: Partial<Receipt> = {}) => ({ type: 'invoice', area: 'sales', currency: 'CHF', vatIncluded: false, manualAmount: null, positions: [{ kind: 'article', quantity: 1, unitPrice, vatPercent: 8.1 }], partialPayments: [], paymentStatus: 'open', paidOn: null, receiptDate: '2026-12-28', ...p }) as unknown as Receipt;
  it('nur mit eingetragenem Preis 0', () => {
    expect([isFreeInvoice(r(0)), isFreeInvoice(r(null)), isFreeInvoice(r(5)), isFreeInvoice(r(0, { type: 'quote' })), isFreeInvoice(r(0, { positions: [] }))]).toEqual([true, false, false, false, false]);
    expect(freeInvoiceStatus(r(0), null)).toEqual({ paymentStatus: 'paid', paidOn: '2026-12-28' });
    expect(freeInvoiceStatus(r(5, { paymentStatus: 'paid' }), r(0))).toEqual({ paymentStatus: 'open', paidOn: null });
    expect(freeInvoiceStatus(r(5, { paymentStatus: 'paid' }), r(5))).toBeNull();
  });
});

describe('PDF', () => {
  it('Adresse in der Positionsnotiz ist anklickbar, auch als reiner Text', () => {
    const data: ReceiptPdfData = {
      title: 'Rechnung RE-1', profile: 'dl_left', letterhead: { lines: ['Firma'], contact: [], logo: null }, senderLine: '', recipientLines: ['Kunde'], meta: [], subject: '', introText: '', currency: 'CHF', prices: true,
      rows: [{ kind: 'item', pos: 1, sku: '', label: 'NetScan', details: ['Ergebnis (bis 11.01.2027): https://one.example.test/ergebnis/0f8c3a52-1111-4222-8333-444455556666'], quantity: '1.00', unit: '', unitPrice: '0.00', discount: '', total: '0.00' }],
      totals: { subtotal: null, vat: [], total: '0.00' }, payments: null, bankLines: null, notes: { mwst: '', paymentTerms: '', footer: '', terms: '' },
    };
    expect(new TextDecoder('latin1').decode(renderReceiptPdf(data))).toContain('/URI (https://one.example.test/ergebnis/0f8c3a52-1111-4222-8333-444455556666)');
  });
});
