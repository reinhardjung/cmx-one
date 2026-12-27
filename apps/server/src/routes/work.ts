/**
 * G26 Zeiterfassung: Timer (Serverzeit) und Übernahme offener verrechenbarer Zeit in einen Beleg.
 * Eigene Pfade unter /time-tracking, damit sie nicht mit /time-entries/:id kollidieren.
 */
import { regionTimeZone, ApiError, billsServices, clipLight, DEFAULT_VAT_PERCENT, runningMinutes, timeBillingIssues, timePositions, type Receipt, type TimeEntry } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Tx } from '../db/pool';
import { accessSql, checkRowAccess, getRecord, loadRecords, requirePerm, saveRecordTx } from '../engine/repo';
import type { Actor, EntityDef } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { receipts, syncTimeSums, timeEntries } from '../entities';
import type { Router } from '../http/http';
import { draftInvoice } from './services';

const TE = timeEntries as unknown as EntityDef<never, never>;
const validId = (id: unknown) => {
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
  return id.toLowerCase();
};
const load = async (tx: Tx, id: string, actor: Actor) => (await loadRecords<TimeEntry>(tx, TE as never, [id], actor))[0]!;

/** Laufenden eigenen Timer stoppen (Dauer = Laufzeit, mindestens 1 Minute). */
async function stopTimer(tx: Tx, id: string, actor: Actor): Promise<TimeEntry> {
  const row = (await tx.query('SELECT running_since, user_id, now() AS now FROM time_entry WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])).rows[0];
  if (!row) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
  await checkRowAccess(tx, TE, id, actor, 'write');
  if (!row.running_since) throw new ApiError('validation', 'Der Timer läuft nicht.');
  const minutes = runningMinutes(row.running_since as string, row.now as string);
  await tx.query('UPDATE time_entry SET minutes = $2, running_since = NULL, version = version + 1, updated_at = now(), updated_by = $3 WHERE id = $1', [id, minutes, actor.user.id]);
  const rec = await load(tx, id, actor);
  await syncTimeSums(tx, [rec]);
  await audit(tx, actor, 'timeEntry', id, 'update', `Timer gestoppt (${minutes} min)`);
  return rec;
}

export function registerWorkRoutes(r: Router, { db }: AppDeps): void {
  r.get('/api/v1/time-tracking/running', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'tasks.read');
    const id = (await db.query('SELECT id::text FROM time_entry WHERE user_id = $1 AND running_since IS NOT NULL AND deleted_at IS NULL', [actor.user.id])).rows[0]?.id as string | undefined;
    return id ? getRecord(db, TE, id, actor) : null;
  });

  r.post('/api/v1/time-tracking/start', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'tasks.write');
    const body = await req.body();
    if (!isRecord(body) || !isRecord(body.target)) throw new ApiError('validation', 'Erwartet { target, description }.');
    const t = body.target;
    const description = typeof body.description === 'string' ? clipLight(body.description, 2000) : '';
    return withTx(db, async (tx) => {
      // bereits laufenden eigenen Timer zuerst stoppen (höchstens einer je Benutzer)
      const running = (await tx.query('SELECT id::text FROM time_entry WHERE user_id = $1 AND running_since IS NOT NULL AND deleted_at IS NULL FOR UPDATE', [actor.user.id])).rows[0];
      if (running) await stopTimer(tx, running.id, actor);
      const today = (await tx.query(`SELECT (now() AT TIME ZONE '${regionTimeZone()}')::date::text AS d`)).rows[0].d as string;
      const saved = await saveRecordTx(
        tx,
        timeEntries,
        {
          data: {
            userId: actor.user.id,
            date: today,
            minutes: 1, // Platzhalter für die Prüfung; der laufende Eintrag hat 0 Minuten
            description,
            billable: false,
            rate: null,
            taskId: typeof t.taskId === 'string' ? t.taskId : null,
            ticketId: typeof t.ticketId === 'string' ? t.ticketId : null,
            projectId: typeof t.projectId === 'string' ? t.projectId : null,
          },
        },
        actor,
      );
      await tx.query('UPDATE time_entry SET minutes = 0, running_since = now() WHERE id = $1', [saved.id]);
      const rec = await load(tx, saved.id, actor);
      await syncTimeSums(tx, [rec]);
      return rec;
    });
  });

  r.post('/api/v1/time-tracking/:id/stop', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'tasks.write');
    const id = validId(req.params.id);
    return withTx(db, (tx) => stopTimer(tx, id, actor));
  });

  r.post('/api/v1/time-tracking/bill', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'tasks.read');
    requirePerm(actor, 'receipts.write');
    const body = await req.body();
    if (!isRecord(body) || !Array.isArray(body.ids) || body.ids.length > 500 || (body.receiptId !== null && typeof body.receiptId !== 'string')) throw new ApiError('validation', 'Erwartet { ids, receiptId }.');
    const ids = [...new Set(body.ids.map(validId))];
    return withTx(db, async (tx) => {
      const params: unknown[] = [ids];
      const acc = accessSql(TE, actor, 'read', params);
      const visible = (await tx.query(`SELECT t.id::text FROM time_entry t WHERE t.id = ANY($1::uuid[])${acc ? ` AND ${acc}` : ''} FOR UPDATE`, params)).rows.map((x) => x.id as string);
      if (visible.length !== ids.length) throw new ApiError('not_found', 'Zeiteintrag nicht gefunden.');
      const entries = await loadRecords<TimeEntry>(tx, TE as never, ids, actor);
      let target: Receipt | null = null;
      if (body.receiptId) {
        target = await getRecord<Receipt>(tx, receipts as never, validId(body.receiptId), actor);
        if (target.deletedAt) throw new ApiError('not_found', 'Beleg liegt im Papierkorb.');
        if (target.status !== 'draft' || !billsServices(target)) throw new ApiError('validation', 'Zeit kann nur in eine Rechnung oder Quittung im Entwurf übernommen werden.');
      }
      const issues = timeBillingIssues(entries, target?.contactId ?? null);
      if (issues.length) throw new ApiError('validation', issues.join(' '));
      const names = new Map((await tx.query('SELECT id::text, display_name FROM app_user')).rows.map((u) => [u.id as string, u.display_name as string]));
      const positions = timePositions(entries, { newId: randomUUID, userName: (id) => (id ? (names.get(id) ?? '') : ''), vatPercent: DEFAULT_VAT_PERCENT });
      // Das Speichern des Belegs verbucht die Zeit (service-claims.ts)
      if (target) return saveRecordTx(tx, receipts, { id: target.id, expectedVersion: target.version, data: { ...target, positions: [...target.positions, ...positions] } }, actor);
      const projects = new Set(entries.map((x) => x.effectiveProjectId ?? null));
      const projectId = projects.size === 1 ? [...projects][0]! : null;
      const projectName = projectId ? ((await tx.query('SELECT name FROM project WHERE id = $1', [projectId])).rows[0]?.name as string | undefined) : undefined;
      return draftInvoice(tx, actor, { subject: projectName ? `Arbeitszeit ${projectName}` : 'Arbeitszeit', projectId, contactId: entries[0]!.contactId ?? null, positions, dates: entries.map((x) => x.date) });
    });
  });
}
