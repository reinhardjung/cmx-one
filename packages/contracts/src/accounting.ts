/**
 * Übergabe an das Buchhaltungsprogramm (27.12.2026, Reiny, Regel 135): Banana, Abacus oder bexio. CMX One führt keine
 * Buchhaltung; es übergibt Rechnungen, Gutschriften und Ausgabenbelege mit den Konten und MWST-Codes des Treuhänders.
 * Was sich nicht eindeutig buchen lässt, wird nie geraten, sondern als Hinweis genannt.
 */
import type { FieldError, Id, IsoDate, IsoDateTime } from './common';
import type { BankAccount, PaymentTransaction, Receipt } from './domain';
import { receiptFiles, type ReceiptFileSource } from './bookkeeping';
import type { ZipEntry } from './portability/zip';
import { filingYear, isUnconfirmedIntake } from './receipt-intake';
import { receiptTotals, round2 } from './rules';

export type AccountingProgram = 'banana' | 'abacus' | 'bexio';
export const ACCOUNTING_PROGRAM_TEXT: Record<AccountingProgram, string> = { banana: 'Banana', abacus: 'Abacus', bexio: 'bexio' };
/** Heutige Schweizer Sätze; für 0 % ist der Code freiwillig */
export const ACCOUNTING_RATES = [8.1, 2.6, 3.8, 0] as const;

export interface AccountingVatCode {
  rate: number;
  /** Code für Verkäufe (Umsatzsteuer) */
  sales: string;
  /** Code für Einkäufe (Vorsteuer) */
  purchase: string;
}
export interface AccountingSettings {
  /** null = keine Übergabe, unter Zahlungen erscheint nichts */
  program: AccountingProgram | null;
  receivables: string;
  payables: string;
  revenue: string;
  expense: string;
  vatCodes: AccountingVatCode[];
  /** Konto je Bankkonto (nur Banana); ohne Konto werden dessen Zahlungen nicht übergeben */
  banks: { bankAccountId: Id; account: string }[];
  bexio: {
    clientId: string;
    secretConfigured: boolean;
    /** Name der verbundenen Firma in bexio; null = nicht verbunden */
    company: string | null;
    /** diese Adresse trägt man im bexio-Entwicklerportal ein */
    redirectUrl: string;
  };
  version: number;
}
export interface AccountingSettingsInput extends Omit<AccountingSettings, 'bexio' | 'version'> {
  bexioClientId: string;
  /** leer = gespeichertes beibehalten */
  bexioClientSecret?: string;
  expectedVersion: number;
}
export const EMPTY_ACCOUNTING: Omit<AccountingSettings, 'bexio' | 'version'> = { program: null, receivables: '', payables: '', revenue: '', expense: '', vatCodes: ACCOUNTING_RATES.map((rate) => ({ rate, sales: '', purchase: '' })), banks: [] };

type AccountField = 'receivables' | 'payables' | 'revenue' | 'expense';
export const ACCOUNT_LABEL: Record<AccountField, string> = { receivables: 'Kundenrechnungen (Debitoren)', payables: 'Lieferantenrechnungen (Kreditoren)', revenue: 'Ertrag', expense: 'Aufwand' };
/** Abacus und bexio führen Debitoren und Kreditoren selbst */
export const accountFields = (p: AccountingProgram | null): AccountField[] => (p === 'banana' ? ['receivables', 'payables', 'revenue', 'expense'] : p ? ['revenue', 'expense'] : []);

