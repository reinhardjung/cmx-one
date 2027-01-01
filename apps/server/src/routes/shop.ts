/**
 * Online-Shop direkt in CMX One (Reiny 20.12.2026). Das Schaufenster läuft unter shop.<Domain> auf dem CMX-Server und
 * ruft nur die Routen /api/v1/shop/… auf (Origin-Prüfung in app.ts). Kunden haben kein CMX-Konto: Registrierung mit
 * Bestätigung per E-Mail-Link, danach Anmeldung per E-Mail-Link (ohne Passwort). Die Sitzung ist ein Cookie nur für
 * das Schaufenster (HttpOnly, SameSite=Strict); gespeichert wird nur sein SHA-256.
 *
 * - Verkauft werden nur Artikel: Varianten mit „Online-Shop“ aktiver Artikel in der Belegwährung, mit Verkaufspreis.
 * - Bestellung = Rechnung im Namen des Absenders aus den Shop-Einstellungen. CMX versendet sie automatisch über die
 *   Versandwarteschlange der Belege (wie Verträge); geht das nicht, bleibt sie Entwurf und der Absender wird informiert.
 * - Regel 191 (1.1.2027): Produkte und Dienstleistungen, auch Abos; was nach der Zahlung geschieht, steht in shop/orders.ts.
 * - Payrexx: Zahlungsseite je Bestellung; bezahlt wird erst, wenn Payrexx auf Nachfrage „confirmed“ meldet.
 *
 * Einstellungen (nur Administration) unter /api/v1/shop-settings – bewusst ausserhalb von /api/v1/shop/.
 */
import {
  regionInfo,
  ApiError,
  DEFAULT_VAT_PERCENT,
  moduleDefaultCurrency,
  receiptTotals,
  sanitizeRichText,
  shippingGroups,
  shopCartIssues,
  shopDelivery,
  shopFirstPeriod,
  shopInterval,
  shopPositionTitle,
  shopRegisterIssues,
  SHOP_EMAIL_RE,
  SHOP_PAYMENT_TEXT,
  SHOP_SESSION_DAYS,
  SHOP_TOKEN_MINUTES,
  emptyContactInput,
  DEFAULT_ADDRESS_BOOK_ID,
  type IsoDate,
  type Receipt,
  type ReceiptInput,
  type ReceiptPosition,
  type ShopArticle,
  type ShopCartItem,
  type ShopCustomer,
  type ShopInfo,
  type ShopOrderInput,
  type ShopOrderResult,
  type ShopOrderSummary,
  type ShopPayment,
  type ShopQuote,
  type ShopRegisterInput,
  type ShopSettings,
  type ShopSettingsInput,
  cleanLight,
  isLightHtml,
  joinLight,
  lightEmpty,
  lightToPlain,
  variantName,
  zoneDay,
  zoneTime,
  bookingPrice,
  shopPerson,
} from '@cmx/contracts';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { agreementSendTarget, queueAgreementInvoice } from '../agreement-send';
import { recipient, zurichToday } from '../agreements';
import { encField, KeyRing } from '../auth/keys';
import { withTx, type Db, type Queryable, type Tx } from '../db/pool';
import { loadRecords, saveRecordTx } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord } from '../engine/values';
import { contacts, receipts } from '../entities';
import { RawResponse, type Req, type Router } from '../http/http';
import { sendMail } from '../mail/smtp';
import { shopBookings, shopPeople } from '../booking/shop';
import { bookingKey, settleShopOrder } from '../shop/orders';
import { createGateway, PayrexxError } from '../shop/payrexx';
import { bookGateway, payrexxConfigOf, payrexxHooks, systemActor, userActor } from './payrexx';
import { shopAccount, shopMailbox } from '../mail/senders';
import { alarmHooks } from './alarms';
import { objectPath } from './files';
import { loadSettings } from './system';

export const SHOP_COOKIE = 'cmx_shop';
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest();
const round2 = (n: number) => Math.round(n * 100) / 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REQUEST_RE = /^[A-Za-z0-9-]{8,80}$/;

/** Testersatz für den Payrexx-Abruf (gemeinsam mit den Rechnungen, routes/payrexx.ts) */
export const shopHooks = {
  get payrexxFetch(): typeof fetch | undefined {
    return payrexxHooks.fetch;
  },
  set payrexxFetch(f: typeof fetch | undefined) {
    payrexxHooks.fetch = f;
  },
};

/* ------------------------------------------------------------------------------- Bremse je IP */
const hits = new Map<string, number[]>();
const WINDOW = 15 * 60_000;
function throttle(key: string, max: number): void {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < WINDOW);
  if (list.length >= max) throw new ApiError('unavailable', 'Zu viele Versuche. Bitte später erneut.');
  list.push(now);
  hits.set(key, list);
}
export const resetShopThrottle = () => hits.clear();

/* ------------------------------------------------------------------------------- Einstellungen */
interface SettingsRow {
  enabled: boolean;
  sender_user_id: string | null;
  payment_days: number;
  payrexx_secret: Buffer | null;
  version: number;
}
const settingsRow = async (q: Queryable): Promise<SettingsRow> => (await q.query('SELECT * FROM shop_settings WHERE id = 1')).rows[0] as SettingsRow;

export const shopUrl = (config: AppDeps['config']) => config.shopOrigin ?? `${config.publicOrigin}/shop`;

async function requireOpen(q: Queryable): Promise<SettingsRow> {
  const s = await settingsRow(q);
  if (!s.enabled) throw new ApiError('not_found', 'Der Shop ist geschlossen.');
  return s;
}

/* ------------------------------------------------------------------------------- Katalog */
interface CatalogEntry extends ShopArticle {
  imageFileId: string | null;
  /** onlyPersonId = einzige Person, die den Termin anbietet: ohne Wahl, ihr Zuschlag steckt im Preis */
  variantRows: Map<string, { onlyPersonId: string | null; unitId: string | null; title: string }>;
}

