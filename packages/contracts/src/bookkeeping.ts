/**
 * Unterlagen für die Buchhaltung (25.12.2026, Reiny, Regel 133): Welche Zahlung hat noch keinen Beleg, und der Download
 * pro Jahr mit allen PDFs und zwei Übersichten. CMX One führt keine Buchhaltung, es ordnet nur Zahlung → Beleg → PDF.
 */
import type { BudgetItem } from './budget';
import { effectiveBooking, type BudgetBankTransaction } from './budget-bank';
import type { Id } from './common';
import { allocationSummary, type BankAccount, type PaymentTransaction, type Receipt } from './domain';
import { PAYMENT_STATUS_TEXT, RECEIPT_STATUS_TEXT, RECEIPT_TYPE_TEXT } from './labels';
import { toCsv } from './portability/tables';
import type { ZipEntry } from './portability/zip';
import { cleanIban, filingYear, isUnconfirmedIntake, receiptFolderPath } from './receipt-intake';
import { receiptTotals } from './rules';

export interface PaymentProofContext {
  receipts: Map<Id, Receipt>;
  /** eigene Bankkonten: IBAN ohne Leerzeichen */
  ownIbans: Set<string>;
  /** Umbuchungen und Budgetposten ohne Beleg (Regel 115) */
  exempt: Set<Id>;
}
/** ok = vollständig belegt, none = braucht keinen Beleg, pdf = Beleg da, PDF fehlt */
export type PaymentProof = 'ok' | 'none' | 'missing' | 'partial' | 'pdf';
export const PAYMENT_PROOF_TEXT: Record<PaymentProof, string> = { ok: 'Beleg vorhanden', none: 'Kein Beleg nötig', missing: 'Beleg fehlt', partial: 'Beleg für einen Teil fehlt', pdf: 'PDF zum Beleg fehlt' };

/** Buchungen, die im Budget als Umbuchung oder bei einem Posten ohne Beleg zählen */
export function exemptPayments(transactions: BudgetBankTransaction[], items: BudgetItem[]): Set<Id> {
  const byId = new Map(transactions.map((t) => [t.id, t]));
  return new Set(
    transactions
      .filter((t) => {
        const b = effectiveBooking(t, byId, items);
        return b?.state === 'transfer' || (b?.state === 'assigned' && b.shares.every((s) => items.find((i) => i.id === s.budgetItemId)?.source === 'none'));
      })
      .map((t) => t.id),
  );
}

/** Eigene Belege erzeugt CMX One selbst, ein erhaltener braucht seine Datei */
const hasPdf = (r: Receipt) => (r.area !== 'purchase' && r.origin !== 'received') || !!r.originalFileId || r.fileIds.length > 0;

export function paymentProof(t: PaymentTransaction, c: PaymentProofContext): PaymentProof {
  if (t.reversalOfId) return 'none';
  const list = t.allocations.map((a) => c.receipts.get(a.receiptId)).filter((r): r is Receipt => !!r);
  if (!list.length) return c.exempt.has(t.id) || (!!t.counterpartyIban && c.ownIbans.has(cleanIban(t.counterpartyIban))) ? 'none' : 'missing';
  if (allocationSummary(t).remaining !== 0) return c.exempt.has(t.id) ? 'ok' : 'partial';
  return list.every(hasPdf) ? 'ok' : 'pdf';
}
export const lacksProof = (t: PaymentTransaction, c: PaymentProofContext) => ['missing', 'partial', 'pdf'].includes(paymentProof(t, c));

