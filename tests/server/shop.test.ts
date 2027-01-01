import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ArticleInput, type ShopArticle, type ShopInfo, type ShopOrderResult, type ShopOrderSummary, type ShopQuote, type ShopReceiptOrder, type ShopSettings, shopFirstPeriod, shopSubscriptionStart } from '@cmx/contracts';
import { alarmHooks } from '../../apps/server/src/routes/alarms';
import { resetShopThrottle, shopHooks } from '../../apps/server/src/routes/shop';
import { runAgreementTick } from '../../apps/server/src/agreements';
import { KeyRing } from '../../apps/server/src/auth/keys';
import { runShopTick } from '../../apps/server/src/shop/orders';
import { Client, startServer } from './helpers';

// Terminbuchung (Regel 190) nachgestellt: „Beratung“ braucht einen Termin
const booking = vi.hoisted(() => ({ articleId: '', variantIds: new Set<string>(), calls: [] as { key: string; quantity: number; title: string; personId?: string | null }[], people: [] as { id: string; name: string; surcharge: { kind: string; value: number } | null }[], anyone: false }));
vi.mock('../../apps/server/src/booking/shop', () => ({
  createShopBooking: async (_tx: unknown, i: { key: string; articleId: string; quantity: number; title: string; personId?: string | null }) => (i.articleId === booking.articleId ? (booking.calls.push(i), { url: 'https://termin.example.test/t/abc', embedUrl: 'https://termin.example.test/t/abc?e=1' }) : null),
  shopBookings: async () => booking.calls.map((c) => ({ key: c.key, url: '', quantity: c.quantity, booked: 1 })),
  shopPeople: async (_q: unknown, ids: string[]) => new Map(ids.filter((id) => booking.variantIds.has(id)).map((id) => [id, { people: booking.people, anyone: booking.anyone }])),
}));

/** Online-Shop direkt in CMX (Reiny 20.12.2026): Registrierung mit E-Mail-Bestätigung, Bestellung = Rechnung, Payrexx. */
const SHOP = 'https://shop.example.test';
let mails: { to: string; subject: string; text: string }[] = [];

afterEach(() => {
  alarmHooks.transport = undefined;
  shopHooks.payrexxFetch = undefined;
  resetShopThrottle();
  mails = [];
  booking.articleId = '';
  booking.variantIds.clear();
  booking.calls = [];
  booking.people = [];
  booking.anyone = false;
});

const article = (p: Partial<ArticleInput> & { title: string; price: number }): ArticleInput => ({
  title: p.title,
  number: '',
  description: '<p>Beschreibung</p>',
  kind: p.kind ?? 'product',
  billing: p.billing ?? 'once',
  billingUnit: p.billingUnit ?? null,
  currency: 'CHF',
  vatPercent: p.vatPercent ?? 8.1,
  active: true,
  imageFileId: null,
  categoryIds: [],
  typeIds: [],
  brandId: null,
  digital: p.digital ?? false,
  shippingMethodId: p.shippingMethodId ?? null,
  shippingCost: p.shippingCost ?? null,
  variants: [
    { id: crypto.randomUUID(), isDefault: true, name: '', number: `S-${p.title}`, quantity: null, size: '', color: '', unitId: null, purchasePrice: null, effort: null, salesPrice: p.price, costPrice: null, status: 'available', receiptDescription: '', onlineShop: true },
  ],
  suppliers: [],
  fileIds: [],
  notes: [],
  customFields: [],
  responsibleUserId: null,
});

