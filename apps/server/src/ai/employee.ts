/**
 * KI-Mitarbeiter „Cemi“ (Reiny 22.12.2026, Regel 117): bereitet Tickets vor und schreibt den Einleitungssatz des
 * Tagesüberblicks. Er arbeitet immer für genau eine Person und liest nur, was sie lesen darf. Was CMX selbst weiss (Kunde
 * zur Mail-Domain, passender Eintrag aus „Wissen“, Listen, Zahlen, Fristen), kommt nie von der KI. Die KI schreibt nur
 * Texte in feste Felder, ohne Werkzeuge; CMX prüft jeden Text und verwirft ihn im Zweifel. Hier wird nichts versendet
 * und an keinem Datensatz etwas geändert.
 */
import {
  ApiError,
  EMPLOYEE_DEFAULTS,
  EMPLOYEE_READY_TIMES,
  EMPLOYEE_TOKENS,
  EmployeeTextError,
  INTRO_ITEMS,
  INTRO_SCHEMA,
  KNOWLEDGE_MAX,
  REPLY_SCHEMA,
  SUMMARY_SCHEMA_BASIC,
  SUMMARY_SCHEMA_FULL,
  aiFitFacts,
  aiHasSecret,
  can,
  customerDomain,
  dayItems,
  employeeIssues,
  employeeLevel,
  introMessages,
  introStillValid,
  lightToPlain,
  matchKnowledge,
  parseIntro,
  parseReply,
  parseSummary,
  prepParts,
  replyFacts,
  replyMessages,
  richTextToPlain,
  summaryMessages,
  zurichParts,
  type Agreement,
  type AiFact,
  type Appointment,
  type DayFacts,
  type DayItem,
  type DayOverview,
  type EmployeeSettings,
  type KnowledgeEntry,
  type PreparedTicket,
  type Priority,
  type Receipt,
  type Ticket,
  type TicketPrep,
  type TicketPrepPart,
  zoneDay,
} from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { audit } from '../audit';
import type { AiServerConfig, ServerConfig } from '../config';
import { userActor } from '../dav/calendar-sync';
import { withTx, type Db, type Queryable } from '../db/pool';
import { accessSql, getRecord, loadRecords } from '../engine/repo';
import type { Actor, EntityDef } from '../engine/types';
import { UUID_RE } from '../engine/values';
import { agreements, appointments, contactNameSql, contacts, knowledge, receipts, tickets } from '../entities';
import { AiError, ollamaCheck, ollamaForm } from './ollama';
import { aiQueue } from './queue';
import { collectSources } from './sources';

/** Ein Schritt der KI darf länger dauern als eine Auswertung: es wartet niemand davor, und ein Mensch bricht ihn ab. */
export const employeeLimits = { inferenceMs: 240_000, attempts: 3, retryMinutes: 5, ticketDays: 14, perTick: 20, loginDays: 14, introAttempts: 3, keepDays: 90 };

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const may = (actor: Actor, perm: string) => can(actor.user, perm as never);

/* ------------------------------------------------------------------ Einstellungen */
export async function loadEmployeeSettings(q: Queryable): Promise<EmployeeSettings> {
  const r = (await q.query('SELECT enabled, name, avatar, day_overview, ready_at, tickets FROM ai_employee WHERE id = 1')).rows[0];
  if (!r) {
    // Vorgabe: nur Kundenanfragen (Gruppe Support)
    const g = (await q.query("SELECT id::text FROM lookup_value WHERE type = 'ticket.group' AND normalized = 'support'")).rows;
    return { ...EMPLOYEE_DEFAULTS, groupIds: g.map((x) => x.id as string) };
  }
  const g = (await q.query('SELECT group_id::text AS id FROM ai_employee_group ORDER BY group_id')).rows;
  return { enabled: r.enabled, name: r.name, avatar: r.avatar, dayOverview: r.day_overview, readyAt: r.ready_at, tickets: r.tickets, groupIds: g.map((x) => x.id as string) };
}

