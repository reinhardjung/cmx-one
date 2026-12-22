/**
 * 1.14 Quellen der KI-Auswertung – ausschliesslich mit den Rechten des anfragenden Benutzers gelesen
 * (Modulrecht + Zeilenrechte wie in Liste/Editor). Keine Zugangsdaten, Dateien, Kommunikationsdaten oder Adressen;
 * Quellen mit Zugangsdaten-Mustern werden in aiFitFacts ausgelassen.
 */
import {
  lightToPlain,
  AI_SIMILAR_MIN,
  aiHealthOf,
  CONTACT_STATUS,
  HEALTH_TEXT,
  PRIORITY_TEXT,
  RECEIPT_STATUS_TEXT,
  TICKET_STATUS_TEXT,
  can,
  textSimilarity,
  type AiSimilar,
  type AiSource,
  type AiTask,
  type Contact,
  type Note,
  type Server,
  type Ticket,
} from '@cmx/contracts';
import type { Queryable } from '../db/pool';
import { accessSql, getRecord } from '../engine/repo';
import type { Actor } from '../engine/types';
import { contactNameSql, contacts, servers, tickets } from '../entities';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const line = (...parts: (string | number | null | undefined | false)[]) => parts.filter((p) => p !== null && p !== undefined && p !== false && `${p}`.trim() !== '').join(' · ');
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const may = (actor: Actor, perm: string) => can(actor.user, perm as never);

const RECEIPT_TYPE: Record<string, string> = { quote: 'Offerte', order_confirmation: 'Auftragsbestätigung', delivery_note: 'Lieferschein', invoice: 'Rechnung', credit_note: 'Gutschrift', receipt: 'Quittung' };
const PAYMENT: Record<string, string> = { not_recorded: '', open: 'offen', partial: 'teilweise bezahlt', paid: 'bezahlt', overdue: 'überfällig' };

async function labels(q: Queryable, ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const list = ids.filter((x): x is string => !!x);
  if (!list.length) return new Map();
  const r = await q.query('SELECT id, label FROM lookup_value WHERE id = ANY($1::uuid[])', [list]);
  return new Map(r.rows.map((x) => [x.id as string, x.label as string]));
}
async function contactName(q: Queryable, id: string | null): Promise<string> {
  if (!id) return '';
  const r = await q.query(`SELECT ${contactNameSql('c')} AS name FROM contact c WHERE c.id = $1`, [id]);
  return (r.rows[0]?.name as string) ?? '';
}

/** Tickets eines Kontakts bzw. Kandidaten für Ähnlichkeit – nur mit Leserecht des Benutzers */
async function visibleTickets(q: Queryable, actor: Actor, where: string, params: unknown[], limit: number) {
  if (!may(actor, 'tickets.read')) return [];
  const p = [...params];
  const acc = accessSql(tickets as never, actor, 'read', p);
  const r = await q.query(
    `SELECT t.id, t.number, t.subject, t.description, t.status, t.priority, t.created_at, t.updated_at FROM ticket t
      WHERE t.deleted_at IS NULL AND ${where}${acc ? ` AND ${acc}` : ''} ORDER BY t.updated_at DESC LIMIT ${limit}`,
    p,
  );
  return r.rows;
}

export interface AiSourceSet {
  sources: AiSource[];
  similar: AiSimilar[];
}

export async function collectSources(q: Queryable, task: AiTask, targetId: string, actor: Actor): Promise<AiSourceSet> {
  if (task === 'contact') return contactSources(q, await getRecord<Contact>(q, contacts as never, targetId, actor), actor);
  if (task === 'ticket') return ticketSources(q, await getRecord<Ticket>(q, tickets as never, targetId, actor), actor);
  return serverSources(q, await getRecord<Server>(q, servers as never, targetId, actor), actor);
}

