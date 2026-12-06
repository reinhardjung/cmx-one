/**
 * Phase 6 (G25): persönlicher Abgleich der eigenen Termine mit dem Stalwart-Kalender (CalDAV).
 * Jeder Benutzer richtet ausschliesslich seinen eigenen Kalender ein und sieht nur seinen eigenen Abgleich – auch die
 * Administration nicht den anderer. Zugangsdaten liegen verschlüsselt (Instanzschlüssel, an den Benutzer gebunden)
 * und verlassen den Server nie.
 */
import { ApiError, davCollectionUrl, syncInputIssues, type Appointment, type CalendarSync, type CalendarSyncInput, type SyncResolution } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { encField, type KeyRing } from '../auth/keys';
import { davAllowHttp } from '../dav/address-sync';
import { calDavClient, resolveCalendarConflict, runCalendarSync } from '../dav/calendar-sync';
import { withTx, type Queryable } from '../db/pool';
import { appointments } from '../entities';
import { getRecord, requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

async function syncDto(q: Queryable, userId: string): Promise<CalendarSync | null> {
  const r = (
    await q.query(
      `SELECT s.*, s.password IS NOT NULL AS has_password,
              (SELECT count(*)::int FROM appointment_sync x WHERE x.user_id = s.user_id AND x.state = 'conflict') AS conflicts,
              (SELECT count(*)::int FROM appointment_sync x WHERE x.user_id = s.user_id AND x.state = 'failed') AS failed,
              (SELECT count(*)::int FROM calendar_sync_skip k WHERE k.user_id = s.user_id) AS skipped
         FROM calendar_sync s WHERE s.user_id = $1`,
      [userId],
    )
  ).rows[0];
  if (!r) return null;
  return {
    enabled: r.enabled,
    url: r.url,
    username: r.username,
    hasPassword: r.has_password,
    state: r.state,
    lastRunAt: iso(r.last_run_at),
    lastSuccessAt: iso(r.last_success_at),
    error: r.last_error || null,
    conflicts: r.conflicts,
    failed: r.failed,
    skipped: r.skipped,
    last:
      r.last_run_at && r.state !== 'running'
        ? { at: iso(r.last_run_at)!, pulled: r.last_pulled, pushed: r.last_pushed, deleted: r.last_deleted, conflicts: r.last_conflicts, failed: r.last_failed, message: r.last_message }
        : null,
  };
}

export function registerCalendarSyncRoutes(r: Router, { db, config }: AppDeps): void {
  const keysOf = (actor: Actor): KeyRing => {
    if (!actor.keys?.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    return actor.keys;
  };
  const log = config.env === 'test' ? undefined : (m: string) => console.log(m);

  r.get('/api/v1/calendar-sync', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'tasks.read');
    return syncDto(db, actor.user.id);
  });

  r.put('/api/v1/calendar-sync', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'tasks.write');
    const body = await req.body();
    if (!isRecord(body)) throw new ApiError('validation', 'Einstellungen erwartet.');
    const input: CalendarSyncInput = {
      enabled: body.enabled === true,
      url: String(body.url ?? '').trim(),
      username: String(body.username ?? '').trim(),
      password: typeof body.password === 'string' ? body.password : undefined,
    };
    const me = actor.user.id;
    return withTx(db, async (tx) => {
      const cur = (await tx.query('SELECT url, password IS NOT NULL AS has_pw FROM calendar_sync WHERE user_id = $1 FOR UPDATE', [me])).rows[0];
      const errs = syncInputIssues(input, !!cur?.has_pw, davAllowHttp(), 'CalDAV-Adresse');
      if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
      if (!input.enabled && !input.url) {
        await tx.query('DELETE FROM calendar_sync WHERE user_id = $1', [me]);
        await tx.query('DELETE FROM appointment_sync WHERE user_id = $1', [me]);
        await tx.query('DELETE FROM calendar_sync_skip WHERE user_id = $1', [me]);
        await audit(tx, actor, 'calendar_sync', me, 'update', 'Kalender-Abgleich entfernt');
        return null;
      }
      const url = davCollectionUrl(input.url);
      const pw = input.password === undefined ? undefined : input.password === '' ? null : encField(keysOf(actor).sharedKey(), 'calendar_sync', 'password', me, input.password);
      await tx.query(
        `INSERT INTO calendar_sync (user_id, enabled, url, username, password) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id) DO UPDATE SET enabled = EXCLUDED.enabled, url = EXCLUDED.url, username = EXCLUDED.username,
           password = CASE WHEN $6 THEN EXCLUDED.password ELSE calendar_sync.password END, updated_at = now()`,
        [me, input.enabled, url, input.username, pw ?? null, pw !== undefined],
      );
      // anderer Kalender: bisherige Bindungen gelten nicht mehr (neuer Erstabgleich)
      if (cur && cur.url !== url) {
        await tx.query('DELETE FROM appointment_sync WHERE user_id = $1', [me]);
        await tx.query('DELETE FROM calendar_sync_skip WHERE user_id = $1', [me]);
        await tx.query("UPDATE calendar_sync SET state = 'never', last_run_at = NULL, last_success_at = NULL, last_error = '', last_message = '' WHERE user_id = $1", [me]);
      }
      await audit(tx, actor, 'calendar_sync', me, 'update', `Kalender-Abgleich ${input.enabled ? 'aktiviert' : 'gespeichert (inaktiv)'}`);
      return syncDto(tx, me);
    });
  });

  r.post('/api/v1/calendar-sync/test', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'tasks.write');
    const s = (await db.query('SELECT user_id, url, username, password FROM calendar_sync WHERE user_id = $1', [actor.user.id])).rows[0];
    if (!s) throw new ApiError('validation', 'Bitte zuerst CalDAV-Adresse und Zugangsdaten speichern.');
    try {
      const name = await calDavClient(keysOf(actor), s).check();
      return { ok: true, message: `Verbindung in Ordnung${name ? `: Kalender „${name}“` : ''}.` };
    } catch (e) {
      if (e instanceof ApiError) throw e;
      return { ok: false, message: (e as Error).message };
    }
  });

  r.post('/api/v1/calendar-sync/run', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'tasks.write');
    const s = (await db.query('SELECT enabled FROM calendar_sync WHERE user_id = $1', [actor.user.id])).rows[0];
    if (!s?.enabled) throw new ApiError('validation', 'Der Kalender-Abgleich ist nicht aktiv.');
    const res = await runCalendarSync(db, keysOf(actor), actor.user.id, log);
    if (!res) throw new ApiError('conflict', 'Der Abgleich läuft bereits. Bitte kurz warten.');
    return syncDto(db, actor.user.id);
  });

  r.post('/api/v1/appointments/:id/sync-resolve', async (req): Promise<Appointment | null> => {
    const actor = actorOf(req);
    requirePerm(actor, 'tasks.write');
    const id = req.params.id;
    if (!id || !UUID_RE.test(id)) throw new ApiError('not_found', 'Termin nicht gefunden.');
    const body = await req.body();
    const resolution = isRecord(body) ? (body.resolution as SyncResolution) : undefined;
    if (resolution !== 'local' && resolution !== 'remote') throw new ApiError('validation', 'Entscheid „local“ oder „remote“ erwartet.');
    const out = await resolveCalendarConflict(db, actor, id.toLowerCase(), resolution);
    // Entscheid gleich übertragen (läuft ein Abgleich, übernimmt ihn der nächste Durchlauf)
    if (actor.keys?.available) await runCalendarSync(db, actor.keys, actor.user.id, log);
    if (!out.appointmentId) return null;
    const alive = (await db.query('SELECT deleted_at IS NULL AS alive FROM appointment WHERE id = $1', [out.appointmentId])).rows[0]?.alive;
    return alive ? getRecord<Appointment>(db, appointments as never, out.appointmentId, actor) : null;
  });
}