export async function saveEmployeeSettings(db: Db, input: unknown, actor: Actor): Promise<EmployeeSettings> {
  const s = (input && typeof input === 'object' ? input : {}) as EmployeeSettings;
  const issues = employeeIssues(s);
  if (issues.length) throw new ApiError('validation', issues[0]!.message, issues);
  return withTx(db, async (tx) => {
    const groups = [...new Set(s.groupIds.map((x) => x.toLowerCase()))];
    if (groups.some((g) => !UUID_RE.test(g)) || (await tx.query("SELECT 1 FROM lookup_value WHERE type = 'ticket.group' AND id = ANY($1::uuid[])", [groups])).rowCount !== groups.length) throw new ApiError('validation', 'Unbekannte Ticketgruppe.');
    await tx.query(
      `INSERT INTO ai_employee (id, enabled, name, avatar, day_overview, ready_at, tickets) VALUES (1, $1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled, name = EXCLUDED.name, avatar = EXCLUDED.avatar, day_overview = EXCLUDED.day_overview,
         ready_at = EXCLUDED.ready_at, tickets = EXCLUDED.tickets, updated_at = now()`,
      [s.enabled, s.name.trim(), s.avatar, s.dayOverview, s.readyAt, s.tickets],
    );
    await tx.query('DELETE FROM ai_employee_group');
    await tx.query('INSERT INTO ai_employee_group (group_id) SELECT unnest($1::uuid[])', [groups]);
    await audit(tx, actor, 'ai_employee', '1', 'update', `KI-Mitarbeiter ${s.name.trim()}: ${s.enabled ? 'eingeschaltet' : 'ausgeschaltet'}`);
    return loadEmployeeSettings(tx);
  });
}

/* ------------------------------------------------------------------ Offene Vorschläge */
/**
 * Offen ist ein Vorschlag, solange die Person zuständig ist, das Ticket bearbeitet werden muss und niemand seither
 * geantwortet hat. `t` = ticket, `p` = ai_ticket_prep
 */
const STAFF_REPLY = `EXISTS (SELECT 1 FROM record_comment c WHERE c.entity = 'ticket' AND c.entity_id = t.id AND c.visibility = 'public' AND c.external_email IS NULL
   AND c.author_user_id IS NOT NULL AND c.deleted_at IS NULL AND c.created_at > p.prepared_at)`;
const PREP_LIVE = `t.deleted_at IS NULL AND NOT t.archived AND t.status IN ('open','in_progress') AND t.responsible_user_id = p.user_id AND NOT ${STAFF_REPLY}`;

export async function openPreps(q: Queryable, actor: Actor): Promise<PreparedTicket[]> {
  if (!may(actor, 'tickets.read')) return [];
  const params: unknown[] = [actor.user.id];
  const acc = accessSql(tickets as never, actor, 'read', params);
  const rows = (
    await q.query(
      `SELECT p.*, t.subject, t.contact_id AS t_contact, t.priority AS t_priority, (SELECT ${contactNameSql('c')} FROM contact c WHERE c.id = coalesce(t.contact_id, p.contact_id)) AS customer
         FROM ai_ticket_prep p JOIN ticket t ON t.id = p.ticket_id
        WHERE p.user_id = $1 AND p.prepared_at IS NOT NULL AND ${PREP_LIVE}${acc ? ` AND ${acc}` : ''} ORDER BY p.prepared_at DESC LIMIT 200`,
      params,
    )
  ).rows;
  return rows
    .map((r) => ({ ticketId: r.ticket_id as string, subject: r.subject as string, customer: (r.customer as string) ?? '', parts: openParts(r, { contactId: r.t_contact, priority: r.t_priority }), preparedAt: iso(r.prepared_at)! }))
    .filter((r) => r.parts.length);
}
const usedParts = (r: Record<string, unknown>): TicketPrepPart[] => [...(r.used_contact_at ? (['contact'] as const) : []), ...(r.used_priority_at ? (['priority'] as const) : []), ...(r.used_reply_at ? (['reply'] as const) : [])];
const openParts = (r: Record<string, unknown>, t: Pick<Ticket, 'contactId' | 'priority'>): TicketPrepPart[] => {
  const used = usedParts(r);
  return prepParts(
    { contact: r.contact_id ? { id: r.contact_id as string, name: '', reason: '' } : null, priority: r.priority ? { value: r.priority as Priority, reason: '' } : null, reply: (r.reply as string) ?? null },
    t,
  ).filter((p) => !used.includes(p));
};

