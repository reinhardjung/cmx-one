/**
 * Terminbuchung durch Kunden (1.1.2027, Reiny, Regel 190): bei wem gebucht wird, was belegt ist, und das Buchen selbst.
 * Belegt sind alle Termine in CMX One, geplante Meetings, Serientermine aus dem eigenen Kalender und die weiteren Kalender.
 * Gebucht wird je Person nacheinander (Sperre in der Datenbank) und erst nach erneuter Prüfung: Zwei Kunden können nie
 * dieselbe Zeit bekommen. Nach aussen dringt von belegten Zeiten nichts, sie fehlen einfach.
 */
import {
  ApiError, BOOKING_DAYS, BOOKING_DEFAULTS, bookingWhen, busyFromIcs, busyIcs, freeSlots, lightFromPlain, mergeBusy, meetingJoinUrl, regionTimeZone, slaHolidayDates, variantLabel, zoneDay, zoneTime, zurichLocalToIso,
  type Appointment, type AppointmentInput, type BookingPerson, type BookingHours, type Busy, type FreeDay,
} from '@cmx/contracts';
import { randomBytes, randomUUID } from 'node:crypto';
import { audit } from '../audit';
import { decField, type KeyRing } from '../auth/keys';
import { permissionsFor } from '../auth/session';
import { runCalendarSync, userActor } from '../dav/calendar-sync';
import { withTx, type Db, type Queryable, type Tx } from '../db/pool';

import type { Actor } from '../engine/types';
import { loadRecords, removeRecordTx, saveRecordTx } from '../engine/repo';
import { appointments, contactNameSql } from '../entities';
import { notifyUser } from '../mail/ticket-inbound';
import { fetchPublic, type FetchPublic } from '../site-logo/fetch';
import { loadSlaCalendar } from '../sla';

/** nur Tests: Abruf ersetzen, feste Uhrzeit */
export const bookingHooks: { fetch?: FetchPublic; now?: () => number } = {};
export const bookingNow = () => bookingHooks.now?.() ?? Date.now();
/** Artikel (a), für den Kunden einen Termin wählen – wie isBookable */
export const BOOKABLE_SQL = `a.kind = 'service' AND a.booking_minutes IS NOT NULL`;
export const newRoom = () => `cmx-${randomBytes(16).toString('hex')}`;

/* ------------------------------------------------------------------------------- Personen, bei denen gebucht wird */
/** Wer den Artikel anbietet, in seiner Reihenfolge; hat die Variante eigene Personen, gelten nur diese. articleId null = alle Benutzer */
export async function bookingPeople(q: Queryable, articleId: string | null, variantId: string | null = null): Promise<BookingPerson[]> {
  const rows = (
    await q.query(
      `SELECT u.id::text, u.role, u.display_name, p.percent::float8, p.amount::float8,
              (s.enabled AND EXISTS (SELECT 1 FROM booking_hours h WHERE h.user_id = u.id)) IS TRUE AS ready
         FROM app_user u LEFT JOIN booking_settings s ON s.user_id = u.id LEFT JOIN booking_surcharge p ON p.user_id = u.id
         LEFT JOIN (SELECT user_id, position FROM article_variant_booking_user WHERE variant_id = $2::uuid
                    UNION ALL SELECT user_id, position FROM article_booking_user WHERE article_id = $1::uuid AND NOT EXISTS (SELECT 1 FROM article_variant_booking_user WHERE variant_id = $2::uuid)) o ON o.user_id = u.id
        WHERE u.active AND ($1::uuid IS NULL OR o.user_id IS NOT NULL) ORDER BY o.position, lower(u.display_name), u.id`,
      [articleId, variantId],
    )
  ).rows;
  const out: BookingPerson[] = [];
  for (const u of rows)
    out.push({
      id: u.id,
      name: u.display_name,
      ready: u.ready && (await permissionsFor(q, u.id, u.role)).includes('tasks.write'),
      surcharge: u.percent ? { kind: 'percent', value: u.percent } : u.amount ? { kind: 'amount', value: u.amount } : null,
    });
  return out;
}
/**
 * Bei wem sich dieser Termin buchen lässt: die gewählte Person, sonst wer schon Termine dieser Buchung hat, sonst alle, die den
 * Artikel ohne Zuschlag anbieten. Leer = im Moment niemand; es springt nie jemand anders ein.
 */
