/**
 * Leistungen abrechnen (22.12.2026): offene Leistungen eines Tickets, einer Aufgabe, eines Projekts oder eines Kunden
 * auflisten und als Rechnungsentwurf übernehmen. Verbucht werden sie beim Speichern des Belegs (service-claims.ts).
 */
import { regionTimeZone, ApiError, can, DEFAULT_VAT_PERCENT, moduleDefaultCurrency, NO_SERVICE_PERIOD, openServices, servicePickIssues, servicePositions, wholeMonths, type Id, type IsoDate, type OpenServices, type OpenServicesQuery, type Receipt, type ReceiptInput, type ReceiptPosition, type ServicePick, type ServiceProject, type TimeEntry, type WorkItem } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { recipient } from '../agreements';
import { actorOf, type AppDeps } from '../app';
import { withTx, type Queryable, type Tx } from '../db/pool';
import { accessSql, getRecord, loadRecords, requirePerm, saveRecordTx } from '../engine/repo';
import type { Actor, EntityDef } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { contactIdsSql, fixedBilledSql, projects, receipts, SERVICE_CONTACTS, SERVICE_COVERED, SERVICE_PROJECT, tasks, tickets, timeEntries, workItems } from '../entities';
import type { Router } from '../http/http';
import { loadSettings } from './system';

type AnyDef = EntityDef<never, never>;
const TARGETS = { taskId: tasks, ticketId: tickets, projectId: projects } as const;

/** Bezug mit genau einer gesetzten ID */
type Target = Record<keyof typeof TARGETS, Id | null>;
type Query = Target | Extract<OpenServicesQuery, { contactId: Id }>;

function uuid(v: unknown): Id | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw new ApiError('not_found', 'Datensatz nicht gefunden.');
  return v.toLowerCase();
}
function targetOf(v: unknown): Target {
  const t = isRecord(v) ? { taskId: uuid(v.taskId), ticketId: uuid(v.ticketId), projectId: uuid(v.projectId) } : null;
  if (!t || Object.values(t).filter(Boolean).length !== 1) throw new ApiError('validation', 'Genau eine Aufgabe, ein Ticket oder ein Projekt wählen.');
  return t;
}

/** Rechnungsentwurf mit Empfänger, Standardbank und Währung aus den Einstellungen */
export async function draftInvoice(tx: Tx, actor: Actor, o: { subject: string; projectId: Id | null; contactId: Id | null; positions: ReceiptPosition[]; dates: IsoDate[] }): Promise<Receipt> {
  const currency = moduleDefaultCurrency(await loadSettings(tx), 'receipts');
  const bank = (await tx.query('SELECT id::text FROM bank_account WHERE is_default AND active AND deleted_at IS NULL AND currency = $1 LIMIT 1', [currency])).rows[0]?.id ?? null;
  const today = (await tx.query(`SELECT (now() AT TIME ZONE '${regionTimeZone()}')::date::text AS d`)).rows[0].d as string;
  const to = o.contactId ? await recipient(tx, o.contactId, actor) : null;
  const dates = [...o.dates].sort();
  const input: ReceiptInput = {
    area: 'sales',
    type: 'invoice',
    origin: 'created',
    originalFileId: null,
    vatIncluded: false,
    manualAmount: null,
    subject: o.subject.slice(0, 255),
    number: '',
    introText: '',
    projectId: o.projectId,
    contactId: o.contactId,
    billingAddressId: to?.addressId ?? null,
    postalAddress: to?.postal ?? '',
    positions: o.positions,
    receiptDate: today,
    dueDate: null,
    validUntil: null,
    ...(dates[0] ? wholeMonths(dates[0], dates.at(-1)) : NO_SERVICE_PERIOD),
    currency,
    bankAccountId: bank,
    qrStandard: 'auto',
    paidOn: null,
    paymentStatus: 'not_recorded',
    paymentMethod: '',
    paymentReason: '',
    paymentTerms: '',
    status: 'draft',
    partialPayments: [],
    fileIds: [],
    notes: [],
    responsibleUserId: actor.user.id,
  };
  return saveRecordTx(tx, receipts, { data: input }, actor);
}

