import { afterEach, describe, expect, it } from 'vitest';
import { type ArticleInput, type ShopArticle, type ShopInfo, type ShopOrderResult, type ShopOrderSummary, type ShopQuote, type ShopSettings } from '@cmx/contracts';
import { alarmHooks } from '../../apps/server/src/routes/alarms';
import { resetShopThrottle, shopHooks } from '../../apps/server/src/routes/shop';
import { Client, startServer } from './helpers';

/** Online-Shop direkt in CMX (Reiny 20.12.2026): Registrierung mit E-Mail-Bestätigung, Bestellung = Rechnung, Payrexx. */
const SHOP = 'https://shop.example.test';
let mails: { to: string; subject: string; text: string }[] = [];

afterEach(() => {
  alarmHooks.transport = undefined;
  shopHooks.payrexxFetch = undefined;
  resetShopThrottle();
  mails = [];
});

const article = (p: Partial<ArticleInput> & { title: string; price: number }): ArticleInput => ({
  title: p.title,
  number: '',
  description: '<p>Beschreibung</p>',
  kind: p.kind ?? 'product',
  billing: 'once',
  billingUnit: null,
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

  it('Herkunft: das Schaufenster darf nur Shop-Routen aufrufen, fremde Herkunft nichts', async () => {
    const { s } = await setup();
    const foreign = new Client(s.url, 'https://boese.example');
    expect((await foreign.req('POST', '/api/v1/shop/login', { email: 'a@b.ch' })).status).toBe(403);
    const shop = new Client(s.url, SHOP);
    expect((await shop.req('POST', '/api/v1/dev/login', { role: 'admin' })).status).toBe(403);
  });
});
