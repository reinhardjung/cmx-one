/**
 * Verträge und Abos (20.12.2026): Rechnungslauf und Erinnerung an die Kündigungsfrist.
 *
 * - Rechnungslauf (stündlich, Worker im Serverprozess): fällige Perioden aller aktiven Verträge mit „Automatisch
 *   verrechnen“ werden am 20. des Vormonats als Rechnung angelegt, fällig am Periodenbeginn (je Periode genau eine Rechnung mit allen Artikeln,
 *   agreement_invoice), das Datum der nächsten Rechnung rückt vor. Mit „Automatisch versenden“ geht die Rechnung gleich
 *   per E-Mail raus (agreement-send.ts); sonst bleibt sie Entwurf und die zuständige Person bekommt eine Mitteilung.
 * - „Jetzt verrechnen“ im Vertrag: die nächste Periode sofort, auch wenn sie noch nicht fällig ist.
 * - Kündigungsfrist: 30 Tage vor dem letzten Kündigungstag eine Mitteilung an die zuständige Person (je Frist einmal).
 */
import {
  regionTimeZone,
  addDays,
  ApiError,
  duePeriods,
  moduleDefaultCurrency,
  nextNoticeDeadline,
  nextPeriodStart,
  agreementDueDate,
  agreementReceiptPositions,
  periodOf,
  pickBillingAddress,
  recipientBlock,
  type Agreement,
  type AgreementInvoice,
  type Contact,
  type IsoDate,
  type Receipt,
  type ReceiptInput,
  type Role,
} from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { audit } from './audit';
import { permissionsFor } from './auth/session';
import { withTx, type Db, type Queryable, type Tx } from './db/pool';
import { getRecord, loadRecords, saveRecordTx } from './engine/repo';
import type { Actor, EntityDef } from './engine/types';
import { agreements, contacts, receipts } from './entities';
import { agreementSendTarget, queueAgreementInvoice, type AgreementSendOpts } from './agreement-send';
import { loadSettings } from './routes/system';
import { shopAccount } from './mail/senders';

export const AG = agreements as unknown as EntityDef<never, never>;

export const zurichToday = async (q: Queryable): Promise<IsoDate> => (await q.query(`SELECT (now() AT TIME ZONE '${regionTimeZone()}')::date::text AS d`)).rows[0].d as string;

/** Im Namen der zuständigen Person (sonst Ersteller, sonst erste Administration) – mit deren Rechten. */
export async function agreementActor(q: Queryable, a: Pick<Agreement, 'responsibleUserId' | 'createdBy'>): Promise<Actor | null> {
  for (const id of [a.responsibleUserId, a.createdBy]) {
    if (!id) continue;
    const u = (await q.query('SELECT id::text, display_name, email, role, active FROM app_user WHERE id = $1', [id])).rows[0];
    if (u?.active) return { user: { id: u.id, displayName: u.display_name, email: u.email, role: u.role as Role, permissions: await permissionsFor(q, u.id, u.role as Role) }, ip: null };
  }
  const u = (await q.query(`SELECT id::text, display_name, email, role FROM app_user WHERE role = 'admin' AND active ORDER BY created_at LIMIT 1`)).rows[0];
  return u ? { user: { id: u.id, displayName: u.display_name, email: u.email, role: 'admin', permissions: await permissionsFor(q, u.id, 'admin') }, ip: null } : null;
}

/** Empfängerblock und Rechnungsadresse des Kunden (für das PDF beim automatischen Versand) */
export async function recipient(tx: Tx, contactId: string, actor: Actor): Promise<{ addressId: string | null; postal: string }> {
  const [c] = await loadRecords<Contact>(tx, contacts as never, [contactId], actor);
  if (!c) return { addressId: null, postal: '' };
  const org = c.organizationId ? (await loadRecords<Contact>(tx, contacts as never, [c.organizationId], actor))[0] : undefined;
  const labels = new Map((await tx.query('SELECT id::text, label FROM lookup_value')).rows.map((x) => [x.id as string, x.label as string]));
  const addr = pickBillingAddress(c.addresses);
  return { addressId: addr?.id ?? null, postal: recipientBlock(c, org ? [c, org] : [c], (x) => (x ? (labels.get(x) ?? '') : ''), addr).join('\n') };
}

