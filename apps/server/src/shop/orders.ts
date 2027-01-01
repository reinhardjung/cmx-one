/**
 * Was nach der Zahlung einer Shop-Bestellung geschieht (1.1.2027, Reiny, Regel 191), genau einmal je Bestellung:
 *
 * - Abos: je Zahlungsrhythmus ein Vertrag. Die Periode auf der Rechnung der Bestellung ist damit verrechnet, der
 *   Rechnungslauf macht mit der nächsten weiter und verschickt von selbst.
 * - Dienstleistungen mit Termin: Link zur Terminwahl; E-Mail und Erinnerung verschickt die Terminbuchung (Regel 190).
 * - Alles andere: Meldung „bezahlt, jetzt liefern“ an den Absender des Shops.
 *
 * Auslöser ist der Zahlungsstatus der Rechnung, egal woher er kommt (Payrexx, CAMT, von Hand). Darum schaut der Worker
 * jede Minute nach; nach einer Payrexx-Zahlung geht es sofort.
 */
import {
  ApiError,
  emptyAgreement,
  emptyAgreementPosition,
  periodOf,
  shopDelivery,
  shopSubscriptionStart,
  type Agreement,
  type AgreementInput,
  type AgreementInterval,
  type IsoDate,
  type Receipt,
  type ShopReceiptOrder,
} from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { AG, zurichToday } from '../agreements';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { createShopBooking, shopBookings } from '../booking/shop';
import { withTx, type Db, type Queryable, type Tx } from '../db/pool';
import { accessSql, getRecord, requirePerm, saveRecordTx } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { receipts } from '../entities';
import type { Router } from '../http/http';
import { systemActor, userActor } from '../routes/payrexx';
import { ONLY_APPOINTMENTS } from './delivery';

interface Item {
  id: string;
  article_id: string | null;
  variant_id: string | null;
  title: string;
  quantity: number;
  unit_price: number;
  billing_interval: AgreementInterval | null;
  period_from: IsoDate | null;
  period_to: IsoDate | null;
  person_id: string | null;
  person_name: string;
}
/** Titel ohne die Person: die Terminbuchung nennt sie selbst */
const plainTitle = (i: Item) => (i.person_name && i.title.endsWith(` mit ${i.person_name}`) ? i.title.slice(0, -` mit ${i.person_name}`.length) : i.title);
export const bookingKey = (itemId: string) => `shop:${itemId}`;

