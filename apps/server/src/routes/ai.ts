/**
 * 1.14 KI-Auswertung: Start (Quellen mit Benutzerrechten lesen, begrenzen, speichern), Ausführung im Hintergrund
 * über die einzige Ollama-Anbindung (installationsweit eine Inferenz zugleich), Abfrage nur eigener Auswertungen
 * mit erneuter Rechteprüfung am Datensatz. Ergebnisse sind Vorschläge: keine Aktionen, keine Änderungen.
 */
import { AI_TASK_LABEL, AI_TASK_MODULE, AI_TASKS, aiFitFacts, aiMessages, ApiError, parseAiAnswer, aiServerGuard, type AiAnalysis, type AiTask } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { AiError, ollamaChat, ollamaCheck } from '../ai/ollama';
import { aiQueue } from '../ai/queue';
import { collectSources } from '../ai/sources';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import { accessSql, checkRowAccess, requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { contacts, servers, tickets } from '../entities';
import type { Router } from '../http/http';

const DEF = { contact: contacts, ticket: tickets, server: servers } as const;
const ENTITY = { contact: 'contact', ticket: 'ticket', server: 'server' } as const;
/** Zeitbudget je Inferenz (Altversion: Action höchstens 120 s) */
export const aiLimits = { inferenceMs: 120_000, staleMs: 10 * 60_000, perUser: 2, queue: 20, keep: 5 };
const STALE = 'Die Auswertung wurde abgebrochen (Zeitüberschreitung oder Neustart). Bitte erneut starten.';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const validId = (id: unknown, what = 'KI-Auswertung') => {
  if (typeof id !== 'string' || !UUID_RE.test(id)) throw new ApiError('not_found', `${what} nicht gefunden.`);
  return id.toLowerCase();
};
const isTask = (v: unknown): v is AiTask => AI_TASKS.includes(v as AiTask);

/** Recht am Datensatz (Modul + Zeile) – sonst wie nicht vorhanden */
async function mayRead(q: Queryable, actor: Actor, task: AiTask, targetId: string): Promise<void> {
  requirePerm(actor, `${AI_TASK_MODULE[task]}.read`);
  await checkRowAccess(q, DEF[task] as never, targetId, actor, 'read').catch(() => {
    throw new ApiError('not_found', 'KI-Auswertung nicht gefunden.');
  });
}

async function dto(q: Queryable, actor: Actor, row: Record<string, unknown>): Promise<AiAnalysis> {
  const id = row.id as string;
  const facts = (await q.query('SELECT * FROM ai_analysis_fact WHERE analysis_id = $1 ORDER BY ordinal', [id])).rows;
  let similar = (await q.query('SELECT * FROM ai_analysis_similar WHERE analysis_id = $1 ORDER BY ordinal', [id])).rows;
  // ähnliche Tickets nur ausliefern, solange der Benutzer sie sehen darf
  if (similar.length) {
    const p: unknown[] = [similar.map((s) => s.ticket_id)];
    const acc = accessSql(tickets as never, actor, 'read', p);
    const ok = new Set((await q.query(`SELECT t.id FROM ticket t WHERE t.id = ANY($1::uuid[]) AND t.deleted_at IS NULL${acc ? ` AND ${acc}` : ''}`, p)).rows.map((x) => x.id as string));
    similar = similar.filter((s) => ok.has(s.ticket_id));
  }
  return {
    id,
    task: row.task as AiTask,
    targetId: row.target_id as string,
    state: row.state as AiAnalysis['state'],
    model: row.model as string,
    facts: facts.map((f) => ({ ref: f.ref, kind: f.kind, title: f.title, detail: f.detail, at: iso(f.occurred_at), cited: f.cited })),
    interpretation:
      row.state === 'succeeded'
        ? { summary: row.summary as string, category: row.category as never, priority: row.priority as never, possibleCause: row.possible_cause as string, recommendation: row.recommendation as string }
        : null,
    similar: similar.map((s) => ({ id: s.ticket_id, title: s.title, similarity: Number(s.similarity) })),
    skipped: row.skipped as number,
    error: row.error as string,
    elapsedMs: (row.elapsed_ms as number) ?? null,
    createdAt: iso(row.created_at)!,
    finishedAt: iso(row.finished_at),
  };
}

/* ------------------------------------------------------------------ Ausführung */

async function execute(db: Db, config: ServerConfig, id: string): Promise<void> {
  const row = (await db.query("SELECT * FROM ai_analysis WHERE id = $1 AND state = 'running'", [id])).rows[0];
  if (!row) return;
  const started = Date.now();
  const fail = (msg: string) => db.query("UPDATE ai_analysis SET state = 'failed', error = $2, elapsed_ms = $3, finished_at = now() WHERE id = $1 AND state = 'running'", [id, msg.slice(0, 500), Date.now() - started]);
  try {
    const cfg = config.ai;
    if (!cfg) throw new AiError('Die KI ist nicht eingerichtet.');
    if (cfg.model !== row.model || cfg.digest !== row.model_digest) throw new AiError('Die Modellfreigabe hat sich geändert. Bitte erneut starten.');
    const deadline = started + aiLimits.inferenceMs;
    const facts = (await db.query('SELECT * FROM ai_analysis_fact WHERE analysis_id = $1 ORDER BY ordinal', [id])).rows.map((f) => ({ ref: f.ref as string, kind: f.kind as string, title: f.title as string, detail: f.detail as string, at: iso(f.occurred_at), cited: false }));
    await ollamaCheck(cfg, deadline);
    const answer = await ollamaChat(cfg, aiMessages(row.task, facts), deadline);
    let parsed: ReturnType<typeof parseAiAnswer>;
    try {
      parsed = parseAiAnswer(answer, facts.map((f) => f.ref));
    } catch (e) {
      throw new AiError((e as Error).message);
    }
    // Modellstand nach der Inferenz erneut bestätigen (wie Altversion: vor und nach der Nutzung)
    await ollamaCheck(cfg, Math.max(deadline, Date.now() + 10_000));
    // Server: Aussagen zu Speicher/RAM gegen die Messwerte prüfen (Modell hat 21 % RAM als Engpass bezeichnet, 15.12.2026)
    const it = row.task === 'server' ? aiServerGuard(parsed.interpretation, facts) : parsed.interpretation;
    await withTx(db, async (tx) => {
      const u = await tx.query(
        `UPDATE ai_analysis SET state = 'succeeded', summary = $2, category = $3, priority = $4, possible_cause = $5, recommendation = $6, elapsed_ms = $7, finished_at = now()
          WHERE id = $1 AND state = 'running'`,
        [id, it.summary, it.category, it.priority, it.possibleCause, it.recommendation, Date.now() - started],
      );
      if (u.rowCount) await tx.query('UPDATE ai_analysis_fact SET cited = (ref = ANY($2::text[])) WHERE analysis_id = $1', [id, parsed.cited]);
    });
  } catch (e) {
    await fail(e instanceof AiError ? e.message : 'Die KI-Auswertung ist fehlgeschlagen.');
  }
}

function enqueue(db: Db, config: ServerConfig, id: string, log?: (m: string) => void): void {
  aiQueue.add(() => execute(db, config, id), (e) => log?.(`KI-Auswertung ${id}: ${(e as Error).message}`));
}

/** nur Tests: auf alle laufenden Auswertungen warten */
export const aiIdle = () => aiQueue.idle();

/* ------------------------------------------------------------------ Routen */

export function registerAiRoutes(r: Router, { db, config, log }: AppDeps): void {
  const expire = (q: Queryable, userId: string) => q.query(`UPDATE ai_analysis SET state = 'failed', error = $2, finished_at = now() WHERE user_id = $1 AND state = 'running' AND created_at < now() - ($3::int * interval '1 millisecond')`, [userId, STALE, aiLimits.staleMs]);

  r.get('/api/v1/ai/config', async (req) => {
    actorOf(req);
    return { configured: !!config.ai, model: config.ai?.model ?? '', simulated: false };
  });

  r.post('/api/v1/ai/analyses', async (req) => {
    const actor = actorOf(req);
    const b = await req.body();
    if (!isRecord(b) || !isTask(b.task)) throw new ApiError('validation', 'Unbekannte KI-Auswertung.');
    const task = b.task;
    const targetId = validId(b.targetId, 'Datensatz');
    requirePerm(actor, `${AI_TASK_MODULE[task]}.read`);
    const cfg = config.ai;
    if (!cfg) throw new ApiError('unavailable', 'Die KI ist nicht eingerichtet. Die Administration hinterlegt Ollama und das freigegebene Qwen-Modell (CMX_AI_URL, CMX_AI_MODEL, CMX_AI_MODEL_DIGEST).');
    const id = randomUUID();
    await withTx(db, async (tx) => {
      // Benutzer serialisieren, damit die Begrenzung nicht durch parallele Anfragen umgangen wird
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`ai:${actor.user.id}`]);
      await expire(tx, actor.user.id);
      const running = Number((await tx.query("SELECT count(*) FROM ai_analysis WHERE user_id = $1 AND state = 'running'", [actor.user.id])).rows[0].count);
      if (running >= aiLimits.perUser) throw new ApiError('conflict', 'Es laufen bereits zwei KI-Auswertungen. Bitte warten, bis eine abgeschlossen ist.');
      if (aiQueue.size() >= aiLimits.queue) throw new ApiError('unavailable', 'Die KI ist ausgelastet. Bitte später erneut versuchen.');
      const set = await collectSources(tx, task, targetId, actor);
      const { facts, skipped } = aiFitFacts(set.sources);
      if (!facts.length) throw new ApiError('validation', skipped ? 'Die Quellen enthalten Zugangsdaten und werden der KI nicht vorgelegt.' : 'Keine geeigneten Quellen für die KI vorhanden.');
      await tx.query('INSERT INTO ai_analysis (id, user_id, task, target_id, model, model_digest, skipped) VALUES ($1, $2, $3, $4, $5, $6, $7)', [id, actor.user.id, task, targetId, cfg.model, cfg.digest, skipped]);
      for (const [i, f] of facts.entries()) await tx.query('INSERT INTO ai_analysis_fact (analysis_id, ordinal, ref, kind, title, detail, occurred_at) VALUES ($1, $2, $3, $4, $5, $6, $7)', [id, i, f.ref, f.kind, f.title, f.detail, f.at]);
      for (const [i, s] of set.similar.entries()) await tx.query('INSERT INTO ai_analysis_similar (analysis_id, ordinal, ticket_id, title, similarity) VALUES ($1, $2, $3, $4, $5)', [id, i, s.id, s.title.slice(0, 300), s.similarity]);
      // ältere eigene Auswertungen zum selben Datensatz aufräumen (die letzten fünf bleiben)
      await tx.query(
        `DELETE FROM ai_analysis WHERE id IN (SELECT id FROM ai_analysis WHERE user_id = $1 AND task = $2 AND target_id = $3 AND state <> 'running' ORDER BY created_at DESC OFFSET $4)`,
        [actor.user.id, task, targetId, aiLimits.keep - 1],
      );
      await audit(tx, actor, ENTITY[task], targetId, 'access', `KI-Auswertung „${AI_TASK_LABEL[task]}“ mit ${facts.length} Quelle(n)${skipped ? `, ${skipped} wegen Zugangsdaten ausgelassen` : ''} (${cfg.model})`);
    });
    enqueue(db, config, id, log);
    const row = (await db.query('SELECT * FROM ai_analysis WHERE id = $1', [id])).rows[0];
    return dto(db, actor, row);
  });

  r.get('/api/v1/ai/analyses/latest', async (req) => {
    const actor = actorOf(req);
    const task = req.query.get('task');
    if (!isTask(task)) throw new ApiError('validation', 'Unbekannte KI-Auswertung.');
    const targetId = validId(req.query.get('targetId'), 'Datensatz');
    await mayRead(db, actor, task, targetId);
    await expire(db, actor.user.id);
    const row = (await db.query('SELECT * FROM ai_analysis WHERE user_id = $1 AND task = $2 AND target_id = $3 ORDER BY created_at DESC LIMIT 1', [actor.user.id, task, targetId])).rows[0];
    return { item: row ? await dto(db, actor, row) : null };
  });

  r.get('/api/v1/ai/analyses/:id', async (req) => {
    const actor = actorOf(req);
    const id = validId(req.params.id);
    await expire(db, actor.user.id);
    const row = (await db.query('SELECT * FROM ai_analysis WHERE id = $1 AND user_id = $2', [id, actor.user.id])).rows[0];
    if (!row) throw new ApiError('not_found', 'KI-Auswertung nicht gefunden.');
    // Ergebnis nur, solange der Benutzer den ausgewerteten Datensatz noch lesen darf
    await mayRead(db, actor, row.task, row.target_id);
    return dto(db, actor, row);
  });
}
