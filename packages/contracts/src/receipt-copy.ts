/**
 * Beleg als anderen Typ duplizieren (Reiny 29.12.2026, Regel 165): aus der Offerte eine Rechnung, einen Lieferschein usw.
 * Die Regeln gelten für Backend und Vorschau-Adapter.
 */
import { ApiError, type Id, type IsoDate } from './common';
import { addDays } from './dashboards';
import type { Contact, Receipt, ReceiptInput, ReceiptPosition, ReceiptRef, ReceiptType } from './domain';
import { RECEIPT_TYPE_TEXT } from './labels';
import { recipientForNewKind } from './pdf/receipt-build';

/** Typen, als die sich ein Beleg duplizieren lässt, in der Reihenfolge des Menüs */
export const RECEIPT_COPY_TYPES = ['quote', 'order_confirmation', 'delivery_note', 'invoice'] as const satisfies readonly ReceiptType[];
export type ReceiptCopyType = (typeof RECEIPT_COPY_TYPES)[number];

/** Einträge unter «Duplizieren»; der eigene Typ des Belegs fehlt. */
export function receiptCopyChoices(type: ReceiptType): { label: string; types: ReceiptCopyType[] }[] {
  const single = RECEIPT_COPY_TYPES.filter((t) => t !== type).map((t) => ({ label: `Als ${RECEIPT_TYPE_TEXT[t]} duplizieren`, types: [t] as ReceiptCopyType[] }));
  return type === 'invoice' || type === 'delivery_note' ? single : [...single, { label: 'Als Rechnung und Lieferschein duplizieren', types: ['invoice', 'delivery_note'] }];
}

/** Gewünschte Typen prüfen (Eingabe der Schnittstelle) */
export function checkCopyTypes(type: ReceiptType, wanted: unknown): ReceiptCopyType[] {
  const ok = Array.isArray(wanted) && wanted.length > 0 && new Set(wanted).size === wanted.length && wanted.every((t) => t !== type && (RECEIPT_COPY_TYPES as readonly unknown[]).includes(t));
  if (!ok) throw new ApiError('validation', 'Als diesen Typ lässt sich der Beleg nicht duplizieren.');
  return wanted as ReceiptCopyType[];
}

/** Beleg einer Kette mit seinem Ursprung; gelöschte halten die Kette zusammen, erscheinen aber nicht */
export type ReceiptChainItem = ReceiptRef & { sourceId: Id | null; deleted: boolean };

/** Verweise eines Belegs auf alle zugehörigen: Ursprung, daraus erstellte und die übrigen der Kette. */
export function receiptLinks(id: Id, items: ReceiptChainItem[]): Pick<Receipt, 'createdFrom' | 'copies' | 'related'> {
  const byId = new Map(items.map((x) => [x.id, x]));
  let root = byId.get(id);
  for (let up = root; up; up = up.sourceId ? byId.get(up.sourceId) : undefined) root = up;
  const chain: ReceiptChainItem[] = root ? [root] : [];
  for (const x of chain) chain.push(...items.filter((c) => c.sourceId === x.id));
  const own = byId.get(id);
  const refs = (list: ReceiptChainItem[]): ReceiptRef[] | undefined => (list.length ? list.map((x) => ({ id: x.id, type: x.type, number: x.number })) : undefined);
  const live = chain.filter((x) => !x.deleted && x.id !== id);
  return {
    createdFrom: refs(live.filter((x) => x.id === own?.sourceId))?.[0],
    copies: refs(live.filter((x) => x.sourceId === id)),
    related: refs(live.filter((x) => x.id !== own?.sourceId && x.sourceId !== id)),
  };
}

const daysBetween = (a: IsoDate, b: IsoDate) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
/** Auf diesen Typen sind Leistungen noch offen (Regel 109) */
const BEFORE_BILLING: ReceiptType[] = ['quote', 'order_confirmation', 'delivery_note'];

/**
 * Gewöhnliches Duplikat `copy` von `src` zum neuen Typ machen: Entwurf von heute mit gleicher Zahlungsfrist, Anschrift
 * passend zum Typ (Regel 141). Zahlungen bleiben beim Original. Noch nicht verrechnete Leistungen wandern mit, damit die
 * Rechnung sie verrechnet und sie nicht als offen stehen bleiben.
 */
export function asReceiptType(copy: ReceiptInput, src: Receipt, type: ReceiptCopyType, today: IsoDate, to: { contact: Contact | null; contacts: Contact[]; lookupLabel: (id: string | null) => string }): ReceiptInput {
  const recipient = to.contact ? recipientForNewKind(src, { area: src.area, type }, to.contact, to.contacts, to.lookupLabel)?.recipient : null;
  return {
    ...copy,
    type,
    status: 'draft',
    receiptDate: today,
    dueDate: src.dueDate ? addDays(today, Math.max(0, daysBetween(src.receiptDate, src.dueDate))) : null,
    validUntil: null,
    paymentStatus: 'not_recorded',
    paidOn: null,
    partialPayments: [],
    ...recipient,
    positions: BEFORE_BILLING.includes(src.type)
      ? copy.positions.map((p, i) => ({ ...p, timeEntryId: src.positions[i]?.timeEntryId ?? null, workItemId: src.positions[i]?.workItemId ?? null, fixedProjectId: src.positions[i]?.fixedProjectId ?? null }))
      : copy.positions,
  };
}

/**
 * Speichern und dabei Leistungen, die sich nicht (mehr) verrechnen lassen, von ihrer Quelle lösen: die Position bleibt,
 * verrechnet die Leistung aber nicht nochmals. `save` darf bei einem Fehler nichts hinterlassen.
 */
export async function saveWithOpenServices<T>(data: ReceiptInput, save: (data: ReceiptInput) => Promise<T>): Promise<T> {
  const key = (p: ReceiptPosition | undefined) => p?.timeEntryId ?? p?.workItemId ?? p?.fixedProjectId ?? null;
  for (let next = data; ; ) {
    try {
      return await save(structuredClone(next));
    } catch (e) {
      const at = e instanceof ApiError ? e.fieldErrors.map((x) => /^positions\.(\d+)\.service$/.exec(x.field)?.[1]) : [];
      const taken = new Set(at.map((i) => (i === undefined ? null : key(next.positions[Number(i)]))));
      if (!taken.size || taken.has(null)) throw e;
      next = { ...next, positions: next.positions.map((p) => (taken.has(key(p)) ? { ...p, timeEntryId: null, workItemId: null, fixedProjectId: null } : p)) };
    }
  }
}