export function accountingIssues(s: AccountingSettingsInput, secretConfigured: boolean): FieldError[] {
  const e: FieldError[] = [];
  if (!s.program) return e;
  if (!(s.program in ACCOUNTING_PROGRAM_TEXT)) return [{ field: 'program', message: 'Programm wählen.' }];
  // Banana erlaubt auch Kontonamen mit Buchstaben, Abacus und bexio nur Nummern
  const account = s.program === 'banana' ? /^[A-Za-z0-9._-]{1,20}$/ : /^\d{1,11}$/;
  for (const f of accountFields(s.program)) {
    if (!s[f]) e.push({ field: f, message: 'Kontonummer angeben.' });
    else if (!account.test(s[f])) e.push({ field: f, message: 'Bitte nur die Kontonummer angeben.' });
  }
  const code = s.program === 'abacus' ? /^[A-Za-z0-9]{1,3}$/ : /^[A-Za-z0-9._-]{1,20}$/;
  s.vatCodes.forEach((v, i) => {
    for (const side of ['sales', 'purchase'] as const) if (v[side] && !code.test(v[side])) e.push({ field: `vatCodes.${i}.${side}`, message: s.program === 'abacus' ? 'Höchstens 3 Zeichen.' : 'Bitte nur den Code angeben.' });
  });
  if (s.program === 'banana') s.banks.forEach((b, i) => b.account && !account.test(b.account) && e.push({ field: `banks.${i}.account`, message: 'Bitte nur die Kontonummer angeben.' }));
  if (s.program === 'bexio') {
    if (!s.bexioClientId) e.push({ field: 'bexioClientId', message: 'Client-ID angeben.' });
    if (!s.bexioClientSecret && !secretConfigured) e.push({ field: 'bexioClientSecret', message: 'Client-Secret angeben.' });
  }
  return e;
}

/* ------------------------------------------------------------------------------- Auswahl der Belege */
export interface AccountingNote {
  receiptId: Id | null;
  /** Belegnummer oder kurzer Text */
  label: string;
  text: string;
}
/** Unter Zahlungen: was für ein Jahr noch zu übergeben ist */
export interface AccountingStatus {
  program: AccountingProgram | null;
  /** Einstellungen vollständig (bexio: auch verbunden) */
  ready: boolean;
  open: number;
  done: number;
  notes: AccountingNote[];
}
export type AccountingScope = 'new' | 'all';
export interface AccountingTransferResult {
  transferred: number;
  /** noch nicht übergeben, der nächste Aufruf macht weiter */
  remaining: number;
  notes: AccountingNote[];
}
/** Stand eines Belegs bei der letzten Übergabe */
export interface AccountingDone {
  gross: number;
  bookedOn: IsoDate;
  at: IsoDateTime;
}

export interface AccountingLine {
  /** null = der Beleg weist keine MWST aus */
  rate: number | null;
  /** inkl. MWST, Vorzeichen wie der Beleg; Summe = AccountingItem.gross */
  gross: number;
  /** '' = ohne MWST-Code */
  code: string;
}
export interface AccountingItem {
  receipt: Receipt;
  side: 'sales' | 'purchase';
  /** Gutschrift: umgekehrte Buchung */
  credit: boolean;
  bookedOn: IsoDate;
  /** immer positiv */
  gross: number;
  lines: AccountingLine[];
  who: string;
  /** Nummer, unter der der Beleg beim Treuhänder zu finden ist: beim Einkauf jene des Lieferanten */
  reference: string;
}

/** Zählt für die Buchhaltung: Rechnungen, Gutschriften und im Einkauf Quittungen, sobald sie versendet oder angenommen sind */
export const isAccountingReceipt = (r: Receipt) =>
  !r.deletedAt && !isUnconfirmedIntake(r) && (r.status === 'sent' || r.status === 'accepted') && isBookable(r);
const isBookable = (r: Receipt) => r.type === 'invoice' || r.type === 'credit_note' || (r.area === 'purchase' && r.type === 'receipt');
/** Buchungsdatum: das Belegdatum, aber immer im Buchhaltungsjahr (Rechnung vom Januar für Dezember = 31. Dezember) */
export function bookedOn(r: Receipt): IsoDate {
  const y = filingYear(r);
  const own = Number(r.receiptDate.slice(0, 4));
  return own === y ? r.receiptDate.slice(0, 10) : own > y ? `${y}-12-31` : `${y}-01-01`;
}

