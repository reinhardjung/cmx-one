/**
 * Zahlen für die Diagramme der Dashboards Business und Tickets (Regel 112). Reine Funktionen, eine Währung je Diagramm:
 * Beträge in anderer Währung zählen nicht mit, statt still umgerechnet zu werden.
 */
import { addMonths, type Agreement } from './agreements';
import type { IsoDate, IsoDateTime } from './common';
import { addDays, openInvoices } from './dashboards';
import type { Contact, Receipt, Ticket } from './domain';
import { isUnconfirmedIntake } from './receipt-intake';
import { isReceiptOverdue, receiptTotals, round2 } from './rules';

const live = <T extends { archived?: boolean; deletedAt?: string | null }>(xs: T[]) => xs.filter((x) => !x.archived && !x.deletedAt);
const daysBetween = (a: IsoDate, b: IsoDate) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
/** Veränderung in Prozent; null, wenn es keinen sinnvollen Vergleich gibt */
export const changePercent = (now: number, before: number): number | null => (before > 0 ? ((now - before) / before) * 100 : null);

/** Einnahmen (Verkauf) bzw. Ausgaben (Einkauf) ohne MWST nach Belegdatum; Gutschriften zählen negativ */
export function bookings(receipts: Receipt[], area: 'sales' | 'purchase', currency: string): { id: string; date: IsoDate; amount: number; contactId: string | null }[] {
  return live(receipts)
    .filter((r) => r.area === area && r.status !== 'cancelled' && !isUnconfirmedIntake(r) && r.currency === currency && (r.type === 'invoice' || r.type === 'credit_note' || (area === 'purchase' && r.type === 'receipt')))
    .map((r) => ({ id: r.id, date: r.receiptDate.slice(0, 10), amount: (r.type === 'credit_note' ? -1 : 1) * receiptTotals(r).net, contactId: r.contactId }));
}

export interface MoneyYear {
  /** je Monat Januar bis Dezember */
  income: number[];
  expenses: number[];
}
export interface MoneyPeriod {
  income: number;
  expenses: number;
  profit: number;
}
export interface BusinessCharts {
  year: number;
  current: MoneyYear;
  previous: MoneyYear;
  /** laufender Monat bis heute und dieselben Tage im Vorjahr */
  month: MoneyPeriod;
  monthBefore: MoneyPeriod;
  /** die letzten 12 Monate bis und mit dem laufenden, für den kleinen Verlauf */
  trail: MoneyYear;
}

export function businessCharts(receipts: Receipt[], today: IsoDate, currency: string): BusinessCharts {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7)) - 1;
  const rows = { income: bookings(receipts, 'sales', currency), expenses: bookings(receipts, 'purchase', currency) };
  const sum = (xs: { date: IsoDate; amount: number }[], from: IsoDate, to: IsoDate) => round2(xs.reduce((s, x) => (x.date >= from && x.date <= to ? s + x.amount : s), 0));
  const months = (n: number, at: (i: number) => string): MoneyYear => {
    const keys = Array.from({ length: n }, (_, i) => at(i));
    const by = (xs: { date: IsoDate; amount: number }[]) => keys.map((k) => sum(xs, `${k}-01`, `${k}-31`));
    return { income: by(rows.income), expenses: by(rows.expenses) };
  };
  const key = (year: number, month: number) => `${year}-${String(month + 1).padStart(2, '0')}`;
  const period = (to: IsoDate): MoneyPeriod => {
    const from = `${to.slice(0, 7)}-01`;
    const income = sum(rows.income, from, to);
    const expenses = sum(rows.expenses, from, to);
    return { income, expenses, profit: round2(income - expenses) };
  };
  return {
    year: y,
    current: months(12, (i) => key(y, i)),
    previous: months(12, (i) => key(y - 1, i)),
    month: period(today),
    monthBefore: period(addMonths(today, -12)),
    trail: months(12, (i) => key(y + Math.floor((m - 11 + i) / 12), (m + 1 + i) % 12)),
  };
}