export async function hostsFor(q: Queryable, b: { article_id: string | null; variant_id: string | null; person_id: string | null; user_id: string | null }, slots: unknown[] = []): Promise<string[]> {
  const fixed = b.person_id ?? (slots.length ? b.user_id : null);
  if (fixed) return (await bookingPeople(q, null)).filter((p) => p.ready && p.id === fixed).map((p) => p.id);
  if (!b.article_id) return [];
  const all = await bookingPeople(q, b.article_id, b.variant_id);
  const normal = all.filter((p) => !p.surcharge);
  return (normal.length ? normal : all).filter((p) => p.ready).map((p) => p.id);
}
export interface BookingVariant {
  id: string;
  /** Name der Variante, bei nur einer leer */
  name: string;
}
/** Varianten, die nicht ausgelaufen sind */
export async function bookingVariants(q: Queryable, articleId: string): Promise<BookingVariant[]> {
  const rows = (await q.query(`SELECT id::text, name, number, size, color FROM article_variant WHERE article_id = $1 AND status <> 'discontinued' ORDER BY position, id`, [articleId])).rows;
  return rows.map((v) => ({ id: v.id, name: rows.length > 1 ? variantLabel({ name: v.name ?? '', number: v.number ?? '', size: v.size ?? '', color: v.color ?? '' }) || 'Variante' : '' }));
}
/** Freie Zeiten aller dieser Personen zusammen */
export async function freeOf(q: Queryable, hosts: string[], minutes: number, except: string | null = null): Promise<HostTimes & { by: Map<string, FreeDay[]> }> {
  const by = new Map<string, FreeDay[]>();
  const days = new Map<string, Set<string>>();
  let leadHours = BOOKING_DEFAULTS.leadHours as number;
  for (const id of hosts) {
    const f = await freeDays(q, id, minutes, except);
    leadHours = f.leadHours;
    by.set(id, f.days);
    for (const d of f.days) days.set(d.day, new Set([...(days.get(d.day) ?? []), ...d.times]));
  }
  return { leadHours, by, days: [...days].sort(([a], [z]) => a.localeCompare(z)).map(([day, times]) => ({ day, times: [...times].sort() })) };
}