async function contactSources(q: Queryable, c: Contact, actor: Actor): Promise<AiSourceSet> {
  const name = c.kind === 'person' ? [c.firstName, c.lastName].filter(Boolean).join(' ') || c.displayName : c.companyName || c.displayName;
  const lk = await labels(q, [c.levelId, ...c.categoryIds]);
  const org = c.kind === 'person' ? await contactName(q, c.organizationId) : '';
  const out: AiSource[] = [
    {
      kind: 'Kontakt',
      title: name,
      detail: [
        line(c.kind === 'person' ? 'Person' : 'Organisation', `Status ${CONTACT_STATUS[c.status]?.label ?? c.status}`, org && `Organisation ${org}`),
        line(c.customerSince && `Kunde seit ${c.customerSince}`, c.levelId && lk.get(c.levelId) && `Stufe ${lk.get(c.levelId)}`),
        c.categoryIds.length ? `Kategorien: ${c.categoryIds.map((x) => lk.get(x)).filter(Boolean).join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      at: c.updatedAt,
    },
  ];
  const acts = [...c.activities].sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)).slice(0, 8);
  if (acts.length)
    out.push({
      kind: 'Tätigkeiten',
      title: `Letzte ${acts.length} Tätigkeit(en)`,
      detail: acts.map((a) => `- ${line(a.date, a.durationHours != null && `${a.durationHours} h`, a.service, a.product, a.billable && (a.billed ? 'verrechnet' : 'verrechenbar'))}${a.info.trim() ? `: ${short(lightToPlain(a.info).trim().replace(/\s+/g, ' '), 180)}` : ''}`).join('\n'),
      at: acts[0] ? `${acts[0].date}T00:00:00.000Z` : null,
    });
  const notes = [...c.notes].sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)).slice(0, 5);
  if (notes.length)
    out.push({
      kind: 'Notizen',
      title: `Letzte ${notes.length} Notiz(en)`,
      detail: notes.map((n) => `- ${n.date}: ${short(lightToPlain(n.text).trim().replace(/\s+/g, ' '), 220)}`).join('\n'),
      at: notes[0] ? `${notes[0].date}T00:00:00.000Z` : null,
    });
  if (may(actor, 'receipts.read')) {
    const r = await q.query(
      `SELECT type, number, subject, receipt_date, due_date, status, payment_status FROM receipt
        WHERE contact_id = $1 AND deleted_at IS NULL ORDER BY receipt_date DESC NULLS LAST, created_at DESC LIMIT 8`,
      [c.id],
    );
    if (r.rows.length)
      out.push({
        kind: 'Belege',
        title: `Letzte ${r.rows.length} Beleg(e)`,
        detail: r.rows
          .map((b) => `- ${line(RECEIPT_TYPE[b.type] ?? b.type, b.number, b.receipt_date && new Date(b.receipt_date).toISOString().slice(0, 10), RECEIPT_STATUS_TEXT[b.status as keyof typeof RECEIPT_STATUS_TEXT], PAYMENT[b.payment_status], b.due_date && b.payment_status !== 'paid' && `fällig ${new Date(b.due_date).toISOString().slice(0, 10)}`)}${b.subject ? `: ${short(b.subject, 100)}` : ''}`)
          .join('\n'),
        at: iso(r.rows[0]!.receipt_date),
      });
  }
  const ts = await visibleTickets(q, actor, 't.contact_id = $1', [c.id], 6);
  if (ts.length)
    out.push({
      kind: 'Tickets',
      title: `Letzte ${ts.length} Ticket(s)`,
      detail: ts.map((t) => `- ${line(t.number, TICKET_STATUS_TEXT[t.status as keyof typeof TICKET_STATUS_TEXT], `Priorität ${PRIORITY_TEXT[t.priority as keyof typeof PRIORITY_TEXT]}`)}: ${short(t.subject, 120)}`).join('\n'),
      at: iso(ts[0]!.updated_at),
    });
  return { sources: out, similar: [] };
}

/** Neueste interne Notizen als Zeilen (die Auswertung bleibt intern, Leserecht am Datensatz ist geprüft) */
const notesLines = (notes: Note[] | undefined, max = 5): string => {
  const xs = [...(notes ?? [])].sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`)).slice(0, max);
  return xs.length ? `Interne Notizen:\n${xs.map((n) => `- ${n.date}: ${short(lightToPlain(n.text).trim().replace(/\s+/g, ' '), 600)}`).join('\n')}` : '';
};

async function ticketSources(q: Queryable, t: Ticket, actor: Actor): Promise<AiSourceSet> {
  const lk = await labels(q, [t.statusId]);
  const customer = await contactName(q, t.contactId);
  const out: AiSource[] = [
    {
      kind: 'Ticket',
      title: `${t.number ? `${t.number} ` : ''}${t.subject}`,
      detail: [line(`Status ${(t.statusId && lk.get(t.statusId)) || TICKET_STATUS_TEXT[t.status]}`, `Priorität ${PRIORITY_TEXT[t.priority]}`, customer && `Kunde ${customer}`, t.timeSpentMinutes ? `${t.timeSpentMinutes} min erfasst` : ''), lightToPlain(t.description).trim()].filter(Boolean).join('\n'),
      at: t.createdAt,
    },
  ];
  // höchstens drei jüngste interne Notizen, je eine Quelle: steht irgendwo ein Passwort, entfällt nur diese Notiz
  for (const n of (t.notes ?? []).slice(0, 3).reverse()) out.push({ kind: 'Interne Notiz', title: `Interne Notiz vom ${n.date}`, detail: lightToPlain(n.text).trim(), at: n.createdAt ?? null });
  // höchstens drei jüngste Kommentare (Leserecht am Ticket ist bereits geprüft)
  const cm = await q.query(
    `SELECT c.text, c.visibility, c.created_at, coalesce(u.display_name, c.external_email::text, 'Unbekannt') AS author
       FROM record_comment c LEFT JOIN app_user u ON u.id = c.author_user_id
      WHERE c.entity = 'ticket' AND c.entity_id = $1 AND c.deleted_at IS NULL ORDER BY c.created_at DESC LIMIT 3`,
    [t.id],
  );
  for (const c of cm.rows.reverse()) out.push({ kind: c.visibility === 'public' ? 'Kommentar (öffentlich)' : 'Kommentar (intern)', title: `Kommentar von ${c.author}`, detail: lightToPlain(c.text), at: iso(c.created_at) });
  // ähnliche berechtigte Tickets (Textähnlichkeit, keine bestätigte gleiche Ursache)
  const text = `${t.subject} ${lightToPlain(t.description)}`;
  const cand = await visibleTickets(q, actor, 't.id <> $1', [t.id], 200);
  const similar = cand
    .map((x) => ({ id: x.id as string, title: `${x.number ? `${x.number} ` : ''}${x.subject}`, similarity: Math.round(textSimilarity(text, `${x.subject} ${lightToPlain(x.description)}`) * 1000) / 1000 }))
    .filter((x) => x.similarity >= AI_SIMILAR_MIN)
    .sort((a, b) => b.similarity - a.similarity || a.id.localeCompare(b.id))
    .slice(0, 5);
  return { sources: out, similar };
}

async function serverSources(q: Queryable, s: Server, actor: Actor): Promise<AiSourceSet> {
  const customer = await contactName(q, s.contactId);
  const out: AiSource[] = [
    {
      kind: 'Server',
      title: s.name,
      detail: [
        line(s.hostname, s.os, `Status ${HEALTH_TEXT[s.status]}`, customer && `Kunde ${customer}`),
        line(s.ramUsagePercent != null && `RAM ${s.ramUsagePercent} %`, s.diskUsagePercent != null && `Festplatte ${s.diskUsagePercent} %`),
        (() => {
          const h = aiHealthOf({ ram: s.ramUsagePercent ?? null, disk: s.diskUsagePercent ?? null });
          return h ? `Bewertung der Messwerte: ${h === 'ok' ? 'unauffällig (alle unter 70 %)' : h === 'warning' ? 'Warnung (ab 70 %)' : 'kritisch (ab 90 %)'}` : '';
        })(),
        notesLines(s.notes),
      ]
        .filter(Boolean)
        .join('\n'),
      at: s.updatedAt,
    },
  ];
  if (may(actor, 'instances.read')) {
    const r = await q.query(`SELECT name, status, domain, application, app_version FROM instance WHERE server_id = $1 AND deleted_at IS NULL ORDER BY name LIMIT 20`, [s.id]);
    if (r.rows.length)
      out.push({
        kind: 'Instanzen',
        title: `${r.rows.length} Instanz(en) auf diesem Server`,
        detail: r.rows.map((i) => `- ${line(i.name, i.application, i.app_version, i.domain, HEALTH_TEXT[i.status as keyof typeof HEALTH_TEXT])}`).join('\n'),
        at: null,
      });
  }
  return { sources: out, similar: [] };
}
