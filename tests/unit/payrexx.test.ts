import { writeFileSync } from 'node:fs';
import { DEFAULT_RECEIPT_PRINT, isValidPayrexxTerminalId, payrexxAmount, payrexxInstance, payrexxVposUrl, qrMatrix, renderReceiptPdf, type ReceiptPdfData } from '@cmx/contracts';
import { sid } from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { MockDb } from '../../apps/web/src/adapters/mock/db';
import { createMockApi } from '../../apps/web/src/adapters/mock/mock-api';
import { buildReceiptPdf, type ReceiptPdfContext } from '../../apps/web/src/modules/receipts/receiptPdf';

/** 3.6 Payrexx „Jetzt online bezahlen“ wie Altversion (Payrexx.php): Instanz, Betrag, VPOS-Link, Kasten im PDF. */
const ascii = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');
const contact = { company: 'Bergwerk Studio AG', forename: 'Anna', surname: 'Muster', email: 'anna@example.invalid' };

describe('Payrexx – Regeln', () => {
  it('Instanz: Name oder https://<name>.payrexx.com, sonst ungültig', () => {
    expect(payrexxInstance('')).toBe('');
    expect(payrexxInstance('  MeineFirma ')).toBe('meinefirma');
    expect(payrexxInstance('https://meine-firma.payrexx.com/')).toBe('meine-firma');
    for (const bad of ['http://meinefirma.payrexx.com', 'https://evil.example/x.payrexx.com', 'https://a.payrexx.com/de/vpos', 'meine firma', '-abc', 'abc-', 'a'.repeat(64), 'https://a.b.payrexx.com']) expect(payrexxInstance(bad)).toBeNull();
    expect(isValidPayrexxTerminalId('T-123')).toBe(true);
    expect(isValidPayrexxTerminalId('a\nb')).toBe(false);
    expect(isValidPayrexxTerminalId('x'.repeat(256))).toBe(false);
  });

  it('Betrag: offen auf zwei Stellen gerundet, nichts offen → kein Link', () => {
    expect(payrexxAmount(635.65)).toBe('635.65');
    expect(payrexxAmount(0.005)).toBe('0.01');
    expect(payrexxAmount(1234.5)).toBe('1234.50');
    expect(payrexxAmount(0)).toBeNull();
    expect(payrexxAmount(-5)).toBeNull();
    expect(payrexxVposUrl({ instance: 'firma', terminalId: '', open: 0, currency: 'CHF', purpose: 'RE-1', contact })).toBeNull();
    expect(payrexxVposUrl({ instance: '', terminalId: '', open: 10, currency: 'CHF', purpose: 'RE-1', contact })).toBeNull();
  });

  it('VPOS-Link wie Altversion (RFC 3986)', () => {
    expect(payrexxVposUrl({ instance: 'https://firma.payrexx.com', terminalId: 'T 1', open: 635.65, currency: 'CHF', purpose: 'RE-2026-0003', contact: { ...contact, company: "Müller & Söhne (AG)'" } })).toBe(
      'https://firma.payrexx.com/de/vpos?tid=T%201&amount=635.65&currency=CHF&purpose=RE-2026-0003&contact_company=M%C3%BCller%20%26%20S%C3%B6hne%20%28AG%29%27&contact_forename=Anna&contact_surname=Muster&contact_email=anna%40example.invalid',
    );
  });
});