/* ------------------------------------------------------------------------------- Download pro Jahr */
/** Belege, die in ein Buchhaltungsjahr gehören, und jene, die in diesem Jahr bezahlt wurden */
export function yearReceipts(receipts: Receipt[], transactions: PaymentTransaction[], year: number): Receipt[] {
  const paid = new Set(transactions.filter((t) => Number(t.bookingDate.slice(0, 4)) === year).flatMap((t) => t.allocations.map((a) => a.receiptId)));
  return receipts.filter((r) => !r.deletedAt && !isUnconfirmedIntake(r) && r.status !== 'draft' && (filingYear(r) === year || paid.has(r.id)));
}
const fileSafe = (s: string) => s.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, '-').replace(/\s+/g, ' ').trim().replace(/^\.+|[. ]+$/g, '');
/** Pfad in der ZIP-Datei, gleich gegliedert wie die Ordner in den Dateien; `used` hält die Namen eindeutig */
export function yearFilePath(r: Receipt, fileName: string, used: Set<string>): string {
  const name = fileSafe(fileName) || 'Beleg.pdf';
  const base = receiptFolderPath(r).join('/');
  const no = fileSafe(r.number);
  let path = `${base}/${no && !name.includes(no) ? `${no} ` : ''}${name}`;
  const dot = path.lastIndexOf('.');
  const [stem, ext] = dot > base.length ? [path.slice(0, dot), path.slice(dot)] : [path, ''];
  for (let i = 2; used.has(path.toLowerCase()); i++) path = `${stem} (${i})${ext}`;
  used.add(path.toLowerCase());
  return path;
}

const dmy = (d: string | null | undefined) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '');
const money = (n: number) => n.toFixed(2);
/** Texte von aussen dürfen in Excel keine Formel werden */
export const csvText = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/\s+/g, ' ');

export interface YearOverviewInput {
  year: number;
  receipts: Receipt[];
  transactions: PaymentTransaction[];
  accounts: Pick<BankAccount, 'id' | 'label'>[];
  contactName: (id: Id) => string;
  /** Beleg → Pfade seiner Dateien in der ZIP-Datei */
  files: Map<Id, string[]>;
  /** Beleg → Hinweis zu seinen Dateien, z. B. «PDF beim Download erzeugt» */
  notes?: Map<Id, string>;
  proof: PaymentProofContext;
}
/** Zwei Listen für den Treuhänder: jede Zahlung mit ihrem Beleg und jeder Beleg mit seinem PDF */
export function yearOverviews(x: YearOverviewInput): { name: string; csv: string }[] {
  const byId = x.proof.receipts;
  const who = (r: Receipt) => (r.contactId ? x.contactName(r.contactId) : '') || r.intake?.supplier || '';
  const payments = x.transactions
    .filter((t) => !t.deletedAt && Number(t.bookingDate.slice(0, 4)) === x.year)
    .sort((a, b) => a.bookingDate.localeCompare(b.bookingDate) || a.id.localeCompare(b.id))
    .flatMap((t) => {
      const start = [dmy(t.bookingDate), x.accounts.find((a) => a.id === t.bankAccountId)?.label ?? '', csvText(t.counterparty), csvText(t.purpose || t.reference), money(t.amount), t.currency];
      const linked = t.allocations.flatMap((a) => (byId.get(a.receiptId) ? [{ a, r: byId.get(a.receiptId)! }] : []));
      const state = PAYMENT_PROOF_TEXT[paymentProof(t, x.proof)];
      if (!linked.length) return [[...start, '', '', '', '', state, '']];
      return linked.map(({ a, r }) => [...start, r.number, csvText(r.intake?.externalNumber ?? ''), csvText(who(r)), money(a.amount), state, (x.files.get(r.id) ?? []).join(', ')]);
    });
  const receipts = yearReceipts(x.receipts, x.transactions, x.year)
    .sort((a, b) => a.area.localeCompare(b.area) || a.receiptDate.localeCompare(b.receiptDate) || a.number.localeCompare(b.number))
    .map((r) => {
      const t = receiptTotals(r);
      return [
        String(filingYear(r)), receiptFolderPath(r)[1], RECEIPT_TYPE_TEXT[r.type], r.number, csvText(r.intake?.externalNumber ?? ''), dmy(r.receiptDate), csvText(who(r)), csvText(r.subject),
        money(t.net), money(t.vat), money(t.gross), r.currency, RECEIPT_STATUS_TEXT[r.status], PAYMENT_STATUS_TEXT[r.paymentStatus], dmy(r.paidOn), (x.files.get(r.id) ?? []).join(', '), x.notes?.get(r.id) ?? '',
      ];
    });
  return [
    { name: `Zahlungen ${x.year}.csv`, csv: toCsv(['Datum', 'Bankkonto', 'Gegenpartei', 'Verwendungszweck', 'Betrag', 'Währung', 'Beleg', 'Nummer des Lieferanten', 'Kontakt', 'Zugeordnet', 'Status', 'Datei'], payments) },
    { name: `Belege ${x.year}.csv`, csv: toCsv(['Jahr', 'Kunde oder Lieferant', 'Art', 'Beleg', 'Nummer des Lieferanten', 'Datum', 'Kontakt', 'Betreff', 'Netto', 'MWST', 'Total', 'Währung', 'Status', 'Zahlung', 'Bezahlt am', 'Datei', 'Hinweis'], receipts) },
  ];
}

