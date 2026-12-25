/**
 * Bankbuchungen im Budget (22.12.2026, Reiny, Regel 115): Eine Buchung aus dem Kontoauszug zählt bei einem oder mehreren
 * Budgetposten. Was mit einem Beleg verknüpft ist, zählt nur über den Beleg. Reine Funktionen für Server, Mock und Oberfläche.
 */
import { budgetDueIn, type BudgetItem, type BudgetKind } from './budget';
import type { FieldError, Id, IsoDate } from './common';
import type { PaymentAllocation, Receipt } from './domain';
import { isUnconfirmedIntake } from './receipt-intake';
import { receiptTotals, round2 } from './rules';

/** assigned = zählt bei Posten, transfer = Umbuchung zwischen eigenen Konten, dismissed = Zuordnung von Hand entfernt */
export type BudgetBookingState = 'assigned' | 'transfer' | 'dismissed';
export interface BudgetShare {
  budgetItemId: Id;
  /** Gleiches Vorzeichen wie die Buchung, inkl. MWST */
  amount: number;
}
export interface BudgetBookingInput {
  state: BudgetBookingState;
  shares: BudgetShare[];
}
export interface BudgetBooking extends BudgetBookingInput {
  origin: 'manual' | 'auto';
  /** automatisch zugeordnet nach dem Vorbild dieser Buchung */
  sourceTransactionId: Id | null;
}
/** item = Budgetposten, transfer = Umbuchung, receipt = es gibt einen Beleg über denselben Betrag */
export interface BudgetSuggestion {
  kind: 'item' | 'transfer' | 'receipt';
  budgetItemId: Id | null;
  receiptId: Id | null;
  sourceTransactionId: Id | null;
  /** eindeutig genug, um ohne Rückfrage zuzuordnen */
  sure: boolean;
}
export interface BudgetBankTransaction {
  id: Id;
  bankAccountId: Id | null;
  bookingDate: IsoDate;
  amount: number;
  currency: string;
  counterparty: string;
  counterpartyIban: string;
  contactId: Id | null;
  reversalOfId: Id | null;
  allocations: Pick<PaymentAllocation, 'receiptId' | 'amount'>[];
  booking: BudgetBooking | null;
  suggestion?: BudgetSuggestion | null;
}