/* ------------------------------------------------------------------------------- Belegt */
const MEETING_MS = 60 * 60_000;
export async function busyOf(q: Queryable, userId: string, from: number, to: number, except: string | null = null): Promise<Busy[]> {
  const out: Busy[] = [];
  // ein Tag Reserve: gespeichert ist Ortszeit
  const days = [zoneDay(from - 86_400_000), zoneDay(to + 86_400_000)];
  const appts = (
    await q.query(
      `SELECT a.all_day, to_char(a.start_date, 'YYYY-MM-DD') AS sd, to_char(a.start_time, 'HH24:MI') AS st, to_char(a.end_date, 'YYYY-MM-DD') AS ed, to_char(a.end_time, 'HH24:MI') AS et, to_char(a.end_date + 1, 'YYYY-MM-DD') AS next, s.remote_ics
         FROM appointment a JOIN appointment_user u ON u.appointment_id = a.id AND u.user_id = $1
         LEFT JOIN appointment_sync s ON s.appointment_id = a.id AND s.user_id = $1
        WHERE a.deleted_at IS NULL AND a.end_date >= $2::date AND a.start_date <= $3::date AND a.id IS DISTINCT FROM $4::uuid`,
      [userId, ...days, except],
    )
  ).rows;
  for (const a of appts) {
    // im Kalender als „frei“ eingetragen (z. B. Geburtstag) oder abgesagt
    if (a.remote_ics && /^(TRANSP:TRANSPARENT|STATUS:CANCELLED)\s*$/im.test(a.remote_ics)) continue;
    const ms = (d: string, t: string) => Date.parse(zurichLocalToIso(d, t));
    const start = a.all_day ? ms(a.sd, '00:00') : ms(a.sd, a.st);
    out.push({ start, end: a.all_day ? ms(a.next, '00:00') : Math.max(ms(a.ed, a.et), start + 60_000) });
  }
  // geplante Meetings ohne Kalendereintrag haben keine Dauer: eine Stunde
  const meetings = (
    await q.query(
      `SELECT m.planned_at FROM video_meeting m WHERE m.owner_user_id = $1 AND m.deleted_at IS NULL AND m.state <> 'ended' AND m.planned_at BETWEEN $2 AND $3
          AND NOT EXISTS (SELECT 1 FROM appointment a WHERE a.meeting_id = m.id)`,
      [userId, new Date(from - MEETING_MS), new Date(to)],
    )
  ).rows;
  for (const m of meetings) out.push({ start: new Date(m.planned_at).getTime(), end: new Date(m.planned_at).getTime() + MEETING_MS });
  const ics = (
    await q.query(
      `SELECT k.busy_ics AS ics FROM calendar_sync_skip k JOIN calendar_sync s ON s.user_id = k.user_id AND s.enabled WHERE k.user_id = $1 AND k.busy_ics <> ''
       UNION ALL SELECT busy_ics FROM booking_calendar WHERE user_id = $1 AND busy_ics <> ''`,
      [userId],
    )
  ).rows;
  for (const r of ics) out.push(...busyFromIcs(r.ics, from, to));
  return mergeBusy(out);
}

export interface HostTimes {
  leadHours: number;
  days: FreeDay[];
}
/** Freie Zeiten einer Person; `except` = Termin, der gerade verschoben wird */
export async function freeDays(q: Queryable, userId: string, minutes: number, except: string | null = null): Promise<HostTimes> {
  const now = bookingNow();
  const s = (await q.query('SELECT lead_hours FROM booking_settings WHERE user_id = $1', [userId])).rows[0];
  const hours = (await q.query(`SELECT day, to_char(start_time, 'HH24:MI') AS start, to_char(end_time, 'HH24:MI') AS "end" FROM booking_hours WHERE user_id = $1 ORDER BY day, start_time`, [userId])).rows as BookingHours[];
  const cal = await loadSlaCalendar(q);
  const holidays = new Map<number, Set<string>>();
  const closed = (day: string) => {
    const y = Number(day.slice(0, 4));
    if (!holidays.has(y)) holidays.set(y, slaHolidayDates(y, cal.holidays));
    return holidays.get(y)!.has(day);
  };
  const busy = await busyOf(q, userId, now, now + (BOOKING_DAYS + 2) * 86_400_000, except);
  const leadHours = Number(s?.lead_hours ?? 24);
  return { leadHours, days: freeSlots({ now, minutes, leadHours, hours, busy, closed }) };
}

