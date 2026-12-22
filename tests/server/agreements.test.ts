import { describe, expect, it } from 'vitest';
import type { Agreement, AgreementInput, AgreementInvoice, Receipt } from '@cmx/contracts';
import { runAgreementTick } from '../../apps/server/src/agreements';
import { KeyRing } from '../../apps/server/src/auth/keys';
import { Client, startServer } from './helpers';

/** Verträge und Abos (20.12.2026): Anlegen, Nummer, Rechnungslauf als Entwurf (idempotent), Jahresrabatt, Kündigung. */
const CONTACT = '00000000-0003-4000-8000-000000000001';
const ARTICLE = '00000000-0004-4000-8000-000000000001';

const input = (over: Partial<AgreementInput> = {}): AgreementInput => ({
  title: 'Attika',
  contactId: CONTACT,
  articleId: ARTICLE,
  quantity: 1,
  monthlyPrice: 69,
  interval: 'year',
  freeMonths: 1,
  discountPercent: 0,
  vatPercent: null,
  startDate: '2027-01-01',
  noticeMonths: 3,
  cancelledOn: null,
  endDate: null,
  nextInvoiceDate: '2027-01-01',
  autoInvoice: true,
  autoSend: false,
  paymentDays: 30,
  notes: [],
  responsibleUserId: null,
  ...over,
});

async function setup(role: 'admin' | 'member' = 'admin') {
  const s = await startServer();
  const c = new Client(s.url);
  await c.login(role);
  return { s, c, api: c.api() };
}

