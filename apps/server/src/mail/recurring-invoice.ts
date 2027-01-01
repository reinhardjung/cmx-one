/**
 * Wiederkehrender Versand „Jedes Mal neue Rechnung“ (Reiny 22.12.2026): Der Beleg ist die Vorlage. Je Termin entsteht
 * eine neue Rechnung (eigene Nummer, Rechnungsdatum = Termin, Fälligkeit mit derselben Frist wie die Vorlage,
 * Leistungszeitraum bis zum nächsten Termin), das PDF wird auf dem Server erzeugt (wie beim automatischen Versand
 * der Verträge) und mit dem Versandplan verschickt. Die Rechnung entsteht im Namen der Person, die den Plan bestätigt
 * hat, mit deren Rechten.
 */
import { addDays, repeatsReceiptNumber, todayIn, withoutSource, type Receipt, type ReceiptInput, type Role } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { serverReceiptPdf, type AgreementSendOpts } from '../agreement-send';
import { audit } from '../audit';
import type { KeyRing } from '../auth/keys';
import { permissionsFor } from '../auth/session';
import type { Tx } from '../db/pool';
import { loadRecords, saveRecordTx } from '../engine/repo';
import type { Actor } from '../engine/types';
import { receipts } from '../entities';

const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export interface RecurringInvoice {
  receipt: Receipt;
  pdf: { bytes: Uint8Array; fileName: string };
}

/** Neue Rechnung aus der Vorlage; Text = Grund, warum nichts entstanden ist (Plan wird angehalten). */
export async function createRecurringInvoice(
  tx: Tx,
  rule: { user_id: string; receipt_id: string; timezone: string },
  due: Date,
  next: Date | null,
  opts: { storageDir: string; keys: KeyRing; config?: AgreementSendOpts['config'] },
): Promise<RecurringInvoice | string> {
  const u = (await tx.query('SELECT id::text, display_name, email, role, active FROM app_user WHERE id = $1', [rule.user_id])).rows[0];
  if (!u?.active) return 'Benutzer nicht mehr aktiv';
  const actor: Actor = { user: { id: u.id, displayName: u.display_name, email: u.email, role: u.role as Role, permissions: await permissionsFor(tx, u.id, u.role as Role) }, ip: null, keys: opts.keys } as Actor;
  if (!actor.user.permissions.includes('receipts.write')) return 'Keine Berechtigung, Belege anzulegen';
  const [t] = await loadRecords<Receipt>(tx, receipts as never, [rule.receipt_id], actor);
  if (!t) return 'Vorlage nicht gefunden';
  if (t.area !== 'sales' || t.type !== 'invoice') return 'Vorlage ist keine Rechnung';
  const date = todayIn(rule.timezone, due);
  const nextDate = next ? todayIn(rule.timezone, next) : null;
  const to = nextDate && nextDate > date ? addDays(nextDate, -1) : date;
  const term = t.dueDate ? Math.max(0, days(t.receiptDate, t.dueDate)) : null;
  /* eslint-disable @typescript-eslint/no-unused-vars */
  const { id, version, createdAt, updatedAt, createdBy, updatedBy, deletedAt, archived, assignedPayments, recurringTemplate, shopDelivery, templateReceiptId, intake, sentFileIds, filedIn, ...base } = t;
  /* eslint-enable @typescript-eslint/no-unused-vars */
  const data: ReceiptInput = {
    ...base,
    number: '',
    subject: repeatsReceiptNumber(t) ? '' : t.subject, // Betreff = Nummer der Vorlage: die neue Nummer übernehmen
    origin: 'created',
    originalFileId: null,
    filingYear: null,
    positions: t.positions.map((p) => ({ ...withoutSource(p), id: randomUUID() })),
    receiptDate: date,
    dueDate: term === null ? null : addDays(date, term),
    validUntil: null,
    servicePeriod: '',
    serviceFrom: date,
    serviceTo: to,
    paidOn: null,
    paymentStatus: 'open',
    status: 'sent',
    partialPayments: [],
    fileIds: [],
    notes: [],
  };
  const created = (await saveRecordTx(tx, receipts as never, { data } as never, actor)) as Receipt;
  await tx.query('UPDATE receipt SET template_receipt_id = $2 WHERE id = $1', [created.id, t.id]);
  const saved: Receipt = { ...created, templateReceiptId: t.id };
  const pdf = await serverReceiptPdf(tx, saved, actor, { storageDir: opts.storageDir, keys: opts.keys, config: opts.config });
  if ('error' in pdf) return pdf.error;
  await audit(tx, actor, 'receipt', saved.id, 'create', `Wiederkehrende Rechnung aus ${t.number || t.subject} (${date})`);
  return { receipt: saved, pdf };
}
