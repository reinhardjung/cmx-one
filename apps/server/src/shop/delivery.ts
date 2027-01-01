/** Lieferstand einer Bestellung aus dem Online-Shop am Beleg (Regel 191). Ohne Entitäten, weil entities.ts ihn braucht. */
import { SHOP_DELIVERY_TEXT, shopDelivery, type Receipt, type ShopDelivery } from '@cmx/contracts';
import type { Queryable } from '../db/pool';

/** Nur Termine bestellt: nichts zu liefern, der Kunde wählt selbst */
export const ONLY_APPOINTMENTS = `coalesce((SELECT bool_and(i.booking_url IS NOT NULL) FROM shop_order_item i WHERE i.order_id = o.id), false)`;
/** Stornierte Rechnungen werden nicht mehr beliefert */
const LIVE = (r: string) => `(${r}.status <> 'cancelled' OR o.delivered_at IS NOT NULL)`;

const text = (k: ShopDelivery) => `'${SHOP_DELIVERY_TEXT[k]} ${k}'`;
/** Spalte „Lieferung“ der Belegliste (Filter, Sortierung), t = receipt */
export const DELIVERY_LIST_SQL = `(SELECT CASE WHEN o.delivered_at IS NOT NULL THEN ${text('delivered')} WHEN t.payment_status <> 'paid' THEN ${text('waiting')} WHEN ${ONLY_APPOINTMENTS} THEN ${text('appointment')} ELSE ${text('ready')} END
  FROM shop_order o WHERE o.receipt_id = t.id AND ${LIVE('t')} LIMIT 1)`;

export async function decorateShopDelivery(recs: Receipt[], q: Queryable): Promise<void> {
  const rows = (
    await q.query(`SELECT o.receipt_id::text AS id, o.delivered_at IS NOT NULL AS delivered, ${ONLY_APPOINTMENTS} AS only FROM shop_order o JOIN receipt r ON r.id = o.receipt_id WHERE o.receipt_id = ANY($1::uuid[]) AND ${LIVE('r')}`, [recs.map((r) => r.id)])
  ).rows;
  for (const x of rows) {
    const r = recs.find((y) => y.id === x.id);
    if (r) r.shopDelivery = shopDelivery({ paid: r.paymentStatus === 'paid', delivered: x.delivered as boolean, onlyAppointments: x.only as boolean });
  }
}
