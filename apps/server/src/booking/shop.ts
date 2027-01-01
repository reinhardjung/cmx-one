/**
 * Terminbuchung nach einem Kauf (Regel 190). Der Online-Shop ruft das auf, sobald die Zahlung verbucht ist; die E-Mail mit dem
 * Link, die Erinnerung und die Bestätigung verschickt die Terminbuchung selbst.
 */
import { bookingUrl } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import type { Queryable, Tx } from '../db/pool';
import type { Actor } from '../engine/types';
import { audit } from '../audit';
import { contactEmail } from '../reports/contact-report';
import { BOOKABLE_SQL, newRoom, queueMail } from './core';

/** wie config.publicOrigin */
const origin = () => (process.env.CMX_PUBLIC_ORIGIN || 'http://localhost:5173').replace(/\/$/, '');

/** Artikel, die einen Termin brauchen: Dienstleistungen mit Termindauer */
export async function shopBookable(q: Queryable, articleIds: string[]): Promise<Set<string>> {
  return new Set((await q.query(`SELECT a.id::text FROM article a WHERE a.id = ANY($1::uuid[]) AND ${BOOKABLE_SQL}`, [articleIds])).rows.map((r) => r.id as string));
}

/**
 * Terminwahl zu einer bezahlten Bestellposition anlegen. `key` zählt nur einmal: ein zweiter Aufruf gibt denselben Link zurück
 * und verschickt nichts. Menge 3 = drei Termine. null = der Artikel braucht keinen Termin.
 */
export async function createShopBooking(tx: Tx, i: { key: string; contactId: string; articleId: string; quantity: number; receiptId: string; title: string }, actor: Actor): Promise<{ url: string; embedUrl: string } | null> {
  const links = (token: string) => ({ url: bookingUrl(origin(), token), embedUrl: bookingUrl(origin(), token, true) });
  const known = (await tx.query('SELECT token::text FROM booking WHERE shop_key = $1', [i.key])).rows[0];
  if (known) return links(known.token);
  const a = (await tx.query(`SELECT a.booking_minutes, a.booking_meet, a.title FROM article a WHERE a.id = $1 AND ${BOOKABLE_SQL}`, [i.articleId])).rows[0];
  if (!a) return null;
  const c = (await tx.query('SELECT c.email, c.first_name, c.last_name FROM shop_order o JOIN shop_customer c ON c.id = o.customer_id WHERE o.receipt_id = $1 LIMIT 1', [i.receiptId])).rows[0];
  const person = c ? null : (await tx.query("SELECT first_name, last_name FROM contact WHERE id = $1 AND kind = 'person'", [i.contactId])).rows[0];
  const name = [(c ?? person)?.first_name, (c ?? person)?.last_name].filter(Boolean).join(' ');
  const email = c?.email || (await contactEmail(tx, i.contactId)) || '';
  const id = randomUUID();
  const made = (
    await tx.query(
      `INSERT INTO booking (id, shop_key, source, article_id, title, minutes, meet, room, quantity, contact_id, receipt_id, name, email) VALUES ($1, $2, 'purchase', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (shop_key) DO NOTHING RETURNING token::text`,
      [id, i.key, i.articleId, (i.title || a.title).slice(0, 300), a.booking_minutes, a.booking_meet, newRoom(), Math.min(100, Math.max(1, Math.round(i.quantity) || 1)), i.contactId, i.receiptId, name, email],
    )
  ).rows[0];
  if (!made) return links((await tx.query('SELECT token::text FROM booking WHERE shop_key = $1', [i.key])).rows[0].token);
  await audit(tx, actor, 'receipt', i.receiptId, 'update', `Terminwahl für „${i.title || a.title}“ angelegt`);
  await queueMail(tx, id, 'invite');
  return links(made.token);
}

/** Terminwahlen zu einem Beleg; booked = schon gewählte Termine */
export async function shopBookings(q: Queryable, receiptId: string): Promise<{ key: string; url: string; quantity: number; booked: number }[]> {
  return (
    await q.query(
      `SELECT b.shop_key, b.token::text, b.quantity, (SELECT count(*)::int FROM booking_slot s JOIN appointment a ON a.id = s.appointment_id AND a.deleted_at IS NULL WHERE s.booking_id = b.id) AS booked
         FROM booking b WHERE b.receipt_id = $1 AND b.shop_key IS NOT NULL ORDER BY b.created_at, b.id`,
      [receiptId],
    )
  ).rows.map((r) => ({ key: r.shop_key as string, url: bookingUrl(origin(), r.token), quantity: r.quantity as number, booked: r.booked as number }));
}
