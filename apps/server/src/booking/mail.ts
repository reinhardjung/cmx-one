/**
 * E-Mails der Terminbuchung (Regel 190): Terminwahl nach dem Kauf, eine einzige Erinnerung, Bestätigung an beide Seiten.
 * Vorgemerkt wird in der Transaktion der Buchung (booking_mail), verschickt im Minutentakt und gleich nach einer Buchung.
 */
import { bookingHostMail, bookingIcs, bookingMail, bookingUrl, BOOKING_REMIND_DAYS, isEmail } from '@cmx/contracts';
import type { KeyRing } from '../auth/keys';
import { withTx, type Db } from '../db/pool';
import { shopMailbox } from '../mail/senders';
import { sendMail, SmtpError } from '../mail/smtp';
import { notifyAdmins, notifyUser } from '../mail/ticket-inbound';
import { bookingById, bookingKick, bookingNow, hostsFor, joinUrlOf, queueMail, refreshCalendars, slotsOf, tellCalendarChanges, type MailKind, type Slot } from './core';

/** nur Tests: Versand ersetzen */
export const bookingMailHooks: { transport?: typeof sendMail } = {};
const MAX_ATTEMPTS = 6;
interface Config {
  publicOrigin: string;
  meetUrl: string;
}
interface MailRow {
  id: string;
  booking_id: string;
  kind: MailKind;
  position: number | null;
  start: string | null;
  attempts: number;
}
/** höchstens eine Meldung je Grund und Tag */
const told = new Map<string, number>();
async function tellAdmins(db: Db, title: string, body: string) {
  if (Date.now() - (told.get(title) ?? 0) < 24 * 3600_000) return;
  told.set(title, Date.now());
  await notifyAdmins(db, title, body);
}
export const resetBookingMail = () => told.clear();

export const companyName = async (db: Db): Promise<string> => {
  const o = (await db.query(`SELECT company_name, display_name FROM contact WHERE is_own_company AND kind = 'organization' AND deleted_at IS NULL LIMIT 1`)).rows[0];
  return o?.company_name || o?.display_name || '';
};

class Later extends Error {}

/** true = verschickt, false = nicht mehr nötig */
async function sendOne(db: Db, config: Config, keys: KeyRing, m: MailRow): Promise<boolean> {
  const b = await bookingById(db, m.booking_id);
  if (!b) return false;
  const slots = await slotsOf(db, b.id);
  const url = bookingUrl(config.publicOrigin, b.token);
  const open = b.closed ? 0 : b.quantity - slots.length;
  const choice = m.kind === 'invite' || m.kind === 'reminder';
  const cancelled = m.kind === 'cancelled' || m.kind === 'host_cancelled';
  const live = slots.find((s) => s.position === m.position);
  // abgesagt und gleich neu gewählt: Die neue Bestätigung genügt
  const slot: Slot | undefined = !cancelled ? live : live || !m.start ? undefined : { position: m.position!, appointmentId: '', meetingId: null, sequence: (await db.query('SELECT sequence FROM booking_slot WHERE booking_id = $1 AND position = $2', [b.id, m.position])).rows[0]?.sequence ?? 1, start: new Date(m.start).toISOString() };
  if (choice ? open <= 0 || (m.kind === 'reminder' && slots.length > 0) : !slot) return false;
  const host = (await hostsFor(db, b, slots))[0];
  // ohne buchbare Zeiten stünde der Kunde vor einer leeren Seite: E-Mail zurückhalten, bis jemand Zeiten festlegt
  if (choice && !host) {
    await tellAdmins(db, 'Terminbuchung: keine buchbaren Zeiten', `${b.customer} wartet auf die Terminwahl für „${b.title}“. ${b.person || 'Wer die Dienstleistung anbietet'} braucht dafür buchbare Zeiten (Einstellungen → Kalender), dann geht die E-Mail von selbst hinaus.`);
    throw new Later('Niemand hat buchbare Zeiten festgelegt.');
  }
  const toHost = m.kind.startsWith('host');
  const person = b.user_id ?? b.person_id ?? host ?? null;
  const to = toHost ? ((await db.query('SELECT email FROM app_user WHERE id = $1 AND active', [person])).rows[0]?.email as string | undefined) : b.email;
  if (!to || !isEmail(to)) throw new SmtpError(toHost ? 'Keine E-Mail-Adresse am Benutzerkonto.' : 'Der Kunde hat keine E-Mail-Adresse.', 'before_data', undefined, true);
  const box = await shopMailbox(db, keys, person);
  if (!box) {
    await tellAdmins(db, 'Terminbuchung: E-Mail nicht verschickt', 'Es ist kein Postfach für den Versand eingerichtet (Einstellungen → E-Mail-Absender).');
    throw new Later('Kein Postfach für den Versand eingerichtet.');
  }
  const company = await companyName(db);
  const joinUrl = slot && !cancelled ? joinUrlOf(config, b, slot) : '';
  const text = toHost
    ? bookingHostMail({ title: b.title, minutes: b.minutes, start: slot!.start, customer: b.customer, email: b.email, change: m.kind === 'host_moved' ? 'moved' : cancelled ? 'cancelled' : 'booked', url: cancelled ? '' : `${config.publicOrigin}/#/appointments/${slot!.appointmentId}?module=projects`, noMeet: b.meet && !joinUrl && !cancelled })
    : bookingMail(m.kind as 'invite', { title: b.title, minutes: b.minutes, meet: b.meet, company, name: b.name, url, open, start: slot?.start ?? null, joinUrl, person: choice && !b.person_id && !slots.length ? '' : b.person });
  const attachments =
    slot && !toHost
      ? [
          {
            name: 'Termin.ics',
            mime: 'text/calendar; charset=utf-8; method=PUBLISH',
            content: Buffer.from(bookingIcs({ person: b.person, uid: `termin-${b.id}-${slot.position}@${new URL(config.publicOrigin).hostname}`, sequence: slot.sequence, cancelled, title: b.title, company, start: slot.start, minutes: b.minutes, joinUrl, url, now: new Date(bookingNow()).toISOString() })),
          },
        ]
      : [];
  await (bookingMailHooks.transport ?? sendMail)(box.cfg, { from: box.from, to, ...text, attachments, headers: { 'Auto-Submitted': 'auto-generated' } });
  return true;
}