describe('Verträge', () => {
  it('anlegen mit Nummer VT-JJ-NNNN, Betrag je Periode mit Jahresrabatt, Pflichtfelder', async () => {
    const { api } = await setup();
    const a = await api.agreements.save({ data: input() });
    expect(a.number).toMatch(/^VT-\d{2}-\d{4}$/);
    expect(a).toMatchObject({ title: 'Attika', interval: 'year', freeMonths: 1, periodAmount: 759, state: 'active' });
    await expect(api.agreements.save({ data: input({ title: ' ', contactId: null }) })).rejects.toMatchObject({ code: 'validation' });
    const list = await api.agreements.list({ page: 1, pageSize: 50, filters: { state: 'aktiv' } });
    expect(list.items.some((x) => x.id === a.id)).toBe(true);
  });

  it('Rechnungslauf: fällige Perioden als Entwurf, nächstes Datum rückt vor, zweiter Lauf erstellt nichts doppelt', async () => {
    const { s, api } = await setup();
    const a = await api.agreements.save({ data: input({ interval: 'month', noticeMonths: 0, monthlyPrice: 99, nextInvoiceDate: '2027-01-01' }) });
    const r1 = await runAgreementTick(s.db, '2027-03-10');
    expect(r1.invoices).toBeGreaterThanOrEqual(3);
    const inv = await api.agreements.invoices(a.id);
    expect(inv.map((x: AgreementInvoice) => x.from)).toEqual(['2027-03-01', '2027-02-01', '2027-01-01']);
    const again = await api.agreements.get(a.id);
    expect(again.nextInvoiceDate).toBe('2027-04-01');
    const receipt = await api.receipts.get(inv[0]!.receiptId);
    // nachträglich erstellt: Zahlungsfrist ab Rechnungsdatum; Empfänger aus dem Kontakt
    expect(receipt).toMatchObject({ status: 'draft', type: 'invoice', contactId: CONTACT, serviceFrom: '2027-03-01', serviceTo: '2027-03-31', receiptDate: '2027-03-10', dueDate: '2027-04-09' });
    expect(receipt.postalAddress).not.toBe('');
    expect(receipt.positions[0]).toMatchObject({ unitPrice: 99, quantity: 1, articleId: ARTICLE });
    await runAgreementTick(s.db, '2027-03-10');
    expect((await api.agreements.invoices(a.id)).length).toBe(3);
  });

  it('Jetzt verrechnen: Jahresabo mit 1 Monat geschenkt (11 Monate verrechnet)', async () => {
    const { api } = await setup();
    const a = await api.agreements.save({ data: input({ nextInvoiceDate: '2099-01-01', startDate: '2099-01-01' }) });
    const r: Receipt = await api.agreements.invoiceNow(a.id);
    expect(r.status).toBe('draft');
    expect(r.positions[0]).toMatchObject({ unitPrice: 759 });
    expect(r.positions[0]!.title).toContain('1 Monat geschenkt');
    expect((await api.agreements.get(a.id)).nextInvoiceDate).toBe('2100-01-01');
  });

  it('nach Vertragsende nichts mehr verrechnen; Status gekündigt', async () => {
    const { s, api } = await setup();
    const a = await api.agreements.save({ data: input({ interval: 'month', noticeMonths: 0, nextInvoiceDate: '2027-01-01', cancelledOn: '2027-01-15', endDate: '2027-01-31' }) });
    await runAgreementTick(s.db, '2027-06-01');
    expect((await api.agreements.invoices(a.id)).length).toBe(1);
    const after: Agreement = await api.agreements.get(a.id);
    expect(after.nextInvoiceDate).toBeNull();
    expect(['cancelled', 'ended']).toContain(after.state);
  });

  it('nur lesende Rolle darf nicht verrechnen', async () => {
    const { s, api } = await setup();
    const a = await api.agreements.save({ data: input({ nextInvoiceDate: '2099-01-01', startDate: '2099-01-01' }) });
    const ro = new Client(s.url);
    await ro.login('readonly' as never);
    expect((await ro.req('POST', `/api/v1/agreement-billing/${a.id}/invoice`)).status).toBe(403);
  });

  it('Rechnung am 20. des Vormonats, fällig am 1.; automatisch versenden mit PDF, ohne Versandeinstellungen Entwurf mit Hinweis', async () => {
    const { s, api } = await setup();
    const send = { storageDir: s.config.storageDir, keys: new KeyRing(s.config.instanceKey) };
    await s.db.query('UPDATE agreement SET archived = true'); // Fixture-Vertrag nicht mitzählen
    const a = await api.agreements.save({ data: input({ interval: 'month', noticeMonths: 0, monthlyPrice: 99, startDate: '2027-03-15', nextInvoiceDate: '2027-04-01', autoSend: true }) });
    expect((await runAgreementTick(s.db, '2027-03-19', send)).invoices).toBe(0);
    // ohne Versandeinstellungen: Entwurf, Grund in der Mitteilung
    let r = await runAgreementTick(s.db, '2027-03-20', send);
    expect(r).toMatchObject({ invoices: 1, sent: 0 });
    let inv = await api.agreements.invoices(a.id);
    let rec = await api.receipts.get(inv[0]!.receiptId);
    expect(rec).toMatchObject({ status: 'draft', receiptDate: '2027-03-20', dueDate: '2027-04-01', serviceFrom: '2027-04-01', serviceTo: '2027-04-30' });
    const note = (await s.db.query("SELECT body FROM notification WHERE title LIKE $1 ORDER BY created_at DESC LIMIT 1", [`Vertrag ${a.number}%`])).rows[0];
    expect(note.body).toMatch(/Nicht automatisch versendet: .*E-Mail-Versand noch nicht eingerichtet/);
    // mit Versandeinstellungen: versendet, PDF in der Warteschlange
    const uid = (await s.db.query('SELECT created_by FROM agreement WHERE id = $1', [a.id])).rows[0].created_by;
    await s.db.query("INSERT INTO mail_settings (user_id, smtp_host, from_address, timezone) VALUES ($1, 'smtp.example.invalid', 'rechnung@example.invalid', 'Europe/Zurich')", [uid]);
    r = await runAgreementTick(s.db, '2027-04-20', send);
    expect(r).toMatchObject({ invoices: 1, sent: 1 });
    inv = await api.agreements.invoices(a.id);
    rec = await api.receipts.get(inv[0]!.receiptId);
    expect(rec).toMatchObject({ status: 'sent', dueDate: '2027-05-01', serviceFrom: '2027-05-01' });
    const d = (await s.db.query('SELECT recipient, receipt_version, pdf_bytes, state FROM receipt_delivery WHERE receipt_id = $1', [rec.id])).rows;
    expect(d).toHaveLength(1);
    expect(d[0].state).toBe('pending');
    expect(d[0].receipt_version).toBe(rec.version);
    expect((d[0].pdf_bytes as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    // gleicher Tag nochmals: nichts doppelt
    expect((await runAgreementTick(s.db, '2027-04-20', send)).invoices).toBe(0);
  });

  it('Jahresrabatt 10 % für alle anderen Dienste: Rabatt auf der Rechnungsposition', async () => {
    const { api } = await setup();
    const a = await api.agreements.save({ data: input({ title: 'Backup', freeMonths: 0, discountPercent: 10, monthlyPrice: 100, nextInvoiceDate: '2099-01-01', startDate: '2099-01-01' }) });
    expect(a.periodAmount).toBe(1080);
    const r: Receipt = await api.agreements.invoiceNow(a.id);
    expect(r.positions[0]).toMatchObject({ unitPrice: 1200, discountPercent: 10 });
    expect(r.positions[0]!.title).toContain('10 % Rabatt');
    await expect(api.agreements.save({ data: input({ freeMonths: 1, discountPercent: 10 }) })).rejects.toMatchObject({ code: 'validation' });
  });
});