/* ------------------------------------------------------------------------------- Weitere Kalender und Auffrischen */
const MAX_ICS = 15 * 1024 * 1024;
/** Kalender abrufen und auf Zeitangaben kürzen; die Meldung ist für die Einstellungen gedacht */
export async function readCalendar(url: string): Promise<string> {
  let body: string;
  try {
    const r = await (bookingHooks.fetch ?? fetchPublic)(url, MAX_ICS);
    if (r.status !== 200) throw new Error(`Antwort ${r.status}`);
    body = r.body.toString('utf8');
  } catch (e) {
    throw new ApiError('validation', `Der Kalender ist nicht erreichbar (${(e as Error).message.slice(0, 120)}).`);
  }
  const short = busyIcs(body, bookingNow() - 86_400_000);
  if (short === null) throw new ApiError('validation', 'Unter dieser Adresse liegt kein Kalender. Gemeint ist die Adresse zum Abonnieren, sie endet meist auf .ics.');
  return short;
}
export const calendarUrl = (keys: KeyRing, c: { id: string; url: Buffer }) => decField(keys.sharedKey(), 'booking_calendar', 'url', c.id, c.url);
/** Weitere Kalender abrufen, die älter als `seconds` sind. Scheitert ein Abruf, gelten die zuletzt gelesenen Zeiten weiter. */
export async function refreshCalendars(db: Db, keys: KeyRing, seconds: number, userId: string | null = null): Promise<void> {
  if (!keys.available) return;
  const rows = (
    await db.query(
      `UPDATE booking_calendar SET last_run_at = now() WHERE id IN (SELECT c.id FROM booking_calendar c JOIN booking_settings s ON s.user_id = c.user_id AND s.enabled JOIN app_user u ON u.id = s.user_id AND u.active
         WHERE ($2::uuid IS NULL OR c.user_id = $2) AND (c.last_run_at IS NULL OR c.last_run_at < now() - make_interval(secs => $1)) ORDER BY c.last_run_at NULLS FIRST LIMIT 20 FOR UPDATE OF c SKIP LOCKED) RETURNING id::text, url`,
      [seconds, userId],
    )
  ).rows as { id: string; url: Buffer }[];
  await Promise.all(
    rows.map(async (c) => {
      try {
        await db.query('UPDATE booking_calendar SET busy_ics = $2, last_success_at = now(), error = NULL WHERE id = $1', [c.id, await readCalendar(calendarUrl(keys, c))]);
      } catch (e) {
        await db.query('UPDATE booking_calendar SET error = $2 WHERE id = $1', [c.id, (e as Error).message.slice(0, 300)]);
      }
    }),
  );
}
/** Vor dem Buchen: eigenen Kalender frisch lesen, weitere Kalender, wenn älter als eine Minute; der Kunde wartet höchstens acht Sekunden */
export async function refreshHost(db: Db, keys: KeyRing, userId: string): Promise<void> {
  const synced = (await db.query("SELECT 1 FROM calendar_sync WHERE user_id = $1 AND enabled", [userId])).rowCount;
  const work = Promise.all([synced ? runCalendarSync(db, keys, userId) : null, refreshCalendars(db, keys, 60, userId)]).catch(() => undefined);
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([work, new Promise((r) => (timer = setTimeout(r, 8000)))]);
  clearTimeout(timer);
}

/* ------------------------------------------------------------------------------- Buchungen */
export interface Booking {
  id: string;
  token: string;
  source: 'purchase' | 'open';
  article_id: string | null;
  variant_id: string | null;
  title: string;
  minutes: number;
  meet: boolean;
  room: string;
  quantity: number;
  contact_id: string | null;
  receipt_id: string | null;
  /** vom Kunden gewählt */
  person_id: string | null;
  /** bei wem die Termine stehen */
  user_id: string | null;
  /** Name dazu */
  person: string;
  name: string;
  email: string;
  message: string;
  /** Name des Kontakts in CMX One */
  customer: string;
  /** Beleg storniert oder gelöscht: keine neuen Termine mehr */
  closed: boolean;
}
const BOOKING_SQL = `SELECT b.id::text, b.token::text, b.source, b.article_id::text, b.variant_id::text, b.title, b.minutes, b.meet, b.room, b.quantity, b.contact_id::text, b.receipt_id::text, b.person_id::text, b.user_id::text, coalesce((SELECT u.display_name FROM app_user u WHERE u.id = coalesce(b.person_id, b.user_id)), '') AS person, b.name, b.email, b.message,
    coalesce((SELECT ${contactNameSql('c')} FROM contact c WHERE c.id = b.contact_id), nullif(b.name, ''), b.email) AS customer,
    coalesce((SELECT r.status = 'cancelled' OR r.deleted_at IS NOT NULL FROM receipt r WHERE r.id = b.receipt_id), false) AS closed FROM booking b`;