/** Fällige E-Mails verschicken; gibt zurück, wie viele hinausgingen */
export async function runBookingMail(db: Db, config: Config, keys: KeyRing): Promise<number> {
  let sent = 0;
  for (let i = 0; i < 100; i++) {
    const m = (
      await db.query(
        `UPDATE booking_mail SET state = 'sending', attempts = attempts + 1, next_at = now() + interval '10 minutes'
          WHERE id = (SELECT id FROM booking_mail WHERE state IN ('pending', 'sending') AND next_at <= now() ORDER BY next_at, created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id::text, booking_id::text, kind, position, start, attempts`,
      )
    ).rows[0] as MailRow | undefined;
    if (!m) break;
    try {
      const ok = await sendOne(db, config, keys, m);
      await db.query("UPDATE booking_mail SET state = $2, sent_at = CASE WHEN $2 = 'sent' THEN now() END, error = NULL WHERE id = $1", [m.id, ok ? 'sent' : 'skipped']);
      if (ok && m.kind === 'invite') await db.query('UPDATE booking SET invited_at = now() WHERE id = $1', [m.booking_id]);
      if (ok) sent++;
    } catch (e) {
      const error = ((e as Error).message || 'Versand fehlgeschlagen').slice(0, 300);
      if (e instanceof Later) await db.query("UPDATE booking_mail SET state = 'pending', attempts = attempts - 1, next_at = now() + interval '15 minutes', error = $2 WHERE id = $1", [m.id, error]);
      // unklar, ob die E-Mail schon draussen ist: nicht wiederholen
      else if (m.attempts < MAX_ATTEMPTS && !(e instanceof SmtpError && (e.permanent || e.phase === 'after_data')))
        await db.query("UPDATE booking_mail SET state = 'pending', next_at = now() + make_interval(mins => $3), error = $2 WHERE id = $1", [m.id, error, 2 ** m.attempts]);
      else {
        await db.query("UPDATE booking_mail SET state = 'failed', error = $2 WHERE id = $1", [m.id, error]);
        const b = await bookingById(db, m.booking_id);
        const what = `E-Mail zu „${b?.title ?? 'Termin'}“ an ${m.kind.startsWith('host') ? 'dich' : (b?.customer ?? 'den Kunden')}: ${error}`;
        const href = b?.contact_id ? `#/contacts/${b.contact_id}?module=business` : null;
        const host = b && (b.user_id ?? (await hostsFor(db, b))[0]);
        if (host) await notifyUser(db, host, 'Terminbuchung: E-Mail nicht verschickt', what, href);
        else await notifyAdmins(db, 'Terminbuchung: E-Mail nicht verschickt', what, href);
      }
    }
  }
  return sent;
}

/** Nach einigen Tagen ohne gewählten Termin genau einmal erinnern */
export async function queueReminders(db: Db): Promise<void> {
  await withTx(db, async (tx) => {
    const due = (
      await tx.query(
        `UPDATE booking b SET reminded_at = now() WHERE b.source = 'purchase' AND b.reminded_at IS NULL AND b.invited_at < now() - make_interval(days => $1)
            AND NOT EXISTS (SELECT 1 FROM booking_slot s JOIN appointment a ON a.id = s.appointment_id AND a.deleted_at IS NULL WHERE s.booking_id = b.id) RETURNING b.id::text`,
        [BOOKING_REMIND_DAYS],
      )
    ).rows;
    for (const b of due) await queueMail(tx, b.id, 'reminder');
  });
}

/** Hintergrund: weitere Kalender alle 15 Minuten lesen, erinnern, E-Mails verschicken */
export function startBookingWorker(db: Db, config: Config, keys: KeyRing, log: (m: string) => void, everyMs = 60_000): () => void {
  let running = false;
  let again = false;
  const tick = async () => {
    if (running) return void (again = true);
    running = true;
    try {
      await refreshCalendars(db, keys, 15 * 60);
      await tellCalendarChanges(db);
      await queueReminders(db);
      const n = await runBookingMail(db, config, keys);
      if (n) log(`[termine] ${n} E-Mail(s) verschickt`);
    } catch (e) {
      log(`[termine] ${(e as Error).message}`);
    } finally {
      running = false;
      if (again) {
        again = false;
        setImmediate(() => void tick());
      }
    }
  };
  bookingKick.run = () => void tick();
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => {
    clearInterval(t);
    bookingKick.run = undefined;
  };
}