export interface ReceiptFileSource {
  /** Name und Inhalt einer Datei; null, wenn sie gelöscht oder nicht lesbar ist */
  readFile: (id: Id) => Promise<{ name: string; data: Uint8Array } | null>;
  /** PDF eines eigenen Belegs, der nie per E-Mail versendet wurde; null, wenn keines möglich ist */
  render: (r: Receipt) => Promise<{ name: string; data: Uint8Array } | null>;
}
export interface YearArchiveSource extends Omit<YearOverviewInput, 'files' | 'notes'>, ReceiptFileSource {}
/** Alle Dateien der Belege für eine ZIP-Datei, dazu je Beleg die Pfade und ein Hinweis, wenn etwas fehlt */
export async function receiptFiles(list: Receipt[], x: ReceiptFileSource): Promise<{ entries: ZipEntry[]; files: Map<Id, string[]>; notes: Map<Id, string> }> {
  const files = new Map<Id, string[]>();
  const notes = new Map<Id, string>();
  const used = new Set<string>();
  const entries: ZipEntry[] = [];
  for (const r of list) {
    const paths: string[] = [];
    const add = (f: { name: string; data: Uint8Array }) => {
      const name = yearFilePath(r, f.name, used);
      paths.push(name);
      entries.push({ name, data: f.data });
    };
    let missing = 0;
    for (const id of new Set([...(r.originalFileId ? [r.originalFileId] : []), ...(r.sentFileIds ?? []), ...r.fileIds])) {
      const f = await x.readFile(id);
      if (f) add(f);
      else missing++;
    }
    const own = r.area !== 'purchase' && r.origin !== 'received';
    if (own && !r.sentFileIds?.length) {
      const pdf = await x.render(r);
      if (pdf) add(pdf);
      notes.set(r.id, pdf ? 'PDF beim Download erzeugt' : 'PDF konnte nicht erzeugt werden');
    } else if (missing) notes.set(r.id, 'Datei nicht gefunden');
    else if (!paths.length) notes.set(r.id, 'PDF fehlt');
    files.set(r.id, paths);
  }
  return { entries, files, notes };
}
/** Inhalt der ZIP-Datei eines Jahres: zwei Übersichten und alle Belege, gegliedert wie die Ordner in den Dateien */
export async function yearArchive(x: YearArchiveSource): Promise<{ entries: ZipEntry[]; receipts: number }> {
  const list = yearReceipts(x.receipts, x.transactions, x.year);
  const { entries, files, notes } = await receiptFiles(list, x);
  const enc = new TextEncoder();
  return { entries: [...yearOverviews({ ...x, files, notes }).map((o) => ({ name: o.name, data: enc.encode(o.csv) })), ...entries], receipts: list.length };
}
export const yearArchiveName = (year: number) => `Buchhaltung ${year}.zip`;