/* ------------------------------------------------------------------ Tagesüberblick */
/** Datensätze mit den Rechten der Person: Modulrecht, Zeilenrecht, nicht gelöscht, nicht archiviert */
async function mine<T>(q: Queryable, def: EntityDef<never, never>, actor: Actor, where: string, params: unknown[] = []): Promise<T[]> {
  if (!may(actor, `${def.module}.read`)) return [];
  const p = [...params];
  const acc = accessSql(def, actor, 'read', p);
  const ids = (await q.query(`SELECT t.id::text FROM ${def.table} t WHERE t.deleted_at IS NULL AND NOT t.archived AND ${where}${acc ? ` AND ${acc}` : ''} LIMIT 1000`, p)).rows.map((r) => r.id as string);
  return loadRecords(q, def as never, ids, actor) as unknown as Promise<T[]>;
}

export async function dayFor(q: Queryable, actor: Actor, employeeName: string, now = new Date()): Promise<DayItem[]> {
  const today = zurichParts(now.toISOString()).date;
  const me = actor.user.id;
  const srv = may(actor, 'servers.read')
    ? (await q.query(`SELECT id::text, name, status, ram_usage_percent::float8 AS "ramUsagePercent", disk_usage_percent::float8 AS "diskUsagePercent" FROM server WHERE deleted_at IS NULL AND NOT archived AND (status = 'error' OR ram_usage_percent >= 90 OR disk_usage_percent >= 90) LIMIT 100`)).rows
    : [];
  const ts = await mine<Ticket>(q, tickets as never, actor, "t.responsible_user_id = $1 AND t.status IN ('open','in_progress')", [me]);
  const ap = await mine<Appointment>(q, appointments as never, actor, 't.start_date <= $1::date AND t.end_date >= $1::date AND EXISTS (SELECT 1 FROM appointment_user u WHERE u.appointment_id = t.id AND u.user_id = $2)', [today, me]);
  const rc = await mine<Receipt>(q, receipts as never, actor, "t.type = 'invoice' AND t.area = 'sales' AND t.status <> 'cancelled' AND t.payment_status <> 'paid' AND t.due_date < $1::date", [today]);
  const ag = await mine<Agreement>(q, agreements as never, actor, 't.notice_months > 0 AND t.cancelled_on IS NULL AND t.end_date IS NULL');
  // Namen nur von Kontakten, die die Person sehen darf
  const ids = [...ts, ...ap, ...rc, ...ag].map((r) => r.contactId).filter((x): x is string => !!x);
  const names = new Map<string, string>();
  if (ids.length && may(actor, 'contacts.read')) {
    const p: unknown[] = [[...new Set(ids)]];
    const acc = accessSql(contacts as never, actor, 'read', p);
    for (const r of (await q.query(`SELECT t.id::text, ${contactNameSql('t')} AS name FROM contact t WHERE t.id = ANY($1::uuid[])${acc ? ` AND ${acc}` : ''}`, p)).rows) names.set(r.id, r.name);
  }
  const since = new Map<string, string>();
  if (srv.length)
    // seit wann der Messwert ununterbrochen über der Grenze liegt
    for (const r of (
      await q.query(
        `SELECT h.subject, min(h.at) AS at FROM display_history h
          WHERE h.source = 'servers' AND h.metric IN ('disk','ram') AND h.subject = ANY($1::text[]) AND h.value >= 90
            AND h.at > coalesce((SELECT max(x.at) FROM display_history x WHERE x.source = h.source AND x.metric = h.metric AND x.subject = h.subject AND x.value < 90), '-infinity')
          GROUP BY h.subject`,
        [srv.map((s) => s.id)],
      )
    ).rows)
      since.set(r.subject, iso(r.at)!);
  const prepared = new Set((await openPreps(q, actor)).map((p) => p.ticketId));
  const facts: DayFacts = { servers: srv as DayFacts['servers'], serverSince: since, tickets: ts, prepared, appointments: ap, receipts: rc, agreements: ag, contactName: (id) => (id && names.get(id)) || '', employeeName };
  return dayItems(facts, now.toISOString());
}

export async function dayOverview(q: Queryable, actor: Actor, now = new Date()): Promise<DayOverview> {
  const s = await loadEmployeeSettings(q);
  if (!s.enabled || !s.dayOverview) throw new ApiError('not_found', 'Der Tagesüberblick ist ausgeschaltet.');
  const items = await dayFor(q, actor, s.name, now);
  const r = (await q.query('SELECT text, keys FROM ai_day_intro WHERE user_id = $1 AND day = $2::date', [actor.user.id, zurichParts(now.toISOString()).date])).rows[0];
  return { items, intro: r?.text && introStillValid(r.keys as string[], items) ? (r.text as string) : null, at: now.toISOString() };
}

