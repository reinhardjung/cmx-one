/**
 * Budgetposten mit Plan, Ist und Forecast (22.12.2026, Reiny, Regel 114). Beträge ohne MWST in der Standardwährung,
 * gerechnet wird immer für den laufenden Monat. Das Ist kommt aus den Belegen und aus zugeordneten Bankbuchungen (Regel 115).
 * Reine Funktionen, gemeinsam für Server, Mock und Oberfläche.
 */
import { addMonths, agreementInvoiceDate, nextPeriodStart, type Agreement } from './agreements';
import { bookings } from './business-dashboard';
import type { BudgetBankView } from './budget-bank';
import type { FieldError, Id, IsoDate, RecordMeta } from './common';
import type { Note, Receipt } from './domain';
import { round2 } from './rules';

export type BudgetKind = 'expense' | 'income';
/** Zahlbar pro Monat, Quartal oder Jahr */
export type BudgetInterval = 'month' | 'quarter' | 'year';
/**
 * Woher das Ist kommt: Belege bestimmter Kontakte, alle Belege ohne eigenen Posten, oder ohne Beleg
 * (z. B. Löhne: gilt am Fälligkeitstag als bezahlt, ab der ersten zugeordneten Bankbuchung zählt nur noch das Konto).
 */
export type BudgetSource = 'contacts' | 'rest' | 'none';

export interface BudgetItem extends RecordMeta {
  title: string;
  kind: BudgetKind;
  category: string;
  interval: BudgetInterval;
  /** Plan je Fälligkeit, ohne MWST */
  amount: number;
  /** Erste Fälligkeit; bestimmt Tag und Monate der folgenden */
  startDate: IsoDate;
  /** Letzter Tag, an dem der Posten gilt; null = unbefristet */
  endDate: IsoDate | null;
  source: BudgetSource;
  contactIds: Id[];
  /** MWST-Satz, der in zugeordneten Bankbuchungen steckt (Budget ist ohne MWST); null = keine */
  bankVatPercent?: number | null;
  notes?: Note[];
  responsibleUserId: Id | null;
}
export type BudgetItemInput = Omit<BudgetItem, keyof RecordMeta>;

export const BUDGET_KIND_TEXT: Record<BudgetKind, string> = { expense: 'Ausgabe', income: 'Einnahme' };
export const BUDGET_INTERVAL_TEXT: Record<BudgetInterval, string> = { month: 'Monat', quarter: 'Quartal', year: 'Jahr' };
export const BUDGET_CATEGORIES = ['Einkauf', 'Fahrzeuge', 'Informatik', 'Kommunikation', 'Marketing', 'Miete', 'Personal', 'Steuern', 'Versicherung'];
const STEP: Record<BudgetInterval, number> = { month: 1, quarter: 3, year: 12 };

export const emptyBudgetItem = (today: IsoDate): BudgetItemInput => ({
  title: '',
  kind: 'expense',
  category: '',
  interval: 'month',
  amount: 0,
  startDate: `${today.slice(0, 7)}-01`,
  endDate: null,
  source: 'contacts',
  contactIds: [],
  bankVatPercent: null,
  notes: [],
  responsibleUserId: null,
});

type Comparable = Pick<BudgetItem, 'title' | 'kind' | 'startDate' | 'endDate' | 'source' | 'contactIds'>;
const overlaps = (a: Comparable, b: Comparable) => (!a.endDate || a.endDate >= b.startDate) && (!b.endDate || b.endDate >= a.startDate);

