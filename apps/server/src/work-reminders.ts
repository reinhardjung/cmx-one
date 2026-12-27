/**
 * G25: Terminerinnerungen als Benachrichtigung (Glocke) an die teilnehmenden Benutzer – ohne Teilnehmende an den
 * Ersteller. Jede Erinnerung genau einmal je Beginn und Vorlauf; ältere Termine (Beginn > 1 h vorbei) nicht rückwirkend.
 */
import { regionTimeZone } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { withTx, type Db } from './db/pool';

const KEY = `(a.start_date::text || ' ' || coalesce(to_char(a.start_time, 'HH24:MI'), 'ganztägig') || ' ' || a.reminder_minutes::text)`;
const start = () => `((a.start_date + coalesce(a.start_time, '00:00'::time)) AT TIME ZONE '${regionTimeZone()}')`;

export async function runReminderTick(db: Db): Promise<number> {
  return withTx(db, async (tx) => {
    const due = (
      await tx.query(
        `SELECT a.id::text, a.title, a.location, a.all_day, to_char(a.start_date, 'DD.MM.YYYY') AS day, to_char(a.start_time, 'HH24:MI') AS time, a.created_by::text, ${KEY} AS key
           FROM appointment a
          WHERE a.deleted_at IS NULL AND NOT a.archived AND a.reminder_minutes IS NOT NULL
            AND ${start()} - make_interval(mins => a.reminder_minutes) <= now()
            AND ${start()} > now() - interval '1 hour'
            AND a.reminder_sent_key IS DISTINCT FROM ${KEY}
          ORDER BY ${start()}
          LIMIT 200
          FOR UPDATE SKIP LOCKED`,
      )
    ).rows;
    for (const a of due) {
      const users = (await tx.query('SELECT user_id::text FROM appointment_user WHERE appointment_id = $1', [a.id])).rows.map((r) => r.user_id as string);
      const to = users.length ? users : a.created_by ? [a.created_by as string] : [];
      const body = `${a.all_day ? `Ganztägig am ${a.day}` : `Beginnt am ${a.day} um ${a.time}`}${a.location ? ` · ${a.location}` : ''}`;
      for (const u of to) await tx.query('INSERT INTO notification (id, user_id, title, body, href) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), u, `Termin: ${a.title}`.slice(0, 300), body.slice(0, 500), `#/appointments/${a.id}?module=projects`]);
      await tx.query('UPDATE appointment SET reminder_sent_key = $2 WHERE id = $1', [a.id, a.key]);
    }
    return due.length;
  });
}

/** Hintergrund-Worker im Serverprozess (jede Minute). */
export function startReminderWorker(db: Db, log: (m: string) => void, everyMs = 60_000): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const n = await runReminderTick(db);
      if (n) log(`[kalender] ${n} Erinnerung(en) verschickt`);
    } catch (e) {
      log(`[kalender] Erinnerungs-Fehler: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => clearInterval(t);
}