type InvoiceParts = Pick<ReceiptInput, 'subject' | 'positions' | 'receiptDate' | 'dueDate' | 'serviceFrom' | 'serviceTo' | 'status'> & { contactId: string; responsibleUserId: string; currency?: string };

/** Rechnung an einen Kunden: Empfänger, Währung und Bankverbindung wie beim Erfassen von Hand */
export async function createInvoice(tx: Tx, x: InvoiceParts, actor: Actor): Promise<Receipt> {
  const rcpt = await recipient(tx, x.contactId, actor);
  const currency = x.currency ?? moduleDefaultCurrency(await loadSettings(tx), 'receipts');
  const bank = (await tx.query('SELECT id::text FROM bank_account WHERE is_default AND active AND deleted_at IS NULL AND currency = $1 LIMIT 1', [currency])).rows[0]?.id ?? null;
  const input: ReceiptInput = {
    area: 'sales',
    type: 'invoice',
    origin: 'created',
    originalFileId: null,
    vatIncluded: false,
    manualAmount: null,
    number: '',
    introText: '',
    projectId: null,
    billingAddressId: rcpt.addressId,
    postalAddress: rcpt.postal,
    validUntil: null,
    servicePeriod: '',
    bankAccountId: bank,
    qrStandard: 'auto',
    paidOn: null,
    paymentStatus: 'not_recorded',
    paymentMethod: '',
    paymentReason: '',
    paymentTerms: '',
    partialPayments: [],
    fileIds: [],
    notes: [],
    ...x,
    currency,
  };
  return saveRecordTx(tx, receipts, { data: input }, actor);
}

/** Eine Rechnung (Entwurf, beim automatischen Versand „versendet“) für eine Periode anlegen und die Periode als verrechnet vermerken. */
async function invoicePeriod(tx: Tx, a: Agreement, period: { from: IsoDate; to: IsoDate }, actor: Actor, today: IsoDate, status: 'draft' | 'sent' = 'draft'): Promise<Receipt> {
  const vat = new Map((await tx.query('SELECT id::text, vat_percent FROM article WHERE id = ANY($1::uuid[]) AND vat_percent IS NOT NULL', [a.positions.map((p) => p.articleId).filter(Boolean)])).rows.map((x) => [x.id as string, Number(x.vat_percent)]));
  const saved = await createInvoice(
    tx,
    {
      subject: `${a.title} ${a.number}`.slice(0, 255),
      contactId: a.contactId!,
      positions: agreementReceiptPositions(a, period, (id) => vat.get(id) ?? null, randomUUID),
      receiptDate: today,
      dueDate: agreementDueDate(period.from, today, a.paymentDays),
      serviceFrom: period.from,
      serviceTo: period.to,
      status,
      responsibleUserId: a.responsibleUserId ?? actor.user.id,
    },
    actor,
  );
  await tx.query('INSERT INTO agreement_invoice (agreement_id, period_from, period_to, receipt_id) VALUES ($1, $2, $3, $4)', [a.id, period.from, period.to, saved.id]);
  await audit(tx, actor, 'agreement', a.id, 'update', `Rechnung ${saved.number} für ${period.from}–${period.to}`);
  return saved;
}

async function setNext(tx: Tx, id: string, next: IsoDate | null, actor: Actor | null): Promise<void> {
  await tx.query('UPDATE agreement SET next_invoice_date = $2, version = version + 1, updated_at = now(), updated_by = coalesce($3, updated_by) WHERE id = $1', [id, next, actor?.user.id ?? null]);
}