async function loadOpen(qx: Queryable, query: Query, actor: Actor): Promise<OpenServices> {
  const byContact = 'contactId' in query;
  const receiptId = byContact ? (query.receiptId ?? null) : null;
  const params: unknown[] = [];
  const p = (v: unknown) => `$${params.push(v)}`;
  let scope: string;
  if (byContact) scope = `(${p(query.contactId)} = ANY(${SERVICE_CONTACTS})${query.withoutContact ? ` OR ${SERVICE_CONTACTS} = '{}'` : ''})`;
  else if (query.projectId) scope = `${SERVICE_PROJECT} = ${p(query.projectId)}`;
  else scope = query.taskId ? `t.task_id = ${p(query.taskId)}` : `t.ticket_id = ${p(query.ticketId)}`;
  const open = `t.deleted_at IS NULL AND ${scope} AND (t.receipt_id IS NULL OR t.receipt_id = ${p(receiptId)}::uuid)`;

  const visible = async (def: AnyDef, cond: string, base: unknown[]) => {
    if (!can(actor.user, `${def.module}.read` as never)) return [];
    const ps = [...base];
    const acc = accessSql(def, actor, 'read', ps);
    return (await qx.query(`SELECT t.id::text FROM ${def.table} t WHERE ${cond}${acc ? ` AND ${acc}` : ''}`, ps)).rows.map((x) => x.id as string);
  };
  const time = await loadRecords<TimeEntry>(qx, timeEntries as never, await visible(timeEntries as never, `${open} AND t.running_since IS NULL AND (t.billable OR ${SERVICE_COVERED})`, params), actor);
  const items = await loadRecords<WorkItem>(qx, workItems as never, await visible(workItems as never, open, params), actor);

  // Festpreis: das gewählte Projekt oder alle des Kunden
  const fixedIds = byContact
    ? await visible(projects as never, `t.deleted_at IS NULL AND NOT t.archived AND t.billing_mode = 'fixed' AND $1 = ANY(${contactIdsSql('t.contact_id')})`, [query.contactId])
    : query.projectId
      ? [query.projectId]
      : [];
  const projectIds = [...new Set([...fixedIds, ...[...time, ...items].map((x) => x.effectiveProjectId).filter((x): x is Id => !!x)])];
  const projectRows: ServiceProject[] = (
    await qx.query(`SELECT p.id::text, p.name, p.billing_mode, p.fixed_price, ${fixedBilledSql('$2')} AS billed FROM project p WHERE p.id = ANY($1::uuid[])`, [projectIds, receiptId])
  ).rows.map((x) => ({ id: x.id, name: x.name, billingMode: x.billing_mode, fixedPrice: x.fixed_price === null ? null : Number(x.fixed_price), billed: Number(x.billed) }));
  const names = new Map((await qx.query('SELECT id::text, display_name FROM app_user')).rows.map((u) => [u.id as string, u.display_name as string]));
  const articleIds = items.map((x) => x.articleId).filter(Boolean);
  const vat = new Map((await qx.query('SELECT id::text, vat_percent FROM article WHERE id = ANY($1::uuid[]) AND vat_percent IS NOT NULL', [articleIds])).rows.map((x) => [x.id as string, Number(x.vat_percent)]));

  let contactId: Id | null;
  if (byContact) contactId = query.contactId;
  else {
    const row = query.projectId
      ? (await qx.query('SELECT contact_id::text AS c FROM project WHERE id = $1', [query.projectId])).rows[0]
      : query.taskId
        ? (await qx.query('SELECT p.contact_id::text AS c FROM task t LEFT JOIN project p ON p.id = t.project_id WHERE t.id = $1', [query.taskId])).rows[0]
        : (await qx.query('SELECT coalesce(t.contact_id, p.contact_id)::text AS c FROM ticket t LEFT JOIN project p ON p.id = t.project_id WHERE t.id = $1', [query.ticketId])).rows[0];
    const common = new Set([...time, ...items].map((x) => x.contactId).filter((x): x is Id => !!x));
    // Projekt ohne Kontakt: der eine Kunde seiner Tickets, sofern eindeutig
    contactId = (row?.c as string | null) ?? (query.projectId && common.size === 1 ? [...common][0]! : null);
  }
  return {
    services: openServices({ entries: time.filter((x) => !x.covered), items, projects: projectRows, fixedProjectIds: fixedIds, vatPercent: DEFAULT_VAT_PERCENT, articleVat: (id) => vat.get(id), userName: (id) => (id ? (names.get(id) ?? '') : '') }),
    coveredMinutes: time.filter((x) => x.covered).reduce((s, x) => s + x.minutes, 0),
    contactId,
  };
}

export function registerServiceRoutes(r: Router, { db }: AppDeps): void {
  const target = async (qx: Queryable, v: unknown, actor: Actor) => {
    const t = targetOf(v);
    const [f, def] = (Object.entries(TARGETS) as unknown as [keyof Target, AnyDef][]).find(([k]) => t[k])!;
    const rec = (await getRecord(qx, def, t[f]!, actor)) as unknown as { deletedAt: string | null; title?: string; name?: string; number?: string; subject?: string; projectId?: Id | null; id: Id };
    if (rec.deletedAt) throw new ApiError('not_found', 'Datensatz liegt im Papierkorb.');
    return { t, projectId: f === 'projectId' ? rec.id : (rec.projectId ?? null), title: f === 'ticketId' ? `${rec.number ?? ''} ${rec.subject ?? ''}`.trim() : (rec.title ?? rec.name ?? '') };
  };

  r.post('/api/v1/services/open', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'receipts.write');
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Bezug oder Kontakt fehlt.');
    const contactId = uuid(b.contactId);
    if (!contactId) return loadOpen(db, (await target(db, b, actor)).t, actor);
    const receiptId = uuid(b.receiptId);
    if (receiptId) await getRecord(db, receipts as never, receiptId, actor);
    return loadOpen(db, { contactId, receiptId, withoutContact: b.withoutContact === true }, actor);
  });

  r.post('/api/v1/services/invoice', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'receipts.write');
    const b = await req.body();
    if (!isRecord(b) || !Array.isArray(b.picks) || b.picks.length > 500 || !b.picks.every((x) => isRecord(x) && typeof x.key === 'string' && (x.amount === undefined || x.amount === null || typeof x.amount === 'number'))) throw new ApiError('validation', 'Erwartet { target, picks }.');
    const picks = b.picks as unknown as ServicePick[];
    return withTx(db, async (tx) => {
      const { t, projectId, title } = await target(tx, b.target, actor);
      const { services, contactId } = await loadOpen(tx, t, actor);
      const issues = servicePickIssues(services, picks);
      if (!contactId) issues.push('Es ist kein Kontakt hinterlegt. Bitte zuerst am Ticket oder Projekt den Kunden wählen.');
      if (issues.length) throw new ApiError('validation', issues.join(' '));
      const chosen = new Set(picks.map((x) => x.key));
      return draftInvoice(tx, actor, { subject: title, projectId, contactId, positions: servicePositions(services, picks, randomUUID), dates: services.filter((x) => chosen.has(x.key) && x.date).map((x) => x.date!) });
    });
  });
}
