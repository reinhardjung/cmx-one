import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Agreement, AgreementInput, AgreementPosition, AgreementInvoice, Receipt } from '@cmx/contracts';
import { receiptTotals } from '@cmx/contracts';
import { runAgreementTick } from '../../apps/server/src/agreements';
import { KeyRing } from '../../apps/server/src/auth/keys';
import { Client, startServer } from './helpers';

/** Verträge und Abos (20.12.2026): Anlegen, Nummer, Rechnungslauf als Entwurf (idempotent), Jahresrabatt, Kündigung. */
const CONTACT = '00000000-0003-4000-8000-000000000001';
const ARTICLE = '00000000-0004-4000-8000-000000000001';
/** Support-Stunde: nach Aufwand, kein Abo */
const STUNDE = '00000000-0004-4000-8000-000000000002';
const WARTUNG = '00000000-0004-4000-8000-000000000003';

/** Position eines Vertrags */
const pos = (over: Partial<AgreementPosition> = {}): AgreementPosition => ({ id: randomUUID(), title: 'Attika', articleId: ARTICLE, quantity: 1, monthlyPrice: 69, vatPercent: null, ...over });
const input = (over: Partial<AgreementInput> = {}): AgreementInput => ({
  title: 'Attika',
  contactId: CONTACT,
  positions: [pos()],
  interval: 'year',
  freeMonths: 1,
  discountPercent: 0,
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
    const a = await api.agreements.save({ data: input({ interval: 'month', noticeMonths: 0, positions: [pos({ monthlyPrice: 99 })], nextInvoiceDate: '2027-01-01' }) });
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
    const a = await api.agreements.save({ data: input({ interval: 'month', noticeMonths: 0, positions: [pos({ monthlyPrice: 99 })], startDate: '2027-03-15', nextInvoiceDate: '2027-04-01', autoSend: true }) });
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
    const a = await api.agreements.save({ data: input({ title: 'Backup', freeMonths: 0, discountPercent: 10, positions: [pos({ monthlyPrice: 100 })], nextInvoiceDate: '2099-01-01', startDate: '2099-01-01' }) });
    expect(a.periodAmount).toBe(1080);
    const r: Receipt = await api.agreements.invoiceNow(a.id);
    expect(r.positions[0]).toMatchObject({ unitPrice: 1200, discountPercent: 10 });
    expect(r.positions[0]!.title).toContain('10 % Rabatt');
    await expect(api.agreements.save({ data: input({ freeMonths: 1, discountPercent: 10 }) })).rejects.toMatchObject({ code: 'validation' });
  });

  it('mehrere Artikel: eine Rechnung je Periode mit allen Positionen, MWST je Artikel, PDF beim automatischen Versand', async () => {
    const { s, api } = await setup();
    await s.db.query('UPDATE agreement SET archived = true');
    await s.db.query('UPDATE article SET vat_percent = 2.6 WHERE id = $1', [WARTUNG]);
    const uid = (await s.db.query("SELECT id FROM app_user WHERE role = 'admin' AND active ORDER BY created_at LIMIT 1")).rows[0].id;
    await s.db.query("INSERT INTO mail_settings (user_id, smtp_host, from_address, timezone) VALUES ($1, 'smtp.example.invalid', 'rechnung@example.invalid', 'Europe/Zurich')", [uid]);
    const a = await api.agreements.save({
      data: input({ title: 'IT-Betreuung', interval: 'month', noticeMonths: 0, freeMonths: 0, nextInvoiceDate: '2027-04-01', autoSend: true, responsibleUserId: uid, positions: [pos({ title: 'Hosting', monthlyPrice: 49.95, quantity: 3 }), pos({ title: 'Wartung', articleId: WARTUNG, monthlyPrice: 90 })] }),
    });
    expect(a.periodAmount).toBe(239.85);
    expect(await runAgreementTick(s.db, '2027-03-20', { storageDir: s.config.storageDir, keys: new KeyRing(s.config.instanceKey) })).toMatchObject({ invoices: 1, sent: 1 });
    const inv = await api.agreements.invoices(a.id);
    expect(inv).toHaveLength(1);
    const r = await api.receipts.get(inv[0]!.receiptId);
    expect(r.subject).toBe(`IT-Betreuung ${a.number}`);
    expect(r.positions.map((p) => [p.title, p.articleId, p.quantity, p.unitPrice, p.vatPercent])).toEqual([
      ['Hosting · 1.4.2027–30.4.2027', ARTICLE, 3, 49.95, 8.1],
      ['Wartung · 1.4.2027–30.4.2027', WARTUNG, 1, 90, 2.6],
    ]);
    expect(receiptTotals(r)).toMatchObject({ net: 239.85, vat: 14.48 });
    expect((await s.db.query('SELECT 1 FROM receipt_delivery WHERE receipt_id = $1', [r.id])).rowCount).toBe(1);
  });

  it('nur Abo-Artikel neu wählbar; ein bestehender anderer Artikel bleibt speicherbar und verrechenbar, auch als Kopie', async () => {
    const { s, api } = await setup();
    await expect(api.agreements.save({ data: input({ positions: [pos(), pos({ articleId: STUNDE })] }) })).rejects.toMatchObject({ code: 'validation', fieldErrors: [{ field: 'positions.1.articleId' }] });
    const a = await api.agreements.save({ data: input({ nextInvoiceDate: '2099-01-01', startDate: '2099-01-01' }) });
    await s.db.query('UPDATE agreement_position SET article_id = $2 WHERE agreement_id = $1', [a.id, STUNDE]);
    const old = await api.agreements.get(a.id);
    const { id, version, ...data } = old;
    const saved = await api.agreements.save({ id, expectedVersion: version, data: { ...data, title: 'Neu', positions: [...old.positions, pos()] } });
    expect(saved.positions.map((p) => p.articleId)).toEqual([STUNDE, ARTICLE]);
    expect((await api.agreements.invoiceNow(a.id)).positions).toHaveLength(2);
    expect((await api.agreements.duplicate(a.id)).positions.map((p) => p.articleId)).toEqual([STUNDE, ARTICLE]);
  });

  it('Suche findet jeden Artikel des Vertrags; ein verwendeter Artikel lässt sich nicht endgültig löschen; Sortierung nach Betrag', async () => {
    const { s, c, api } = await setup();
    const a = await api.agreements.save({ data: input({ positions: [pos({ title: '' }), pos({ title: '', articleId: WARTUNG, monthlyPrice: 5 })] }) });
    const b = await api.agreements.save({ data: input({ positions: [pos({ monthlyPrice: 70 })] }) });
    const hits = async (search: string) => (await api.agreements.list({ page: 1, pageSize: 50, search })).items.map((x) => x.id);
    expect(await hits('Wartung')).toEqual([a.id]);
    const sorted = (await api.agreements.list({ page: 1, pageSize: 50, sort: { field: 'periodAmount', direction: 'asc' } })).items.map((x) => x.id);
    expect(sorted.indexOf(b.id)).toBeLessThan(sorted.indexOf(a.id)); // 770 < 814
    await api.articles.remove(WARTUNG);
    expect((await c.req('DELETE', `/api/v1/trash/article/${WARTUNG}`)).status).toBe(409);
    expect((await s.db.query('SELECT count(*)::int AS n FROM agreement_position WHERE article_id = $1', [WARTUNG])).rows[0].n).toBe(1);
  });

  it('Listen-ZIP von früher (Artikel, Menge, Preis am Vertrag) wird als eine Position importiert', async () => {
    const { api } = await setup();
    const { positions, ...rest } = input({ title: 'Alt' });
    void positions;
    const id = randomUUID();
    const r = await api.portability.importRecords('agreements', [{ ...rest, id, articleId: STUNDE, quantity: 2, monthlyPrice: 30, vatPercent: 2.6 }], 'skip');
    expect(r).toMatchObject({ created: 1, errors: [] });
    expect((await api.agreements.get(id)).positions).toMatchObject([{ title: 'Alt', articleId: STUNDE, quantity: 2, monthlyPrice: 30, vatPercent: 2.6 }]);
  });
});
