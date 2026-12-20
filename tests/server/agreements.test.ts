import { describe, expect, it } from 'vitest';
import type { Agreement, AgreementInput, AgreementInvoice, Receipt } from '@cmx/contracts';
import { runAgreementTick } from '../../apps/server/src/agreements';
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
  vatPercent: null,
  startDate: '2027-01-01',
  noticeMonths: 3,
  cancelledOn: null,
  endDate: null,
  nextInvoiceDate: '2027-01-01',
  autoInvoice: true,
  paymentDays: 30,
  note: '',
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
    expect(receipt).toMatchObject({ status: 'draft', type: 'invoice', contactId: CONTACT, serviceFrom: '2027-03-01', serviceTo: '2027-03-31' });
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
});