export const bookingByToken = async (q: Queryable, token: string): Promise<Booking | null> => (await q.query(`${BOOKING_SQL} WHERE b.token = $1`, [token])).rows[0] ?? null;
export const bookingById = async (q: Queryable, id: string): Promise<Booking | null> => (await q.query(`${BOOKING_SQL} WHERE b.id = $1`, [id])).rows[0] ?? null;

export interface Slot {
  position: number;
  appointmentId: string;
  meetingId: string | null;
  sequence: number;
  start: string;
}
/** gewählte Termine, die es im Kalender noch gibt; massgebend ist immer die Zeit im Kalender */
export async function slotsOf(q: Queryable, bookingId: string): Promise<Slot[]> {
  return (
    await q.query(
      `SELECT s.position, s.appointment_id::text, s.meeting_id::text, s.sequence, to_char(a.start_date, 'YYYY-MM-DD') AS d, to_char(a.start_time, 'HH24:MI') AS t
         FROM booking_slot s JOIN appointment a ON a.id = s.appointment_id AND a.deleted_at IS NULL WHERE s.booking_id = $1 ORDER BY a.start_date, a.start_time, s.position`,
      [bookingId],
    )
  ).rows.map((r) => ({ position: r.position, appointmentId: r.appointment_id, meetingId: r.meeting_id, sequence: r.sequence, start: zurichLocalToIso(r.d, r.t ?? '00:00') }));
}

export class SlotTaken extends Error {}
export class NotBookable extends Error {}