async function catalog(q: Queryable, currency: string): Promise<CatalogEntry[]> {
  const arts = (
    await q.query(
      `SELECT a.id::text, a.title, a.description, a.currency, a.vat_percent, a.kind, a.billing, a.billing_unit, a.digital, a.image_file_id::text AS image, a.shipping_cost,
              sm.label AS shipping_method
         FROM article a LEFT JOIN lookup_value sm ON sm.id = a.shipping_method_id
        WHERE a.deleted_at IS NULL AND NOT a.archived AND a.active AND a.currency = $1
          AND EXISTS (SELECT 1 FROM article_variant v WHERE v.article_id = a.id AND v.online_shop AND v.status <> 'discontinued' AND v.sales_price IS NOT NULL)
        ORDER BY lower(a.title)`,
      [currency],
    )
  ).rows;
  if (!arts.length) return [];
  const ids = arts.map((a) => a.id as string);
  const vars = (
    await q.query(
      `SELECT v.id::text, v.article_id::text AS article, v.name, v.number, v.size, v.color, v.unit_id::text AS unit_id, coalesce(u.label, '') AS unit, v.sales_price, v.status
         FROM article_variant v LEFT JOIN lookup_value u ON u.id = v.unit_id
        WHERE v.article_id = ANY($1::uuid[]) AND v.online_shop AND v.status <> 'discontinued' AND v.sales_price IS NOT NULL
        ORDER BY v.position`,
      [ids],
    )
  ).rows;
  const cats = (
    await q.query(
      `SELECT c.article_id::text AS article, l.label FROM article_category c JOIN lookup_value l ON l.id = c.lookup_id WHERE c.article_id = ANY($1::uuid[]) ORDER BY l.sort_order, l.label`,
      [ids],
    )
  ).rows;
  const offers = await shopPeople(q, vars.map((v) => v.id as string));
  return arts.map((a) => {
    const vs = vars.filter((v) => v.article === a.id);
    const offer = (v: { id: string }) => offers.get(v.id);
    const only = (v: { id: string }) => (offer(v)?.people.length === 1 ? offer(v)!.people[0]! : null);
    const physical = a.kind === 'product' && !a.digital;
    return {
      id: a.id,
      title: a.title,
      description: sanitizeRichText(a.description ?? ''),
      categories: cats.filter((c) => c.article === a.id).map((c) => c.label as string),
      hasImage: !!a.image,
      imageFileId: a.image ?? null,
      currency: a.currency,
      vatPercent: a.vat_percent != null ? Number(a.vat_percent) : DEFAULT_VAT_PERCENT,
      kind: a.kind,
      interval: shopInterval({ billing: a.billing, billingUnit: a.billing_unit }),
      appointment: vs.some((v) => offers.has(v.id)),
      digital: !physical,
      shippingMethod: physical ? (a.shipping_method ?? null) : null,
      shippingCost: physical && a.shipping_method ? Number(a.shipping_cost ?? 0) : null,
      variants: vs.map((v) => ({
        people: only(v) ? [] : (offer(v)?.people ?? []),
        anyone: !only(v) && !!offer(v)?.anyone,
        id: v.id,
        name: v.name,
        number: v.number,
        size: v.size,
        color: v.color,
        unit: v.unit,
        price: bookingPrice(Number(v.sales_price), only(v)?.surcharge ?? null),
        available: v.status !== 'unavailable',
        limited: v.status === 'limited',
      })),
      variantRows: new Map(vs.map((v) => [v.id as string, { onlyPersonId: only(v)?.id ?? null, unitId: (v.unit_id as string | null) ?? null, title: [a.title, variantName(v)].filter(Boolean).join(' – ') }])),
    };
  });
}

const publicArticle = ({ imageFileId: _i, variantRows: _v, ...a }: CatalogEntry): ShopArticle => a;

/** Preise, Versand und Summen – dieselbe Rechnung wie später auf dem Beleg (receiptTotals, 5-Rappen-Rundung) */
function quote(cat: CatalogEntry[], items: ShopCartItem[], currency: string, today: IsoDate): { quote: ShopQuote; positions: ReceiptPosition[]; people: { id: string | null; name: string }[] } {
  const lines: ShopQuote['lines'] = [];
  const unavailable: string[] = [];
  const shipItems: { shippingMethod: string | null; shippingCost: number | null; digital: boolean }[] = [];
  const positions: ReceiptPosition[] = [];
  // Person je Zeile (gleiche Reihenfolge wie lines)
  const people: { id: string | null; name: string }[] = [];
  const merged = new Map<string, ShopCartItem>();
  for (const i of items) {
    const key = `${i.variantId}|${i.person ?? ''}`;
    merged.set(key, { ...i, quantity: (merged.get(key)?.quantity ?? 0) + i.quantity });
  }
  for (const { variantId, quantity, person: choice } of merged.values()) {
    const art = cat.find((a) => a.variants.some((v) => v.id === variantId));
    const v = art?.variants.find((x) => x.id === variantId);
    const person = v ? shopPerson(v, choice) : undefined;
    if (!art || !v || !v.available || person === undefined) {
      unavailable.push(variantId);
      continue;
    }
    const unitPrice = bookingPrice(v.price, person?.surcharge ?? null);
    const total = round2(unitPrice * quantity);
    const meta = art.variantRows.get(variantId)!;
    const title = person ? `${meta.title} mit ${person.name}` : meta.title;
    people.push({ id: person?.id ?? meta.onlyPersonId, name: person?.name ?? '' });
    const subscription = art.interval ? shopFirstPeriod(art.interval, today) : null;
    lines.push({ articleId: art.id, variantId, title, quantity, unitPrice, total, vatPercent: art.vatPercent, subscription });
    shipItems.push({ shippingMethod: art.shippingMethod, shippingCost: art.shippingCost, digital: art.digital });
    positions.push({ id: randomUUID(), kind: 'article', title: shopPositionTitle(title, subscription).slice(0, 300), articleId: art.id, variantId, serverId: null, quantity, unitPrice, discountPercent: null, unitId: meta.unitId, vatPercent: art.vatPercent, note: '' });
  }
  const shipping = shippingGroups(shipItems);
  for (const g of shipping) {
    // MWST des Versands: höchster Satz der Artikel dieser Versandart (Nebenleistung)
    const rate = Math.max(0, ...lines.filter((l) => cat.find((a) => a.id === l.articleId)?.shippingMethod === g.method).map((l) => l.vatPercent));
    if (g.cost > 0) positions.push({ id: randomUUID(), kind: 'article', title: `Versand (${g.method})`, articleId: null, variantId: null, serverId: null, quantity: 1, unitPrice: g.cost, discountPercent: null, vatPercent: rate, note: '' });
  }
  const t = receiptTotals({ positions, partialPayments: [], currency, vatIncluded: false });
  return { quote: { currency, lines, shipping, net: t.net, vat: t.vat, total: t.gross, unavailable }, positions, people };
}