/** `others`: übrige aktive Posten. Jeder Beleg darf nur bei einem Posten zählen, sonst stünde er doppelt im Ist. */
export function budgetIssues(b: BudgetItemInput, others: Comparable[]): FieldError[] {
  const e: FieldError[] = [];
  if (!b.title.trim()) e.push({ field: 'title', message: 'Bezeichnung fehlt.' });
  if (!(b.amount > 0)) e.push({ field: 'amount', message: 'Bitte einen Betrag grösser als 0 eingeben.' });
  if (!b.startDate) e.push({ field: 'startDate', message: 'Erste Fälligkeit fehlt.' });
  if (b.endDate && b.startDate && b.endDate < b.startDate) e.push({ field: 'endDate', message: 'Das Ende liegt vor der ersten Fälligkeit.' });
  if (b.bankVatPercent != null && !(b.bankVatPercent >= 0 && b.bankVatPercent <= 100)) e.push({ field: 'bankVatPercent', message: 'MWST muss zwischen 0 und 100 % liegen.' });
  if (b.source === 'contacts' && !b.contactIds.length) e.push({ field: 'contactIds', message: 'Bitte mindestens einen Kontakt wählen.' });
  if (e.length) return e;
  const same = others.filter((o) => o.kind === b.kind && o.source === b.source && overlaps(b, o));
  if (b.source === 'rest' && same[0]) e.push({ field: 'source', message: `„Alle übrigen Belege“ zählen schon bei „${same[0].title}“.` });
  const taken = b.source === 'contacts' ? same.find((o) => o.contactIds.some((c) => b.contactIds.includes(c))) : undefined;
  if (taken) e.push({ field: 'contactIds', message: `Ein gewählter Kontakt zählt schon bei „${taken.title}“.` });
  return e;
}

/** Fälligkeit im Monat (YYYY-MM) oder null */
export function budgetDueIn(b: Pick<BudgetItem, 'interval' | 'startDate' | 'endDate'>, month: string): IsoDate | null {
  const diff = (Number(month.slice(0, 4)) - Number(b.startDate.slice(0, 4))) * 12 + Number(month.slice(5, 7)) - Number(b.startDate.slice(5, 7));
  if (diff < 0 || diff % STEP[b.interval]) return null;
  const due = addMonths(b.startDate, diff);
  return b.endDate && due > b.endDate ? null : due;
}

/** plan = im Plan, near = höchstens 10 % darüber, over = mehr, open = noch nichts verbucht, missing = fällig, aber nicht auf dem Kontoauszug */
export type BudgetState = 'plan' | 'near' | 'over' | 'open' | 'missing';
export function budgetState(plan: number, actual: number): BudgetState {
  if (plan > 0 && actual === 0) return 'open';
  // unter 50 Rappen ist in der Anzeige ohne Rappen kein Unterschied
  if (actual - plan < 0.5) return 'plan';
  return plan > 0 && actual <= plan * 1.1 ? 'near' : 'over';
}

export interface BudgetRow {
  item: BudgetItem;
  plan: number;
  actual: number;
  forecast: number;
  state: BudgetState;
  /** Das Ist stammt ganz oder teilweise vom Konto */
  bank: boolean;
  /** Fälligkeiten, zu denen die Bankbuchung fehlt */
  missing: IsoDate[];
}
export interface BudgetFigures {
  plan: number;
  actual: number;
  forecast: number;
}
export interface BudgetMonth {
  /** Posten, die diesen Monat fällig sind oder Buchungen haben */
  rows: BudgetRow[];
  expense: BudgetFigures;
  income: BudgetFigures;
  profit: BudgetFigures;
  /** Verbuchte Ausgaben ohne Budgetposten */
  unplanned: number;
}

interface Booked {
  date: IsoDate;
  amount: number;
  contactId: Id | null;
  itemId?: Id;
  bank?: boolean;
}
const live = <T extends { archived?: boolean; deletedAt?: string | null }>(xs: T[]) => xs.filter((x) => !x.archived && !x.deletedAt);

/**
 * Laufender Monat: Plan = fällige Posten; Ist = Belege mit Datum bis heute, dazu fällige Posten ohne Beleg;
 * mit `bank` zugeordnete Bankbuchungen (jede Zahlung zählt einmal, über ihren Beleg oder über die Bank);
 * Forecast = Ist plus was bis Monatsende noch kommt (offener Rest des Plans oder, wenn höher, schon bekannte
 * Belege und Vertragsrechnungen).
 */