type Mapping = Pick<AccountingSettings, 'program' | 'receivables' | 'payables' | 'revenue' | 'expense' | 'vatCodes' | 'banks'>;
export interface AccountingSource {
  year: number;
  receipts: Receipt[];
  settings: Mapping;
  /** Währung der Buchhaltung */
  currency: string;
  contactName: (id: Id) => string;
  done: Map<Id, AccountingDone>;
  scope: AccountingScope;
}
export const formatRate = (rate: number) => `${String(rate)} %`;

export function accountingItems(x: AccountingSource): { items: AccountingItem[]; notes: AccountingNote[] } {
  const items: AccountingItem[] = [];
  const notes: AccountingNote[] = [];
  let waiting = 0;
  const label = (r: Receipt) => r.number || r.subject;
  for (const r of [...x.receipts].sort((a, b) => bookedOn(a).localeCompare(bookedOn(b)) || a.number.localeCompare(b.number))) {
    const before = x.done.get(r.id);
    const note = (text: string) => notes.push({ receiptId: r.id, label: label(r), text });
    if (!isAccountingReceipt(r)) {
      if (before && filingYear(r) === x.year) note(r.deletedAt ? 'nach der Übergabe gelöscht' : r.status === 'cancelled' ? 'nach der Übergabe storniert' : 'nach der Übergabe zurückgesetzt');
      else if (!r.deletedAt && isBookable(r) && ['draft', 'review'].includes(r.status) && filingYear(r) === x.year) waiting++;
      continue;
    }
    if (filingYear(r) !== x.year) continue;
    const t = receiptTotals(r);
    if (Math.abs(t.gross) < 0.005) continue;
    const date = bookedOn(r);
    if (before && x.scope === 'new') {
      if (Math.abs(before.gross - t.gross) > 0.004 || before.bookedOn !== date) note('nach der Übergabe geändert, bitte in der Buchhaltung nachführen');
      continue;
    }
    if (r.currency !== x.currency) {
      note(`lautet auf ${r.currency}, bitte von Hand erfassen`);
      continue;
    }
    const side = r.area === 'purchase' ? 'purchase' : 'sales';
    const sign = t.gross < 0 ? -1 : 1;
    const credit = (r.type === 'credit_note') !== sign < 0;
    if (x.settings.program === 'bexio' && credit) {
      note('Gutschriften nimmt bexio nur von Hand an');
      continue;
    }
    if (x.settings.program === 'abacus' && credit && side === 'purchase') {
      note('Gutschrift eines Lieferanten, bitte in Abacus von Hand erfassen');
      continue;
    }
    // Abacus und bexio führen je Kunde und Lieferant ein eigenes Konto
    if (x.settings.program && x.settings.program !== 'banana' && !r.contactId) {
      note(side === 'purchase' ? 'hat keinen Lieferanten, bitte am Beleg wählen' : 'hat keinen Kunden, bitte am Beleg wählen');
      continue;
    }
    const code = (rate: number) => x.settings.vatCodes.find((v) => v.rate === rate)?.[side] ?? '';
    const lines: AccountingLine[] = t.vatLines.map((l) => ({ rate: l.rate, gross: round2(sign * (l.base + l.vat)), code: code(l.rate) })).filter((l) => l.gross !== 0);
    const lacking = lines.find((l) => l.rate && !l.code);
    if (lacking) {
      note(`für ${formatRate(lacking.rate!)} MWST ist kein Code hinterlegt`);
      continue;
    }
    if (!lines.length) {
      lines.push({ rate: null, gross: round2(sign * t.gross), code: '' });
      note('nennt keinen MWST-Satz und wird darum ohne MWST gebucht');
    } else {
      // Rundung auf 5 Rappen: Die Zeilen ergeben zusammen genau den Rechnungsbetrag
      const rest = round2(sign * t.gross - lines.reduce((s, l) => s + l.gross, 0));
      const main = lines.reduce((a, b) => (Math.abs(b.gross) > Math.abs(a.gross) ? b : a));
      main.gross = round2(main.gross + rest);
    }
    items.push({
      receipt: r,
      side,
      credit,
      bookedOn: date,
      gross: round2(sign * t.gross),
      lines,
      who: (r.contactId ? x.contactName(r.contactId) : '') || r.intake?.supplier || '',
      reference: (side === 'purchase' && r.intake?.externalNumber) || r.number,
    });
  }
  if (waiting) notes.push({ receiptId: null, label: waiting === 1 ? '1 Beleg' : `${waiting} Belege`, text: 'noch Entwurf oder in Prüfung, darum nicht übergeben' });
  return { items, notes };
}