/** Offene Rechnungen nach Tagen seit der Fälligkeit: nicht fällig, 1–30, 31–60, über 60 */
export function invoicesByAge(receipts: Receipt[], today: IsoDate, currency: string): [number, number, number, number] {
  const out: [number, number, number, number] = [0, 0, 0, 0];
  for (const r of openInvoices(receipts)) {
    if (r.currency !== currency) continue;
    const late = r.dueDate ? daysBetween(r.dueDate.slice(0, 10), today) : 0;
    const i = late <= 0 ? 0 : late <= 30 ? 1 : late <= 60 ? 2 : 3;
    out[i] = round2(out[i] + receiptTotals(r).open);
  }
  return out;
}

/** Offene Verkaufsofferten: versendet oder in Arbeit, noch nicht abgelaufen; `soon` = läuft in den nächsten 7 Tagen ab */
export function openQuotes(receipts: Receipt[], today: IsoDate): { open: Receipt[]; soon: Receipt[] } {
  const open = live(receipts)
    .filter((r) => r.type === 'quote' && r.area === 'sales' && r.status !== 'cancelled' && r.status !== 'accepted' && (!r.validUntil || r.validUntil.slice(0, 10) >= today))
    .sort((a, b) => (a.validUntil ?? '9').localeCompare(b.validUntil ?? '9'));
  const limit = addDays(today, 7);
  return { open, soon: open.filter((r) => r.validUntil && r.validUntil.slice(0, 10) <= limit) };
}

export interface ExpectedFlows {
  /** Beginn jedes Monats: laufender und die drei nächsten */
  months: string[];
  /** erster Wert = überfällig, danach je Monat */
  incoming: number[];
  outgoing: number[];
}
/**
 * Erwartete Ein- und Ausgänge: offene Rechnungen nach Fälligkeit (Verkauf ein, Einkauf aus) und die nächsten Rechnungen
 * laufender Verträge nach Rechnungsdatum plus Zahlungsfrist. Verträge ohne MWST, weil der Satz erst mit der Rechnung feststeht.
 */
export function expectedFlows(receipts: Receipt[], agreements: Agreement[], today: IsoDate, currency: string): ExpectedFlows {
  const months = Array.from({ length: 4 }, (_, i) => addMonths(`${today.slice(0, 7)}-01`, i).slice(0, 7));
  const incoming = [0, 0, 0, 0, 0];
  const outgoing = [0, 0, 0, 0, 0];
  const add = (to: number[], due: IsoDate, amount: number) => {
    const i = due < today ? 0 : months.indexOf(due.slice(0, 7)) + 1;
    if (due < today || i > 0) to[i] = round2(to[i]! + amount);
  };
  for (const r of live(receipts)) {
    if (r.type !== 'invoice' || r.status === 'cancelled' || isUnconfirmedIntake(r) || r.paymentStatus === 'paid' || r.currency !== currency) continue;
    const open = receiptTotals(r).open;
    if (open > 0.004) add(r.area === 'purchase' ? outgoing : incoming, (r.dueDate ?? today).slice(0, 10), open);
  }
  if (currency === 'CHF')
    for (const a of live(agreements)) {
      if (!a.nextInvoiceDate || !a.periodAmount) continue;
      const step = a.interval === 'year' ? 12 : 1;
      for (let i = 0; i < 6; i++) {
        const at = addMonths(a.nextInvoiceDate, i * step);
        if (a.endDate && at > a.endDate) break;
        // noch nicht gestellte Rechnungen sind nie überfällig
        const due = addDays(at, a.paymentDays);
        add(incoming, due < today ? today : due, a.periodAmount);
      }
    }
  return { months, incoming, outgoing };
}

