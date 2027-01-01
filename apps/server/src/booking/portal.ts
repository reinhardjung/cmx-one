/** Abschnitt „Termine“ im Kundenportal (Regel 190): dieselben Seiten wie aus der E-Mail, nur an einem Ort gesammelt. */
import { articleLabelNumber, bookingUrl, bookingWhen, type PortalBooking } from '@cmx/contracts';
import type { Queryable } from '../db/pool';
import { codeOf } from '../routes/article-pages';
import { BOOKABLE_SQL, bookingById, bookingNow, bookingPeople, bookingVariants, canMove, hostsFor, leadHoursOf, slotsOf } from './core';

export async function portalBookings(q: Queryable, origin: string, contactId: string): Promise<PortalBooking[]> {
  const out: PortalBooking[] = [];
  const coming: (PortalBooking & { start: string })[] = [];
  // Buchungen der Firma und ihrer Personen
  const ids = (await q.query('SELECT b.id::text FROM booking b JOIN contact c ON c.id = b.contact_id WHERE c.id = $1 OR c.organization_id = $1 ORDER BY b.created_at DESC LIMIT 100', [contactId])).rows;
  for (const { id } of ids) {
    const b = (await bookingById(q, id))!;
    const url = bookingUrl(origin, b.token);
    const slots = await slotsOf(q, id);
    const left = b.quantity - slots.length;
    if (left > 0 && !b.closed && (await hostsFor(q, b, slots)).length) out.push({ title: left > 1 ? `${b.title} (${left} Termine)` : b.title, when: '', url, action: 'Termin wählen' });
    const lead = await leadHoursOf(q, b.user_id);
    for (const s of slots) if (Date.parse(s.start) + b.minutes * 60_000 > bookingNow()) coming.push({ title: b.title, when: bookingWhen(s.start, b.minutes), url, action: canMove(s.start, lead) ? 'Ändern' : 'Ansehen', start: s.start });
  }
  out.push(...coming.sort((a, z) => a.start.localeCompare(z.start)).map(({ start: _s, ...b }) => b));
  const open = (
    await q.query(
      `SELECT a.id::text, a.title, a.number, coalesce((SELECT json_agg(json_build_object('number', v.number)) FROM article_variant v WHERE v.article_id = a.id), '[]') AS variants
         FROM article a WHERE a.active AND a.booking_open AND a.deleted_at IS NULL AND NOT a.archived AND ${BOOKABLE_SQL} ORDER BY lower(a.title) LIMIT 50`,
    )
  ).rows;
  for (const a of open) {
    let ready = false;
    for (const v of await bookingVariants(q, a.id)) ready ||= (await bookingPeople(q, a.id, v.id)).some((p) => p.ready);
    if (!ready) continue;
    const code = await codeOf(q, a.id, articleLabelNumber(a));
    if (code) out.push({ title: a.title, when: '', url: bookingUrl(origin, code), action: 'Termin buchen' });
  }
  return out;
}