/** Einleitungssätze, die jetzt fällig sind (ab einer Stunde vor der gewünschten Zeit bis Mittag) */
async function dueIntros(db: Db, s: EmployeeSettings, now: Date): Promise<string[]> {
  const { date, time } = zurichParts(now.toISOString());
  const i = EMPLOYEE_READY_TIMES.indexOf(s.readyAt as never);
  const from = `${String(Number(EMPLOYEE_READY_TIMES[Math.max(i, 0)]!.slice(0, 2)) - 1).padStart(2, '0')}${s.readyAt.slice(2)}`;
  if (time < from || time >= '12:00') return [];
  return (
    await db.query(
      `SELECT u.id::text FROM app_user u LEFT JOIN ai_day_intro d ON d.user_id = u.id AND d.day = $1::date
        WHERE u.active AND u.last_login_at > now() - make_interval(days => $2)
          AND (d.user_id IS NULL OR (d.text IS NULL AND d.attempts < $3 AND cardinality(d.keys) > 0 AND d.created_at < now() - make_interval(mins => $4)))
        ORDER BY u.last_login_at DESC`,
      [date, employeeLimits.loginDays, employeeLimits.introAttempts, employeeLimits.retryMinutes],
    )
  ).rows.map((r) => r.id as string);
}

async function writeIntro(db: Db, config: ServerConfig, userId: string, signal: AbortSignal, now = new Date()): Promise<void> {
  const cfg = config.ai;
  const actor = await userActor(db, userId);
  const s = await loadEmployeeSettings(db);
  if (!cfg || !actor || !s.enabled || !s.dayOverview) return;
  const day = zurichParts(now.toISOString()).date;
  const items = (await dayFor(db, actor, s.name, now)).slice(0, INTRO_ITEMS).filter((i) => !aiHasSecret(`${i.title}\n${i.detail}`));
  const save = (text: string | null, attempts: number) =>
    db.query(
      `INSERT INTO ai_day_intro (user_id, day, text, keys, model, attempts) VALUES ($1, $2::date, $3, $4, $5, $6)
       ON CONFLICT (user_id, day) DO UPDATE SET text = EXCLUDED.text, keys = EXCLUDED.keys, model = EXCLUDED.model, attempts = ai_day_intro.attempts + EXCLUDED.attempts, created_at = now()`,
      [userId, day, text, items.map((i) => i.key), cfg.model, attempts],
    );
  // nichts zu tun: kein Satz nötig
  if (!items.length) return void (await save(null, 0));
  const deadline = Date.now() + employeeLimits.inferenceMs;
  try {
    await ollamaCheck(cfg, deadline);
    await save(parseIntro(await ollamaForm(cfg, introMessages(items), INTRO_SCHEMA, EMPLOYEE_TOKENS.intro, deadline, signal), items), 1);
  } catch (e) {
    if (signal.aborted) return;
    // verworfener Text: dieselbe Frage ergäbe dieselbe Antwort, darum heute kein neuer Versuch
    await save(null, e instanceof EmployeeTextError ? employeeLimits.introAttempts : 1);
    if (!(e instanceof EmployeeTextError) && !(e instanceof AiError)) throw e;
  }
}

/* ------------------------------------------------------------------ Tickets vorbereiten */
/** Stand, zu dem ein Vorschlag gehört: neue Nachricht des Kunden oder geänderter Text → neu vorbereiten */
const FINGERPRINT = `md5(t.subject || E'\\n' || t.description || E'\\n' || coalesce((SELECT c.id::text FROM record_comment c WHERE c.entity = 'ticket' AND c.entity_id = t.id AND c.visibility = 'public'
   AND (c.external_email IS NOT NULL OR c.author_user_id IS NULL) AND c.deleted_at IS NULL ORDER BY c.created_at DESC LIMIT 1), ''))`;
/** wartet das Ticket auf uns? (die letzte öffentliche Nachricht stammt nicht vom Team) */
const OUR_TURN = `coalesce((SELECT c.external_email IS NOT NULL OR c.author_user_id IS NULL FROM record_comment c WHERE c.entity = 'ticket' AND c.entity_id = t.id AND c.visibility = 'public'
   AND c.deleted_at IS NULL ORDER BY c.created_at DESC LIMIT 1), true)`;

