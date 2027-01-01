import {
  isLightHtml,
  lightFromPlain,
  lightToPlain,
  ApiError,
  busyIcs,
  eventCanonical,
  eventInWindow,
  eventToIcs,
  mergeForeignEventProperties,
  parseEventIcs,
  zurichLocalOf,
  type Appointment,
  type AppointmentInput,
  type CalendarEvent,
  type Role,
  type SyncResolution,
  type SyncRunResult,
} from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { audit } from '../audit';
import { decField, type KeyRing } from '../auth/keys';
import { permissionsFor } from '../auth/session';
import { withTx, type Db, type Queryable } from '../db/pool';
import { appointments } from '../entities';
import { loadRecords, removeRecord, restoreRecord, saveRecordTx } from '../engine/repo';
import type { Actor } from '../engine/types';
import { deletedRecords } from '../platform/auto-entry';
import { davAllowHttp } from './address-sync';
import { CalDavClient, DavError, type DavCard } from './carddav';

/**
 * Phase 6 (G25): Abgleich der eigenen Termine mit dem persönlichen Stalwart-Kalender (CalDAV).
 * Gleiche Grundsätze wie beim Adressbuch (1.12): nie still überschreiben. Geändert hat, wessen gemeinsamer Inhalt
 * (eventCanonical) vom Stand des letzten Abgleichs abweicht. Nur eine Seite geändert → übertragen; beide
 * unterschiedlich → Konflikt bis zum Entscheid im Termin. Schreiben nur bedingt (If-Match/If-None-Match), fremde
 * Angaben im Kalender bleiben erhalten. Im Kalender gelöscht = Absage: der Benutzer nimmt nicht mehr teil (war er
 * der einzige, liegt der Termin danach im Papierkorb). Serientermine werden nicht übernommen.
 */
export const calendarHooks: { client?: (cfg: { url: string; username: string; password: string }) => CalDavClient; today?: () => string } = {};

const LEASE_MINUTES = 10;
/** UID der in CMX angelegten Termine im Kalender */
const OWN_UID = /^urn:uuid:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
/** Zeitstempel immer von der Datenbank (gleiche Uhr wie updated_at der Termine) */
const NOW = Symbol('now');
const assign = (fields: Record<string, unknown>, from: number) => {
  const sql: string[] = [];
  const vals: unknown[] = [];
  for (const [k, v] of Object.entries(fields)) {
    if (v === NOW) sql.push(`${k} = now()`);
    else {
      vals.push(v);
      sql.push(`${k} = $${from + vals.length - 1}`);
    }
  }
  return { sql: sql.join(', '), vals };
};

interface SyncRow {
  user_id: string;
  enabled: boolean;
  url: string;
  username: string;
  password: Buffer | null;
}
interface Binding {
  appointment_id: string;
  href: string;
  uid: string;
  etag: string | null;
  fingerprint: string;
  remote_ics: string | null;
  state: 'synced' | 'pending' | 'conflict' | 'failed';
  conflict_kind: 'changed' | 'remote_deleted' | 'local_deleted' | null;
  conflict_etag: string | null;
  conflict_ics: string | null;
  /** ISO-Text (Typparser timestamptz) */
  synced_at: string | null;
}

export const calendarPassword = (keys: KeyRing, userId: string, sealed: Buffer | null) => (sealed ? decField(keys.sharedKey(), 'calendar_sync', 'password', userId, sealed) : '');

export function calDavClient(keys: KeyRing, s: Pick<SyncRow, 'user_id' | 'url' | 'username' | 'password'>): CalDavClient {
  const cfg = { url: s.url, username: s.username, password: calendarPassword(keys, s.user_id, s.password) };
  return calendarHooks.client?.(cfg) ?? new CalDavClient(cfg, davAllowHttp());
}

/** Änderungen des Abgleichs laufen im Namen des Benutzers selbst (mit seinen Rechten); inaktive Benutzer: kein Abgleich. */
export async function userActor(q: Queryable, userId: string): Promise<Actor | null> {
  const u = (await q.query('SELECT id::text, display_name, email, role, active FROM app_user WHERE id = $1', [userId])).rows[0];
  if (!u?.active) return null;
  return { user: { id: u.id, displayName: u.display_name, email: u.email, role: u.role as Role, permissions: await permissionsFor(q, u.id, u.role as Role) }, ip: null };
}