const notify = (q: Queryable, userId: string, title: string, body: string, receiptId: string) =>
  q.query('INSERT INTO notification (id, user_id, title, body, href) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), userId, title.slice(0, 300), body.slice(0, 500), `#/receipts/${receiptId}?module=business`]);

/** Ein Vertrag für alle Abos desselben Rhythmus; Kündigung wie bei jedem Vertrag (jährlich 3 Monate Frist) */
async function createAgreement(tx: Tx, items: Item[], o: { receiptId: string; contactId: string; paidOn: IsoDate; paymentDays: number }, actor: Actor): Promise<Agreement> {
  const interval = items[0]!.billing_interval!;
  const { start, next } = shopSubscriptionStart({ interval, from: items[0]!.period_from!, to: items[0]!.period_to! }, o.paidOn);
  // Ist ein Artikel inzwischen kein Abo mehr, läuft die bestellte Position trotzdem weiter (ohne Verweis)
  const abo = new Set((await tx.query("SELECT id::text FROM article WHERE id = ANY($1::uuid[]) AND billing = 'subscription'", [items.map((i) => i.article_id).filter(Boolean)])).rows.map((r) => r.id as string));
  const data: AgreementInput = {
    ...emptyAgreement(start),
    title: items.length === 1 ? items[0]!.title.slice(0, 200) : 'Abos aus dem Online-Shop',
    contactId: o.contactId,
    // Der Preis je Jahr ist schon der fertige Jahrespreis, darum kein geschenkter Monat obendrauf
    positions: items.map((i) => ({ ...emptyAgreementPosition(randomUUID()), title: i.title, articleId: i.article_id && abo.has(i.article_id) ? i.article_id : null, quantity: i.quantity, monthlyPrice: interval === 'year' ? i.unit_price / 12 : i.unit_price })),
    interval,
    freeMonths: 0,
    noticeMonths: interval === 'year' ? 3 : 0,
    nextInvoiceDate: next,
    autoSend: true,
    paymentDays: o.paymentDays,
    responsibleUserId: actor.user.id,
  };
  const saved = (await saveRecordTx(tx, AG as never, { data } as never, actor)) as Agreement;
  const first = periodOf({ interval, endDate: null }, start);
  await tx.query('INSERT INTO agreement_invoice (agreement_id, period_from, period_to, receipt_id) VALUES ($1, $2, $3, $4)', [saved.id, first.from, first.to, o.receiptId]);
  await tx.query('UPDATE shop_order_item SET agreement_id = $2 WHERE id = ANY($1::uuid[])', [items.map((i) => i.id), saved.id]);
  return saved;
}

/** Bezahlte Bestellung abarbeiten. true = jetzt erledigt, false = nichts zu tun. */
async function settle(tx: Tx, orderId: string): Promise<boolean> {
  const o = (
    await tx.query(
      `SELECT o.receipt_id::text AS receipt, r.number, r.contact_id::text AS contact, coalesce(r.paid_on::text, '') AS paid_on, c.company, s.sender_user_id::text AS sender, s.payment_days
         FROM shop_order o JOIN receipt r ON r.id = o.receipt_id JOIN shop_customer c ON c.id = o.customer_id CROSS JOIN shop_settings s
        WHERE o.id = $1 AND o.paid_at IS NULL AND r.payment_status = 'paid' AND r.status <> 'cancelled' AND r.deleted_at IS NULL FOR UPDATE OF o`,
      [orderId],
    )
  ).rows[0];
  if (!o) return false;
  const actor = (await userActor(tx, o.sender)) ?? (await systemActor(tx));
  const items = (await tx.query('SELECT id::text, article_id::text, variant_id::text, title, quantity, unit_price, billing_interval, period_from, period_to, person_id::text, person_name FROM shop_order_item WHERE order_id = $1 ORDER BY position', [orderId])).rows as Item[];
  const done: string[] = [];
  for (const interval of ['month', 'year'] as const) {
    const mine = items.filter((i) => i.billing_interval === interval);
    if (!mine.length) continue;
    if (!o.contact) throw new ApiError('validation', 'Der Rechnung fehlt der Kontakt für den Vertrag.');
    const a = await createAgreement(tx, mine, { receiptId: o.receipt, contactId: o.contact, paidOn: o.paid_on || (await zurichToday(tx)), paymentDays: Number(o.payment_days) }, actor);
    done.push(`Vertrag ${a.number} läuft`);
  }
  const deliver: string[] = [];
  for (const i of items) {
    const b = i.article_id && o.contact ? await createShopBooking(tx, { key: bookingKey(i.id), contactId: o.contact, articleId: i.article_id, quantity: i.quantity, receiptId: o.receipt, title: plainTitle(i), personId: i.person_id, variantId: i.variant_id }, actor) : null;
    if (b) {
      await tx.query('UPDATE shop_order_item SET booking_url = $2, booking_embed_url = $3 WHERE id = $1', [i.id, b.url, b.embedUrl]);
      done.push(`Terminwahl für ${i.title} ist beim Kunden`);
    } else deliver.push(`${i.quantity} × ${i.title}`);
  }
  await tx.query('UPDATE shop_order SET paid_at = now(), paid_error = NULL WHERE id = $1', [orderId]);
  await audit(tx, actor, 'receipt', o.receipt, 'update', `${o.number}: Bestellung im Online-Shop bezahlt${done.length ? ` – ${done.join(', ')}` : ''}`);
  const rest = done.length ? ` ${done.join('. ')}.` : '';
  if (deliver.length) await notify(tx, actor.user.id, `Bezahlt, jetzt liefern: ${o.company}`, `${o.number}: ${deliver.join(', ')}.${rest}`, o.receipt);
  else await notify(tx, actor.user.id, `Bestellung bezahlt: ${o.company}`, `${o.number}:${rest || ' Zahlung eingegangen.'}`, o.receipt);
  return true;
}

/** Wie settle, aber ein Fehler bleibt an der Bestellung stehen und wird einmal gemeldet; der nächste Lauf versucht es wieder. */
export async function settleShopOrder(db: Db, orderId: string, log: (m: string) => void = console.error): Promise<boolean> {
  try {
    return await withTx(db, (tx) => settle(tx, orderId));
  } catch (e) {
    const why = (e instanceof ApiError ? [e.message, ...e.fieldErrors.map((f) => f.message)].join(' ') : 'Unerwarteter Fehler im Server.').slice(0, 300);
    log(`[shop] Bestellung ${orderId} nach der Zahlung: ${(e as Error).message}`);
    const o = (
      await db.query(
        `UPDATE shop_order o SET paid_error = $2 FROM receipt r, shop_settings s WHERE o.id = $1 AND r.id = o.receipt_id AND o.paid_at IS NULL AND o.paid_error IS DISTINCT FROM $2
         RETURNING r.id::text AS receipt, r.number, s.sender_user_id::text AS sender`,
        [orderId, why],
      )
    ).rows[0];
    if (o?.sender) await notify(db, o.sender, `Bestellung bezahlt, aber nicht fertig verarbeitet: ${o.number}`, `${why} CMX One versucht es von selbst weiter.`, o.receipt);
    return false;
  }
}

export async function runShopTick(db: Db, log?: (m: string) => void): Promise<number> {
  const ids = (
    await db.query("SELECT o.id::text FROM shop_order o JOIN receipt r ON r.id = o.receipt_id WHERE o.paid_at IS NULL AND r.payment_status = 'paid' AND r.status <> 'cancelled' AND r.deleted_at IS NULL ORDER BY o.created_at LIMIT 50")
  ).rows;
  let n = 0;
  for (const { id } of ids) if (await settleShopOrder(db, id as string, log)) n++;
  return n;
}

/** Hintergrund-Worker: jede Minute bezahlte Bestellungen */
export function startShopWorker(db: Db, log: (m: string) => void, everyMs = 60_000): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const n = await runShopTick(db, log);
      if (n) log(`[shop] ${n} bezahlte Bestellung(en) verarbeitet`);
    } catch (e) {
      log(`[shop] ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => clearInterval(t);
}

/* ------------------------------------------------------------------------------- Karte „Online-Shop“ im Beleg */
async function receiptOrder(q: Queryable, receiptId: string): Promise<ShopReceiptOrder> {
  const o = (
    await q.query(
      `SELECT o.id::text, o.delivered_at, coalesce(u.display_name, '') AS by, coalesce(o.paid_error, '') AS error, r.payment_status = 'paid' AS paid, ${ONLY_APPOINTMENTS} AS only
         FROM shop_order o JOIN receipt r ON r.id = o.receipt_id LEFT JOIN app_user u ON u.id = o.delivered_by WHERE o.receipt_id = $1`,
      [receiptId],
    )
  ).rows[0];
  if (!o) throw new ApiError('not_found', 'Zu diesem Beleg gibt es keine Bestellung.');
  const rows = (
    await q.query('SELECT i.id::text, i.title, i.quantity, a.id::text AS agreement, a.number, i.booking_url FROM shop_order_item i LEFT JOIN agreement a ON a.id = i.agreement_id AND a.deleted_at IS NULL WHERE i.order_id = $1 ORDER BY i.position', [o.id])
  ).rows;
  const booked = new Map((rows.some((r) => r.booking_url) ? await shopBookings(q, receiptId) : []).map((b) => [b.key, b]));
  return {
    delivery: shopDelivery({ paid: o.paid, delivered: !!o.delivered_at, onlyAppointments: o.only }),
    deliveredAt: o.delivered_at ?? null,
    deliveredBy: o.by,
    error: o.error,
    items: rows.map((r) => ({
      title: r.title,
      quantity: r.quantity,
      agreement: r.agreement ? { id: r.agreement, number: r.number } : null,
      booking: r.booking_url ? { quantity: booked.get(bookingKey(r.id))?.quantity ?? r.quantity, booked: booked.get(bookingKey(r.id))?.booked ?? 0 } : null,
    })),
  };
}

export function registerShopOrderRoutes(r: Router, { db }: AppDeps): void {
  const visible = async (q: Queryable, id: string, actor: Actor) => {
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Beleg nicht gefunden.');
    return (await getRecord(q, receipts as never, id, actor)) as Receipt;
  };
  r.get('/api/v1/receipts/:id/shop-order', async (req) => {
    const rec = await visible(db, req.params.id ?? '', actorOf(req));
    return receiptOrder(db, rec.id);
  });
  r.put('/api/v1/receipts/:id/shop-order', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'receipts.write');
    const b = await req.body();
    if (!isRecord(b) || typeof b.delivered !== 'boolean') throw new ApiError('validation', 'Angaben fehlen.');
    return withTx(db, async (tx) => {
      const rec = await visible(tx, req.params.id ?? '', actor);
      const params: unknown[] = [rec.id];
      const may = accessSql(receipts as never, actor, 'write', params);
      if (may && !(await tx.query(`SELECT 1 FROM receipt t WHERE t.id = $1 AND ${may}`, params)).rowCount) throw new ApiError('forbidden', 'Keine Berechtigung für diesen Beleg.');
      const o = await receiptOrder(tx, rec.id);
      if (b.delivered && o.delivery === 'waiting') throw new ApiError('validation', 'Geliefert wird erst, wenn die Rechnung bezahlt ist.');
      if (b.delivered !== (o.delivery === 'delivered')) {
        await tx.query('UPDATE shop_order SET delivered_at = CASE WHEN $2 THEN now() END, delivered_by = CASE WHEN $2 THEN $3::uuid END WHERE receipt_id = $1', [rec.id, b.delivered, actor.user.id]);
        await audit(tx, actor, 'receipt', rec.id, 'update', `${rec.number}: Bestellung ${b.delivered ? 'geliefert' : 'doch nicht geliefert'}`);
      }
      return receiptOrder(tx, rec.id);
    });
  });
}