async function setup(opts: { enable?: boolean } = {}) {
  const s = await startServer({ shopOrigin: SHOP, payrexxApi: 'https://payrexx.test/v1.0' });
  const admin = new Client(s.url);
  await admin.login('admin');
  const shop = new Client(s.url, SHOP);
  alarmHooks.transport = async (_cfg, msg) => void mails.push({ to: String(msg.to), subject: msg.subject, text: msg.text });
  const adminId = (await s.db.query(`SELECT id::text FROM app_user WHERE role = 'admin' AND active ORDER BY created_at LIMIT 1`)).rows[0].id as string;
  await s.db.query("INSERT INTO mail_settings (user_id, smtp_host, from_address, timezone) VALUES ($1, 'smtp.example.invalid', 'shop@example.invalid', 'Europe/Zurich') ON CONFLICT (user_id) DO UPDATE SET smtp_host = EXCLUDED.smtp_host, from_address = EXCLUDED.from_address", [adminId]);
  const post = (await s.db.query("SELECT id::text FROM lookup_value WHERE type = 'article.shipping' AND label = 'Post'")).rows[0].id as string;
  const api = admin.api();
  const a1 = await api.articles.save({ data: article({ title: 'Router', price: 100, shippingMethodId: post, shippingCost: 10 }) });
  const a2 = await api.articles.save({ data: article({ title: 'Switch', price: 50, shippingMethodId: post, shippingCost: 12 }) });
  const a3 = await api.articles.save({ data: article({ title: 'Lizenz', price: 20, digital: true, shippingMethodId: post, shippingCost: 99 }) });
  if (opts.enable !== false) {
    const cur = (await (await admin.req('GET', '/api/v1/shop-settings')).json()) as ShopSettings;
    const res = await admin.req('PUT', '/api/v1/shop-settings', { enabled: true, senderUserId: adminId, paymentDays: 20, version: cur.version });
    expect(res.status).toBe(200);
  }
  return { s, admin, shop, adminId, a1, a2, a3 };
}

const token = (text: string) => /[?&]t=([A-Za-z0-9_-]{43})/.exec(text)![1]!;
const reg = { email: 'Einkauf@Kunde.example', company: 'Kunde AG', firstName: 'Petra', lastName: 'Muster', phone: '', street: 'Bahnhofstrasse 1', zip: '8000', city: 'Zürich', country: 'CH', vatNumber: '' };

async function registered(shop: Client) {
  expect((await shop.req('POST', '/api/v1/shop/register', reg)).status).toBe(200);
  const m = mails.find((x) => x.subject.includes('bestätigen'))!;
  expect(m.to).toBe('einkauf@kunde.example');
  expect(m.text).toContain(`${SHOP}/#/bestaetigen?t=`);
  const v = await shop.req('POST', '/api/v1/shop/verify', { token: token(m.text) });
  if (v.status !== 200) throw new Error(await v.text());
  expect(shop.jar.get('cmx_shop')).toBeTruthy();
}