type Tx = BudgetBankTransaction;
const DAY = 86_400_000;
const daysApart = (a: IsoDate, b: IsoDate) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / DAY;
export const addIsoDays = (d: IsoDate, n: number): IsoDate => new Date(Date.parse(`${d}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** Tage um die Fälligkeit, in denen eine Buchung zu ihr gehört (Miete vom 1. am 30. des Vormonats abgebucht) */
const DUE_WINDOW = 7;
/** Erst wenn der Kontoauszug so viele Tage über die Fälligkeit reicht, gilt eine Buchung als fehlend (Wochenende, Feiertage) */
const GRACE = 3;
/** Frühere Buchungen des gleichen Empfängers innerhalb dieser Tage sprechen gegen eine Wiederholung */
const REPEAT_DAYS = 20;

const usable = (b: BudgetItem) => !b.archived && !b.deletedAt;
/** Nicht durch Belege gedeckter Teil der Buchung */
export const bankRest = (t: Pick<Tx, 'amount' | 'allocations'>) => round2(t.amount - t.allocations.reduce((s, a) => s + a.amount, 0));

/** Gültige Zuordnung: eigene, sonst bei einer Rückbuchung die der ursprünglichen Zahlung; gelöschte Posten zählen nicht */
export function effectiveBooking(t: Tx, byId: Map<Id, Tx>, items: BudgetItem[]): BudgetBooking | null {
  const alive = (b: BudgetBooking | null): BudgetBooking | null => {
    if (!b || b.state !== 'assigned') return b;
    const shares = b.shares.filter((s) => items.some((i) => i.id === s.budgetItemId && usable(i)));
    return shares.length ? { ...b, shares } : null;
  };
  const own = alive(t.booking);
  if (own || !t.reversalOfId) return own;
  const o = byId.get(t.reversalOfId);
  const from = o ? alive(o.booking) : null;
  if (!o || !from || from.state !== 'assigned' || !o.amount) return null;
  return { state: 'assigned', origin: 'auto', sourceTransactionId: o.id, shares: from.shares.map((s) => ({ ...s, amount: round2((s.amount * t.amount) / o.amount) })) };
}

/** Prüfung einer Zuordnung von Hand (gleich in Backend und Mock) */
export function budgetBookingIssues(input: BudgetBookingInput, t: Pick<Tx, 'amount' | 'currency'>, items: BudgetItem[], currency: string): FieldError[] {
  if (input.state !== 'assigned') return [];
  const at = (message: string): FieldError[] => [{ field: 'shares', message }];
  if (t.currency !== currency) return at(`Das Budget ist in ${currency}, die Buchung in ${t.currency}.`);
  if (!input.shares.length) return at('Bitte einen Budgetposten wählen.');
  if (input.shares.length > 50) return at('Höchstens 50 Budgetposten je Buchung.');
  if (new Set(input.shares.map((s) => s.budgetItemId)).size !== input.shares.length) return at('Dieser Budgetposten ist bereits zugeordnet.');
  for (const s of input.shares) {
    if (!items.some((i) => i.id === s.budgetItemId && usable(i))) return at('Budgetposten nicht gefunden.');
    if (!Number.isFinite(s.amount) || !round2(s.amount)) return at('Betrag der Zuordnung fehlt.');
    if (Math.sign(s.amount) !== Math.sign(t.amount)) return at(t.amount < 0 ? 'Bei einer Belastung sind Anteile negativ.' : 'Anteile haben das Vorzeichen der Buchung.');
  }
  if (Math.abs(round2(input.shares.reduce((s, x) => s + x.amount, 0))) > Math.abs(t.amount) + 0.001) return at('Die Anteile übersteigen den Betrag der Buchung.');
  return [];
}

/* ------------------------------------------------------------------ Ist */
export interface BudgetBankLine {
  transactionId: Id;
  budgetItemId: Id;
  /** Monat (YYYY-MM), in dem die Buchung zählt */
  month: string;
  /** echtes Buchungsdatum */
  date: IsoDate;
  /** Wert für den Posten: Ausgabe bzw. Einnahme positiv, Rückzahlung negativ, ohne MWST */
  amount: number;
}
export interface BudgetBankView {
  lines: BudgetBankLine[];
  /** Belege, die über ihre Zahlung zu einem Posten gehören; `month`/`date` nur bei Posten ohne Beleg */
  receipts: Map<Id, { budgetItemId: Id; month: string | null; date: IsoDate | null }>;
  /** Posten ohne Beleg mit Bankbuchung: Fälligkeiten der letzten zwei Monate, zu denen die Buchung fehlt */
  tracked: Map<Id, { missing: IsoDate[] }>;
  /** Abbuchungen in der Standardwährung, die noch nirgends zählen */
  open: Tx[];
}

const monthOf = (d: IsoDate) => d.slice(0, 7);
const shiftMonth = (m: string, n: number) => {
  const i = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
};
const nearestDue = (b: BudgetItem, date: IsoDate): IsoDate | null =>
  [-1, 0, 1]
    .map((n) => budgetDueIn(b, shiftMonth(monthOf(date), n)))
    .filter((d): d is IsoDate => !!d && daysApart(d, date) <= DUE_WINDOW)
    .sort((a, c) => daysApart(a, date) - daysApart(c, date))[0] ?? null;

const signedGross = (r: Receipt) => (r.type === 'credit_note' ? -1 : 1) * receiptTotals(r).gross;
const countsAsBooking = (r: Receipt) => !r.archived && !r.deletedAt && r.status !== 'cancelled' && !isUnconfirmedIntake(r) && (r.type === 'invoice' || r.type === 'credit_note' || (r.area === 'purchase' && r.type === 'receipt'));
/** Noch nicht verknüpfte Belege, deren Betrag und Datum zur Buchung passen; zuerst der letzte vor der Zahlung */
function twins(t: Tx, value: number, kind: BudgetKind, receipts: Receipt[]): Receipt[] {
  const near = (r: Receipt) => daysApart(r.receiptDate.slice(0, 10), t.bookingDate) + (r.receiptDate.slice(0, 10) > t.bookingDate ? 100 : 0);
  return receipts
    .filter((r) => r.area === (kind === 'income' ? 'sales' : 'purchase') && r.currency === t.currency && !r.assignedPayments?.length && r.receiptDate.slice(0, 10) >= addIsoDays(t.bookingDate, -60) && r.receiptDate.slice(0, 10) <= addIsoDays(t.bookingDate, 30) && countsAsBooking(r) && Math.abs(signedGross(r) - value) < 0.005)
    .sort((a, b) => near(a) - near(b));
}

/** Bereitet die Bankbuchungen für `budgetMonth` auf; jede Zahlung zählt genau einmal, über ihren Beleg oder über die Bank. */
export function budgetBankView(transactions: Tx[], allItems: BudgetItem[], receipts: Receipt[], today: IsoDate, currency: string): BudgetBankView {
  const items = allItems.filter(usable);
  const byId = new Map(transactions.map((t) => [t.id, t]));
  const receiptById = new Map(receipts.map((r) => [r.id, r]));
  const view: BudgetBankView = { lines: [], receipts: new Map(), tracked: new Map(), open: [] };
  const firstMonth = new Map<Id, string>();
  const accounts = new Map<Id, Set<Id | null>>();
  const until = new Map<Id | null, IsoDate>();
  for (const t of transactions) if (t.bookingDate <= today && t.bookingDate > (until.get(t.bankAccountId) ?? '')) until.set(t.bankAccountId, t.bookingDate);

  for (const t of [...transactions].sort((a, b) => a.bookingDate.localeCompare(b.bookingDate) || a.id.localeCompare(b.id))) {
    if (t.currency !== currency) continue;
    const booking = effectiveBooking(t, byId, items);
    let rest = bankRest(t);
    if (!booking || booking.state === 'dismissed') {
      if (t.amount < 0 && rest < 0 && !t.reversalOfId && !twins(t, -rest, 'expense', receipts).length) view.open.push(t);
      continue;
    }
    if (booking.state !== 'assigned') continue;
    const single = booking.shares.length === 1 ? items.find((i) => i.id === booking.shares[0]!.budgetItemId)! : null;
    if (single) {
      const due = single.source === 'none' ? nearestDue(single, t.bookingDate) : null;
      const when = single.source === 'none' ? { month: monthOf(due ?? t.bookingDate), date: t.bookingDate } : { month: null, date: null };
      const move = (id: Id) => view.receipts.has(id) || view.receipts.set(id, { budgetItemId: single.id, ...when });
      for (const a of t.allocations) {
        const r = receiptById.get(a.receiptId);
        if (r && r.area === (single.kind === 'income' ? 'sales' : 'purchase')) move(r.id);
      }
      // Beleg erfasst, aber nicht mit der Zahlung verknüpft: gleicher Betrag und gleicher Posten oder Kontakt = dieselbe Ausgabe
      if (!t.allocations.length) {
        const others = items.filter((i) => i.kind === single.kind && i.source === 'contacts' && i !== single);
        const same = (r: Receipt) =>
          (!!r.contactId && r.contactId === t.contactId) || (single.source === 'contacts' && !!r.contactId && single.contactIds.includes(r.contactId)) || (single.source === 'rest' && !others.some((i) => !!r.contactId && i.contactIds.includes(r.contactId)));
        const twin = twins(t, single.kind === 'income' ? t.amount : -t.amount, single.kind, receipts).find((r) => !view.receipts.has(r.id) && same(r));
        if (twin) {
          move(twin.id);
          rest = 0;
        }
      }
    }
    const sum = round2(booking.shares.reduce((s, x) => s + x.amount, 0));
    // spätere Verknüpfung mit Belegen verkleinert die Anteile; anderes Vorzeichen = Buchung wurde geändert
    const scale = !sum || Math.sign(sum) !== Math.sign(rest) ? 0 : Math.min(1, rest / sum);
    for (const s of booking.shares) {
      const item = items.find((i) => i.id === s.budgetItemId)!;
      const month = monthOf((item.source === 'none' ? nearestDue(item, t.bookingDate) : null) ?? t.bookingDate);
      if (item.source === 'none') {
        if (!firstMonth.has(item.id) || month < firstMonth.get(item.id)!) firstMonth.set(item.id, month);
        accounts.set(item.id, (accounts.get(item.id) ?? new Set()).add(t.bankAccountId));
      }
      const gross = (item.kind === 'income' ? 1 : -1) * s.amount * scale;
      if (gross) view.lines.push({ transactionId: t.id, budgetItemId: item.id, month, date: t.bookingDate, amount: round2(gross / (1 + (item.bankVatPercent ?? 0) / 100)) });
    }
  }

  for (const [id, first] of firstMonth) {
    const item = items.find((i) => i.id === id)!;
    const reach = [...accounts.get(id)!].map((a) => until.get(a) ?? '').sort().at(-1)!;
    const paid = (month: string) => view.lines.some((l) => l.budgetItemId === id && l.month === month) || [...view.receipts.values()].some((r) => r.budgetItemId === id && r.month === month);
    const missing = [shiftMonth(monthOf(today), -1), monthOf(today)].flatMap((m) => {
      const due = m >= first ? budgetDueIn(item, m) : null;
      return due && addIsoDays(due, GRACE) <= reach && !paid(m) ? [due] : [];
    });
    view.tracked.set(id, { missing });
  }
  return view;
}

/* ------------------------------------------------------------------ Vorschläge und automatische Zuordnung */
const nameKey = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
/** Gleicher Empfänger bzw. Zahler: die IBAN entscheidet, ohne IBAN der Name */
export function sameParty(a: Pick<Tx, 'counterparty' | 'counterpartyIban'>, b: Pick<Tx, 'counterparty' | 'counterpartyIban'>): boolean {
  if (a.counterpartyIban && b.counterpartyIban) return a.counterpartyIban === b.counterpartyIban;
  const key = nameKey(a.counterparty);
  return key.length >= 3 && key === nameKey(b.counterparty);
}
const similar = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * 0.1 + 0.001;

export interface BudgetSuggestContext {
  transactions: Tx[];
  items: BudgetItem[];
  receipts: Receipt[];
  /** eigene Bankkonten: IBAN ohne Leerzeichen */
  ownAccounts: { id: Id; iban: string }[];
  currency: string;
}
/** Vorsortiert, damit grosse Kontoauszüge nicht jede Buchung mit jeder vergleichen */
interface BankIndex {
  booked: Tx[];
  byAmount: Map<string, Tx[]>;
}
const amountKey = (currency: string, amount: number) => `${currency}${Math.abs(amount).toFixed(2)}`;
function indexOf(transactions: Tx[]): BankIndex {
  const byAmount = new Map<string, Tx[]>();
  for (const t of transactions) {
    const k = amountKey(t.currency, t.amount);
    const list = byAmount.get(k);
    if (list) list.push(t);
    else byAmount.set(k, [t]);
  }
  return { booked: transactions.filter((t) => t.booking), byAmount };
}
export const budgetSuggestions = (c: BudgetSuggestContext): Tx[] => {
  const index = indexOf(c.transactions);
  return c.transactions.map((t) => ({ ...t, suggestion: suggestBudget(t, c, index) }));
};

/** Vorschlag für eine Buchung ohne Zuordnung; `sure` nur bei gleichem Empfänger, ähnlichem Betrag und einem einzigen Posten */
export function suggestBudget(t: Tx, c: BudgetSuggestContext, index: BankIndex = indexOf(c.transactions)): BudgetSuggestion | null {
  const none = { budgetItemId: null, receiptId: null, sourceTransactionId: null, sure: false };
  if (t.booking || t.reversalOfId || t.allocations.length || !t.amount) return null;
  if (t.counterpartyIban && c.ownAccounts.some((a) => a.iban === t.counterpartyIban && a.id !== t.bankAccountId)) return { ...none, kind: 'transfer', sure: true };
  const mirror = t.bankAccountId
    ? (index.byAmount.get(amountKey(t.currency, t.amount)) ?? []).filter((o) => o.id !== t.id && o.bankAccountId && o.bankAccountId !== t.bankAccountId && round2(o.amount + t.amount) === 0 && !o.allocations.length && (!o.booking || o.booking.state === 'transfer') && daysApart(o.bookingDate, t.bookingDate) <= 3)
    : [];
  if (mirror.length) return { ...none, kind: 'transfer' };
  if (t.currency !== c.currency) return null;

  const items = c.items.filter((i) => usable(i) && i.startDate <= addIsoDays(t.bookingDate, DUE_WINDOW) && (!i.endDate || i.endDate >= addIsoDays(t.bookingDate, -DUE_WINDOW)));
  const kind: BudgetKind = t.amount < 0 ? 'expense' : 'income';
  const near = (o: Tx) => daysApart(o.bookingDate, t.bookingDate);
  const known = index.booked.filter((o) => o.id !== t.id && o.booking && Math.sign(o.amount) === Math.sign(t.amount) && o.currency === t.currency && sameParty(o, t)).sort((a, b) => near(a) - near(b));
  const history = known.filter((o) => o.booking!.state === 'assigned' && o.booking!.shares.some((s) => items.some((i) => i.id === s.budgetItemId)));
  const twin = twins(t, Math.abs(t.amount), kind, c.receipts);
  const last = history[0];
  if (last) {
    const target = items.find((i) => i.id === last.booking!.shares[0]!.budgetItemId);
    const blocked = twin.find((r) => !r.contactId || !t.contactId || r.contactId === t.contactId);
    if (blocked) return { ...none, kind: 'receipt', receiptId: blocked.id };
    if (!target) return null;
    const recent = history.slice(0, 6);
    const sure =
      target.kind === kind &&
      recent.every((o) => o.booking!.shares.length === 1 && o.booking!.shares[0]!.budgetItemId === target.id) &&
      recent.some((o) => similar(t.amount, o.amount)) &&
      known[0]!.booking!.state === 'assigned' &&
      !history.some((o) => near(o) < REPEAT_DAYS);
    return { ...none, kind: 'item', budgetItemId: target.id, sourceTransactionId: last.id, sure };
  }
  if (twin[0]) return { ...none, kind: 'receipt', receiptId: twin[0].id };
  // noch kein Vorbild: Betrag und Fälligkeit passen zu genau einem Posten ohne Beleg
  const plan = items.filter((i) => {
    if (i.kind !== kind || i.source !== 'none') return false;
    const due = nearestDue(i, t.bookingDate);
    const gross = i.amount * (1 + (i.bankVatPercent ?? 0) / 100);
    if (!due || Math.abs(Math.abs(t.amount) - gross) > gross * 0.01) return false;
    return !index.booked.some((o) => o.booking?.state === 'assigned' && o.booking.shares.some((s) => s.budgetItemId === i.id) && nearestDue(i, o.bookingDate) === due);
  });
  return plan.length === 1 ? { ...none, kind: 'item', budgetItemId: plan[0]!.id } : null;
}

/** Sichere Vorschläge der Reihe nach übernehmen, älteste Buchung zuerst; jede neue Zuordnung ist Vorbild für die nächste */
export function autoBudgetBookings(c: BudgetSuggestContext): { transactionId: Id; booking: BudgetBooking }[] {
  const transactions = c.transactions.map((t) => ({ ...t }));
  const index = indexOf(transactions);
  const out: { transactionId: Id; booking: BudgetBooking }[] = [];
  for (const t of [...transactions].sort((a, b) => a.bookingDate.localeCompare(b.bookingDate) || a.id.localeCompare(b.id))) {
    const s = suggestBudget(t, c, index);
    if (!s?.sure) continue;
    t.booking = { state: s.kind === 'transfer' ? 'transfer' : 'assigned', origin: 'auto', sourceTransactionId: s.sourceTransactionId, shares: s.budgetItemId ? [{ budgetItemId: s.budgetItemId, amount: t.amount }] : [] };
    index.booked.push(t);
    out.push({ transactionId: t.id, booking: t.booking });
  }
  return out;
}
