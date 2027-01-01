/** Abschnitt „Termine“ im Kundenportal (Regel 190): dieselben Seiten wie aus der E-Mail, nur an einem Ort gesammelt. */
import { articleLabelNumber, bookingUrl, bookingWhen, type PortalBooking } from '@cmx/contracts';
import type { Queryable } from '../db/pool';
import { codeOf } from '../routes/article-pages';
import { BOOKABLE_SQL, bookingById, bookingNow, canMove, hostFor, slotsOf } from './core';

export async function portalBookings(q: Queryable, origin: string, contactId: string): Promise<PortalBooking[]> {
  const host = await hostFor(q, null);
  const out: PortalBooking[] = [];
  const coming: (PortalBooking & { start: string })[] = [];
  // Buchungen der Firma und ihrer Personen
  const ids = (await q.query('SELECT b.id::text FROM booking b JOIN contact c ON c.id = b.contact_id WHERE c.id = $1 OR c.organization_id = $1 ORDER BY b.created_at DESC LIMIT 100', [contactId])).rows;
  for (const { id } of ids) {
    const b = (await bookingById(q, id))!;
    const url = bookingUrl(origin, b.token);
    const slots = await slotsOf(q, id);
    const left = b.quantity - slots.length;
    if (left > 0 && !b.closed && host) out.push({ title: left > 1 ? `${b.title} (${left} Termine)` : b.title, when: '', url, action: 'Termin wählen' });
    const lead = Number((await q.query('SELECT lead_hours FROM booking_settings WHERE user_id = $1', [b.user_id])).rows[0]?.lead_hours ?? 24);
    for (const s of slots) if (Date.parse(s.start) + b.minutes * 60_000 > bookingNow()) coming.push({ title: b.title, when: bookingWhen(s.start, b.minutes), url, action: !b.closed && canMove(s.start, lead) ? 'Verschieben' : 'Ansehen', start: s.start });
  }
  out.push(...coming.sort((a, z) => a.start.localeCompare(z.start)).map(({ start: _s, ...b }) => b));
  if (!host) return out;
  const open = (
    await q.query(
      `SELECT a.id::text, a.title, a.number, coalesce((SELECT json_agg(json_build_object('number', v.number)) FROM article_variant v WHERE v.article_id = a.id), '[]') AS variants
         FROM article a WHERE a.active AND a.booking_open AND a.deleted_at IS NULL AND NOT a.archived AND ${BOOKABLE_SQL} ORDER BY lower(a.title) LIMIT 50`,
    )
  ).rows;
  for (const a of open) {
    const code = await codeOf(q, a.id, articleLabelNumber(a));
    if (code) out.push({ title: a.title, when: '', url: bookingUrl(origin, code), action: 'Termin buchen' });
  }
  return out;
}