/* ------------------------------------------------------------------------------- Kunden und Sitzung */
interface CustomerRow {
  id: string;
  email: string;
  company: string;
  first_name: string;
  last_name: string;
  phone: string;
  street: string;
  zip: string;
  city: string;
  country: string;
  vat_number: string;
  contact_id: string | null;
  organization_id: string | null;
  verified_at: Date | null;
  blocked: boolean;
}
const customerDto = (c: CustomerRow): ShopCustomer => ({ email: c.email, company: c.company, firstName: c.first_name, lastName: c.last_name, street: c.street, zip: c.zip, city: c.city, country: c.country });

async function sessionCustomer(q: Queryable, req: Req): Promise<CustomerRow | null> {
  const t = req.cookies[SHOP_COOKIE];
  if (!t || !/^[A-Za-z0-9_-]{43}$/.test(t)) return null;
  const r = (
    await q.query(
      `SELECT c.* FROM shop_session s JOIN shop_customer c ON c.id = s.customer_id WHERE s.hash = $1 AND s.expires_at > now() AND c.verified_at IS NOT NULL AND NOT c.blocked`,
      [sha(t)],
    )
  ).rows[0];
  return (r as CustomerRow) ?? null;
}
async function requireCustomer(q: Queryable, req: Req): Promise<CustomerRow> {
  const c = await sessionCustomer(q, req);
  if (!c) throw new ApiError('unauthenticated', 'Bitte zuerst anmelden.');
  return c;
}

function cookie(config: AppDeps['config'], value: string, maxAge: number): string {
  return `${SHOP_COOKIE}=${value}; Path=/api/v1/shop; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${config.cookieSecure ? '; Secure' : ''}`;
}
const jsonResponse = (body: unknown, headers: Record<string, string> = {}) =>
  new RawResponse(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }, JSON.stringify(body));

async function newSession(db: Db, config: AppDeps['config'], customerId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.query('DELETE FROM shop_session WHERE customer_id = $1 AND expires_at < now()', [customerId]);
  await db.query(`INSERT INTO shop_session (hash, customer_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))`, [sha(token), customerId, SHOP_SESSION_DAYS]);
  await db.query('UPDATE shop_customer SET last_login_at = now() WHERE id = $1', [customerId]);
  return cookie(config, token, SHOP_SESSION_DAYS * 86400);
}

async function newToken(q: Queryable, customerId: string, purpose: 'verify' | 'login'): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await q.query('DELETE FROM shop_token WHERE customer_id = $1 AND (expires_at < now() OR used_at IS NOT NULL)', [customerId]);
  await q.query(`INSERT INTO shop_token (hash, customer_id, purpose, expires_at) VALUES ($1, $2, $3, now() + make_interval(mins => $4))`, [sha(token), customerId, purpose, SHOP_TOKEN_MINUTES]);
  return token;
}

/** Einmal-Link einlösen: gültig, unbenutzt, passender Zweck → Kunde */
async function redeem(tx: Tx, token: unknown, purpose: 'verify' | 'login'): Promise<string> {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new ApiError('validation', 'Der Link ist ungültig.');
  const r = (await tx.query('UPDATE shop_token SET used_at = now() WHERE hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now() RETURNING customer_id::text', [sha(token), purpose])).rows[0];
  if (!r) throw new ApiError('validation', 'Der Link ist abgelaufen oder wurde schon verwendet. Bitte einen neuen anfordern.');
  return r.customer_id as string;
}

/** E-Mail des Shops (Bestätigung, Anmeldung) vom Absender-Konto des Shops; Fehler nur protokollieren */
async function shopMail(db: Db, keys: KeyRing, s: SettingsRow, to: string, subject: string, text: string, log: (m: string) => void): Promise<void> {
  const smtp = await shopMailbox(db, keys, s.sender_user_id).catch(() => null);
  if (!smtp) return void log('[shop] Kein E-Mail-Versand eingerichtet (Einstellungen → E-Mail-Absender).');
  try {
    await (alarmHooks.transport ?? sendMail)(smtp.cfg, { from: smtp.from, to, subject, text, attachments: [], headers: { 'Auto-Submitted': 'auto-generated' } });
  } catch (e) {
    log(`[shop] E-Mail an Kunden nicht versendet: ${(e as Error).message}`);
  }
}

/** Kontakte zum bestätigten Kunden: vorhandene Person mit derselben E-Mail übernehmen, sonst Firma + Person anlegen */
async function linkContacts(tx: Tx, c: CustomerRow, actor: Actor): Promise<{ contactId: string; organizationId: string | null }> {
  const found = (
    await tx.query(
      `SELECT DISTINCT ct.id::text, ct.organization_id::text AS org FROM contact ct JOIN contact_person cp ON cp.contact_id = ct.id JOIN communication_channel ch ON ch.contact_person_id = cp.id
        WHERE ct.deleted_at IS NULL AND ct.kind = 'person' AND ch.type = 'email' AND lower(ch.value) = lower($1) LIMIT 2`,
      [c.email],
    )
  ).rows;
  if (found.length === 1) return { contactId: found[0]!.id, organizationId: found[0]!.org ?? null };
  const note = (text: string) => [{ id: randomUUID(), subjectId: null, date: zoneDay(), time: zoneTime(), text }];
  const address = { id: randomUUID(), kind: 'business' as const, isDelivery: false, street: c.street, houseNumber: '', addition: '', poBox: '', postalCode: c.zip, city: c.city, countryCode: c.country, region: '', label: '', latitude: null, longitude: null };
  const org = emptyContactInput(actor.user.id, 'organization', DEFAULT_ADDRESS_BOOK_ID);
  org.companyName = c.company;
  org.vatNumber = c.vat_number;
  org.addresses = [address];
  org.notes = note('Über den Online-Shop registriert.');
  const savedOrg = await saveRecordTx(tx, contacts, { data: org, pendingLookups: [] }, actor);
  const p = emptyContactInput(actor.user.id, 'person', DEFAULT_ADDRESS_BOOK_ID);
  p.firstName = c.first_name;
  p.lastName = c.last_name;
  p.organizationId = savedOrg.id;
  // Kontaktdaten einer Person gehören zum Ansprechpartner (nicht zu den allgemeinen Kontaktdaten)
  p.persons = [
    {
      id: randomUUID(),
      isDefault: true,
      salutationId: null,
      firstName: c.first_name,
      lastName: c.last_name,
      jobTitle: '',
      department: '',
      role: '',
      greeting: '',
      birthday: null,
      label: '',
      channels: [{ id: randomUUID(), type: 'email', value: c.email, isDefault: true }, ...(c.phone ? [{ id: randomUUID(), type: 'phone' as const, value: c.phone, isDefault: true }] : [])],
    },
  ];
  p.addresses = [{ ...address, id: randomUUID() }];
  p.notes = note('Über den Online-Shop registriert.');
  const savedPerson = await saveRecordTx(tx, contacts, { data: p, pendingLookups: [] }, actor);
  await audit(tx, actor, 'contact', savedPerson.id, 'create', 'Kontakt aus Registrierung im Online-Shop angelegt');
  return { contactId: savedPerson.id, organizationId: savedOrg.id };
}