/**
 * Nummer für Abacus, das nur Ziffern annimmt: Sekunden seit 2000 aus der Nummer von CMX One («RE-261120-101500»), sonst aus dem
 * Zeitpunkt des Anlegens. Immer 9 bis 10 Stellen, damit sie keine Nummer trifft, die der Treuhänder schon vergeben hat.
 */
export function plainNumber(number: string, createdAt: IsoDateTime, taken: Set<number>): number {
  const own = /(\d{2})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(number)?.slice(1).map(Number);
  const at = own ? Date.UTC(2000 + own[0]!, own[1]! - 1, own[2]!, own[3]!, own[4]!, own[5]!) : Date.parse(createdAt);
  let n = Math.max(100_000_000, Math.floor((at - Date.UTC(2000, 0, 1)) / 1000));
  while (taken.has(n)) n++;
  taken.add(n);
  return n;
}

/* ------------------------------------------------------------------------------- Banana */
export interface AccountingPayment {
  transaction: PaymentTransaction;
  account: string;
  parts: { receipt: Receipt; amount: number }[];
}
/** Zugeordnete Zahlungen der Bankkonten, für die ein Konto hinterlegt ist */
export function accountingPayments(x: AccountingSource & { transactions: PaymentTransaction[]; donePayments: Set<Id> }): AccountingPayment[] {
  const accounts = new Map(x.settings.banks.filter((b) => b.account).map((b) => [b.bankAccountId, b.account]));
  const receipts = new Map(x.receipts.filter((r) => isAccountingReceipt(r) && r.currency === x.currency).map((r) => [r.id, r]));
  return x.transactions
    .filter((t) => !t.deletedAt && !!t.bankAccountId && Number(t.bookingDate.slice(0, 4)) === x.year && t.currency === x.currency && accounts.has(t.bankAccountId!) && (x.scope === 'all' || !x.donePayments.has(t.id)))
    .sort((a, b) => a.bookingDate.localeCompare(b.bookingDate) || a.id.localeCompare(b.id))
    .map((t) => ({ transaction: t, account: accounts.get(t.bankAccountId!)!, parts: t.allocations.flatMap((a) => (receipts.has(a.receiptId) ? [{ receipt: receipts.get(a.receiptId)!, amount: a.amount }] : [])) }))
    .filter((p) => p.parts.length);
}

/** Spaltennamen laut Banana, «Import Double-entry transactions» (banana.ch/doc/en/node/9947) */
const BANANA_COLUMNS = ['Date', 'DateDocument', 'DocInvoice', 'Description', 'AccountDebit', 'AccountCredit', 'Amount', 'VatCode', 'DateExpiration', 'DocLink', 'ExternalReference'] as const;
const cell = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
const describe = (i: AccountingItem) => cell([i.who, i.receipt.subject].filter(Boolean).join(', ')).slice(0, 200) || i.reference;