export interface BookInput {
  /** bestehende Buchung oder eine neue, die in derselben Transaktion entsteht */
  booking: string | ((tx: Tx) => Promise<string>);
  /** Beginn (ISO, UTC) */
  start: string;
  /** Position des Termins, der verschoben wird */
  move: number | null;
}
/** Termin buchen oder verschieben: Kalendereintrag, Meeting und E-Mails in einem Schritt */
export async function bookSlot(db: Db, config: { publicOrigin: string; meetUrl: string }, i: BookInput): Promise<Booking> {
  return withTx(db, async (tx) => {
    const id = typeof i.booking === 'string' ? i.booking : await i.booking(tx);
    await tx.query('SELECT 1 FROM booking WHERE id = $1 FOR UPDATE', [id]);
    const b = (await bookingById(tx, id))!;
    if (b.closed) throw new NotBookable('Für diesen Kauf lassen sich keine Termine mehr wählen.');
    const slots = await slotsOf(tx, id);
    const hosts = await hostsFor(tx, b, slots);
    if (!hosts.length) throw new NotBookable('Im Moment lassen sich keine Termine buchen.');
    // ab hier bucht bei diesen Personen niemand sonst; immer in derselben Reihenfolge, damit sich zwei Kunden nie gegenseitig sperren
    for (const h of [...hosts].sort()) await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('cmx-booking:' || $1, 0))", [h]);
    const moving = i.move === null ? null : slots.find((s) => s.position === i.move);
    if (moving === undefined) throw new NotBookable('Diesen Termin gibt es nicht mehr.');
    const free = await freeOf(tx, hosts, b.minutes, moving?.appointmentId ?? null);
    if (moving && !canMove(moving.start, free.leadHours)) throw new NotBookable('Dieser Termin lässt sich nicht mehr verschieben. Bitte direkt bei uns melden.');
    const able = hosts.filter((h) => free.by.get(h)!.some((d) => d.times.includes(i.start)));
    const host = able.length > 1 ? await leastBooked(tx, able) : able[0];
    const actor = host && (await userActor(tx, host));
    if (!host || !actor) throw new SlotTaken('Diese Zeit ist inzwischen vergeben. Bitte eine andere wählen.');

    const taken = new Set(slots.map((s) => s.position));
    const position = moving?.position ?? Array.from({ length: b.quantity }, (_, n) => n + 1).find((n) => !taken.has(n));
    if (!position) throw new NotBookable('Alle Termine sind schon gewählt.');
    const end = new Date(Date.parse(i.start) + b.minutes * 60_000);
    const when = { allDay: false, startDate: zoneDay(i.start), startTime: zoneTime(i.start), endDate: zoneDay(end), endTime: zoneTime(end) };
    const title = `${b.title}: ${b.customer}${b.quantity > 1 ? ` (${position}/${b.quantity})` : ''}`.slice(0, 200);

    let appointmentId: string;
    let meetingId = moving?.meetingId ?? null;
    if (moving) {
      const [a] = await loadRecords<Appointment>(tx as never, appointments as never, [moving.appointmentId], actor);
      const { id: _i, version, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, sync: _s, ...data } = a as Appointment & { sync?: unknown };
      const userIds = data.userIds.includes(host) ? data.userIds : [host, ...data.userIds.filter((u) => u !== b.user_id)];
      await saveRecordTx(tx, appointments, { id: a!.id, expectedVersion: version, data: { ...(data as AppointmentInput), ...when, userIds } }, actor);
      appointmentId = a!.id;
      if (meetingId) await tx.query("UPDATE video_meeting SET planned_at = $2, owner_user_id = $3, version = version + 1, updated_at = now() WHERE id = $1 AND state = 'planned'", [meetingId, i.start, host]);
    } else {
      // vorher gelöschter Termin an dieser Stelle: sein Meeting wird nicht mehr gebraucht
      await tx.query("UPDATE video_meeting SET deleted_at = now(), updated_at = now() WHERE state = 'planned' AND deleted_at IS NULL AND id = (SELECT meeting_id FROM booking_slot WHERE booking_id = $1 AND position = $2)", [id, position]);
      if (b.meet && config.meetUrl) {
        meetingId = randomUUID();
        await tx.query('INSERT INTO video_meeting (id, owner_user_id, title, room, planned_at, receipt_id) VALUES ($1, $2, $3, $4, $5, $6)', [meetingId, host, title, b.room, i.start, b.receipt_id]);
        if (b.contact_id) await tx.query('INSERT INTO video_meeting_contact (meeting_id, contact_id, position) VALUES ($1, $2, 0)', [meetingId, b.contact_id]);
        await audit(tx, actor, 'meeting', meetingId, 'create', `Meeting „${title}“ aus der Terminbuchung angelegt`);
      }
      const description = [b.message, meetingId ? `Meeting in CMX One öffnen: ${config.publicOrigin}/#/meetings/${meetingId}?module=meeting` : '', b.source === 'purchase' ? 'Termin zu einem Kauf, vom Kunden gewählt.' : 'Vom Kunden über den Buchungslink gewählt.'].filter(Boolean).join('\n\n');
      const saved = await saveRecordTx(
        tx,
        appointments,
        { data: { title, description: lightFromPlain(description), location: b.meet ? 'Online-Meeting' : '', ...when, userIds: [host], contactIds: b.contact_id ? [b.contact_id] : [], contactId: b.contact_id, projectId: null, meetingId, reminderMinutes: 30 } },
        actor,
      );
      appointmentId = saved.id;
    }
    await tx.query(
      `INSERT INTO booking_slot (booking_id, position, appointment_id, meeting_id, told_start) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (booking_id, position) DO UPDATE SET appointment_id = EXCLUDED.appointment_id, meeting_id = EXCLUDED.meeting_id, told_start = EXCLUDED.told_start, sequence = booking_slot.sequence + 1`,
      [id, position, appointmentId, meetingId, i.start],
    );
    await tx.query('UPDATE booking SET user_id = $2 WHERE id = $1', [id, host]);
    // mehrmals hintereinander verschoben: nur der letzte Stand geht hinaus
    await tx.query("UPDATE booking_mail SET state = 'skipped' WHERE booking_id = $1 AND position = $2 AND state = 'pending'", [id, position]);
    await queueMail(tx, id, moving ? 'moved' : 'confirm', position);
    await queueMail(tx, id, moving ? 'host_moved' : 'host', position);
    await notifyUser(tx, host, moving ? 'Termin verschoben' : 'Neuer Termin gebucht', `${title}: ${when.startDate.split('-').reverse().join('.')}, ${when.startTime}`, `#/appointments/${appointmentId}?module=projects`);
    return { ...b, user_id: host };
  });
}
/** „Egal wer“: wer am wenigsten kommende Kundentermine hat, sonst die Reihenfolge im Artikel */
async function leastBooked(q: Queryable, ids: string[]): Promise<string> {
  const n = new Map(
    (
      await q.query(
        `SELECT b.user_id::text AS id, count(*)::int AS n FROM booking b JOIN booking_slot s ON s.booking_id = b.id JOIN appointment a ON a.id = s.appointment_id AND a.deleted_at IS NULL
          WHERE b.user_id = ANY($1::uuid[]) AND a.start_date >= $2::date GROUP BY 1`,
        [ids, zoneDay(bookingNow())],
      )
    ).rows.map((r) => [r.id as string, r.n as number]),
  );
  return [...ids].sort((a, z) => (n.get(a) ?? 0) - (n.get(z) ?? 0))[0]!;
}
/**
 * Kunde sagt ab: Termin in den Papierkorb, Meeting weg, E-Mails an beide. Die Stelle ist danach wieder frei, zu einem Kauf
 * lässt sich also ein neuer Termin wählen. Geht auch bei storniertem Beleg.
 */
