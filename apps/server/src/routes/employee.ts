/**
 * KI-Mitarbeiter „Cemi“ (Regel 117): Einstellungen (Administration), Tagesüberblick, Vorschlag zum Ticket und Zahlen fürs
 * Dashboard im Menü KI. Alles bezieht sich auf die angemeldete Person; übernommen wird nur im Editor von Hand.
 */
import { regionTimeZone, ApiError, DASHBOARD_DAYS, perDay, zurichParts, type EmployeeDashboard, type EmployeeInfo, type EmployeeStatus, type TicketPrep, type TicketPrepPart } from '@cmx/contracts';
import { dayOverview, enqueuePrep, loadEmployeeSettings, openPreps, prepareTicket, saveEmployeeSettings, ticketPrep } from '../ai/employee';
import { ollamaCheck } from '../ai/ollama';
import { aiQueue } from '../ai/queue';
import { actorOf, type AppDeps } from '../app';
import type { Queryable } from '../db/pool';
import { requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { aiLimits } from './ai';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const ticketId = (v: unknown) => {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new ApiError('not_found', 'Ticket nicht gefunden.');
  return v.toLowerCase();
};
const lastRun = async (q: Queryable) => iso((await q.query("SELECT greatest((SELECT max(prepared_at) FROM ai_ticket_prep WHERE model <> ''), (SELECT max(created_at) FROM ai_day_intro)) AS at")).rows[0].at);

export function registerEmployeeRoutes(r: Router, { db, config, log }: AppDeps): void {
  const say = log ?? (() => undefined);

  // Name und Bild stehen auf den Kacheln, darum für alle Angemeldeten
  r.get('/api/v1/employee', async (req): Promise<EmployeeInfo> => {
    actorOf(req);
    const { enabled, name, avatar, dayOverview: day, tickets } = await loadEmployeeSettings(db);
    return { enabled, name, avatar, dayOverview: day, tickets };
  });

  const status = async (): Promise<EmployeeStatus> => ({
    settings: await loadEmployeeSettings(db),
    configured: !!config.ai,
    model: config.ai?.model ?? '',
    lastRunAt: await lastRun(db),
    preparedToday: Number((await db.query(`SELECT count(*) FROM ai_ticket_prep WHERE (prepared_at AT TIME ZONE '${regionTimeZone()}')::date = (now() AT TIME ZONE '${regionTimeZone()}')::date`)).rows[0].count),
  });
  r.get('/api/v1/employee/settings', async (req) => {
    requirePerm(actorOf(req), 'settings.manage');
    return status();
  });
  r.put('/api/v1/employee/settings', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    await saveEmployeeSettings(db, await req.body(), actor);
    return status();
  });

  r.get('/api/v1/employee/day', async (req) => dayOverview(db, actorOf(req)));

  /* ------------------------------------------------------------ Vorschlag zum Ticket */
  const must = async (id: string, actor: Actor): Promise<TicketPrep> => {
    const p = await ticketPrep(db, id, actor);
    if (!p) throw new ApiError('not_found', 'Zu diesem Ticket liegt kein Vorschlag vor.');
    return p;
  };
  r.get('/api/v1/employee/tickets/:id', async (req) => ({ item: await ticketPrep(db, ticketId(req.params.id), actorOf(req)) }));

  // „Neu auswerten“: ein Mensch wartet, darum vor allem anderen
  r.post('/api/v1/employee/tickets/:id/prepare', async (req) => {
    const actor = actorOf(req);
    const id = ticketId(req.params.id);
    const p = await must(id, actor);
    if (p.state === 'running') throw new ApiError('conflict', 'Das Ticket wird gerade vorbereitet.');
    if (config.ai && aiQueue.size() >= aiLimits.queue) throw new ApiError('unavailable', 'Die KI ist ausgelastet. Bitte später erneut versuchen.');
    await prepareTicket(db, config, id, actor);
    const row = (await db.query("SELECT id::text FROM ai_ticket_prep WHERE ticket_id = $1 AND user_id = $2 AND state = 'queued'", [id, actor.user.id])).rows[0];
    if (row) enqueuePrep(db, config, row.id, say, true);
    return must(id, actor);
  });

  // „Übernehmen“ füllt nur das Feld im Editor; hier wird bloss festgehalten, dass der Vorschlag genutzt wurde
  r.post('/api/v1/employee/tickets/:id/used', async (req) => {
    const actor = actorOf(req);
    const id = ticketId(req.params.id);
    const b = await req.body();
    const part = isRecord(b) ? (b.part as TicketPrepPart) : null;
    if (part !== 'contact' && part !== 'priority' && part !== 'reply') throw new ApiError('validation', 'Unbekannter Vorschlag.');
    const p = await must(id, actor);
    if (!p[part]) throw new ApiError('validation', 'Dieser Vorschlag liegt nicht vor.');
    await db.query(`UPDATE ai_ticket_prep SET used_${part}_at = now(), used_at = now() WHERE ticket_id = $1 AND user_id = $2`, [id, actor.user.id]);
    return must(id, actor);
  });

  /* ------------------------------------------------------------ Dashboard im Menü KI */
  r.get('/api/v1/employee/dashboard', async (req): Promise<EmployeeDashboard> => {
    const actor = actorOf(req);
    const today = zurichParts(new Date().toISOString()).date;
    // eigene Vorschläge der letzten 14 Tage: übernommen, noch offen oder nicht genutzt
    const rows = (
      await db.query(
        `SELECT p.prepared_at, p.used_at, (p.contact_id IS NOT NULL OR p.priority IS NOT NULL OR p.reply IS NOT NULL) AS offered, p.ticket_id::text AS id
           FROM ai_ticket_prep p JOIN ticket t ON t.id = p.ticket_id WHERE p.user_id = $1 AND p.prepared_at > now() - make_interval(days => $2)`,
        [actor.user.id, DASHBOARD_DAYS],
      )
    ).rows;
    const prepared = await openPreps(db, actor);
    const open = new Set(prepared.map((p) => p.ticketId));
    const offered = rows.filter((x) => x.offered);
    const used = offered.filter((x) => x.used_at).length;
    const stillOpen = offered.filter((x) => !x.used_at && open.has(x.id)).length;
    // Schweizer Kalendertag wie `today`: der Server läuft in UTC, kurz nach Mitternacht wäre es sonst noch der Vortag
    const day = (v: unknown) => (v ? `${zurichParts(iso(v)!).date}T12:00:00` : null);
    const a = perDay(rows.map((x) => day(x.prepared_at)), today, DASHBOARD_DAYS);
    const b = perDay(rows.map((x) => day(x.used_at)), today, DASHBOARD_DAYS);
    const cfg = config.ai;
    const reachable = cfg ? await ollamaCheck(cfg, Date.now() + 4000).then(() => true, () => false) : null;
    const avg = (await db.query("SELECT avg(elapsed_ms)::float8 AS ms FROM ai_ticket_prep WHERE state = 'done' AND elapsed_ms > 0 AND summary IS NOT NULL AND prepared_at > now() - make_interval(days => $1)", [DASHBOARD_DAYS])).rows[0].ms as number | null;
    return {
      prepared,
      days: a.days.map((day, i) => ({ day, prepared: a.counts[i]!, used: b.counts[i]! })),
      used,
      unused: offered.length - used - stillOpen,
      open: stillOpen,
      queue: Math.max(aiQueue.total(), Number((await db.query("SELECT count(*) FROM ai_ticket_prep WHERE state <> 'done'")).rows[0].count) + aiQueue.size()),
      model: cfg?.model ?? '',
      configured: !!cfg,
      reachable,
      checkedAt: cfg ? new Date().toISOString() : null,
      avgSeconds: avg == null ? null : Math.round(avg / 1000),
      lastRunAt: await lastRun(db),
    };
  });
}

