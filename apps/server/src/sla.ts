/**
 * SLAs für Tickets (Reiny 20.12.2026). Der Service-Level hängt am Abo-Artikel; ein Ticket übernimmt Stufe und Zeiten
 * aus dem laufenden Vertrag (Abo) seines Kontakts bzw. dessen Organisation – bei mehreren Verträgen oder Artikeln die strengste Stufe. Die
 * Übernahme geschieht beim Speichern (Kontakt oder Priorität geändert) und im Minutentakt für Tickets, die ohne
 * Editor entstehen (E-Mail-Eingang, Systemalarme). Die Uhr läuft rund um die Uhr; „Wartet“ und „Geschlossen“ halten
 * sie an. Bei 75 % und bei Überschreitung bekommt die verantwortliche Person (sonst die Administration) genau eine
 * Mitteilung je Frist – mit Ton und Hinweis über die Signale („SLA-Frist“).
 */
import { regionTimeZone, ApiError, SLA_DEFAULT_CALENDAR, SLA_PRIORITIES, slaCalendarIssues, slaClockText, slaTimesIssues, strictestSla, ticketSla, type Priority, type SlaCalendar, type SlaHolidayKey, type SlaLevelTimes, type SlaTime, type TicketSla, type TicketSlaBasis, type TicketStatus } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { withTx, type Db, type Queryable } from './db/pool';

const iso = (v: unknown) => new Date(v as string).toISOString();
const zurichToday = async (q: Queryable): Promise<string> => (await q.query(`SELECT (now() AT TIME ZONE '${regionTimeZone()}')::date::text AS d`)).rows[0].d as string;

/** Stufen samt Zeiten eines Kontakts (direkt und über seine Organisation) für eine Priorität */
async function levelsFor(q: Queryable, contactId: string, priority: Priority) {
  const today = await zurichToday(q);
  return (
    await q.query(
      `SELECT a.sla_level_id::text AS "levelId", st.response_minutes AS "responseMinutes", st.resolve_minutes AS "resolveMinutes"
         FROM agreement ag
         JOIN agreement_position ap ON ap.agreement_id = ag.id
         JOIN article a ON a.id = ap.article_id AND a.sla_level_id IS NOT NULL
         JOIN lookup_value l ON l.id = a.sla_level_id AND l.active
         JOIN ticket_sla_time st ON st.level_id = a.sla_level_id AND st.priority = $2
        WHERE ag.deleted_at IS NULL AND NOT ag.archived
          AND ag.start_date <= $3::date AND (ag.end_date IS NULL OR ag.end_date >= $3::date)
          AND ag.contact_id IN (SELECT $1::uuid UNION SELECT organization_id FROM contact WHERE id = $1::uuid AND organization_id IS NOT NULL)`,
      [contactId, priority, today],
    )
  ).rows as { levelId: string; responseMinutes: number; resolveMinutes: number }[];
}

/**
 * Stufe und Zeiten eines Tickets übernehmen, wenn sich Kontakt oder Priorität seit der letzten Übernahme geändert
 * haben. Ein geschlossenes Ticket behält seinen Stand. Liefert true, wenn sich etwas geändert hat.
 */
export async function assignTicketSla(q: Queryable, ticketId: string): Promise<boolean> {
  const t = (await q.query('SELECT contact_id::text, priority, status, sla_basis, sla_response_minutes, sla_resolve_minutes FROM ticket WHERE id = $1', [ticketId])).rows[0];
  if (!t) return false;
  const basis = `${t.contact_id ?? ''}|${t.priority}`;
  if (t.sla_basis === basis || (t.status === 'closed' && t.sla_basis != null)) return false;
  const best = t.contact_id ? strictestSla(await levelsFor(q, t.contact_id, t.priority as Priority)) : null;
  const same = (best?.responseMinutes ?? null) === t.sla_response_minutes && (best?.resolveMinutes ?? null) === t.sla_resolve_minutes;
  await q.query(
    `UPDATE ticket SET sla_basis = $2, sla_level_id = $3, sla_response_minutes = $4, sla_resolve_minutes = $5${same ? '' : ', sla_response_warned = false, sla_response_breached = false, sla_resolve_warned = false, sla_resolve_breached = false'} WHERE id = $1`,
    [ticketId, basis, best?.levelId ?? null, best?.responseMinutes ?? null, best?.resolveMinutes ?? null],
  );
  return !same;
}