async function dueTickets(db: Db, s: EmployeeSettings): Promise<{ ticketId: string; userId: string }[]> {
  if (!s.groupIds.length) return [];
  return (
    await db.query(
      `SELECT t.id::text AS "ticketId", t.responsible_user_id::text AS "userId" FROM ticket t
         JOIN app_user u ON u.id = t.responsible_user_id AND u.active
         LEFT JOIN ai_ticket_prep p ON p.ticket_id = t.id AND p.user_id = t.responsible_user_id
        WHERE t.deleted_at IS NULL AND NOT t.archived AND t.status IN ('open','in_progress') AND t.group_id = ANY($1::uuid[])
          AND t.updated_at > now() - make_interval(days => $2) AND ${OUR_TURN} AND (p.id IS NULL OR p.fingerprint <> ${FINGERPRINT})
        ORDER BY t.updated_at DESC LIMIT $3`,
      [s.groupIds, employeeLimits.ticketDays, employeeLimits.perTick],
    )
  ).rows as { ticketId: string; userId: string }[];
}

/** Kunde zur Absender-Domain: genau eine sichtbare Organisation mit einer Adresse dieser Domain */
async function suggestContact(q: Queryable, t: Ticket, actor: Actor): Promise<{ id: string; reason: string } | null> {
  if (t.contactId || !may(actor, 'contacts.read')) return null;
  const domains = [...new Set((await q.query('SELECT address::text FROM ticket_mail_contact WHERE ticket_id = $1', [t.id])).rows.map((r) => customerDomain(r.address)).filter((d): d is string => !!d))];
  if (domains.length !== 1) return null;
  const p: unknown[] = [`%@${domains[0]!.replace(/[\\%_]/g, (x) => `\\${x}`)}`];
  const acc = accessSql(contacts as never, actor, 'read', p);
  const rows = (
    await q.query(
      `WITH hit AS (
         SELECT contact_id AS id FROM contact_channel WHERE type = 'email' AND lower(btrim(value)) LIKE $1
         UNION SELECT cp.contact_id FROM communication_channel cc JOIN contact_person cp ON cp.id = cc.contact_person_id WHERE cc.type = 'email' AND lower(btrim(cc.value)) LIKE $1)
       SELECT DISTINCT t.id::text FROM contact t WHERE t.deleted_at IS NULL AND NOT t.archived AND t.kind <> 'person'
         AND t.id IN (SELECT id FROM hit UNION SELECT c.organization_id FROM contact c JOIN hit ON hit.id = c.id WHERE c.organization_id IS NOT NULL AND c.deleted_at IS NULL)${acc ? ` AND ${acc}` : ''} LIMIT 2`,
      p,
    )
  ).rows;
  return rows.length === 1 ? { id: rows[0]!.id as string, reason: `E-Mail endet auf @${domains[0]}` } : null;
}

async function suggestKnowledge(q: Queryable, t: Ticket, actor: Actor): Promise<string | null> {
  const list = await mine<KnowledgeEntry>(q, knowledge as never, actor, 'true');
  const c = (await q.query("SELECT text FROM record_comment WHERE entity = 'ticket' AND entity_id = $1 AND visibility = 'public' AND external_email IS NOT NULL AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1", [t.id])).rows[0];
  return matchKnowledge([t.subject, lightToPlain(t.description), c ? lightToPlain(c.text) : ''].join('\n'), list)?.id ?? null;
}