const locked = async (tx: Tx, id: string) => (await tx.query('SELECT 1 FROM agreement WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id])).rowCount;

/** „Jetzt verrechnen“: nächste Periode sofort als Entwurf (Rechte des Aufrufers). */
export async function invoiceAgreementNow(db: Db, id: string, actor: Actor): Promise<Receipt> {
  return withTx(db, async (tx) => {
    if (!(await locked(tx, id))) throw new ApiError('not_found', 'Vertrag nicht gefunden.');
    const a = await getRecord<Agreement>(tx, AG as never, id, actor);
    if (a.archived) throw new ApiError('validation', 'Archivierte Verträge werden nicht verrechnet.');
    if (!a.contactId) throw new ApiError('validation', 'Dem Vertrag fehlt der Kunde.');
    if (!a.nextInvoiceDate || (a.endDate && a.nextInvoiceDate > a.endDate)) throw new ApiError('validation', 'Der Vertrag ist bis zum Ende verrechnet.');
    const today = await zurichToday(tx);
    const period = periodOf(a, a.nextInvoiceDate);
    const saved = await invoicePeriod(tx, a, period, actor, today);
    const n = nextPeriodStart(a.interval, a.nextInvoiceDate);
    await setNext(tx, id, a.endDate && n > a.endDate ? null : n, actor);
    return saved;
  });
}

const notify = (tx: Tx, userId: string, title: string, body: string, href: string) =>
  tx.query('INSERT INTO notification (id, user_id, title, body, href) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), userId, title.slice(0, 300), body.slice(0, 500), href]);

/** Ein Durchlauf: fällige Rechnungen und Fristen. Gibt die Anzahl erstellter Rechnungen zurück. */
export async function runAgreementTick(db: Db, todayOverride?: IsoDate, send?: AgreementSendOpts): Promise<{ invoices: number; sent: number; reminders: number }> {
  const today = todayOverride ?? (await zurichToday(db));
  // Vorauswahl grob (Rechnungstag liegt höchstens 43 Tage vor Periodenbeginn), genau entscheidet duePeriods
  const ids = (
    await db.query(
      `SELECT id::text FROM agreement WHERE deleted_at IS NULL AND NOT archived AND auto_invoice AND contact_id IS NOT NULL
          AND next_invoice_date IS NOT NULL AND next_invoice_date <= $1::date + 45 AND (end_date IS NULL OR next_invoice_date <= end_date)
        ORDER BY next_invoice_date LIMIT 200`,
      [today],
    )
  ).rows.map((r) => r.id as string);
  let invoices = 0;
  let sent = 0;
  for (const id of ids) {
    invoices += await withTx(db, async (tx) => {
      if (!(await locked(tx, id))) return 0;
      const admin = (await tx.query(`SELECT id::text FROM app_user WHERE role = 'admin' AND active ORDER BY created_at LIMIT 1`)).rows[0]?.id as string | undefined;
      if (!admin) return 0;
      const sys: Actor = { user: { id: admin, displayName: 'CMX One', email: '', role: 'admin', permissions: await permissionsFor(tx, admin, 'admin') }, ip: null };
      const a = await getRecord<Agreement>(tx, AG as never, id, sys);
      const actor = await agreementActor(tx, a);
      if (!actor) return 0;
      const done = new Set((await tx.query('SELECT period_from::text AS f FROM agreement_invoice WHERE agreement_id = $1', [id])).rows.map((r) => r.f as string));
      const created: Receipt[] = [];
      const drafts: Receipt[] = [];
      let problem = '';
      // Automatisch versenden: ohne E-Mail beim Kunden oder ohne Versandeinstellungen → Entwurf mit Hinweis
      // Verträge aus dem Online-Shop (Regel 191) gehen wie die erste Rechnung vom Absender-Konto des Shops raus
      const fromShop = !!(await tx.query('SELECT 1 FROM shop_order_item WHERE agreement_id = $1 LIMIT 1', [id])).rowCount;
      const target = a.autoSend ? (send ? await agreementSendTarget(tx, a.contactId!, actor, fromShop ? await shopAccount(tx, actor.user.id) : null) : 'Versand im Rechnungslauf nicht verfügbar') : null;
      if (typeof target === 'string') problem = target;
      let next: IsoDate | null = a.nextInvoiceDate;
      for (const p of duePeriods(a, today)) {
        if (!done.has(p.from)) {
          const ok = !!target && typeof target !== 'string' && !problem;
          const r = await invoicePeriod(tx, a, p, actor, today, ok ? 'sent' : 'draft');
          created.push(r);
          const err = ok ? await queueAgreementInvoice(tx, r, actor, send!, target as Exclude<typeof target, string | null>, `agreement:${a.id}:${p.from}`) : 'draft';
          if (err === null) sent++;
          else {
            drafts.push(r);
            if (err !== 'draft') problem = err;
          }
        }
        next = p.next;
      }
      await setNext(tx, id, next, null);
      if (drafts.length) {
        const total = drafts.length === 1 ? `Rechnung ${drafts[0]!.number}` : `${drafts.length} Rechnungen`;
        const why = a.autoSend && problem ? ` Nicht automatisch versendet: ${problem}.` : '';
        await notify(tx, actor.user.id, `Vertrag ${a.number}: ${total} erstellt`, `${a.title} – als Entwurf in den Belegen, bitte prüfen und versenden.${why}`, drafts.length === 1 ? `#/receipts/${drafts[0]!.id}?module=business` : `#/agreements/${id}?module=business`);
      }
      return created.length;
    });
  }

  // Erinnerung an die Kündigungsfrist (jährliche Verträge mit Frist), 30 Tage vorher, je Frist einmal
  const reminders = await withTx(db, async (tx) => {
    const rows = (
      await tx.query(
        `SELECT id::text, number, title, interval, start_date::text AS start, notice_months, notice_reminded_for::text AS reminded, responsible_user_id::text AS resp, created_by::text AS creator
           FROM agreement WHERE deleted_at IS NULL AND NOT archived AND cancelled_on IS NULL AND end_date IS NULL AND notice_months > 0 FOR UPDATE SKIP LOCKED`,
      )
    ).rows;
    let n = 0;
    for (const r of rows) {
      const { deadline, end } = nextNoticeDeadline({ interval: r.interval, startDate: r.start, noticeMonths: Number(r.notice_months) }, today);
      if (r.reminded === deadline || addDays(deadline, -30) > today) continue;
      const to = (r.resp as string | null) ?? (r.creator as string | null);
      if (to) {
        const d = (x: string) => x.split('-').reverse().join('.');
        await notify(tx, to, `Kündigungsfrist ${r.number} am ${d(deadline)}`, `${r.title}: Kündigung bis ${d(deadline)} wirkt auf ${d(end)}, sonst verlängert sich der Vertrag.`, `#/agreements/${r.id}?module=business`);
        n++;
      }
      await tx.query('UPDATE agreement SET notice_reminded_for = $2 WHERE id = $1', [r.id, deadline]);
    }
    return n;
  });
  return { invoices, sent, reminders };
}

/** Rechnungen eines Vertrags (neueste zuerst) */
export async function agreementInvoices(q: Queryable, id: string): Promise<AgreementInvoice[]> {
  const rows = (
    await q.query(
      `SELECT x.receipt_id::text AS id, r.number, x.period_from::text AS f, x.period_to::text AS t, r.status
         FROM agreement_invoice x JOIN receipt r ON r.id = x.receipt_id WHERE x.agreement_id = $1 ORDER BY x.period_from DESC LIMIT 100`,
      [id],
    )
  ).rows;
  return rows.map((r) => ({ receiptId: r.id, number: r.number, from: r.f, to: r.t, status: r.status }));
}

/** Hintergrund-Worker: stündlich (Rechnungen entstehen am Fälligkeitstag, nicht genau um Mitternacht). */
export function startAgreementWorker(db: Db, send: AgreementSendOpts, log: (m: string) => void, everyMs = 3_600_000): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await runAgreementTick(db, undefined, send);
      if (r.invoices || r.reminders) log(`[verträge] ${r.invoices} Rechnung(en), davon ${r.sent} versendet, ${r.reminders} Erinnerung(en)`);
    } catch (e) {
      log(`[verträge] Fehler im Rechnungslauf: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => clearInterval(t);
}