/** Grundlagen der Berechnung für mehrere Tickets (nur solche mit Stufe) */
export async function slaBases(q: Queryable, ids: string[]): Promise<Map<string, TicketSlaBasis>> {
  const out = new Map<string, TicketSlaBasis>();
  if (!ids.length) return out;
  const rows = (
    await q.query(
      `SELECT t.id::text, t.status, t.created_at, t.sla_level_id::text AS level_id, l.label AS level, t.sla_response_minutes, t.sla_resolve_minutes,
              (SELECT min(c.created_at) FROM record_comment c WHERE c.entity = 'ticket' AND c.entity_id = t.id AND c.visibility = 'public'
                  AND c.external_email IS NULL AND c.author_user_id IS NOT NULL AND c.deleted_at IS NULL) AS first_response
         FROM ticket t JOIN lookup_value l ON l.id = t.sla_level_id
        WHERE t.id = ANY($1::uuid[]) AND t.sla_response_minutes IS NOT NULL AND t.sla_resolve_minutes IS NOT NULL`,
      [ids],
    )
  ).rows;
  if (!rows.length) return out;
  const calendar = await loadSlaCalendar(q);
  const hist = (await q.query('SELECT ticket_id::text, status, at FROM ticket_status_history WHERE ticket_id = ANY($1::uuid[]) ORDER BY at, seq', [rows.map((r) => r.id)])).rows;
  for (const r of rows) {
    const h = hist.filter((x) => x.ticket_id === r.id).map((x) => ({ status: x.status as TicketStatus, at: iso(x.at) }));
    out.set(r.id, {
      levelId: r.level_id,
      level: r.level,
      responseMinutes: r.sla_response_minutes,
      resolveMinutes: r.sla_resolve_minutes,
      createdAt: iso(r.created_at),
      status: r.status as TicketStatus,
      // ohne Verlauf (z. B. Systemalarm): aktueller Status seit Eröffnung
      history: h.length ? h : [{ status: r.status as TicketStatus, at: iso(r.created_at) }],
      firstResponseAt: r.first_response ? iso(r.first_response) : null,
      calendar,
    });
  }
  return out;
}

/** SLA-Stand je Ticket (für Liste und Editor) */
export async function decorateTicketSla(q: Queryable, recs: { id: string; sla?: TicketSla | null }[]): Promise<void> {
  if (!recs.length) return;
  const bases = await slaBases(q, recs.map((r) => r.id));
  const now = new Date().toISOString();
  for (const r of recs) {
    const b = bases.get(r.id);
    r.sla = b ? ticketSla(b, now) : null;
  }
}

/* ------------------------------------------------------------------------------- Minutentakt */
export interface SlaTickResult {
  assigned: number;
  notified: number;
}

/** Mitteilung an die verantwortliche Person, sonst an alle aktiven Administratoren */
async function notifySla(q: Queryable, ticket: { id: string; number: string | null; subject: string; responsible: string | null }, title: string, body: string) {
  const users = ticket.responsible ? [ticket.responsible] : (await q.query("SELECT id::text FROM app_user WHERE role = 'admin' AND active")).rows.map((r) => r.id as string);
  for (const u of users)
    await q.query("INSERT INTO notification (id, user_id, title, body, href, kind, ref_ticket_id) VALUES ($1, $2, $3, $4, $5, 'sla', $6)", [randomUUID(), u, title.slice(0, 200), body.slice(0, 500), `#/tickets/${ticket.id}?module=tickets`, ticket.id]);
  return users.length;
}

export async function runSlaTick(db: Db, nowIso = new Date().toISOString()): Promise<SlaTickResult> {
  return withTx(db, async (tx) => {
    let assigned = 0;
    let notified = 0;
    // 1. Übernahme für neue bzw. geänderte Tickets ohne Editor (E-Mail-Eingang, Systemalarme)
    const pending = (
      await tx.query(
        `SELECT id::text FROM ticket
          WHERE deleted_at IS NULL AND status <> 'closed' AND sla_basis IS DISTINCT FROM (coalesce(contact_id::text, '') || '|' || priority)
          ORDER BY created_at LIMIT 500 FOR UPDATE SKIP LOCKED`,
      )
    ).rows;
    for (const p of pending) if (await assignTicketSla(tx, p.id)) assigned++;
    // 2. Warnung bei 75 % und Überschreitung, je Frist genau einmal
    const open = (
      await tx.query(
        `SELECT id::text, number, subject, responsible_user_id::text AS responsible, sla_response_warned, sla_response_breached, sla_resolve_warned, sla_resolve_breached
           FROM ticket
          WHERE sla_level_id IS NOT NULL AND deleted_at IS NULL AND NOT archived AND status NOT IN ('closed', 'waiting')
            AND NOT (sla_response_breached AND sla_resolve_breached)
          LIMIT 2000 FOR UPDATE SKIP LOCKED`,
      )
    ).rows;
    if (!open.length) return { assigned, notified };
    const bases = await slaBases(tx, open.map((t) => t.id));
    for (const t of open) {
      const b = bases.get(t.id);
      if (!b) continue;
      const s = ticketSla(b, nowIso);
      const name = `${t.number ? `${t.number} · ` : ''}${String(t.subject).replace(/^\[System\]\s*/, '')}`;
      const set: string[] = [];
      for (const [kind, c, warned, breached, label] of [
        ['response', s.response, t.sla_response_warned, t.sla_response_breached, 'Reaktion'],
        ['resolve', s.resolve, t.sla_resolve_warned, t.sla_resolve_breached, 'Lösung'],
      ] as const) {
        if (c.state === 'breached' && !breached) {
          notified += await notifySla(tx, t as never, `SLA überschritten: ${label}`, `${name} – ${b.level}: ${slaClockText(c)}`);
          set.push(`sla_${kind}_breached = true`, `sla_${kind}_warned = true`);
        } else if (c.state === 'warning' && !warned && !breached) {
          notified += await notifySla(tx, t as never, `SLA bald fällig: ${label}`, `${name} – ${b.level}: ${slaClockText(c)}`);
          set.push(`sla_${kind}_warned = true`);
        }
      }
      if (set.length) await tx.query(`UPDATE ticket SET ${set.join(', ')} WHERE id = $1`, [t.id]);
    }
    return { assigned, notified };
  });
}