/* ------------------------------------------------------------------------------- Termine ↔ Kalendereinträge */
type EventFields = Omit<CalendarEvent, 'uid'>;
export const eventOf = (a: Pick<Appointment, 'title' | 'description' | 'location' | 'allDay' | 'startDate' | 'startTime' | 'endDate' | 'endTime'>): EventFields => ({
  title: a.title,
  // Kalender kennen nur Text
  description: lightToPlain(a.description),
  location: a.location,
  allDay: a.allDay,
  startDate: a.startDate,
  startTime: a.allDay ? '' : a.startTime,
  endDate: a.endDate,
  endTime: a.allDay ? '' : a.endTime,
});
export const renderEvent = (a: Appointment, uid: string) => eventToIcs(eventOf(a), uid, a.updatedAt);
export const canonOfIcs = (ics: string | null) => {
  const p = ics ? parseEventIcs(ics) : null;
  return p?.ok ? eventCanonical(p.event) : '';
};

const inputOf = (a: Appointment): AppointmentInput => {
  const d = structuredClone(a) as Partial<Appointment>;
  for (const k of ['id', 'version', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'deletedAt', 'archived', 'sync'] as const) delete (d as Record<string, unknown>)[k];
  return d as AppointmentInput;
};

/** Kalender-Stand auf einen Termin anwenden (oder neu anlegen). Nur gemeinsame Felder; Teilnehmende bleiben, der Benutzer nimmt teil. */
async function applyEvent(db: Db, actor: Actor, ev: EventFields | CalendarEvent, existing: Appointment | null, createId?: string): Promise<Appointment> {
  const base: AppointmentInput = existing
    ? inputOf(existing)
    : { title: '', description: '', location: '', allDay: false, startDate: ev.startDate, startTime: '', endDate: ev.endDate, endTime: '', userIds: [], contactIds: [], contactId: null, projectId: null, meetingId: null, reminderMinutes: null };
  // Text im Kalender unverändert (bis auf Leerraum): Formatierung in CMX behalten
  const same = existing && isLightHtml(existing.description) && lightToPlain(existing.description).trim() === ev.description.trim();
  const data: AppointmentInput = { ...base, ...eventOf(ev), description: same ? existing.description : lightFromPlain(ev.description), userIds: base.userIds.includes(actor.user.id) ? base.userIds : [...base.userIds, actor.user.id] };
  return withTx(db, async (tx) => {
    const saved = await saveRecordTx(tx, appointments, { id: existing?.id, expectedVersion: existing?.version, data }, actor, createId ? { createId } : {});
    // neu aus dem Kalender: UID merken (Wiederzuordnung nach erneuter Einrichtung)
    if (!existing && 'uid' in ev && !OWN_UID.test(String(ev.uid))) await tx.query('UPDATE appointment SET ical_uid = $2 WHERE id = $1', [saved.id, String(ev.uid).slice(0, 500)]);
    return saved;
  });
}

/** Absage aus dem Kalender: Benutzer aus den Teilnehmenden entfernen; war er der einzige, Termin in den Papierkorb. */
async function decline(db: Db, actor: Actor, a: Appointment): Promise<void> {
  const others = a.userIds.filter((x) => x !== actor.user.id);
  if (!others.length) await removeRecord(db, appointments as never, a.id, actor);
  else await withTx(db, (tx) => saveRecordTx(tx, appointments, { id: a.id, expectedVersion: a.version, data: { ...inputOf(a), userIds: others } }, actor));
}

const errText = (e: unknown) => (e instanceof DavError || e instanceof ApiError ? e.message : 'Unerwarteter Fehler.').slice(0, 300);
const zurichToday = () => calendarHooks.today?.() ?? zurichLocalOf(Date.now()).date;

/* ------------------------------------------------------------------------------- Ein Durchlauf */
interface Counter {
  pulled: number;
  pushed: number;
  deleted: number;
  conflicts: number;
  failed: number;
  skipped: number;
  notes: string[];
}