export async function cancelSlot(db: Db, bookingId: string, position: number, actorFor: (tx: Tx) => Promise<Actor>): Promise<void> {
  await withTx(db, async (tx) => {
    await tx.query('SELECT 1 FROM booking WHERE id = $1 FOR UPDATE', [bookingId]);
    const b = (await bookingById(tx, bookingId))!;
    const slot = (await slotsOf(tx, bookingId)).find((s) => s.position === position);
    if (!slot) throw new NotBookable('Diesen Termin gibt es nicht mehr.');
    if (!canMove(slot.start, await leadHoursOf(tx, b.user_id))) throw new NotBookable('Dieser Termin lässt sich nicht mehr absagen. Bitte direkt bei uns melden.');
    await removeRecordTx(tx, appointments as never, slot.appointmentId, await actorFor(tx));
    await tx.query("UPDATE video_meeting SET deleted_at = now(), version = version + 1, updated_at = now() WHERE id = $1 AND state = 'planned' AND deleted_at IS NULL", [slot.meetingId]);
    await tx.query('UPDATE booking_slot SET told_start = NULL, sequence = sequence + 1 WHERE booking_id = $1 AND position = $2', [bookingId, position]);
    // wer selbst absagt, braucht keine Erinnerung an die Terminwahl
    await tx.query('UPDATE booking SET reminded_at = coalesce(reminded_at, now()) WHERE id = $1', [bookingId]);
    await tx.query("UPDATE booking_mail SET state = 'skipped' WHERE booking_id = $1 AND position = $2 AND state = 'pending'", [bookingId, position]);
    await queueMail(tx, bookingId, 'cancelled', position, slot.start);
    await queueMail(tx, bookingId, 'host_cancelled', position, slot.start);
    if (b.user_id) await notifyUser(tx, b.user_id, 'Termin abgesagt', `${b.title}: ${b.customer}, ${bookingWhen(slot.start, b.minutes)}`, b.contact_id ? `#/contacts/${b.contact_id}?module=business` : null);
  });
}
/** Vorlauf der Person, bei der gebucht ist */
export const leadHoursOf = async (q: Queryable, userId: string | null): Promise<number> => Number((await q.query('SELECT lead_hours FROM booking_settings WHERE user_id = $1', [userId])).rows[0]?.lead_hours ?? BOOKING_DEFAULTS.leadHours);
/**
 * Jemand hat einen gebuchten Termin im Kalender verschoben, gelöscht oder zurückgeholt (CMX One, Apple Kalender, Papierkorb): Der
 * Kunde erfährt es per E-Mail. Verglichen wird mit dem Beginn, den er zuletzt erfahren hat, so entgeht kein Weg. Zwei Minuten
 * Ruhe nach der letzten Änderung: Wer sich vertippt und gleich korrigiert, löst nur eine E-Mail aus. Vergangenes bleibt still.
 */
