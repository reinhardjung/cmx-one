import { randomBytes, randomUUID } from 'node:crypto';
import { bytesToBase64, type PayrexxSettings, type Receipt, type ReceiptOnline, type SendReceiptCommand } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { agreementSendTarget, queueAgreementInvoice } from '../../apps/server/src/agreement-send';
import { KeyRing } from '../../apps/server/src/auth/keys';
import { withTx } from '../../apps/server/src/db/pool';
import { runDeliveryTick, type Transport } from '../../apps/server/src/mail/delivery';
import { receiptPublicUrl } from '../../apps/server/src/mail/receipt-link';
import type { MailMessage } from '../../apps/server/src/mail/smtp';
import { payrexxHooks, systemActor } from '../../apps/server/src/routes/payrexx';
import { Client, startServer } from './helpers';

/** Belege mit einem Klick verschicken (28.12.2026, Regel 151): Vorlage, Kachel, Rechnungsseite, 9-Uhr-Regel, Beleg über 0 */
const pdf = bytesToBase64(new TextEncoder().encode('%PDF-1.4\n% Beleg\n'));

async function setup() {
  const s = await startServer({ payrexxApi: 'https://payrexx.test/v1.0' });
  const admin = new Client(s.url);
  await admin.login('admin');
  const api = admin.api();
  await api.mail.saveSettings({ smtpHost: 'smtp.example.invalid', smtpPort: 587, smtpTls: 'starttls', fromAddress: 'rechnung@example.ch', fromName: 'CMX', smtpUser: '', timezone: 'Europe/Zurich', expectedVersion: 0 });
  const id = (await s.db.query("UPDATE receipt SET status = 'draft', payment_status = 'open' WHERE number = 'ENT-02' RETURNING id::text")).rows[0].id as string;
  const receipt = await api.receipts.get(id);
  const sent: MailMessage[] = [];
  const transport: Transport = async (_c, m) => (sent.push(m), { messageId: 'x' });
  const keys = new KeyRing(s.config.instanceKey);
  const tick = (now?: Date) => runDeliveryTick(s.db, keys, { now, transport, storageDir: s.config.storageDir, config: s.config });
  const cmd = (p: Partial<SendReceiptCommand> = {}): SendReceiptCommand => ({ receiptId: receipt.id, receiptVersion: receipt.version, requestId: randomBytes(16).toString('hex'), to: 'kunde@example.ch', subject: 'Rechnung', body: 'Guten Tag', pdf: { name: `Rechnung-${receipt.number}.pdf`, content: pdf }, attachments: [], confirmed: true, ...p });
  const open = (path: string, init?: RequestInit) => fetch(`${s.url}${path}`, { redirect: 'manual', ...init });
  return { s, admin, api, receipt, sent, tick, cmd, open, keys };
}
const free = (r: Receipt, unitPrice: number | null) => ({ ...r, positions: [{ ...r.positions.find((p) => p.kind === 'article')!, unitPrice, discountPercent: null, discountAmount: null, quantity: 1 }], partialPayments: [], manualAmount: null, status: 'draft' as const, paymentStatus: 'open' as const, paidOn: null });