/** Tabulatorgetrennte Datei mit Spaltentiteln, UTF-8; Gutschriften mit vertauschten Konten und «-» vor dem MWST-Code */
export function bananaFile(items: AccountingItem[], payments: AccountingPayment[], s: Mapping, link: (id: Id) => string): string {
  const rows: string[][] = [];
  for (const i of items) {
    const [debit, credit] = i.side === 'sales' ? [s.receivables, s.revenue] : [s.expense, s.payables];
    i.lines.forEach((l, n) => {
      const reversed = i.credit !== l.gross < 0;
      rows.push([
        i.bookedOn, i.receipt.receiptDate.slice(0, 10), i.reference, describe(i), reversed ? credit : debit, reversed ? debit : credit, Math.abs(l.gross).toFixed(2), l.code ? `${reversed ? '-' : ''}${l.code}` : '',
        i.receipt.dueDate?.slice(0, 10) ?? '', link(i.receipt.id), `CMX-${i.receipt.number}.${n + 1}`,
      ]);
    });
  }
  for (const p of payments)
    p.parts.forEach((a, n) => {
      const other = a.receipt.area === 'purchase' ? s.payables : s.receivables;
      const ref = (a.receipt.area === 'purchase' && a.receipt.intake?.externalNumber) || a.receipt.number;
      rows.push([p.transaction.bookingDate.slice(0, 10), '', ref, `Zahlung ${p.transaction.counterparty || ref}`, a.amount > 0 ? p.account : other, a.amount > 0 ? other : p.account, Math.abs(a.amount).toFixed(2), '', '', '', `CMX-Z-${p.transaction.id}.${n + 1}`]);
    });
  const dated = rows.map((r, n) => ({ r, n })).sort((a, b) => a.r[0]!.localeCompare(b.r[0]!) || a.n - b.n);
  return [BANANA_COLUMNS as readonly string[], ...dated.map((x) => x.r.map(cell))].map((r) => r.join('\t')).join('\r\n') + '\r\n';
}

/** Liste «Bitte prüfen» für die ZIP-Datei; leer = nichts zu melden */
export const accountingNotesText = (notes: AccountingNote[]) => (notes.length ? `Bitte prüfen:\r\n\r\n${notes.map((n) => `${cell(n.label)}: ${cell(n.text)}`).join('\r\n')}\r\n` : '');
export interface AccountingArchiveSource extends AccountingSource, ReceiptFileSource {
  transactions: PaymentTransaction[];
  donePayments: Set<Id>;
}
/** Inhalt der Datei für Banana samt den PDFs; `items` und `payments` gelten danach als übergeben */
export async function bananaArchive(x: AccountingArchiveSource): Promise<{ entries: ZipEntry[]; items: AccountingItem[]; payments: AccountingPayment[]; notes: AccountingNote[] }> {
  const { items, notes } = accountingItems(x);
  const payments = accountingPayments(x);
  if (!items.length && !payments.length) return { entries: [], items, payments, notes };
  const { entries, files, notes: missing } = await receiptFiles(items.map((i) => i.receipt), x);
  for (const i of items) {
    const text = missing.get(i.receipt.id);
    if (text && !files.get(i.receipt.id)?.length) notes.push({ receiptId: i.receipt.id, label: i.receipt.number, text });
  }
  const enc = new TextEncoder();
  const hints = accountingNotesText(notes);
  return {
    entries: [
      { name: `Buchungen ${x.year}.txt`, data: enc.encode(bananaFile(items, payments, x.settings, (id) => files.get(id)?.[0] ?? '')) },
      ...(hints ? [{ name: 'Bitte prüfen.txt', data: enc.encode(`\ufeff${hints}`) }] : []),
      ...entries,
    ],
    items, payments, notes,
  };
}
export const accountingFileName = (p: AccountingProgram, year: number, today: IsoDate) => `${ACCOUNTING_PROGRAM_TEXT[p]} ${year} vom ${today.split('-').reverse().join('.')}.zip`;
export const accountingReady = (s: AccountingSettings) =>
  !!s.program && !accountingIssues({ ...s, bexioClientId: s.bexio.clientId, expectedVersion: s.version }, s.bexio.secretConfigured).length && (s.program !== 'bexio' || !!s.bexio.company);
/** Je aktives Bankkonto eine Zeile, auch ohne hinterlegtes Konto */
export const accountingBankRows = (banks: Pick<BankAccount, 'id' | 'active'>[], saved: AccountingSettings['banks']) =>
  banks.filter((b) => b.active || saved.some((x) => x.bankAccountId === b.id && x.account)).map((b) => ({ bankAccountId: b.id, account: saved.find((x) => x.bankAccountId === b.id)?.account ?? '' }));