describe('Online-Shop', () => {
  it('geschlossen: kein Katalog; Freischalten nur mit Absender, nur Administration', async () => {
    const { s, admin, shop, adminId } = await setup({ enable: false });
    expect(((await (await shop.req('GET', '/api/v1/shop/info')).json()) as ShopInfo).enabled).toBe(false);
    expect((await shop.req('GET', '/api/v1/shop/catalog')).status).toBe(404);
    const cur = (await (await admin.req('GET', '/api/v1/shop-settings')).json()) as ShopSettings;
    expect(cur).toMatchObject({ enabled: false, url: SHOP, payrexxConfigured: false });
    expect(cur.payrexxWebhookUrl).toMatch(/\/api\/v1\/payrexx\/webhook$/);
    expect((await admin.req('PUT', '/api/v1/shop-settings', { enabled: true, senderUserId: null, paymentDays: 30, version: cur.version })).status).toBe(422);
    const ok = await admin.req('PUT', '/api/v1/shop-settings', { enabled: true, senderUserId: adminId, paymentDays: 30, payrexxSecret: 'geheim', version: cur.version });
    expect(ok.status).toBe(200);
    expect((await ok.json()) as ShopSettings).toMatchObject({ enabled: true, payrexxConfigured: true });
    // Schlüssel nur verschlüsselt gespeichert
    const raw = (await s.db.query('SELECT payrexx_secret FROM shop_settings')).rows[0].payrexx_secret as Buffer;
    expect(raw.toString('latin1')).not.toContain('geheim');
    const m = new Client(s.url);
    await m.login('member');
    expect((await m.req('GET', '/api/v1/shop-settings')).status).toBe(403);
  });

  it('Katalog und Kasse: Preise ohne MWST, Versand je Versandart einmal (höchster Betrag), digital ohne Versand', async () => {
    const { shop, a1, a2, a3 } = await setup();
    const cat = (await (await shop.req('GET', '/api/v1/shop/catalog')).json()) as ShopArticle[];
    expect(cat.map((a) => a.title)).toEqual(expect.arrayContaining(['Lizenz', 'Router', 'Switch']));
    expect(cat.find((a) => a.id === a3.id)).toMatchObject({ digital: true, shippingMethod: null, shippingCost: null });
    expect(cat.find((a) => a.id === a1.id)).toMatchObject({ digital: false, shippingMethod: 'Post', shippingCost: 10 });
    const v = (id: string) => cat.find((a) => a.id === id)!.variants[0]!.id;
    const q = (await (await shop.req('POST', '/api/v1/shop/quote', { items: [{ variantId: v(a1.id), quantity: 2 }, { variantId: v(a2.id), quantity: 1 }, { variantId: v(a3.id), quantity: 1 }] })).json()) as ShopQuote;
    expect(q.shipping).toEqual([{ method: 'Post', cost: 12 }]);
    // 200 + 50 + 20 + 12 Versand = 282, MWST 8.1 % = 22.84 → 304.84 → 304.85 (5 Rappen)
    expect(q).toMatchObject({ net: 282, vat: 22.84, total: 304.85, unavailable: [] });
    const bad = (await (await shop.req('POST', '/api/v1/shop/quote', { items: [{ variantId: crypto.randomUUID(), quantity: 1 }] })).json()) as ShopQuote;
    expect(bad.unavailable).toHaveLength(1);
  });

  it('Registrierung mit E-Mail-Bestätigung, Bestellung als Rechnung, automatisch versendet, doppelt = einmal', async () => {
    const { s, shop, a1, a2 } = await setup();
    const cat = (await (await shop.req('GET', '/api/v1/shop/catalog')).json()) as ShopArticle[];
    const v = (id: string) => cat.find((a) => a.id === id)!.variants[0]!.id;
    const order = { items: [{ variantId: v(a1.id), quantity: 1 }, { variantId: v(a2.id), quantity: 3 }], payment: 'invoice', note: '<p>Bitte an den <strong onclick="x()">Empfang</strong>, <a href="https://falsch.example/">Plan</a></p><script>x</script>', requestId: 'bestellung-0001' };
    // ohne Anmeldung keine Bestellung
    expect((await shop.req('POST', '/api/v1/shop/orders', order)).status).toBe(401);
    await registered(shop);
    const info = (await (await shop.req('GET', '/api/v1/shop/info')).json()) as ShopInfo;
    expect(info.customer).toMatchObject({ company: 'Kunde AG', email: 'einkauf@kunde.example' });
    const c = (await s.db.query("SELECT c.contact_id, c.organization_id, ct.organization_id AS org FROM shop_customer c JOIN contact ct ON ct.id = c.contact_id")).rows[0];
    expect(c.org).toBe(c.organization_id);
    // Link nur einmal gültig
    const again = await new Client(s.url, SHOP).req('POST', '/api/v1/shop/verify', { token: token(mails.find((x) => x.subject.includes('bestätigen'))!.text) });
    expect(again.status).toBe(422);

    const res = await shop.req('POST', '/api/v1/shop/orders', order);
    expect(res.status).toBe(200);
    const o = (await res.json()) as ShopOrderResult;
    expect(o).toMatchObject({ payment: 'invoice', payUrl: null, sent: true, total: 283.2 });
    const r = (await s.db.query('SELECT r.* FROM shop_order o JOIN receipt r ON r.id = o.receipt_id WHERE o.id = $1', [o.orderId])).rows[0];
    expect(r).toMatchObject({ type: 'invoice', status: 'sent', contact_id: c.contact_id });
    const pos = (await s.db.query('SELECT title, quantity, unit_price, vat_percent FROM receipt_position WHERE receipt_id = $1 ORDER BY position', [r.id])).rows;
    expect(pos.map((p) => [p.title, Number(p.quantity), Number(p.unit_price)])).toEqual([
      ['Router', 1, 100],
      ['Switch', 3, 50],
      ['Versand (Post)', 1, 12],
    ]);
    expect((await s.db.query('SELECT recipient, state FROM receipt_delivery WHERE receipt_id = $1', [r.id])).rows).toEqual([{ recipient: 'einkauf@kunde.example', state: 'pending' }]);
    // gleicher Anfrageschlüssel: keine zweite Rechnung
    const dup = (await (await shop.req('POST', '/api/v1/shop/orders', order)).json()) as ShopOrderResult;
    expect(dup.orderId).toBe(o.orderId);
    expect((await s.db.query('SELECT count(*)::int AS n FROM shop_order')).rows[0].n).toBe(1);
    // Bemerkung aus dem einfachen Editor (Regel 102): bereinigt, Links zeigen ihre wahre Adresse
    expect((await s.db.query("SELECT text FROM note WHERE owner_type = 'receipt' AND owner_id = $1", [r.id])).rows[0].text).toBe('<p>Bemerkung des Kunden:</p><p>Bitte an den <strong>Empfang</strong>, Plan (https://falsch.example/)</p>');
    const list = (await (await shop.req('GET', '/api/v1/shop/orders')).json()) as ShopOrderSummary[];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ paid: false, payment: 'invoice' });

    // Abmelden, per E-Mail-Link wieder anmelden
    await shop.req('POST', '/api/v1/shop/logout');
    expect((await shop.req('GET', '/api/v1/shop/orders')).status).toBe(401);
    expect((await shop.req('POST', '/api/v1/shop/login', { email: 'einkauf@kunde.example' })).status).toBe(200);
    const login = mails.filter((x) => x.subject === 'Anmeldung im Online-Shop').pop()!;
    expect((await shop.req('POST', '/api/v1/shop/login/confirm', { token: token(login.text) })).status).toBe(200);
    expect((await shop.req('GET', '/api/v1/shop/orders')).status).toBe(200);
  });

  it('Payrexx: Zahlungsseite je Bestellung, bezahlt erst nach Nachfrage bei Payrexx (Rückmeldung wird nicht geglaubt)', async () => {
    const { s, admin, shop, a1 } = await setup();
    await s.db.query("UPDATE system_setting SET value = 'meinefirma' WHERE key = 'receipt_payrexx_instance'");
    const cur = (await (await admin.req('GET', '/api/v1/shop-settings')).json()) as ShopSettings;
    await admin.req('PUT', '/api/v1/shop-settings', { enabled: true, senderUserId: cur.senderUserId, paymentDays: 20, version: cur.version });
    const px = (await (await admin.req('GET', '/api/v1/payrexx-settings')).json()) as { version: number };
    await admin.req('PUT', '/api/v1/payrexx-settings', { secret: 'api-geheim', version: px.version });
    let status = 'waiting';
    const calls: { method: string; url: string; key: string | null; body: string }[] = [];
    shopHooks.payrexxFetch = (async (url: string | URL, init?: RequestInit) => {
      calls.push({ method: init?.method ?? 'GET', url: String(url), key: new Headers(init?.headers).get('X-API-KEY'), body: String(init?.body ?? '') });
      const ref = new URLSearchParams(String(init?.body ?? '')).get('referenceId') ?? calls.find((c) => c.method === 'POST')?.body.match(/referenceId=([0-9a-f-]+)/)?.[1];
      return new Response(JSON.stringify({ status: 'success', data: [{ id: 4711, link: 'https://meinefirma.payrexx.com/?payment=abc', status, amount: 11890, currency: 'CHF', referenceId: ref }] }), { status: 200 });
    }) as typeof fetch;
    expect(((await (await shop.req('GET', '/api/v1/shop/info')).json()) as ShopInfo).payments).toEqual(['invoice', 'payrexx']);
    await registered(shop);
    const cat = (await (await shop.req('GET', '/api/v1/shop/catalog')).json()) as ShopArticle[];
    const variantId = cat.find((a) => a.id === a1.id)!.variants[0]!.id;
    const o = (await (await shop.req('POST', '/api/v1/shop/orders', { items: [{ variantId, quantity: 1 }], payment: 'payrexx', note: '', requestId: 'bestellung-0002' })).json()) as ShopOrderResult;
    // 100 + 10 Versand = 110 + 8.91 MWST = 118.91 → 118.90
    expect(o).toMatchObject({ payment: 'payrexx', payUrl: 'https://meinefirma.payrexx.com/?payment=abc', total: 118.9 });
    expect(calls[0]).toMatchObject({ method: 'POST', key: 'api-geheim' });
    expect(calls[0]!.url).toBe('https://payrexx.test/v1.0/Gateway/?instance=meinefirma');
    expect(new URLSearchParams(calls[0]!.body).get('amount')).toBe('11890');
    // Rückmeldung, Payrexx sagt noch „waiting“ → nicht bezahlt
    const hook = (body: unknown) => fetch(`${s.url}/api/v1/shop/payrexx`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    expect((await hook({ transaction: { referenceId: o.orderId, status: 'confirmed' } })).status).toBe(200);
    let paid = (await s.db.query('SELECT r.payment_status FROM shop_order o JOIN receipt r ON r.id = o.receipt_id WHERE o.id = $1', [o.orderId])).rows[0].payment_status;
    expect(paid).not.toBe('paid');
    status = 'confirmed';
    await hook({ transaction: { referenceId: o.orderId, status: 'confirmed' } });
    await hook({ transaction: { referenceId: o.orderId, status: 'confirmed' } });
    paid = (await s.db.query('SELECT r.payment_status FROM shop_order o JOIN receipt r ON r.id = o.receipt_id WHERE o.id = $1', [o.orderId])).rows[0].payment_status;
    expect(paid).toBe('paid');
    expect((await s.db.query("SELECT count(*)::int AS n FROM payment_transaction WHERE external_ref = 'payrexx:4711'")).rows[0].n).toBe(1);
    const detail = (await (await shop.req('GET', `/api/v1/shop/orders/${o.orderId}`)).json()) as ShopOrderSummary;
    expect(detail).toMatchObject({ paid: true, payUrl: null });
  });

  it('Regel 191: Abos werden nach der Zahlung zum Vertrag, ohne doppelte Rechnung; geliefert wird erst nach der Zahlung', async () => {
    const { s, admin, shop } = await setup();
    const api = admin.api();
    const month = await api.articles.save({ data: article({ title: 'Wartung', price: 50, kind: 'service', billing: 'subscription', billingUnit: 'month' }) });
    const year = await api.articles.save({ data: article({ title: 'Backup', price: 1000, billing: 'subscription', billingUnit: 'year', digital: true }) });
    const meet = await api.articles.save({ data: article({ title: 'Beratung', price: 150, kind: 'service' }) });
    booking.articleId = meet.id;
    booking.variantIds.add(meet.variants[0]!.id);
    await registered(shop);
    const cat = (await (await shop.req('GET', '/api/v1/shop/catalog')).json()) as ShopArticle[];
    expect(cat.find((a) => a.id === month.id)).toMatchObject({ kind: 'service', interval: 'month', appointment: false });
    expect(cat.find((a) => a.id === year.id)).toMatchObject({ kind: 'product', interval: 'year' });
    expect(cat.find((a) => a.id === meet.id)).toMatchObject({ kind: 'service', interval: null, appointment: true });
    const v = (id: string) => cat.find((a) => a.id === id)!.variants[0]!.id;
    const o = (await (await shop.req('POST', '/api/v1/shop/orders', { items: [{ variantId: v(month.id), quantity: 2 }, { variantId: v(year.id), quantity: 1 }, { variantId: v(meet.id), quantity: 3 }], payment: 'invoice', note: '', requestId: 'bestellung-0191' })).json()) as ShopOrderResult;
    // 100 + 1000 + 450 = 1550, MWST 125.55
    expect(o.total).toBe(1675.55);
    const rid = (await s.db.query('SELECT receipt_id::text AS id FROM shop_order WHERE id = $1', [o.orderId])).rows[0].id as string;
    const card = async () => (await (await admin.req('GET', `/api/v1/receipts/${rid}/shop-order`)).json()) as ShopReceiptOrder;

    // vor der Zahlung: kein Vertrag, kein Termin, nicht lieferbar
    expect(await runShopTick(s.db)).toBe(0);
    expect((await s.db.query('SELECT count(*)::int AS n FROM shop_order_item WHERE agreement_id IS NOT NULL')).rows[0].n).toBe(0);
    expect(await card()).toMatchObject({ delivery: 'waiting' });
    expect((await admin.req('PUT', `/api/v1/receipts/${rid}/shop-order`, { delivered: true })).status).toBe(422);

    // von Hand als bezahlt erfasst
    const rec = await api.receipts.get(rid);
    const paidOn = rec.receiptDate;
    await api.receipts.save({ id: rid, expectedVersion: rec.version, data: { ...rec, partialPayments: [{ id: crypto.randomUUID(), date: paidOn, amount: 1675.55, note: '' }], paymentStatus: 'paid', paidOn } } as never);
    expect(await runShopTick(s.db)).toBe(1);
    expect(await runShopTick(s.db)).toBe(0);
    const ags = (await s.db.query(`SELECT a.id::text, a.interval, a.free_months, a.discount_percent, a.auto_invoice, a.auto_send, a.start_date, a.next_invoice_date, a.notice_months, a.payment_days, p.quantity, p.monthly_price, x.receipt_id::text AS receipt, x.period_from
        FROM agreement a JOIN agreement_position p ON p.agreement_id = a.id JOIN agreement_invoice x ON x.agreement_id = a.id WHERE a.id IN (SELECT agreement_id FROM shop_order_item) ORDER BY a.interval`)).rows;
    expect(ags).toHaveLength(2);
    for (const [i, interval] of (['month', 'year'] as const).entries()) {
      const p = shopFirstPeriod(interval, paidOn);
      expect(ags[i]).toMatchObject({ interval, free_months: 0, discount_percent: 0, auto_invoice: true, auto_send: true, start_date: p.from, next_invoice_date: shopSubscriptionStart(p, paidOn).next, notice_months: interval === 'year' ? 3 : 0, payment_days: 20, receipt: rid, period_from: p.from });
    }
    expect((await api.agreements.get(ags[1].id)).periodAmount).toBe(1000);
    expect(booking.calls).toMatchObject([{ quantity: 3 }]);
    const note = (await s.db.query("SELECT title, body FROM notification WHERE title LIKE 'Bezahlt, jetzt liefern%'")).rows;
    expect(note).toHaveLength(1);
    expect(note[0].title).toContain('Kunde AG');
    expect(note[0].body).toContain('2 × Wartung, 1 × Backup');

    // Rechnungslauf am 20. vor der zweiten Periode: nur diese, nicht nochmals die bezahlte
    const next = ags[0].next_invoice_date as string;
    const twentieth = new Date(Date.parse(`${next}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 8) + '20';
    const own = async () => (await s.db.query('SELECT x.period_from, r.status FROM agreement_invoice x JOIN receipt r ON r.id = x.receipt_id WHERE x.agreement_id = ANY($1::uuid[]) AND x.receipt_id <> $2', [ags.map((a) => a.id), rid])).rows;
    const send = { storageDir: '/tmp', keys: new KeyRing(null as never) };
    await runAgreementTick(s.db, `${twentieth.slice(0, 8)}19`, send);
    expect(await own()).toEqual([]);
    await runAgreementTick(s.db, twentieth, send);
    expect(await own()).toMatchObject([{ period_from: next }]);

    // Lieferstand: Karte, Liste, Kunde
    expect(await card()).toMatchObject({ delivery: 'ready', items: [{ title: 'Wartung', agreement: { id: ags[0].id } }, { title: 'Backup' }, { title: 'Beratung', booking: { quantity: 3, booked: 1 } }] });
    const ready = await api.receipts.list({ page: 1, pageSize: 50, filters: { shopDelivery: 'bezahlt, jetzt liefern' } } as never);
    expect(ready.items.map((x) => x.id)).toEqual([rid]);
    expect(((await (await admin.req('PUT', `/api/v1/receipts/${rid}/shop-order`, { delivered: true })).json()) as ShopReceiptOrder).delivery).toBe('delivered');
    const mine = (await (await shop.req('GET', `/api/v1/shop/orders/${o.orderId}`)).json()) as ShopOrderSummary;
    expect(mine).toMatchObject({ paid: true, delivery: 'delivered', bookings: [{ title: 'Beratung', quantity: 3, booked: 1, url: 'https://termin.example.test/t/abc' }] });
  });

  it('Regel 191: Person vor dem Bezahlen wählen, Preis rechnet der Server, Name und Preis auf der Rechnung', async () => {
    const { s, admin, shop } = await setup();
    const meet = await admin.api().articles.save({ data: article({ title: 'Kurs', price: 200, kind: 'service' }) });
    booking.articleId = meet.id;
    booking.variantIds.add(meet.variants[0]!.id);
    const users = (await s.db.query('SELECT id::text FROM app_user ORDER BY created_at, id LIMIT 3')).rows.map((r) => r.id as string);
    booking.people = [{ id: users[0]!, name: 'Ricco', surcharge: null }, { id: users[1]!, name: 'Lea', surcharge: null }, { id: users[2]!, name: 'Reiny', surcharge: { kind: 'percent', value: 50 } }];
    booking.anyone = true;
    await registered(shop);
    const get = async () => ((await (await shop.req('GET', '/api/v1/shop/catalog')).json()) as ShopArticle[]).find((a) => a.id === meet.id)!;
    const a = await get();
    expect(a.variants[0]).toMatchObject({ anyone: true, people: booking.people });
    expect(a.variants[0]).not.toHaveProperty('onlyPersonId');
    const variantId = a.variants[0]!.id;
    const quote = async (items: unknown[]) => (await (await shop.req('POST', '/api/v1/shop/quote', { items })).json()) as ShopQuote;
    // ohne Wahl oder mit unbekannter Person gibt es keinen Preis
    expect((await quote([{ variantId, quantity: 1 }])).unavailable).toEqual([variantId]);
    expect((await quote([{ variantId, quantity: 1, person: crypto.randomUUID() }])).unavailable).toEqual([variantId]);
    const items = [{ variantId, quantity: 2, person: users[2] }, { variantId, quantity: 1, person: 'any', unitPrice: 1 }];
    expect((await quote(items)).lines).toMatchObject([{ title: 'Kurs mit Reiny', quantity: 2, unitPrice: 300, total: 600 }, { title: 'Kurs', quantity: 1, unitPrice: 200 }]);
    const o = (await (await shop.req('POST', '/api/v1/shop/orders', { items, payment: 'invoice', note: '', requestId: 'bestellung-p001' })).json()) as ShopOrderResult;
    const rid = (await s.db.query('SELECT receipt_id::text AS id FROM shop_order WHERE id = $1', [o.orderId])).rows[0].id as string;
    expect((await s.db.query('SELECT title, unit_price::float AS p FROM receipt_position WHERE receipt_id = $1 ORDER BY position', [rid])).rows).toEqual([{ title: 'Kurs mit Reiny', p: 300 }, { title: 'Kurs', p: 200 }]);
    await s.db.query("UPDATE receipt SET payment_status = 'paid', paid_on = receipt_date WHERE id = $1", [rid]);
    expect(await runShopTick(s.db)).toBe(1);
    // Die Terminbuchung nennt die Person selbst, darum dort der Titel ohne Namen
    expect(booking.calls).toMatchObject([{ title: 'Kurs', quantity: 2, personId: users[2], variantId }, { title: 'Kurs', quantity: 1, personId: null, variantId }]);

    // nur noch eine Person: keine Wahl, ihr Zuschlag steckt im Preis; ihre Id geht trotzdem mit
    booking.people = [booking.people[2]!];
    booking.anyone = false;
    expect(await get()).toMatchObject({ variants: [{ people: [], anyone: false, price: 300 }] });
    expect((await quote([{ variantId, quantity: 1, person: users[2] }])).unavailable).toEqual([variantId]);
    expect((await shop.req('POST', '/api/v1/shop/orders', { items: [{ variantId, quantity: 1 }], payment: 'invoice', note: '', requestId: 'bestellung-p002' })).status).toBe(200);
    expect((await s.db.query('SELECT person_id::text AS id, title FROM shop_order_item WHERE unit_price = 300 AND quantity = 1')).rows).toEqual([{ id: users[2], title: 'Kurs' }]);
  });

  it('Regel 191: nur Termine bestellt → nichts zu liefern; storniert → nichts geschieht; Fehler wird einmal gemeldet und wiederholt', async () => {
    const { s, admin, shop, a1 } = await setup();
    const meet = await admin.api().articles.save({ data: article({ title: 'Beratung', price: 150, kind: 'service' }) });
    booking.articleId = meet.id;
    booking.variantIds.add(meet.variants[0]!.id);
    await registered(shop);
    const cat = (await (await shop.req('GET', '/api/v1/shop/catalog')).json()) as ShopArticle[];
    const order = async (id: string, n: string) => {
      const o = (await (await shop.req('POST', '/api/v1/shop/orders', { items: [{ variantId: cat.find((a) => a.id === id)!.variants[0]!.id, quantity: 1 }], payment: 'invoice', note: '', requestId: n })).json()) as ShopOrderResult;
      return (await s.db.query('SELECT receipt_id::text AS id FROM shop_order WHERE id = $1', [o.orderId])).rows[0].id as string;
    };
    const termin = await order(meet.id, 'bestellung-a001');
    const storno = await order(a1.id, 'bestellung-a002');
    await s.db.query("UPDATE receipt SET payment_status = 'paid', paid_on = receipt_date WHERE id = ANY($1::uuid[])", [[termin, storno]]);
    await s.db.query("UPDATE receipt SET status = 'cancelled' WHERE id = $1", [storno]);
    expect(await runShopTick(s.db)).toBe(1);
    expect((await admin.api().receipts.get(termin)).shopDelivery).toBe('appointment');
    expect((await admin.api().receipts.get(storno)).shopDelivery).toBeUndefined();
    expect((await s.db.query("SELECT title FROM notification WHERE title LIKE 'Best%bezahlt%' OR title LIKE 'Bezahlt%'")).rows).toEqual([{ title: 'Bestellung bezahlt: Kunde AG' }]);

    const wartung = await admin.api().articles.save({ data: article({ title: 'Wartung', price: 50, kind: 'service', billing: 'subscription', billingUnit: 'month' }) });
    cat.push(...((await (await shop.req('GET', '/api/v1/shop/catalog')).json()) as ShopArticle[]).filter((a) => a.id === wartung.id));
    const abo = await order(wartung.id, 'bestellung-a003');
    const contact = (await s.db.query('SELECT contact_id::text AS c FROM receipt WHERE id = $1', [abo])).rows[0].c;
    await s.db.query("UPDATE receipt SET payment_status = 'paid', paid_on = receipt_date, contact_id = NULL, billing_address_id = NULL WHERE id = $1", [abo]);
    expect(await runShopTick(s.db, () => undefined)).toBe(0);
    expect(await runShopTick(s.db, () => undefined)).toBe(0);
    expect((await s.db.query("SELECT count(*)::int AS n FROM notification WHERE title LIKE '%nicht fertig verarbeitet%'")).rows[0].n).toBe(1);
    await s.db.query('UPDATE receipt SET contact_id = $2 WHERE id = $1', [abo, contact]);
    expect(await runShopTick(s.db)).toBe(1);
    expect((await s.db.query('SELECT paid_error FROM shop_order WHERE receipt_id = $1', [abo])).rows[0].paid_error).toBeNull();
  });

  it('Herkunft: das Schaufenster darf nur Shop-Routen aufrufen, fremde Herkunft nichts', async () => {
    const { s } = await setup();
    const foreign = new Client(s.url, 'https://boese.example');
    expect((await foreign.req('POST', '/api/v1/shop/login', { email: 'a@b.ch' })).status).toBe(403);
    const shop = new Client(s.url, SHOP);
    expect((await shop.req('POST', '/api/v1/dev/login', { role: 'admin' })).status).toBe(403);
  });
});