export async function tellCalendarChanges(db: Db): Promise<void> {
  await withTx(db, async (tx) => {
    const now = new Date(bookingNow()).toISOString();
    const rows = (
      await tx.query(
        `SELECT s.booking_id::text, s.position, s.meeting_id::text, s.told_start, (a.id IS NOT NULL AND a.deleted_at IS NULL) AS live, x.start
           FROM booking_slot s JOIN booking b ON b.id = s.booking_id LEFT JOIN appointment a ON a.id = s.appointment_id
           CROSS JOIN LATERAL (SELECT (a.start_date + coalesce(a.start_time, '00:00'::time)) AT TIME ZONE $2 AS start) x
          WHERE (a.id IS NULL OR a.updated_at < now() - interval '2 minutes')
            AND CASE WHEN a.id IS NOT NULL AND a.deleted_at IS NULL THEN x.start IS DISTINCT FROM s.told_start AND (s.told_start > $1 OR (s.told_start IS NULL AND x.start > $1)) ELSE s.told_start > $1 END
          ORDER BY s.booking_id, s.position LIMIT 200 FOR UPDATE OF b, s SKIP LOCKED`,
        [now, regionTimeZone()],
      )
    ).rows;
    for (const r of rows) {
      const start = r.live ? new Date(r.start).toISOString() : null;
      await tx.query('UPDATE booking_slot SET told_start = $3, sequence = sequence + 1 WHERE booking_id = $1 AND position = $2', [r.booking_id, r.position, start]);
      if (r.live) await tx.query("UPDATE video_meeting SET planned_at = $2, deleted_at = NULL, version = version + 1, updated_at = now() WHERE id = $1 AND state = 'planned'", [r.meeting_id, start]);
      else {
        await tx.query("UPDATE video_meeting SET deleted_at = now(), version = version + 1, updated_at = now() WHERE id = $1 AND state = 'planned' AND deleted_at IS NULL", [r.meeting_id]);
        await tx.query('UPDATE booking SET reminded_at = coalesce(reminded_at, now()) WHERE id = $1', [r.booking_id]);
      }
      await tx.query("UPDATE booking_mail SET state = 'skipped' WHERE booking_id = $1 AND position = $2 AND state = 'pending' AND kind NOT LIKE 'host%'", [r.booking_id, r.position]);
      await queueMail(tx, r.booking_id, r.live ? (r.told_start ? 'moved' : 'confirm') : 'cancelled', r.position, r.live ? null : new Date(r.told_start).toISOString());
    }
  });
}
/** Verschieben und Absagen gehen, solange der bisherige Termin weiter weg ist als der Vorlauf */
export const canMove = (start: string, leadHours: number) => Date.parse(start) > bookingNow() + leadHours * 3600_000;
export const joinUrlOf = (config: { meetUrl: string }, b: Pick<Booking, 'room'>, s: Pick<Slot, 'meetingId'>) => (s.meetingId ? meetingJoinUrl(config.meetUrl, b.room) : '');

/* ------------------------------------------------------------------------------- E-Mails vormerken */
export type MailKind = 'invite' | 'reminder' | 'confirm' | 'moved' | 'cancelled' | 'host' | 'host_moved' | 'host_cancelled';
export async function queueMail(q: Queryable, bookingId: string, kind: MailKind, position: number | null = null, start: string | null = null): Promise<void> {
  await q.query('INSERT INTO booking_mail (id, booking_id, kind, position, start) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), bookingId, kind, position, start]);
  kickBookingMail();
}
/** vom Worker gesetzt: bald nach dem Abschluss der Transaktion verschicken statt erst beim nächsten Takt */
export const bookingKick: { run?: () => void } = {};
export const kickBookingMail = () => void (bookingKick.run && setTimeout(bookingKick.run, 1500).unref());