/** Was CMX selbst weiss, sofort eintragen; danach wartet der Vorschlag auf die KI (falls eingerichtet). */
export async function prepareTicket(db: Db, config: ServerConfig, ticketId: string, actor: Actor): Promise<void> {
  const t = await getRecord<Ticket>(db, tickets as never, ticketId, actor);
  const [contact, knowledgeId] = [await suggestContact(db, t, actor), await suggestKnowledge(db, t, actor)];
  await withTx(db, async (tx) => {
    const fp = (await tx.query(`SELECT ${FINGERPRINT} AS f FROM ticket t WHERE t.id = $1`, [ticketId])).rows[0]!.f as string;
    const r = await tx.query(
      `INSERT INTO ai_ticket_prep (id, ticket_id, user_id, state, fingerprint, model, contact_id, contact_reason, knowledge_id, prepared_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT (ticket_id, user_id) DO UPDATE SET state = EXCLUDED.state, step = 0, attempts = 0, next_at = now(), fingerprint = EXCLUDED.fingerprint, model = EXCLUDED.model, summary = NULL, priority = NULL,
         priority_reason = '', contact_id = EXCLUDED.contact_id, contact_reason = EXCLUDED.contact_reason, knowledge_id = EXCLUDED.knowledge_id, reply = NULL, skipped = 0, error = '', elapsed_ms = 0,
         prepared_at = EXCLUDED.prepared_at, used_contact_at = NULL, used_priority_at = NULL, used_reply_at = NULL
       RETURNING id`,
      [randomUUID(), ticketId, actor.user.id, config.ai ? 'queued' : 'done', fp, config.ai?.model ?? '', contact?.id ?? null, contact?.reason ?? '', knowledgeId, new Date()],
    );
    await tx.query('DELETE FROM ai_ticket_prep_fact WHERE prep_id = $1', [r.rows[0]!.id]);
  });
}

const factsOf = async (q: Queryable, prepId: string): Promise<AiFact[]> =>
  (await q.query('SELECT * FROM ai_ticket_prep_fact WHERE prep_id = $1 ORDER BY ordinal', [prepId])).rows.map((f) => ({ ref: f.ref, kind: f.kind, title: f.title, detail: f.detail, at: iso(f.occurred_at), cited: false }));

/** Text eines Eintrags aus „Wissen“ für die KI: Platzhalter und Zugangsdaten gelangen nie in einen Entwurf */
const knowledgeText = (k: Pick<KnowledgeEntry, 'title' | 'body'>): { title: string; text: string } | null => {
  const links = [...k.body.matchAll(/href="(https?:\/\/[^"]+)"/g)].map((m) => m[1]!);
  const text = [richTextToPlain(k.body).replace(/\{[^{}\n]{2,20}\}/g, ''), ...links.filter((l) => !richTextToPlain(k.body).includes(l))].join('\n').trim();
  if (!text || aiHasSecret(text)) return null;
  return { title: k.title, text: text.slice(0, KNOWLEDGE_MAX) };
};

/** Name für die Anrede: nur, wenn der Kontakt des Tickets eine Person ist */
async function greetingName(q: Queryable, contactId: string | null): Promise<string> {
  if (!contactId) return '';
  return ((await q.query("SELECT btrim(first_name || ' ' || last_name) AS n FROM contact WHERE id = $1 AND kind = 'person'", [contactId])).rows[0]?.n as string) ?? '';
}