describe('E-Mail zum Beleg', () => {
  it('Kachel mit Betrag, Frist und Bank, Link zur Rechnungsseite und Signatur; PDF immer dabei', async () => {
    const { api, sent, tick, cmd, receipt, s } = await setup();
    await api.settings.update({ receiptMail: { signature: '<table><tr><td onclick="x()">Meine Firma<script>alert(1)</script></td></tr></table>' } } as never);
    await api.deliveries.send(cmd());
    expect((await tick(new Date(Date.now() + 1000))).accepted).toBe(1);
    const m = sent[0]!;
    expect(m.attachments.map((a) => a.name)).toEqual([`Rechnung-${receipt.number}.pdf`]);
    expect(m.html).toContain(`Rechnung ${receipt.number}`);
    for (const t of ['Betrag', 'Zahlbar bis', 'IBAN', 'Rechnung online ansehen', '<td>Meine Firma</td>']) expect(m.html).toContain(t);
    expect(m.html).not.toMatch(/script|onclick|herunterladen/i);
    const url = await receiptPublicUrl(s.db, s.config, receipt.id);
    expect(m.html).toContain(url);
    expect(m.text).toContain(`Rechnung online ansehen: ${url}`);
  });

  it('Vorlage je Belegtyp: speichern, prüfen, nur Administration', async () => {
    const { api, s } = await setup();
    const saved = await api.settings.update({ receiptMail: { types: { quote: { subject: 'Offerte {Nummer}', body: 'Hallo' } } } } as never);
    expect(saved.receiptMail.types.quote).toEqual({ subject: 'Offerte {Nummer}', body: 'Hallo' });
    expect(saved.receiptMail.types.invoice.body).toContain('{Nummer}');
    await expect(api.settings.update({ receiptMail: { types: { quote: { subject: 'a\nb', body: 'x' } } } } as never)).rejects.toMatchObject({ code: 'validation' });
    const ro = new Client(s.url);
    await ro.login('readonly');
    await expect(ro.api().settings.update({ receiptMail: { signature: 'x' } } as never)).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('Frist zum Abbrechen: der Auftrag wartet und lässt sich zurückziehen', async () => {
    const { api, sent, tick, cmd } = await setup();
    const d = await api.deliveries.send(cmd({ delaySeconds: 5 }));
    expect(d).toMatchObject({ state: 'pending', scheduledAt: null });
    expect((await tick()).accepted).toBe(0);
    expect((await api.deliveries.cancel(d.id)).state).toBe('cancelled');
    await tick(new Date(Date.now() + 10_000));
    expect(sent).toHaveLength(0);
    await expect(api.deliveries.send(cmd({ delaySeconds: 3600 }))).rejects.toMatchObject({ code: 'validation' });
  });
});

describe('Versand vom Server aus', () => {
  it('Art «Rechnung» bestimmt den Empfänger; «nine» wartet bis 9:00', async () => {
    const { s, receipt, keys } = await setup();
    const actor = await systemActor(s.db);
    const opts = { storageDir: s.config.storageDir, keys, config: s.config };
    const before = await withTx(s.db, (tx) => agreementSendTarget(tx, receipt.contactId!, actor));
    expect(before).toMatchObject({ to: expect.stringContaining('@') });
    await s.db.query("INSERT INTO contact_channel (id, contact_id, type, value, is_default, label, position) VALUES ($1, $2, 'email', 'buchhaltung@kunde.example', false, 'Rechnung', 9)", [randomUUID(), receipt.contactId]);
    await withTx(s.db, async (tx) => {
      const target = await agreementSendTarget(tx, receipt.contactId!, actor);
      if (typeof target === 'string') throw new Error(target);
      expect(target.to).toBe('buchhaltung@kunde.example');
      expect(await queueAgreementInvoice(tx, receipt, actor, opts, target, 'test:nine', 'NetScan', 'nine')).toBeNull();
      expect(await queueAgreementInvoice(tx, receipt, actor, opts, target, 'test:now', 'NetScan')).toBeNull();
    });
    const rows = (await s.db.query("SELECT request_id, scheduled_at, subject, body, to_char(available_at AT TIME ZONE 'Europe/Zurich', 'HH24:MI') AS t, now() < date_trunc('day', now() AT TIME ZONE 'Europe/Zurich') AT TIME ZONE 'Europe/Zurich' + interval '9 hours' AS early FROM receipt_delivery ORDER BY request_id")).rows;
    expect(rows[0].early ? rows[0].t : rows[0].scheduled_at).toBe(rows[0].early ? '09:00' : null);
    expect(rows[1].scheduled_at).toBeNull();
    expect(rows[1].subject).toContain(receipt.number);
    expect(rows[1].body).toContain(`unsere Rechnung ${receipt.number}`);
  });
});

describe('Rechnung online ansehen', () => {
  it('erst nach dem Versand sichtbar; nur der Klick zählt, nur Datum und Uhrzeit, Mitarbeitende nicht', async () => {
    const { s, admin, api, receipt, cmd, tick, open } = await setup();
    await s.db.query("UPDATE receipt SET status = 'draft' WHERE id = $1", [receipt.id]);
    const path = new URL(await receiptPublicUrl(s.db, s.config, receipt.id)).pathname;
    expect(path).toMatch(/^\/beleg\/[0-9a-f-]{36}$/);
    expect((await open(path)).status).toBe(404);
    expect(await api.deliveries.online(receipt.id)).toBeNull();
    await api.deliveries.send(cmd());
    await tick(new Date(Date.now() + 1000));
    const page = await open(path);
    expect(page.status).toBe(200);
    expect(page.headers.get('cache-control')).toContain('no-store');
    expect(page.headers.get('x-robots-tag')).toContain('noindex');
    const html = await page.text();
    for (const t of [receipt.number, 'Betrag', 'Zahlbar bis', 'Rechnung anzeigen']) expect(html).toContain(t);
    const views = async () => ((await api.deliveries.online(receipt.id)) as ReceiptOnline).views.length;
    expect(await views()).toBe(0);
    const click = await open(`${path}/anzeigen`, { method: 'POST' });
    expect(click.status).toBe(303);
    const file = await open(click.headers.get('location')!);
    expect(file.headers.get('content-type')).toBe('application/pdf');
    // genau das versendete PDF
    expect(await file.text()).toBe('%PDF-1.4\n% Beleg\n');
    expect(await views()).toBe(1);
    expect((await admin.req('POST', `${path}/anzeigen`)).status).toBeLessThan(400);
    expect(await views()).toBe(1);
    expect((await s.db.query("SELECT column_name FROM information_schema.columns WHERE table_name = 'receipt_view' ORDER BY 1")).rows.map((x) => x.column_name)).toEqual(['id', 'receipt_id', 'viewed_at']);
    await s.db.query("UPDATE receipt SET status = 'cancelled' WHERE id = $1", [receipt.id]);
    expect((await open(path)).status).toBe(404);
    expect((await open(`${path}/rechnung.pdf`)).status).toBe(404);
    expect((await open('/beleg/00000000-0000-4000-8000-000000000000')).status).toBe(404);
  });

  it('Offerte: gleicher Link in der E-Mail, eigene Seite ohne Zahlung, Aufruf mit Datum und Uhrzeit', async () => {
    const { s, api, receipt, cmd, tick, open, sent } = await setup();
    await s.db.query("UPDATE receipt SET type = 'quote', number = 'OF-77', valid_until = '2027-01-31', payment_status = 'paid' WHERE id = $1", [receipt.id]);
    await api.deliveries.send(cmd({ pdf: { name: 'Offerte-OF-77.pdf', content: pdf } }));
    await tick(new Date(Date.now() + 1000));
    // eine Rechnung aus der Zeit mit anderem Belegtyp darf nie als Offerte erscheinen
    await api.deliveries.send(cmd({ pdf: { name: 'Rechnung-ALT.pdf', content: bytesToBase64(new TextEncoder().encode('%PDF-1.4\n% Alt\n')) } }));
    await tick(new Date(Date.now() + 1000));
    const url = await receiptPublicUrl(s.db, s.config, receipt.id);
    expect(sent[0]!.text).toContain(`Offerte online ansehen: ${url}`);
    expect(sent[0]!.html).toContain('>Offerte online ansehen</a>');
    const path = new URL(url).pathname;
    const html = await (await open(path)).text();
    for (const t of ['Offerte OF-77', 'Betrag', 'Gültig bis', 'Offerte anzeigen']) expect(html).toContain(t);
    expect(html).not.toMatch(/Rechnung|bezahl/i);
    const click = await open(`${path}/anzeigen`, { method: 'POST' });
    expect(click.headers.get('location')).toBe(`${path}/offerte.pdf`);
    expect(await (await open(`${path}/offerte.pdf`)).text()).toBe('%PDF-1.4\n% Beleg\n');
    expect((await api.deliveries.online(receipt.id))!.views).toHaveLength(1);
  });

  it('ohne Versand per E-Mail, aber als «versendet» markiert: PDF entsteht frisch', async () => {
    const { s, receipt, open } = await setup();
    await s.db.query("UPDATE receipt SET status = 'sent' WHERE id = $1", [receipt.id]);
    const r = await open(`${new URL(await receiptPublicUrl(s.db, s.config, receipt.id)).pathname}/rechnung.pdf`);
    expect(r.status).toBe(200);
    expect((await r.text()).slice(0, 5)).toBe('%PDF-');
  });
});

describe('Rechnung über 0', () => {
  it('ist sofort erledigt, braucht keine Bank und wird mit Betrag wieder offen; ohne Preis bleibt sie offen', async () => {
    const { api, receipt, s, keys } = await setup();
    let r = await api.receipts.save({ id: receipt.id, expectedVersion: receipt.version, data: { ...free(receipt, 0), bankAccountId: null } } as never);
    expect(r).toMatchObject({ paymentStatus: 'paid', paidOn: receipt.receiptDate });
    const actor = await systemActor(s.db);
    await withTx(s.db, async (tx) => {
      const target = await agreementSendTarget(tx, receipt.contactId!, actor);
      if (typeof target === 'string') throw new Error(target);
      expect(await queueAgreementInvoice(tx, r, actor, { storageDir: s.config.storageDir, keys, config: s.config }, target, 'test:free')).toBeNull();
    });
    r = await api.receipts.save({ id: r.id, expectedVersion: r.version, data: { ...r, positions: r.positions.map((p) => ({ ...p, unitPrice: 50 })) } } as never);
    expect(r).toMatchObject({ paymentStatus: 'open', paidOn: null });
    r = await api.receipts.save({ id: r.id, expectedVersion: r.version, data: free(r, null) } as never);
    expect(r.paymentStatus).toBe('open');
  });
});

describe('Payrexx Look & Feel', () => {
  it('Profil speichern und an die Zahlungsseite übergeben', async () => {
    const { s, admin, receipt, open } = await setup();
    await s.db.query("UPDATE system_setting SET value = 'firma' WHERE key = 'receipt_payrexx_instance'");
    const get = async () => (await (await admin.req('GET', '/api/v1/payrexx-settings')).json()) as PayrexxSettings;
    await admin.req('PUT', '/api/v1/payrexx-settings', { secret: 'geheim', version: (await get()).version });
    expect((await admin.req('PUT', '/api/v1/payrexx-settings/look', { lookAndFeel: 'a b', version: (await get()).version })).status).toBe(422);
    expect((await admin.req('PUT', '/api/v1/payrexx-settings/look', { lookAndFeel: '144be481', version: (await get()).version })).status).toBe(200);
    expect(await get()).toMatchObject({ lookAndFeel: '144be481', configured: true });
    let body = '';
    payrexxHooks.fetch = (async (_u: unknown, init?: RequestInit) => ((body = String(init?.body ?? '')), new Response(JSON.stringify({ status: 'success', data: [{ id: 1, link: 'https://firma.payrexx.com/?payment=x', status: 'waiting', amount: 1, currency: 'CHF' }] })))) as typeof fetch;
    try {
      const link = (await (await admin.req('GET', `/api/v1/receipts/${receipt.id}/payrexx-link`)).json()) as { url: string };
      expect((await open(new URL(link.url).pathname)).status).toBe(302);
      expect(body).toContain('lookAndFeelProfile=144be481');
    } finally {
      payrexxHooks.fetch = undefined;
    }
  });
});