/* ------------------------------------------------------------------------------- Payrexx */
/** Zahlung einer Bestellung bei Payrexx nachfragen und bei „confirmed“ als Zahlung verbuchen (einmal je Zahlungsseite) */
export async function refreshPayrexx(db: Db, config: AppDeps['config'], keys: KeyRing, orderId: string): Promise<boolean> {
  const o = (await db.query('SELECT id::text, receipt_id::text AS receipt, payrexx_gateway_id AS gw, payrexx_status FROM shop_order WHERE id = $1', [orderId])).rows[0];
  if (!o?.gw) return false;
  if (o.payrexx_status === 'confirmed') return true;
  const cfg = await payrexxConfigOf(db, config, keys);
  if (!cfg) return false;
  const s = await settingsRow(db);
  const actor = await userActor(db, s.sender_user_id);
  const res = await bookGateway(db, cfg, o.receipt, Number(o.gw), { actor, label: 'Online-Shop' });
  if (res.status !== o.payrexx_status) await db.query('UPDATE shop_order SET payrexx_status = $2 WHERE id = $1', [orderId, res.status.slice(0, 40)]);
  // Vertrag, Terminwahl und Liefermeldung gleich nach der Zahlung (Danke-Seite)
  if (res.booked) await settleShopOrder(db, orderId);
  return res.booked;
}