export function startSlaWorker(db: Db, log: (m: string) => void, everyMs = 60_000): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await runSlaTick(db);
      if (r.notified) log(`[sla] ${r.notified} Mitteilung(en)`);
    } catch (e) {
      log(`[sla] Fehler: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => clearInterval(t);
}

/* ------------------------------------------------------------------------------- Zeiten je Stufe */
export async function listSlaTimes(q: Queryable): Promise<SlaLevelTimes[]> {
  const rows = (await q.query(`SELECT st.level_id::text, st.priority, st.response_minutes, st.resolve_minutes FROM ticket_sla_time st JOIN lookup_value l ON l.id = st.level_id WHERE l.type = 'ticket.slaLevel'`)).rows;
  const by = new Map<string, SlaTime[]>();
  for (const r of rows) by.set(r.level_id, [...(by.get(r.level_id) ?? []), { priority: r.priority as Priority, responseMinutes: r.response_minutes, resolveMinutes: r.resolve_minutes }]);
  return [...by.entries()].map(([levelId, times]) => ({ levelId, times: SLA_PRIORITIES.map((p) => times.find((t) => t.priority === p)).filter((t): t is SlaTime => !!t) }));
}

/** Zeiten einer Stufe speichern (alle vier Prioritäten); offene Tickets dieser Stufe übernehmen die neuen Zeiten */
export async function saveSlaTimes(db: Db, levelId: string, times: unknown): Promise<SlaLevelTimes> {
  const issues = slaTimesIssues(times);
  if (!issues.length && (times as SlaTime[]).length !== SLA_PRIORITIES.length) issues.push('Bitte für alle vier Prioritäten Zeiten angeben.');
  if (issues.length) throw new ApiError('validation', issues[0]!);
  return withTx(db, async (tx) => {
    const l = (await tx.query('SELECT type FROM lookup_value WHERE id = $1', [levelId])).rows[0];
    if (l?.type !== 'ticket.slaLevel') throw new ApiError('not_found', 'Service-Level nicht gefunden.');
    await tx.query('DELETE FROM ticket_sla_time WHERE level_id = $1', [levelId]);
    for (const t of times as SlaTime[]) await tx.query('INSERT INTO ticket_sla_time (level_id, priority, response_minutes, resolve_minutes) VALUES ($1, $2, $3, $4)', [levelId, t.priority, t.responseMinutes, t.resolveMinutes]);
    // offene Tickets neu übernehmen (beim nächsten Takt)
    await tx.query("UPDATE ticket SET sla_basis = NULL WHERE deleted_at IS NULL AND status <> 'closed' AND contact_id IS NOT NULL");
    return { levelId, times: SLA_PRIORITIES.map((p) => (times as SlaTime[]).find((t) => t.priority === p)!) };
  });
}

/* ------------------------------------------------------------------------------- Bürozeiten (22.12.2026) */
/** Bürozeiten der Installation (ohne Zeile: Vorgabe Mo–Fr 8–17 Uhr) */
export async function loadSlaCalendar(q: Queryable): Promise<SlaCalendar> {
  const r = (await q.query('SELECT days, start_time, end_time, holidays FROM sla_calendar WHERE id = 1')).rows[0];
  if (!r) return { ...SLA_DEFAULT_CALENDAR, days: [...SLA_DEFAULT_CALENDAR.days], holidays: [...SLA_DEFAULT_CALENDAR.holidays] };
  return { days: (r.days as number[]).map(Number).sort(), start: r.start_time, end: r.end_time, holidays: r.holidays as SlaHolidayKey[] };
}

/** Bürozeiten speichern (gilt sofort für alle offenen Fristen) */
export async function saveSlaCalendar(db: Db, input: unknown): Promise<SlaCalendar> {
  const c = (input ?? {}) as Partial<SlaCalendar>;
  const issues = slaCalendarIssues(c);
  if (issues.length) throw new ApiError('validation', issues[0]!);
  const days = [...new Set(c.days!)].sort();
  const holidays = [...new Set(c.holidays!)];
  return withTx(db, async (tx) => {
    await tx.query(
      `INSERT INTO sla_calendar (id, days, start_time, end_time, holidays, updated_at) VALUES (1, $1, $2, $3, $4, now())
       ON CONFLICT (id) DO UPDATE SET days = EXCLUDED.days, start_time = EXCLUDED.start_time, end_time = EXCLUDED.end_time, holidays = EXCLUDED.holidays, updated_at = now()`,
      [days, c.start, c.end, holidays],
    );
    return { days, start: c.start!, end: c.end!, holidays };
  });
}