/** Grösste offene Posten je Kontakt */
export function largestOpen(receipts: Receipt[], currency: string, limit = 5): { contactId: string | null; amount: number }[] {
  const by = new Map<string | null, number>();
  for (const r of openInvoices(receipts)) if (r.currency === currency) by.set(r.contactId, (by.get(r.contactId) ?? 0) + receiptTotals(r).open);
  return [...by.entries()]
    .map(([contactId, amount]) => ({ contactId, amount: round2(amount) }))
    .filter((x) => x.amount > 0)
    .sort((a, b) => b.amount - a.amount)
    .slice(0, limit);
}

export interface BusinessHint {
  key: string;
  state: 'ok' | 'warn' | 'crit';
  kind: 'overdue' | 'quote' | 'paid';
  receipt: Receipt;
  /** Tage seit Fälligkeit bzw. bis zum Ablauf */
  days: number;
  amount: number;
}
/** Hinweise: am längsten überfällige Rechnungen, bald ablaufende Offerten, heute bezahlte Rechnungen */
export function businessHints(receipts: Receipt[], today: IsoDate, limit = 6): BusinessHint[] {
  const overdue = openInvoices(receipts)
    .filter((r) => isReceiptOverdue(r, today))
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))
    .map((r): BusinessHint => ({ key: r.id, state: 'crit', kind: 'overdue', receipt: r, days: daysBetween(r.dueDate!.slice(0, 10), today), amount: receiptTotals(r).open }));
  const quotes = openQuotes(receipts, today).soon.map((r): BusinessHint => ({ key: r.id, state: 'warn', kind: 'quote', receipt: r, days: daysBetween(today, r.validUntil!.slice(0, 10)), amount: receiptTotals(r).gross }));
  const paid = live(receipts)
    .filter((r) => r.type === 'invoice' && r.area === 'sales' && r.paymentStatus === 'paid' && r.paidOn?.slice(0, 10) === today)
    .map((r): BusinessHint => ({ key: r.id, state: 'ok', kind: 'paid', receipt: r, days: 0, amount: receiptTotals(r).gross }));
  // jede Art bekommt Platz, auch wenn viele Rechnungen überfällig sind
  const rest = Math.min(2, quotes.length) + Math.min(1, paid.length);
  return [...overdue.slice(0, limit - rest), ...quotes.slice(0, 2), ...paid].slice(0, limit);
}

/** Neue Kunden je Monat nach «Kunde seit»: laufender Monat bis heute und die 12 Monate bis dahin */
export function newCustomers(contacts: Contact[], today: IsoDate): { month: number; before: number; trail: number[] } {
  const since = live(contacts).flatMap((c) => (c.customerSince && c.customerSince <= today ? [c.customerSince.slice(0, 7)] : []));
  const trail = Array.from({ length: 12 }, (_, i) => since.filter((x) => x === addMonths(`${today.slice(0, 7)}-01`, i - 11).slice(0, 7)).length);
  return { month: trail[11]!, before: trail[10]!, trail };
}

/** Tag eines Zeitpunkts in der Zeitzone des Geräts */
const localDay = (at: IsoDateTime): IsoDate => {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** Anzahl Zeitpunkte je Tag, die letzten `n` Tage bis und mit heute */
export function perDay(times: (IsoDateTime | null | undefined)[], today: IsoDate, n = 14): { days: IsoDate[]; counts: number[] } {
  const days = Array.from({ length: n }, (_, i) => addDays(today, i - n + 1));
  const counts = days.map(() => 0);
  for (const t of times) {
    const i = t ? days.indexOf(localDay(t)) : -1;
    if (i >= 0) counts[i]!++;
  }
  return { days, counts };
}
/** Neue und erledigte Tickets je Tag */
export function ticketsPerDay(tickets: Ticket[], today: IsoDate, n = 14) {
  const all = tickets.filter((t) => !t.deletedAt);
  const opened = perDay(all.map((t) => t.createdAt), today, n);
  return { days: opened.days, opened: opened.counts, closed: perDay(all.map((t) => (t.status === 'closed' ? t.closedAt : null)), today, n).counts };
}