/** Ein Schritt der KI für einen Vorschlag. Rückgabe: true, wenn noch ein Schritt folgt. */
async function runStep(db: Db, cfg: AiServerConfig, prepId: string, signal: AbortSignal): Promise<boolean> {
  const p = (await db.query("UPDATE ai_ticket_prep SET state = 'running', model = $2 WHERE id = $1 AND state = 'queued' RETURNING *", [prepId, cfg.model])).rows[0];
  if (!p) return false;
  const started = Date.now();
  // Nur schreiben, solange es derselbe Vorschlag ist (inzwischen kann neu ausgewertet worden sein)
  const update = (sql: string, params: unknown[] = []) => db.query(`UPDATE ai_ticket_prep SET ${sql}, elapsed_ms = elapsed_ms + $3 WHERE id = $1 AND fingerprint = $2 AND state = 'running'`, [prepId, p.fingerprint, Date.now() - started, ...params]);
  const finish = "state = 'done', prepared_at = now()";
  try {
    const actor = await userActor(db, p.user_id);
    let t: Ticket;
    try {
      if (!actor) throw new Error();
      t = await getRecord<Ticket>(db, tickets as never, p.ticket_id, actor);
      if (t.responsibleUserId !== p.user_id) throw new Error();
    } catch {
      // nicht mehr zuständig oder kein Zugriff mehr
      await db.query('DELETE FROM ai_ticket_prep WHERE id = $1', [prepId]);
      return false;
    }
    const full = employeeLevel(cfg.model) === 'full';
    const deadline = started + employeeLimits.inferenceMs;
    await ollamaCheck(cfg, deadline);
    if (p.step === 0) {
      const { facts, skipped } = aiFitFacts((await collectSources(db, 'ticket', p.ticket_id, actor!)).sources);
      await withTx(db, async (tx) => {
        await tx.query('DELETE FROM ai_ticket_prep_fact WHERE prep_id = $1', [prepId]);
        for (const [i, f] of facts.entries()) await tx.query('INSERT INTO ai_ticket_prep_fact (prep_id, ordinal, ref, kind, title, detail, occurred_at) VALUES ($1, $2, $3, $4, $5, $6, $7)', [prepId, i, f.ref, f.kind, f.title, f.detail, f.at]);
        await audit(tx, null, 'ticket', p.ticket_id, 'access', `Vom KI-Mitarbeiter vorbereitet für ${actor!.user.displayName} mit ${facts.length} Quelle(n)${skipped ? `, ${skipped} wegen Zugangsdaten ausgelassen` : ''} (${cfg.model})`);
      });
      const more = full && !!p.knowledge_id;
      const next = more ? "state = 'queued', step = 1, prepared_at = now()" : finish;
      if (!facts.length) {
        await update(`${finish}, skipped = $4`, [skipped]);
        return false;
      }
      try {
        const r = parseSummary(await ollamaForm(cfg, summaryMessages(facts, full), full ? SUMMARY_SCHEMA_FULL : SUMMARY_SCHEMA_BASIC, EMPLOYEE_TOKENS.summary, deadline, signal), facts, full);
        await update(`${next}, skipped = $4, summary = $5, priority = $6, priority_reason = $7`, [skipped, r.summary, r.priority?.value ?? null, r.priority?.reason ?? '']);
      } catch (e) {
        if (!(e instanceof EmployeeTextError)) throw e;
        await update(`${next}, skipped = $4, error = $5`, [skipped, e.message]);
      }
      return more;
    }
    const facts = replyFacts(await factsOf(db, prepId));
    const k = p.knowledge_id ? await getRecord<KnowledgeEntry>(db, knowledge as never, p.knowledge_id, actor!).catch(() => null) : null;
    const know = k && !k.deletedAt ? knowledgeText(k) : null;
    // Ohne das Ticket selbst (z. B. Passwort im Text) oder ohne Anleitung kein Entwurf
    if (!know || !facts.some((f) => f.kind === 'Ticket')) {
      await update(finish);
      return false;
    }
    try {
      const text = parseReply(await ollamaForm(cfg, replyMessages(facts, know), REPLY_SCHEMA, EMPLOYEE_TOKENS.reply, deadline, signal), facts, know, may(actor!, 'contacts.read') ? await greetingName(db, t.contactId) : '');
      await update(`${finish}, reply = $4`, [text]);
    } catch (e) {
      if (!(e instanceof EmployeeTextError)) throw e;
      await update(`${finish}, error = $4`, [e.message]);
    }
    return false;
  } catch (e) {
    // Ein Mensch braucht die KI: später nochmals, zählt nicht als Versuch
    if (signal.aborted) await update("state = 'queued'");
    else {
      const last = (p.attempts as number) + 1 >= employeeLimits.attempts;
      await update(`state = $4, attempts = attempts + 1, next_at = now() + make_interval(mins => $5), error = $6, prepared_at = coalesce(prepared_at, now())`, [last ? 'done' : 'queued', employeeLimits.retryMinutes * ((p.attempts as number) + 1), e instanceof AiError ? e.message : 'Die KI-Auswertung ist fehlgeschlagen.']);
      if (!(e instanceof AiError)) throw e;
    }
    return false;
  }
}

/* ------------------------------------------------------------------ Abarbeiten */
/** schon eingereihte Aufträge (Vorschläge und Einleitungssätze), damit der Minutentakt nichts doppelt einreiht */
const waiting = new Set<string>();
type Log = (m: string) => void;
const failed = (log: Log) => (e: unknown) => log(`[ki-mitarbeiter] ${(e as Error).message}`);

/** `human`: jemand hat „Neu auswerten“ gedrückt und wartet darauf */
export function enqueuePrep(db: Db, config: ServerConfig, prepId: string, log: Log, human = false): void {
  const cfg = config.ai;
  if (!cfg || (!human && waiting.has(prepId))) return;
  waiting.add(prepId);
  const job = async (signal: AbortSignal) => {
    waiting.delete(prepId);
    if (await runStep(db, cfg, prepId, signal)) enqueuePrep(db, config, prepId, log, human);
  };
  if (human) aiQueue.add(() => job(new AbortController().signal), failed(log));
  else aiQueue.addBackground(job, failed(log));
}