async function syncCalendar(db: Db, dav: CalDavClient, actor: Actor, n: Counter): Promise<void> {
  const userId = actor.user.id;
  const today = zurichToday();
  const remote = new Map((await dav.list()).map((e) => [e.href, e.etag]));
  const binds = (await db.query('SELECT * FROM appointment_sync WHERE user_id = $1', [userId])).rows as Binding[];
  const byHref = new Map(binds.map((b) => [b.href, b]));
  const skips = new Map((await db.query('SELECT href, etag FROM calendar_sync_skip WHERE user_id = $1', [userId])).rows.map((r) => [r.href as string, r.etag as string]));
  const mine = (await db.query('SELECT a.id::text FROM appointment a JOIN appointment_user u ON u.appointment_id = a.id AND u.user_id = $1 WHERE a.deleted_at IS NULL', [userId])).rows.map((r) => r.id as string);
  const recs = new Map((await loadRecords<Appointment>(db, appointments as never, [...new Set([...mine, ...binds.map((b) => b.appointment_id)])], actor)).map((a) => [a.id, a]));
  const alive = (id: string) => {
    const a = recs.get(id);
    return a && !a.deletedAt && a.userIds.includes(userId) ? a : null;
  };

  const need = [...remote].filter(([href, etag]) => {
    const b = byHref.get(href);
    if (!b) return skips.get(href) !== etag;
    return b.state === 'conflict' ? b.conflict_etag !== etag : b.etag !== etag;
  });
  const items = new Map<string, DavCard>((await dav.fetch(need.map(([h]) => h))).map((c) => [c.href, c]));

  const set = (b: Pick<Binding, 'appointment_id'>, fields: Record<string, unknown>) => {
    const a = assign(fields, 3);
    return db.query(`UPDATE appointment_sync SET ${a.sql} WHERE user_id = $1 AND appointment_id = $2`, [userId, b.appointment_id, ...a.vals]);
  };
  const drop = (b: Binding) => db.query('DELETE FROM appointment_sync WHERE user_id = $1 AND appointment_id = $2', [userId, b.appointment_id]);
  const conflict = (b: Binding, kind: NonNullable<Binding['conflict_kind']>, etag: string | null, ics: string | null, local: string | null) => {
    n.conflicts++;
    return set(b, { state: 'conflict', conflict_kind: kind, conflict_etag: etag, conflict_ics: ics, conflict_local: local, conflict_at: NOW, error: null });
  };
  const fail = async (b: Pick<Binding, 'appointment_id'> | null, e: unknown) => {
    if (e instanceof DavError && e.status === 0) throw e; // Verbindung weg: ganzen Lauf abbrechen
    n.failed++;
    if (n.notes.length < 3) n.notes.push(errText(e));
    if (b) await set(b, { state: 'failed', error: errText(e) });
  };
  // Serientermine zählen für die Terminbuchung als belegt (Regel 190): nur ihre Zeitangaben merken, nie Titel oder Orte
  const skip = (href: string, etag: string, reason: 'recurring' | 'invalid' | 'old' | 'orphan', ics = '') =>
    db.query('INSERT INTO calendar_sync_skip (user_id, href, etag, reason, busy_ics) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (user_id, href) DO UPDATE SET etag = EXCLUDED.etag, reason = EXCLUDED.reason, busy_ics = EXCLUDED.busy_ics', [
      userId,
      href,
      etag,
      reason,
      reason === 'recurring' ? (busyIcs(ics) ?? '') : '',
    ]);

  /* ---- gebundene Einträge */
  for (const b of binds) {
    const a = alive(b.appointment_id);
    const rEtag = remote.get(b.href) ?? null;
    try {
      if (b.state === 'conflict') {
        // wartet auf Entscheid; Kalender-Seite aktuell halten
        if (!rEtag && !a) await drop(b);
        else if (!rEtag && b.conflict_kind !== 'remote_deleted') await set(b, { conflict_kind: 'remote_deleted', conflict_etag: null, conflict_ics: null });
        else if (rEtag && rEtag !== b.conflict_etag && items.has(b.href)) await set(b, { conflict_kind: a ? 'changed' : 'local_deleted', conflict_etag: rEtag, conflict_ics: items.get(b.href)!.card });
        if (rEtag || a) n.conflicts++;
        continue;
      }
      const localIcs = a ? renderEvent(a, b.uid) : null;
      const localCanon = localIcs ? canonOfIcs(localIcs) : null;
      const localChanged = !!a && (b.etag === null || localCanon !== b.fingerprint);

      if (!rEtag) {
        if (!a) await drop(b);
        else if (b.etag === null) {
          const etag = await dav.put(b.href, localIcs!, { create: true });
          await set(b, { etag, fingerprint: localCanon, remote_ics: null, state: 'synced', error: null, synced_at: NOW });
          n.pushed++;
        } else if (!localChanged) {
          await decline(db, actor, a);
          await drop(b);
          n.deleted++;
        } else await conflict(b, 'remote_deleted', null, null, localIcs);
        continue;
      }

      let ev: CalendarEvent | null = null;
      let remoteCanon: string | null = null;
      const fetched = items.get(b.href);
      if (rEtag !== b.etag) {
        if (!fetched) throw new DavError('Eintrag konnte nicht aus dem Kalender gelesen werden.', 404);
        const p = parseEventIcs(fetched.card);
        if (!p.ok && p.reason === 'recurring') await skip(b.href, rEtag, 'recurring', fetched.card);
        else if (skips.has(b.href)) await db.query('DELETE FROM calendar_sync_skip WHERE user_id = $1 AND href = $2', [userId, b.href]);
        if (!p.ok) throw new DavError(p.reason === 'recurring' ? 'Der Eintrag ist im Kalender ein Serientermin geworden und wird nicht mehr abgeglichen.' : 'Der Eintrag im Kalender ist ungültig.', 422);
        ev = p.event;
        remoteCanon = eventCanonical(ev);
        if (remoteCanon === b.fingerprint) {
          // nur fremde Angaben geändert (Alarm, Teilnehmende im Kalender …): Stand merken, nichts zu übernehmen
          await set(b, { etag: rEtag, remote_ics: fetched.card });
          b.etag = rEtag;
          b.remote_ics = fetched.card;
          ev = null;
        }
      }
      const remoteChanged = ev !== null;

      if (!a) {
        if (!remoteChanged) {
          await dav.remove(b.href, rEtag);
          await drop(b);
          n.deleted++;
        } else await conflict(b, 'local_deleted', rEtag, fetched!.card, recs.has(b.appointment_id) ? renderEvent(recs.get(b.appointment_id)!, b.uid) : null);
        continue;
      }
      if (!localChanged && !remoteChanged) {
        // nur CMX-eigene Felder geändert (Teilnehmende, Projekt, Erinnerung …): gilt als abgeglichen
        if (b.state !== 'synced' || !b.synced_at || new Date(a.updatedAt) > new Date(b.synced_at)) await set(b, { state: 'synced', error: null, synced_at: NOW });
        continue;
      }
      if (localChanged && !remoteChanged) {
        try {
          const etag = await dav.put(b.href, mergeForeignEventProperties(localIcs!, b.remote_ics), { ifMatch: rEtag });
          await set(b, { etag, fingerprint: localCanon, state: 'synced', error: null, synced_at: NOW });
          n.pushed++;
        } catch (e) {
          if (!(e instanceof DavError && e.precondition)) throw e; // inzwischen geändert → nächster Lauf entscheidet
        }
        continue;
      }
      if (!localChanged || localCanon === remoteCanon) {
        if (localChanged) {
          await set(b, { etag: rEtag, fingerprint: remoteCanon, remote_ics: fetched!.card, state: 'synced', error: null, synced_at: NOW });
          continue;
        }
        await applyEvent(db, actor, ev!, a);
        await set(b, { etag: rEtag, fingerprint: remoteCanon, remote_ics: fetched!.card, state: 'synced', error: null, synced_at: NOW });
        n.pulled++;
        continue;
      }
      await conflict(b, 'changed', rEtag, fetched!.card, localIcs);
    } catch (e) {
      await fail(b, e);
    }
  }

  /* ---- neue Einträge aus dem Kalender */
  const boundIds = new Set(binds.map((b) => b.appointment_id));
  for (const [href, etag] of remote) {
    if (byHref.has(href)) continue;
    if (skips.get(href) === etag) {
      n.skipped++;
      continue;
    }
    const item = items.get(href);
    try {
      if (!item) throw new DavError('Eintrag konnte nicht aus dem Kalender gelesen werden.', 404);
      const p = parseEventIcs(item.card);
      if (!p.ok) {
        await skip(href, etag, p.reason, item.card);
        n.skipped++;
        continue;
      }
      const ev = p.event;
      const canon = eventCanonical(ev);
      // Termin aus einer früheren Bindung (UID = urn:uuid:<Termin> bzw. gemerkte Kalender-UID) wieder zuordnen statt doppelt anzulegen
      const ownId = ev.uid.match(OWN_UID)?.[1]?.toLowerCase();
      const candidates = ownId ? [ownId] : (await db.query('SELECT id::text FROM appointment WHERE ical_uid = $1 ORDER BY created_at LIMIT 20', [ev.uid])).rows.map((r) => r.id as string);
      if (candidates.length) {
        const own = candidates.map(alive).find((x) => x && !boundIds.has(x.id)) ?? null;
        if (own) {
          const local = renderEvent(own, ev.uid);
          const same = canonOfIcs(local) === canon;
          await db.query(
            `INSERT INTO appointment_sync (user_id, appointment_id, href, uid, etag, fingerprint, remote_ics, state, conflict_kind, conflict_etag, conflict_ics, conflict_local, conflict_at, synced_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
            [userId, own.id, href, ev.uid, etag, canon, item.card, same ? 'synced' : 'conflict', same ? null : 'changed', same ? null : etag, same ? null : item.card, same ? null : local, same ? null : 'now', same ? 'now' : null],
          );
          boundIds.add(own.id);
          if (!same) n.conflicts++;
          await db.query('DELETE FROM calendar_sync_skip WHERE user_id = $1 AND href = $2', [userId, href]);
          continue;
        }
        // Termin, an dem du nicht (mehr) teilnimmst: nicht doppelt anlegen; endgültig gelöschter kommt nicht zurück (Regel 143)
        if (!ownId || (await db.query('SELECT 1 FROM appointment WHERE id = $1', [ownId])).rowCount || (await deletedRecords(db, 'appointment', [ownId])).size) {
          await skip(href, etag, 'orphan');
          n.skipped++;
          continue;
        }
      }
      if (!eventInWindow(ev, today)) {
        await skip(href, etag, 'old');
        n.skipped++;
        continue;
      }
      const rec = await applyEvent(db, actor, ev, null);
      await db.query("INSERT INTO appointment_sync (user_id, appointment_id, href, uid, etag, fingerprint, remote_ics, state, synced_at) VALUES ($1, $2, $3, $4, $5, $6, $7, 'synced', now())", [
        userId,
        rec.id,
        href,
        ev.uid,
        etag,
        canon,
        item.card,
      ]);
      await db.query('DELETE FROM calendar_sync_skip WHERE user_id = $1 AND href = $2', [userId, href]);
      boundIds.add(rec.id);
      n.pulled++;
    } catch (e) {
      await fail(null, e);
    }
  }
  // Übersprungene Einträge, die es im Kalender nicht mehr gibt, vergessen
  await db.query('DELETE FROM calendar_sync_skip WHERE user_id = $1 AND NOT (href = ANY($2::text[]))', [userId, [...remote.keys()]]);

  /* ---- neue Termine aus CMX (nur aktuelle; alte Historie bleibt unberührt) */
  for (const id of mine) {
    if (boundIds.has(id)) continue;
    const a = alive(id);
    if (!a || !eventInWindow(a, today)) continue;
    let href = dav.hrefFor(a.id);
    if (remote.has(href)) href = dav.hrefFor(randomUUID());
    const uid = `urn:uuid:${a.id}`;
    const ics = renderEvent(a, uid);
    await db.query("INSERT INTO appointment_sync (user_id, appointment_id, href, uid, etag, fingerprint, state) VALUES ($1, $2, $3, $4, NULL, '', 'pending')", [userId, a.id, href, uid]);
    const b = { appointment_id: a.id };
    try {
      const etag = await dav.put(href, ics, { create: true });
      await set(b, { etag, fingerprint: canonOfIcs(ics), state: 'synced', error: null, synced_at: NOW });
      n.pushed++;
    } catch (e) {
      await fail(b, e);
    }
  }
}

/** Ein Abgleich mit Sperre (Lease); null = läuft bereits oder ist nicht aktiv. */
export async function runCalendarSync(db: Db, keys: KeyRing, userId: string, log?: (m: string) => void): Promise<SyncRunResult | null> {
  const s = (
    await db.query(
      `UPDATE calendar_sync SET state = 'running', lease_until = now() + make_interval(mins => ${LEASE_MINUTES}), last_run_at = now()
        WHERE user_id = $1 AND enabled AND (lease_until IS NULL OR lease_until < now()) RETURNING *`,
      [userId],
    )
  ).rows[0] as SyncRow | undefined;
  if (!s) return null;
  const n: Counter = { pulled: 0, pushed: 0, deleted: 0, conflicts: 0, failed: 0, skipped: 0, notes: [] };
  const at = new Date().toISOString();
  try {
    if (!keys.available) throw new DavError('Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    const actor = await userActor(db, userId);
    if (!actor) throw new DavError('Der Benutzer ist deaktiviert.');
    if (!actor.user.permissions.includes('tasks.write')) throw new DavError('Für den Kalender-Abgleich fehlt das Recht, Termine zu bearbeiten.');
    await syncCalendar(db, calDavClient(keys, s), actor, n);
    const parts = [
      n.pulled && `${n.pulled} übernommen`,
      n.pushed && `${n.pushed} übertragen`,
      n.deleted && `${n.deleted} gelöscht`,
      n.conflicts && `${n.conflicts} Konflikt${n.conflicts === 1 ? '' : 'e'}`,
      n.failed && `${n.failed} fehlgeschlagen`,
      n.skipped && `${n.skipped} nicht übernommen`,
    ].filter(Boolean);
    const message = [parts.join(', ') || 'Keine Änderungen', ...n.notes].join(' · ').slice(0, 500);
    await db.query(
      `UPDATE calendar_sync SET state = 'ok', lease_until = NULL, last_success_at = now(), last_error = '', last_pulled = $2, last_pushed = $3, last_deleted = $4,
              last_conflicts = $5, last_failed = $6, last_message = $7, updated_at = now() WHERE user_id = $1`,
      [userId, n.pulled, n.pushed, n.deleted, n.conflicts, n.failed, message],
    );
    if (n.pulled || n.pushed || n.deleted || n.conflicts || n.failed) log?.(`[caldav] ${userId}: ${message}`);
    const { skipped: _s, notes: _n, ...counts } = n;
    return { at, ...counts, message };
  } catch (e) {
    const message = errText(e);
    await db.query("UPDATE calendar_sync SET state = 'error', lease_until = NULL, last_error = $2, last_message = $2, updated_at = now() WHERE user_id = $1", [userId, message]);
    log?.(`[caldav] ${userId}: ${message}`);
    const { skipped: _s, notes: _n, ...counts } = n;
    return { at, ...counts, message };
  }
}

/* ------------------------------------------------------------------------------- Konfliktentscheid */
/**
 * Entscheid ohne Netzwerkzugriff: der Bindungsstand wird so gesetzt, dass der nächste Lauf genau die gewählte
 * Richtung überträgt. Ändert sich der Kalender bis dahin erneut, entsteht ehrlich ein neuer Konflikt.
 */
export async function resolveCalendarConflict(db: Db, actor: Actor, appointmentId: string, resolution: SyncResolution): Promise<{ appointmentId: string | null }> {
  const b = (await db.query("SELECT * FROM appointment_sync WHERE user_id = $1 AND appointment_id = $2 AND state = 'conflict'", [actor.user.id, appointmentId])).rows[0] as Binding | undefined;
  if (!b) throw new ApiError('not_found', 'Kein offener Konflikt für diesen Termin.');
  const set = (fields: Record<string, unknown>) => {
    const vals: Record<string, unknown> = { state: 'synced', conflict_kind: null, conflict_etag: null, conflict_ics: null, conflict_local: null, conflict_at: null, error: null, ...fields };
    const a = assign(vals, 3);
    return db.query(`UPDATE appointment_sync SET ${a.sql} WHERE user_id = $1 AND appointment_id = $2`, [actor.user.id, appointmentId, ...a.vals]);
  };
  const parsed = b.conflict_ics ? parseEventIcs(b.conflict_ics) : null;
  const ev = parsed?.ok ? parsed.event : null;
  const load = async () => (await loadRecords<Appointment>(db, appointments as never, [appointmentId], actor))[0] ?? null;
  const what = { changed: 'geändert', remote_deleted: 'im Kalender gelöscht', local_deleted: 'in CMX gelöscht' }[b.conflict_kind!];
  let gone = false;

  if (b.conflict_kind === 'changed') {
    if (!ev) throw new ApiError('validation', 'Der Kalender-Stand ist nicht mehr lesbar.');
    if (resolution === 'remote') {
      const a = await load();
      if (!a) throw new ApiError('not_found', 'Termin nicht gefunden.');
      await applyEvent(db, actor, ev, a);
    }
    // local: Kalender-Stand gilt als bekannt, CMX-Stand weicht ab → nächster Lauf überträgt ihn (If-Match)
    await set({ etag: b.conflict_etag, fingerprint: eventCanonical(ev), remote_ics: b.conflict_ics, ...(resolution === 'remote' ? { synced_at: NOW } : {}) });
  } else if (b.conflict_kind === 'remote_deleted') {
    if (resolution === 'local') await set({ etag: null, remote_ics: null }); // neu anlegen
    else {
      const a = await load();
      if (a && !a.deletedAt) await decline(db, actor, a);
      await db.query('DELETE FROM appointment_sync WHERE user_id = $1 AND appointment_id = $2', [actor.user.id, appointmentId]);
      gone = true;
    }
  } else {
    if (!ev) throw new ApiError('validation', 'Der Kalender-Stand ist nicht mehr lesbar.');
    if (resolution === 'local') await set({ etag: b.conflict_etag, fingerprint: eventCanonical(ev), remote_ics: b.conflict_ics }); // Löschung folgt
    else {
      let a = await load();
      if (a?.deletedAt) {
        await restoreRecord(db, appointments as never, appointmentId, actor);
        a = await load();
      }
      await applyEvent(db, actor, ev, a, a ? undefined : appointmentId);
      await set({ etag: b.conflict_etag, fingerprint: eventCanonical(ev), remote_ics: b.conflict_ics, synced_at: NOW });
    }
  }
  await audit(db, actor, 'appointment', appointmentId, 'update', `Kalender-Abgleichkonflikt (${what}) entschieden: ${resolution === 'local' ? 'CMX-Stand' : 'Kalender-Stand'}`);
  return { appointmentId: gone ? null : appointmentId };
}

/* ------------------------------------------------------------------------------- Hintergrund */
/** Fällige Kalender abgleichen (Standard alle 5 Minuten je Benutzer). */
export function startCalendarSyncWorker(db: Db, keys: KeyRing, log: (m: string) => void, everyMs = 60_000): () => void {
  const interval = Math.max(60, Number(process.env.CMX_CALDAV_SYNC_SECONDS) || 300);
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const due = (
        await db.query(
          'SELECT s.user_id FROM calendar_sync s JOIN app_user u ON u.id = s.user_id AND u.active WHERE s.enabled AND (s.last_run_at IS NULL OR s.last_run_at < now() - make_interval(secs => $1)) ORDER BY s.last_run_at NULLS FIRST LIMIT 10',
          [interval],
        )
      ).rows;
      for (const r of due) await runCalendarSync(db, keys, r.user_id, log);
    } catch (e) {
      log(`[caldav] Worker-Fehler: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => clearInterval(t);
}