/* ------------------------------------------------------------------------------- Bestellung */
const notify = (q: Queryable, userId: string, title: string, body: string, href: string) =>
  q.query('INSERT INTO notification (id, user_id, title, body, href) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), userId, title.slice(0, 300), body.slice(0, 500), href]);

function addDays(d: IsoDate, n: number): IsoDate {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

async function orderSummary(q: Queryable, customerId: string, where = '', params: unknown[] = []): Promise<ShopOrderSummary[]> {
  const rows = (
    await q.query(
      `SELECT o.id::text, o.payment, o.payrexx_link, coalesce(r.number, '') AS number, r.receipt_date::text AS date, r.currency, r.payment_status, r.status, r.id::text AS receipt, o.delivered_at IS NOT NULL AS delivered
         FROM shop_order o JOIN receipt r ON r.id = o.receipt_id WHERE o.customer_id = $1 ${where} ORDER BY o.created_at DESC LIMIT 100`,
      [customerId, ...params],
    )
  ).rows;
  if (!rows.length) return [];
  const sys = await systemActor(q);
  const recs = await loadRecords<Receipt>(q, receipts as never, rows.map((r) => r.receipt as string), sys);
  const items = (await q.query('SELECT id::text, order_id::text AS "order", title, quantity, booking_url, booking_embed_url FROM shop_order_item WHERE order_id = ANY($1::uuid[]) ORDER BY position', [rows.map((r) => r.id)])).rows;
  const booked = new Map<string, number>();
  for (const r of rows) if (items.some((i) => i.order === r.id && i.booking_url)) for (const b of await shopBookings(q, r.receipt as string)) booked.set(b.key, b.booked);
  return rows.map((r) => {
    const rec = recs.find((x) => x.id === r.receipt);
    const paid = r.payment_status === 'paid';
    const mine = items.filter((i) => i.order === r.id);
    return {
      id: r.id, number: r.number, date: r.date, total: rec ? receiptTotals(rec).gross : 0, currency: r.currency, payment: r.payment as ShopPayment, paid, payUrl: !paid && r.payment === 'payrexx' ? (r.payrexx_link ?? null) : null,
      delivery: r.status === 'cancelled' && !r.delivered ? null : shopDelivery({ paid, delivered: r.delivered, onlyAppointments: mine.length > 0 && mine.every((i) => i.booking_url) }),
      // storniert oder zurückgebucht: keine Termine mehr anbieten
      bookings: paid && r.status !== 'cancelled' ? mine.filter((i) => i.booking_url).map((i) => ({ title: i.title, quantity: i.quantity, booked: booked.get(bookingKey(i.id)) ?? 0, url: i.booking_url, embedUrl: i.booking_embed_url })) : [],
    };
  });
}

const SHOP_NOTE_MAX = 2000;
/**
 * Bemerkung aus dem einfachen Editor (Regel 102), bereinigt. Der Text kommt von aussen: Links zeigen darum immer ihre
 * wahre Adresse, statt sie hinter einem anderen Text zu verstecken.
 */
function shopNote(v: string): string {
  const t = cleanLight(v);
  if (!isLightHtml(t)) return t;
  const shown = t.replace(/<a(?: href="([^"]*)")?[^>]*>([\s\S]*?)<\/a>/g, (_all, href: string | undefined, text: string) => (!href || text === href ? text : `${text} (${href})`));
  const out = cleanLight(shown);
  return lightEmpty(out) ? '' : out;
}

function orderInput(b: unknown): ShopOrderInput {
  if (!isRecord(b)) throw new ApiError('validation', 'Bestellung fehlt.');
  const err = shopCartIssues(b.items);
  if (err) throw new ApiError('validation', err);
  if (b.payment !== 'invoice' && b.payment !== 'payrexx') throw new ApiError('validation', 'Bitte eine Zahlungsart wählen.');
  if (typeof b.requestId !== 'string' || !REQUEST_RE.test(b.requestId)) throw new ApiError('validation', 'Anfrageschlüssel fehlt.');
  const note = typeof b.note === 'string' ? b.note.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim() : '';
  const clean = shopNote(note);
  if (note.length > SHOP_NOTE_MAX * 5 || lightToPlain(clean).length > SHOP_NOTE_MAX) throw new ApiError('validation', 'Die Bemerkung ist zu lang.');
  return { items: (b.items as ShopCartItem[]).map((i) => ({ variantId: i.variantId, quantity: i.quantity, ...(i.person ? { person: i.person } : {}) })), payment: b.payment, note: clean, requestId: b.requestId };
}

/* ------------------------------------------------------------------------------- Routen */
export function registerShopRoutes(r: Router, { db, config, log: logIn }: AppDeps): void {
  const log = logIn ?? ((m: string) => console.error(m));
  const keys = new KeyRing(config.instanceKey);
  const sendOpts = { storageDir: config.storageDir, keys, config };
  const currencyOf = async (q: Queryable) => moduleDefaultCurrency(await loadSettings(q), 'receipts');
  const ip = (req: Req) => req.ip ?? '-';

  r.get(
    '/api/v1/shop/info',
    async (req): Promise<ShopInfo> => {
      const s = await settingsRow(db);
      const settings = await loadSettings(db);
      const own = (await db.query(`SELECT company_name, display_name, logo_file_id, photo_file_id FROM contact WHERE is_own_company AND kind = 'organization' AND deleted_at IS NULL LIMIT 1`)).rows[0];
      const c = s.enabled ? await sessionCustomer(db, req) : null;
      const payments: ShopPayment[] = ['invoice'];
      if (await payrexxConfigOf(db, config, keys).catch(() => null)) payments.push('payrexx');
      return {
        enabled: s.enabled,
        name: (own?.company_name || own?.display_name || 'Online-Shop') as string,
        hasLogo: !!(own?.logo_file_id ?? own?.photo_file_id),
        currency: moduleDefaultCurrency(settings, 'receipts'),
        region: regionInfo(),
        payments,
        customer: c ? customerDto(c) : null,
      };
    },
    { public: true },
  );

  r.get(
    '/api/v1/shop/catalog',
    async (): Promise<ShopArticle[]> => {
      await requireOpen(db);
      return (await catalog(db, await currencyOf(db))).map(publicArticle);
    },
    { public: true },
  );

  // Bilder: Artikelbild (nur Artikel im Shop) und Logo der eigenen Firma
  const sendFile = async (fileId: string | null): Promise<RawResponse> => {
    const f = fileId ? (await db.query("SELECT storage_key, mime_type FROM file WHERE id = $1 AND deleted_at IS NULL AND mime_type LIKE 'image/%'", [fileId])).rows[0] : null;
    if (!f) throw new ApiError('not_found', 'Kein Bild.');
    const path = objectPath(config.storageDir, f.storage_key as string);
    const st = await stat(path).catch(() => null);
    if (!st) throw new ApiError('not_found', 'Kein Bild.');
    const mime = /^image\/(png|jpeg|webp|gif|avif)$/.test(f.mime_type as string) ? (f.mime_type as string) : 'application/octet-stream';
    return new RawResponse(200, { 'Content-Type': mime, 'Content-Length': String(st.size), 'Cache-Control': 'public, max-age=3600' }, createReadStream(path));
  };
  r.get(
    '/api/v1/shop/images/:id',
    async (req) => {
      await requireOpen(db);
      const id = req.params.id!;
      if (!UUID.test(id)) throw new ApiError('not_found', 'Kein Bild.');
      const a = (await catalog(db, await currencyOf(db))).find((x) => x.id === id);
      return sendFile(a?.imageFileId ?? null);
    },
    { public: true },
  );
  r.get(
    '/api/v1/shop/logo',
    async () => {
      await requireOpen(db);
      const own = (await db.query(`SELECT coalesce(logo_file_id, photo_file_id)::text AS f FROM contact WHERE is_own_company AND kind = 'organization' AND deleted_at IS NULL LIMIT 1`)).rows[0];
      return sendFile(own?.f ?? null);
    },
    { public: true },
  );

  r.post(
    '/api/v1/shop/quote',
    async (req): Promise<ShopQuote> => {
      await requireOpen(db);
      throttle(`quote:${ip(req)}`, 600);
      const b = await req.body();
      const items = isRecord(b) ? b.items : undefined;
      const err = shopCartIssues(items);
      if (err) throw new ApiError('validation', err);
      const cur = await currencyOf(db);
      return quote(await catalog(db, cur), items as ShopCartItem[], cur, await zurichToday(db)).quote;
    },
    { public: true, noCsrf: true },
  );

  /* ----------------------------------------------------------------------------- Konto */
  r.post(
    '/api/v1/shop/register',
    async (req) => {
      const s = await requireOpen(db);
      throttle(`register:${ip(req)}`, 10);
      const b = await req.body();
      const issues = shopRegisterIssues(b);
      if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
      const i = b as ShopRegisterInput;
      const email = i.email.trim().toLowerCase();
      // Antwort immer gleich (keine Auskunft, ob die Adresse schon registriert ist)
      const existing = (await db.query('SELECT * FROM shop_customer WHERE lower(email) = $1', [email])).rows[0] as CustomerRow | undefined;
      const url = shopUrl(config);
      if (existing?.verified_at) {
        if (!existing.blocked) {
          const token = await newToken(db, existing.id, 'login');
          await shopMail(db, keys, s, email, 'Anmeldung im Online-Shop', `Guten Tag\n\nSie sind bereits registriert. Mit diesem Link melden Sie sich an (${SHOP_TOKEN_MINUTES} Minuten gültig):\n\n${url}/#/anmelden?t=${token}\n\nFreundliche Grüsse`, log);
        }
        return { ok: true };
      }
      const id = existing?.id ?? randomUUID();
      const t = (v: string) => v.trim();
      await db.query(
        `INSERT INTO shop_customer (id, email, company, first_name, last_name, phone, street, zip, city, country, vat_number) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (id) DO UPDATE SET company = $3, first_name = $4, last_name = $5, phone = $6, street = $7, zip = $8, city = $9, country = $10, vat_number = $11`,
        [id, email, t(i.company), t(i.firstName), t(i.lastName), t(i.phone), t(i.street), t(i.zip), t(i.city), i.country, t(i.vatNumber)],
      );
      const token = await newToken(db, id, 'verify');
      await shopMail(db, keys, s, email, 'Registrierung im Online-Shop bestätigen', `Guten Tag ${t(i.firstName)} ${t(i.lastName)}\n\nBitte bestätigen Sie Ihre E-Mail-Adresse mit diesem Link (${SHOP_TOKEN_MINUTES} Minuten gültig):\n\n${url}/#/bestaetigen?t=${token}\n\nDanach können Sie im Shop bestellen.\n\nFreundliche Grüsse`, log);
      return { ok: true };
    },
    { public: true, noCsrf: true },
  );

  r.post(
    '/api/v1/shop/verify',
    async (req) => {
      const s = await requireOpen(db);
      throttle(`verify:${ip(req)}`, 30);
      const b = await req.body();
      const customerId = await withTx(db, async (tx) => {
        const id = await redeem(tx, isRecord(b) ? b.token : undefined, 'verify');
        const c = (await tx.query('SELECT * FROM shop_customer WHERE id = $1 FOR UPDATE', [id])).rows[0] as CustomerRow;
        if (c.blocked) throw new ApiError('forbidden', 'Dieses Kundenkonto ist gesperrt.');
        if (!c.verified_at) {
          const actor = (await userActor(tx, s.sender_user_id)) ?? (await systemActor(tx));
          const link = await linkContacts(tx, c, actor);
          await tx.query('UPDATE shop_customer SET verified_at = now(), contact_id = $2, organization_id = $3 WHERE id = $1', [id, link.contactId, link.organizationId]);
          if (s.sender_user_id) await notify(tx, s.sender_user_id, `Neuer Kunde im Online-Shop: ${c.company}`, `${c.first_name} ${c.last_name} (${c.email}) hat sich registriert.`, `#/contacts/${link.contactId}?module=business`);
        }
        return id;
      });
      const setCookie = await newSession(db, config, customerId);
      const c = (await db.query('SELECT * FROM shop_customer WHERE id = $1', [customerId])).rows[0] as CustomerRow;
      return jsonResponse(customerDto(c), { 'Set-Cookie': setCookie });
    },
    { public: true, noCsrf: true },
  );

  r.post(
    '/api/v1/shop/login',
    async (req) => {
      const s = await requireOpen(db);
      throttle(`login:${ip(req)}`, 10);
      const b = await req.body();
      const email = isRecord(b) && typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
      if (!SHOP_EMAIL_RE.test(email)) throw new ApiError('validation', 'Bitte eine gültige E-Mail-Adresse eingeben.', [{ field: 'email', message: 'E-Mail-Adresse ist ungültig.' }]);
      throttle(`login-mail:${email}`, 5);
      const c = (await db.query('SELECT * FROM shop_customer WHERE lower(email) = $1', [email])).rows[0] as CustomerRow | undefined;
      const url = shopUrl(config);
      if (c && !c.blocked) {
        if (c.verified_at) {
          const token = await newToken(db, c.id, 'login');
          await shopMail(db, keys, s, email, 'Anmeldung im Online-Shop', `Guten Tag\n\nMit diesem Link melden Sie sich im Online-Shop an (${SHOP_TOKEN_MINUTES} Minuten gültig):\n\n${url}/#/anmelden?t=${token}\n\nHaben Sie das nicht angefordert, können Sie diese E-Mail ignorieren.\n\nFreundliche Grüsse`, log);
        } else {
          const token = await newToken(db, c.id, 'verify');
          await shopMail(db, keys, s, email, 'Registrierung im Online-Shop bestätigen', `Guten Tag\n\nBitte bestätigen Sie zuerst Ihre E-Mail-Adresse (${SHOP_TOKEN_MINUTES} Minuten gültig):\n\n${url}/#/bestaetigen?t=${token}\n\nFreundliche Grüsse`, log);
        }
      }
      return { ok: true };
    },
    { public: true, noCsrf: true },
  );

  r.post(
    '/api/v1/shop/login/confirm',
    async (req) => {
      await requireOpen(db);
      throttle(`confirm:${ip(req)}`, 30);
      const b = await req.body();
      const customerId = await withTx(db, (tx) => redeem(tx, isRecord(b) ? b.token : undefined, 'login'));
      const c = (await db.query('SELECT * FROM shop_customer WHERE id = $1', [customerId])).rows[0] as CustomerRow;
      if (c.blocked || !c.verified_at) throw new ApiError('forbidden', 'Dieses Kundenkonto ist gesperrt.');
      return jsonResponse(customerDto(c), { 'Set-Cookie': await newSession(db, config, customerId) });
    },
    { public: true, noCsrf: true },
  );

  r.post(
    '/api/v1/shop/logout',
    async (req) => {
      const t = req.cookies[SHOP_COOKIE];
      if (t && /^[A-Za-z0-9_-]{43}$/.test(t)) await db.query('DELETE FROM shop_session WHERE hash = $1', [sha(t)]);
      return jsonResponse({ ok: true }, { 'Set-Cookie': cookie(config, '', 0) });
    },
    { public: true, noCsrf: true },
  );

  /* ----------------------------------------------------------------------------- Bestellungen */
  r.get(
    '/api/v1/shop/orders',
    async (req): Promise<ShopOrderSummary[]> => {
      await requireOpen(db);
      const c = await requireCustomer(db, req);
      return orderSummary(db, c.id);
    },
    { public: true },
  );

  r.get(
    '/api/v1/shop/orders/:id',
    async (req): Promise<ShopOrderSummary> => {
      await requireOpen(db);
      const c = await requireCustomer(db, req);
      const id = req.params.id!;
      if (!UUID.test(id)) throw new ApiError('not_found', 'Bestellung nicht gefunden.');
      // nach der Rückkehr von Payrexx: Zahlungsstand gleich nachfragen
      if ((await db.query("SELECT 1 FROM shop_order WHERE id = $1 AND customer_id = $2 AND payment = 'payrexx'", [id, c.id])).rowCount) {
        await refreshPayrexx(db, config, keys, id).catch((e) => log(`[shop] Payrexx-Abfrage: ${(e as Error).message}`));
      }
      // schon bezahlt, aber noch nicht verarbeitet (der Lauf kommt jede Minute): gleich erledigen
      if ((await db.query("SELECT 1 FROM shop_order o JOIN receipt r ON r.id = o.receipt_id WHERE o.id = $1 AND o.customer_id = $2 AND o.paid_at IS NULL AND r.payment_status = 'paid'", [id, c.id])).rowCount) await settleShopOrder(db, id, log);
      const [o] = await orderSummary(db, c.id, 'AND o.id = $2', [id]);
      if (!o) throw new ApiError('not_found', 'Bestellung nicht gefunden.');
      return o;
    },
    { public: true },
  );

  r.post(
    '/api/v1/shop/orders',
    async (req): Promise<ShopOrderResult> => {
      const s = await requireOpen(db);
      const customer = await requireCustomer(db, req);
      throttle(`order:${customer.id}`, 30);
      const input = orderInput(await req.body());
      const settings = await loadSettings(db);
      const pcfg = await payrexxConfigOf(db, config, keys);
      if (input.payment === 'payrexx' && !pcfg) throw new ApiError('validation', 'Online bezahlen ist gerade nicht möglich. Bitte „Rechnung“ wählen.');
      const actor = await userActor(db, s.sender_user_id);
      if (!actor || !actor.user.permissions.includes('receipts.write')) throw new ApiError('unavailable', 'Der Shop nimmt gerade keine Bestellungen an (Absender fehlt). Bitte später erneut.');
      if (!customer.contact_id) throw new ApiError('unavailable', 'Ihr Kundenkonto ist noch nicht vollständig. Bitte melden Sie sich bei uns.');
      const currency = moduleDefaultCurrency(settings, 'receipts');

      const created = await withTx(db, async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`shop_customer:${customer.id}`]);
        const dup = (await tx.query('SELECT id::text FROM shop_order WHERE customer_id = $1 AND request_id = $2', [customer.id, input.requestId])).rows[0];
        if (dup) return { orderId: dup.id as string, receipt: null as Receipt | null, sent: true, duplicate: true };
        const today = await zurichToday(tx);
        const cat = await catalog(tx, currency);
        const { quote: q, positions, people } = quote(cat, input.items, currency, today);
        if (q.unavailable.length || !q.lines.length) throw new ApiError('conflict', 'Einige Artikel sind nicht mehr erhältlich. Bitte den Warenkorb prüfen.');
        const rcpt = await recipient(tx, customer.contact_id!, actor);
        const target = await agreementSendTarget(tx, customer.contact_id!, actor, await shopAccount(tx, actor.user.id));
        const bank = (await tx.query('SELECT id::text FROM bank_account WHERE is_default AND active AND deleted_at IS NULL AND currency = $1 LIMIT 1', [currency])).rows[0]?.id ?? null;
        const dateText = today.split('-').reverse().join('.');
        const data: ReceiptInput = {
          area: 'sales',
          type: 'invoice',
          origin: 'created',
          originalFileId: null,
          vatIncluded: false,
          manualAmount: null,
          subject: 'Bestellung Online-Shop',
          number: '',
          introText: `Vielen Dank für Ihre Bestellung vom ${dateText} im Online-Shop.${input.payment === 'payrexx' ? ' Sie haben online mit Payrexx bezahlt bzw. erhalten dafür einen Zahlungslink.' : ''}`,
          projectId: null,
          contactId: customer.contact_id,
          billingAddressId: rcpt.addressId,
          postalAddress: rcpt.postal,
          positions,
          receiptDate: today,
          dueDate: addDays(today, s.payment_days),
          validUntil: null,
          servicePeriod: '',
          serviceFrom: null,
          serviceTo: null,
          currency,
          bankAccountId: bank,
          qrStandard: 'auto',
          // nichts zu bezahlen: gilt gleich als bezahlt
          paidOn: q.total > 0 ? null : today,
          paymentStatus: q.total > 0 ? 'open' : 'paid',
          paymentMethod: input.payment === 'payrexx' ? 'Payrexx' : '',
          paymentReason: '',
          paymentTerms: '',
          status: typeof target === 'string' ? 'draft' : 'sent',
          partialPayments: [],
          fileIds: [],
          notes: input.note ? [{ id: randomUUID(), subjectId: null, date: today, time: '', text: isLightHtml(input.note) ? joinLight(['Bemerkung des Kunden:', input.note]) : `Bemerkung des Kunden: ${input.note}` }] : [],
          responsibleUserId: actor.user.id,
        };
        const saved = await saveRecordTx(tx, receipts, { data }, actor);
        const orderId = randomUUID();
        await tx.query('INSERT INTO shop_order (id, customer_id, receipt_id, request_id, payment) VALUES ($1, $2, $3, $4, $5)', [orderId, customer.id, saved.id, input.requestId, input.payment]);
        for (const [n, l] of q.lines.entries())
          await tx.query(
            `INSERT INTO shop_order_item (id, order_id, position, article_id, title, kind, quantity, unit_price, billing_interval, period_from, period_to, person_id, person_name, variant_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
            [randomUUID(), orderId, n, l.articleId, l.title, cat.find((a) => a.id === l.articleId)!.kind, l.quantity, l.unitPrice, l.subscription?.interval ?? null, l.subscription?.from ?? null, l.subscription?.to ?? null, people[n]!.id, people[n]!.name, l.variantId],
          );
        let problem = typeof target === 'string' ? target : null;
        if (!problem) problem = await queueAgreementInvoice(tx, saved, actor, sendOpts, target as Exclude<typeof target, string>, `shop:${orderId}`, 'Online-Shop');
        if (problem) await tx.query('UPDATE shop_order SET send_error = $2 WHERE id = $1', [orderId, problem.slice(0, 300)]);
        await audit(tx, actor, 'receipt', saved.id, 'create', `Bestellung im Online-Shop von ${customer.company} (${customer.email}), ${SHOP_PAYMENT_TEXT[input.payment]}`);
        await notify(
          tx,
          actor.user.id,
          `Neue Bestellung im Online-Shop: ${customer.company}`,
          `Rechnung ${saved.number} über ${q.total.toFixed(2)} ${currency}${problem ? ` – nicht automatisch versendet: ${problem}. Bitte prüfen und versenden.` : ' wurde automatisch versendet.'}`,
          `#/receipts/${saved.id}?module=business`,
        );
        return { orderId, receipt: saved, sent: !problem, duplicate: false, total: q.total };
      });

      let payUrl: string | null = null;
      const existing = (await db.query('SELECT payrexx_link FROM shop_order WHERE id = $1', [created.orderId])).rows[0];
      payUrl = existing?.payrexx_link ?? null;
      if (input.payment === 'payrexx' && !payUrl && pcfg && created.receipt && (created.total ?? 0) > 0) {
        const url = shopUrl(config);
        try {
          const gw = await createGateway(pcfg, {
            amountCents: Math.round((created.total ?? 0) * 100),
            currency,
            referenceId: created.orderId,
            purpose: `Rechnung ${created.receipt.number}`,
            successUrl: `${url}/#/bestellung/${created.orderId}`,
            failedUrl: `${url}/#/bestellung/${created.orderId}`,
            cancelUrl: `${url}/#/bestellung/${created.orderId}`,
            email: customer.email,
            company: customer.company,
            firstName: customer.first_name,
            lastName: customer.last_name,
          });
          payUrl = gw.link || null;
          await db.query('UPDATE shop_order SET payrexx_gateway_id = $2, payrexx_link = $3, payrexx_status = $4 WHERE id = $1', [created.orderId, gw.id, payUrl, gw.status.slice(0, 40)]);
          // auch für den Link „Online bezahlen“ auf der Rechnung: gleicher Betrag → dieselbe Zahlungsseite
          if (payUrl) await db.query('INSERT INTO payrexx_gateway (id, receipt_id, amount_cents, currency, link, status) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING', [gw.id, created.receipt.id, Math.round((created.total ?? 0) * 100), currency, payUrl, gw.status.slice(0, 40)]);
        } catch (e) {
          log(`[shop] Payrexx-Zahlungsseite nicht angelegt: ${e instanceof PayrexxError ? e.message : (e as Error).message}`);
        }
      }
      if (created.receipt?.paymentStatus === 'paid') await settleShopOrder(db, created.orderId, log);
      const [o] = await orderSummary(db, customer.id, 'AND o.id = $2', [created.orderId]);
      return { orderId: created.orderId, number: o?.number ?? '', total: o?.total ?? 0, currency: o?.currency ?? currency, payment: input.payment, payUrl, sent: created.sent };
    },
    { public: true, noCsrf: true },
  );

  /* ----------------------------------------------------------------------------- Einstellungen (Administration) */
  const settingsDto = async (q: Queryable): Promise<ShopSettings> => {
    const s = await settingsRow(q);
    return {
      enabled: s.enabled,
      url: shopUrl(config),
      senderUserId: s.sender_user_id,
      paymentDays: s.payment_days,
      payrexxConfigured: !!s.payrexx_secret,
      payrexxInstance: (await loadSettings(q)).receiptPrint.payrexxInstance,
      payrexxWebhookUrl: `${config.publicOrigin}/api/v1/payrexx/webhook`,
      version: s.version,
    };
  };
  const requireAdmin = (req: Req) => {
    const actor = actorOf(req);
    if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
    return actor;
  };
  r.get('/api/v1/shop-settings', async (req) => {
    requireAdmin(req);
    return settingsDto(db);
  });
  r.put('/api/v1/shop-settings', async (req) => {
    const actor = requireAdmin(req);
    const b = await req.body();
    if (!isRecord(b) || typeof b.enabled !== 'boolean' || typeof b.version !== 'number' || typeof b.paymentDays !== 'number') throw new ApiError('validation', 'Einstellungen fehlen.');
    const input = b as unknown as ShopSettingsInput;
    if (!Number.isInteger(input.paymentDays) || input.paymentDays < 0 || input.paymentDays > 120) throw new ApiError('validation', 'Zahlungsfrist 0 bis 120 Tage.', [{ field: 'paymentDays', message: 'Zahlungsfrist 0 bis 120 Tage.' }]);
    if (input.senderUserId !== null && (typeof input.senderUserId !== 'string' || !UUID.test(input.senderUserId))) throw new ApiError('validation', 'Absender ungültig.');
    if (input.payrexxSecret !== undefined && (typeof input.payrexxSecret !== 'string' || input.payrexxSecret.length > 200 || /[\s\u0000-\u001f]/.test(input.payrexxSecret)))
      throw new ApiError('validation', 'Payrexx-API-Schlüssel ungültig.', [{ field: 'payrexxSecret', message: 'API-Schlüssel ungültig.' }]);
    return withTx(db, async (tx) => {
      const cur = (await tx.query('SELECT version FROM shop_settings WHERE id = 1 FOR UPDATE')).rows[0];
      if (Number(cur.version) !== input.version) throw new ApiError('conflict', 'Die Einstellungen wurden inzwischen geändert. Bitte neu laden.');
      if (input.senderUserId) {
        const sender = await userActor(tx, input.senderUserId);
        if (!sender) throw new ApiError('validation', 'Absender ist kein aktiver Benutzer.', [{ field: 'senderUserId', message: 'Kein aktiver Benutzer.' }]);
        for (const p of ['receipts.write', 'contacts.write'] as const)
          if (!sender.user.permissions.includes(p)) throw new ApiError('validation', 'Der Absender braucht Schreibrechte für Kontakte und Belege.', [{ field: 'senderUserId', message: 'Braucht Schreibrechte für Kontakte und Belege.' }]);
      }
      if (input.enabled && !input.senderUserId) throw new ApiError('validation', 'Zum Freischalten braucht der Shop einen Absender für Rechnungen und E-Mails.', [{ field: 'senderUserId', message: 'Bitte wählen.' }]);
      if (input.payrexxSecret !== undefined) {
        if (!keys.available) throw new ApiError('unavailable', 'Instanzschlüssel fehlt – der API-Schlüssel kann nicht verschlüsselt werden.');
        await tx.query('UPDATE shop_settings SET payrexx_secret = $1 WHERE id = 1', [input.payrexxSecret ? encField(keys.sharedKey(), 'shop_settings', 'payrexx_secret', '1', input.payrexxSecret) : null]);
      }
      await tx.query('UPDATE shop_settings SET enabled = $1, sender_user_id = $2, payment_days = $3, version = version + 1, updated_at = now(), updated_by = $4 WHERE id = 1', [input.enabled, input.senderUserId, input.paymentDays, actor.user.id]);
      await audit(tx, actor, 'settings', actor.user.id, 'update', `Online-Shop: ${input.enabled ? 'freigeschaltet' : 'geschlossen'}${input.payrexxSecret !== undefined ? (input.payrexxSecret ? ', Payrexx-API-Schlüssel gesetzt' : ', Payrexx-API-Schlüssel entfernt') : ''}`);
      return settingsDto(tx);
    });
  });
}