export async function runEmployeeTick(db: Db, config: ServerConfig, log: Log = () => undefined, now = new Date()): Promise<{ prepared: number }> {
  const s = await loadEmployeeSettings(db);
  if (!s.enabled) return { prepared: 0 };
  let prepared = 0;
  if (s.tickets) {
    for (const d of await dueTickets(db, s)) {
      const actor = await userActor(db, d.userId);
      if (!actor) continue;
      // Zuständig, aber ohne Leserecht: nichts vorbereiten
      const ok = await prepareTicket(db, config, d.ticketId, actor).then(() => true, (e) => {
        if (!(e instanceof ApiError)) throw e;
        return false;
      });
      if (ok) prepared++;
    }
    if (config.ai) for (const r of (await db.query("SELECT id::text FROM ai_ticket_prep WHERE state = 'queued' AND next_at <= now() ORDER BY created_at LIMIT $1", [employeeLimits.perTick])).rows) enqueuePrep(db, config, r.id, log);
  }
  if (s.dayOverview && config.ai)
    for (const u of await dueIntros(db, s, now)) {
      const key = `intro:${u}`;
      if (waiting.has(key)) continue;
      waiting.add(key);
      aiQueue.addBackground(async (signal) => {
        waiting.delete(key);
        await writeIntro(db, config, u, signal, now);
      }, failed(log));
    }
  return { prepared };
}

/** Nach einem Neustart: angefangene Schritte wieder einreihen; Altes aufräumen */
export async function resumeEmployee(db: Db): Promise<void> {
  waiting.clear();
  await db.query("UPDATE ai_ticket_prep SET state = 'queued' WHERE state = 'running'");
  await db.query('DELETE FROM ai_day_intro WHERE day < $1::date - 14', [zoneDay()]);
  await db.query("DELETE FROM ai_ticket_prep WHERE state = 'done' AND prepared_at < now() - make_interval(days => $1)", [employeeLimits.keepDays]);
}

export function startEmployeeWorker(db: Db, config: ServerConfig, log: Log, everyMs = 60_000): () => void {
  let running = false;
  let resumed = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      if (!resumed) await resumeEmployee(db);
      resumed = true;
      await runEmployeeTick(db, config, log);
    } catch (e) {
      log(`[ki-mitarbeiter] Fehler: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => clearInterval(t);
}

/* ------------------------------------------------------------------ Lesen und Übernehmen */
/** Vorschlag zu einem Ticket – nur für die zuständige Person und nur, solange sie das Ticket lesen darf */
export async function ticketPrep(q: Queryable, ticketId: string, actor: Actor): Promise<TicketPrep | null> {
  const s = await loadEmployeeSettings(q);
  if (!s.enabled || !s.tickets) return null;
  const t = await getRecord<Ticket>(q, tickets as never, ticketId, actor);
  if (t.responsibleUserId !== actor.user.id || t.status === 'closed' || t.deletedAt) return null;
  const p = (await q.query('SELECT * FROM ai_ticket_prep WHERE ticket_id = $1 AND user_id = $2', [ticketId, actor.user.id])).rows[0];
  if (!p) return null;
  let contact: TicketPrep['contact'] = null;
  if (p.contact_id && may(actor, 'contacts.read')) {
    const params: unknown[] = [p.contact_id];
    const acc = accessSql(contacts as never, actor, 'read', params);
    const c = (await q.query(`SELECT ${contactNameSql('t')} AS name FROM contact t WHERE t.id = $1 AND t.deleted_at IS NULL${acc ? ` AND ${acc}` : ''}`, params)).rows[0];
    if (c) contact = { id: p.contact_id, name: c.name, reason: p.contact_reason };
  }
  const k = p.knowledge_id ? (await q.query('SELECT id::text, title FROM knowledge_entry WHERE id = $1 AND deleted_at IS NULL AND NOT archived', [p.knowledge_id])).rows[0] : null;
  return {
    ticketId,
    state: p.state,
    summary: p.summary ?? null,
    contact,
    priority: p.priority ? { value: p.priority, reason: p.priority_reason } : null,
    reply: p.reply ?? null,
    knowledge: k ? { id: k.id, title: k.title } : null,
    facts: await factsOf(q, p.id),
    skipped: p.skipped,
    used: usedParts(p),
    error: p.error,
    preparedAt: iso(p.prepared_at),
  };
}