export function budgetMonth(items: BudgetItem[], receipts: Receipt[], agreements: Agreement[], today: IsoDate, currency: string, bank?: BudgetBankView): BudgetMonth {
  const month = today.slice(0, 7);
  const start = `${month}-01`;
  const end = `${month}-31`;
  // ältester Posten zuerst: zählt ein Kontakt (nach dem Kopieren) bei zweien, gilt der ursprüngliche
  const active = live(items).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).filter((b) => b.startDate <= end && (!b.endDate || b.endDate >= start));

  const side = (kind: BudgetKind) => {
    // Belege, die über ihre Zahlung zu einem Posten gehören, zählen dort; bei Posten ohne Beleg im Monat der Fälligkeit
    const all = bookings(receipts, kind === 'income' ? 'sales' : 'purchase', currency).flatMap((x): Booked[] => {
      const via = bank?.receipts.get(x.id);
      const at = via?.month ?? x.date.slice(0, 7);
      return at === month ? [{ date: via?.date ?? x.date, amount: x.amount, contactId: x.contactId, itemId: via?.budgetItemId }] : [];
    });
    for (const l of bank?.lines ?? []) if (l.month === month && items.find((b) => b.id === l.budgetItemId)?.kind === kind) all.push({ date: l.date, amount: l.amount, contactId: null, itemId: l.budgetItemId, bank: true });
    const coming = all.filter((x) => x.date > today);
    if (kind === 'income') coming.push(...contractInvoices(agreements, today, end, currency));
    const mine = active.filter((b) => b.kind === kind);
    const rest = mine.find((b) => b.source === 'rest');
    const owner = (contactId: Id | null) => (contactId ? mine.find((b) => b.source === 'contacts' && b.contactIds.includes(contactId)) : undefined) ?? rest;
    const of = (x: Booked) => (x.itemId ? mine.find((b) => b.id === x.itemId) : owner(x.contactId));
    const sum = (xs: Booked[], b: BudgetItem | undefined) => round2(xs.reduce((s, x) => (of(x) === b ? s + x.amount : s), 0));
    const booked = all.filter((x) => x.date <= today);
    const rows = mine.map((item): BudgetRow => {
      const due = budgetDueIn(item, month);
      const plan = due ? item.amount : 0;
      const track = bank?.tracked.get(item.id);
      const assumed = item.source === 'none' && !track;
      const actual = assumed ? (due && due <= today ? plan : 0) : sum(booked, item);
      const left = Math.max(0, plan - actual, assumed ? 0 : sum(coming, item));
      const missing = track?.missing ?? [];
      return { item, plan, actual, forecast: round2(actual + left), state: missing.length ? 'missing' : budgetState(plan, actual), bank: booked.some((x) => x.bank && of(x) === item), missing };
    });
    // mit Auffangposten bleibt nur übrig, was einem in diesem Monat nicht gültigen Posten zugeordnet ist
    const other = sum(booked, undefined);
    const total = (f: (r: BudgetRow) => number) => rows.reduce((s, r) => s + f(r), 0);
    const figures: BudgetFigures = {
      plan: round2(total((r) => r.plan)),
      actual: round2(total((r) => r.actual) + other),
      forecast: round2(total((r) => r.forecast) + other + sum(coming, undefined)),
    };
    return { rows, figures, other };
  };

  const expense = side('expense');
  const income = side('income');
  const minus = (k: keyof BudgetFigures) => round2(income.figures[k] - expense.figures[k]);
  return {
    rows: [...expense.rows, ...income.rows].filter((r) => r.plan || r.actual || r.missing.length),
    expense: expense.figures,
    income: income.figures,
    profit: { plan: minus('plan'), actual: minus('actual'), forecast: minus('forecast') },
    unplanned: expense.other,
  };
}

/** Rechnungen, die laufende Verträge bis Monatsende noch auslösen (Rechnungslauf am 20. des Vormonats; Verträge sind in CHF) */
function contractInvoices(agreements: Agreement[], today: IsoDate, end: IsoDate, currency: string): { date: IsoDate; amount: number; contactId: Id | null }[] {
  if (currency !== 'CHF') return [];
  return live(agreements).flatMap((a) => {
    const out: { date: IsoDate; amount: number; contactId: Id | null }[] = [];
    let from = a.nextInvoiceDate;
    while (from && a.periodAmount && (!a.endDate || from <= a.endDate)) {
      const planned = agreementInvoiceDate(from);
      const date = planned < today ? today : planned;
      if (date > end) break;
      out.push({ date, amount: a.periodAmount, contactId: a.contactId });
      from = nextPeriodStart(a.interval, from);
    }
    return out;
  });
}