describe('Payrexx – Beleg-PDF', () => {
  const data: ReceiptPdfData = {
    title: 'Rechnung RE-2026-0003',
    profile: 'dl_left',
    letterhead: { lines: ['Eigener Betrieb GmbH', 'Werkstrasse 5', 'CH 8049 Zürich'], contact: [], logo: null },
    senderLine: 'Eigener Betrieb GmbH • Werkstrasse 5 • CH 8049 Zürich',
    recipientLines: ['Bergwerk Studio AG', 'Postgasse 7', 'CH 8049 Zürich'],
    meta: [
      { label: 'Datum', value: '26.11.2026' },
      { label: 'Fällig bis', value: '26.12.2026' },
      { label: 'Leistung für', value: 'November 2026' },
    ],
    subject: 'Hosting',
    introText: '',
    currency: 'CHF',
    prices: true,
    rows: [{ kind: 'item', pos: 1, sku: '', label: 'Managed Hosting', details: [], quantity: '1.00', unit: '', unitPrice: '635.65', discount: '', total: '635.65' }],
    totals: { subtotal: null, vat: [], total: '635.65' },
    payments: null,
    bankLines: null,
    notes: { mwst: '', paymentTerms: '', footer: '', terms: '' },
  };
  const url = 'https://firma.payrexx.com/de/vpos?tid=1&amount=635.65&currency=CHF&purpose=RE-2026-0003';

  it('Knopf, Hinweis, QR-Code und anklickbare Bereiche unter dem Datumsblock', () => {
    const bytes = renderReceiptPdf({ ...data, onlinePayment: { url } });
    if (process.env.CMX_PDF_DUMP) writeFileSync(process.env.CMX_PDF_DUMP, bytes);
    const pdf = ascii(bytes);
    expect(pdf).toContain('(Jetzt online bezahlen)');
    expect(pdf).toContain('(TWINT, Visa, Apple Pay etc.)');
    expect(pdf.match(new RegExp(`/URI \\(${url.replace(/[?.()]/g, '\\$&')}\\)`, 'g'))).toHaveLength(2);
    // Kasten liegt rechts (Fenster links) und unter dem Datumsblock
    const btnX = Number(/([\d.]+) [\d.]+ Td \(Jetzt online bezahlen\)/.exec(pdf)![1]);
    expect(btnX).toBeGreaterThan(400);
    const right = ascii(renderReceiptPdf({ ...data, profile: 'dl_right', onlinePayment: { url } }));
    expect(Number(/([\d.]+) [\d.]+ Td \(Jetzt online bezahlen\)/.exec(right)![1])).toBeLessThan(150);
    expect(qrMatrix(url).length).toBeGreaterThan(20);
    const without = ascii(renderReceiptPdf(data));
    expect(without).not.toContain('Jetzt online bezahlen');
    expect(without).not.toContain('/URI');
  });

  it('nur bei offenen eigenen Verkaufsrechnungen mit eingerichteter Instanz', async () => {
    sessionStorage.clear();
    const db = new MockDb();
    db.setControls({ latency: 0 });
    const api = createMockApi(db);
    const invoice = await api.receipts.get(sid(5, 2)); // offene eigene Verkaufsrechnung an Bergwerk Studio AG
    expect(invoice).toMatchObject({ type: 'invoice', area: 'sales', origin: 'created' });
    const contacts = db.state.collections.contacts;
    const ctx = (print = { ...DEFAULT_RECEIPT_PRINT, payrexxInstance: 'firma', payrexxTerminalId: 'T1' }): ReceiptPdfContext => ({ contacts, banks: [], servers: [], instances: [], articles: [], lookupLabel: () => '', date: (v) => v ?? '', print, logo: null });
    const on = buildReceiptPdf(invoice, ctx()).data.onlinePayment;
    expect(on?.url).toMatch(/^https:\/\/firma\.payrexx\.com\/de\/vpos\?tid=T1&amount=\d+\.\d{2}&currency=[A-Z]{3}&purpose=/);
    expect(on?.url).toContain(`purpose=${encodeURIComponent(invoice.number)}`);
    expect(on?.url).toContain('contact_company=Bergwerk%20Studio&');
    expect(buildReceiptPdf(invoice, ctx(DEFAULT_RECEIPT_PRINT)).data.onlinePayment).toBeNull();
    for (const variant of [{ type: 'quote' as const }, { area: 'purchase' as const }, { origin: 'received' as const }, { paymentStatus: 'paid' as const }, { status: 'cancelled' as const }, { positions: [] }]) {
      expect(buildReceiptPdf({ ...invoice, ...variant }, ctx()).data.onlinePayment).toBeNull();
    }
    // 22.12.2026: mit API-Zugang der feste CMX-Link statt VPOS (null = kein Kasten), gleiche Bedingungen
    const cmx = 'https://one.example.test/api/v1/pay/x/y';
    expect(buildReceiptPdf(invoice, { ...ctx(), payrexxUrl: cmx }).data.onlinePayment?.url).toBe(cmx);
    expect(buildReceiptPdf(invoice, { ...ctx(), payrexxUrl: null }).data.onlinePayment).toBeNull();
    expect(buildReceiptPdf({ ...invoice, paymentStatus: 'paid' }, { ...ctx(), payrexxUrl: cmx }).data.onlinePayment).toBeNull();
  });

  it('Einstellungen: Instanz wird normalisiert, ungültige abgelehnt', async () => {
    sessionStorage.clear();
    const db = new MockDb();
    db.setControls({ latency: 0 });
    const api = createMockApi(db);
    const s0 = await api.settings.get();
    expect(s0.receiptPrint).toMatchObject({ payrexxInstance: '', payrexxTerminalId: '' });
    const s1 = await api.settings.update({ receiptPrint: { ...s0.receiptPrint, payrexxInstance: 'https://Firma.payrexx.com/', payrexxTerminalId: ' T1 ' } });
    expect(s1.receiptPrint).toMatchObject({ payrexxInstance: 'firma', payrexxTerminalId: 'T1' });
    await expect(api.settings.update({ receiptPrint: { ...s0.receiptPrint, payrexxInstance: 'http://firma.payrexx.com' } })).rejects.toMatchObject({ code: 'validation' });
  });
});
