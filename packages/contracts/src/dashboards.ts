/**
 * G09 Modul-Dashboards: Kennzahlen als reine Funktionen (gleiche Werte in Mock, Backend und Zahlungsübersicht).
 */
import type { IsoDate } from './common';
import type { PaymentTransaction, Project, Receipt, Task, Ticket } from './domain';
import { isReceiptOverdue, receiptTotals } from './rules';
import { allocationSummary, transactionState } from './domain';
import type { Appointment } from './work';
import { appointmentStart } from './work';

export interface CurrencyAmount {
  currency: string;
  amount: number;
}
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Beträge je Währung zusammenfassen (Reihenfolge: erste Nennung); leer bleibt leer. */
export function sumByCurrency(items: CurrencyAmount[]): CurrencyAmount[] {
  const by = new Map<string, number>();
  for (const i of items) by.set(i.currency, (by.get(i.currency) ?? 0) + i.amount);
  return [...by.entries()].map(([currency, amount]) => ({ currency, amount: r2(amount) }));
}

const live = <T extends { archived?: boolean; deletedAt?: string | null }>(xs: T[]) => xs.filter((x) => !x.archived && !x.deletedAt);
/** Verkaufsrechnungen (nicht storniert) – Grundlage für offene Posten und Umsatz, wie die Zahlungsübersicht (G19). */
export const salesInvoices = (receipts: Receipt[]) => live(receipts).filter((r) => r.type === 'invoice' && r.area === 'sales' && r.status !== 'cancelled');
/**
 * Offene Rechnungen (15.12.2026): alle Rechnungen ausser Einkauf (Verkauf und Sonstiges), nicht storniert, deren
 * Zahlungsstatus nicht „Bezahlt“ ist – auch wenn sie noch nicht fällig sind. Der Status entscheidet, nicht die Summe.
 */
export const openInvoices = (receipts: Receipt[]) =>
  live(receipts).filter((r) => r.type === 'invoice' && r.area !== 'purchase' && r.status !== 'cancelled' && r.paymentStatus !== 'paid');
/** Fällige Rechnungen: offen und Fälligkeit heute oder früher (bzw. als überfällig markiert) */
export const dueInvoices = (receipts: Receipt[], today: IsoDate) => openInvoices(receipts).filter((r) => r.paymentStatus === 'overdue' || (!!r.dueDate && r.dueDate.slice(0, 10) <= today));
/** G19: offene Rechnungen (Name aus der ersten Fassung) */
export const openSalesInvoices = openInvoices;

/** [erster Tag, letzter Tag] des Monats bzw. Jahres von `today` */
export function monthRange(today: IsoDate): [IsoDate, IsoDate] {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  return [`${today.slice(0, 7)}-01`, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)];
}
export const yearRange = (today: IsoDate): [IsoDate, IsoDate] => [`${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`];
/** Montag bis Sonntag der Woche von `today` */
export function weekRange(today: IsoDate): [IsoDate, IsoDate] {
  const d = new Date(`${today}T12:00:00Z`);
  const mon = new Date(d);
  mon.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  const sun = new Date(mon);
  sun.setUTCDate(mon.getUTCDate() + 6);
  return [mon.toISOString().slice(0, 10), sun.toISOString().slice(0, 10)];
}
export function addDays(day: IsoDate, n: number): IsoDate {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const within = (d: string | null | undefined, [from, to]: [IsoDate, IsoDate]) => !!d && d >= from && d <= to;

export interface RevenuePeriod {
  /** fakturiert: Bruttobetrag der Verkaufsrechnungen nach Belegdatum, abzüglich Gutschriften */
  invoiced: CurrencyAmount[];
  /** eingegangen: Zahlungseingänge (Bank) und im Beleg erfasste Zahlungen nach Datum */
  received: CurrencyAmount[];
}
export interface BusinessFigures {
  open: { count: number; amount: CurrencyAmount[] };
  overdue: { count: number; amount: CurrencyAmount[] };
  month: RevenuePeriod;
  year: RevenuePeriod;
  /** Bankzahlungen ohne (vollständige) Zuordnung zu Belegen – unabhängig vom Zeitraum */
  unassigned: { count: number; amount: CurrencyAmount[] };
}

/** G09 Business: offene Rechnungen, davon überfällig, Umsatz Monat/Jahr (fakturiert und eingegangen), nicht zugeordnete Zahlungen. */
export function businessFigures(receipts: Receipt[], transactions: PaymentTransaction[], today: IsoDate): BusinessFigures {
  const open = openSalesInvoices(receipts);
  const overdue = open.filter((r) => isReceiptOverdue(r, today));
  const openAmount = (rs: Receipt[]) => sumByCurrency(rs.map((r) => ({ currency: r.currency, amount: receiptTotals(r).open })));
  const sales = live(receipts).filter((r) => r.area === 'sales' && r.status !== 'cancelled');
  const tx = live(transactions);
  const period = (range: [IsoDate, IsoDate]): RevenuePeriod => ({
    invoiced: sumByCurrency(
      sales
        .filter((r) => (r.type === 'invoice' || r.type === 'credit_note') && within(r.receiptDate, range))
        .map((r) => ({ currency: r.currency, amount: (r.type === 'credit_note' ? -1 : 1) * receiptTotals(r).gross })),
    ),
    received: sumByCurrency([
      ...tx.filter((t) => t.amount > 0 && !t.reversalOfId && within(t.bookingDate, range)).map((t) => ({ currency: t.currency, amount: t.amount })),
      ...sales.filter((r) => r.type === 'invoice').flatMap((r) => r.partialPayments.filter((p) => within(p.date, range)).map((p) => ({ currency: r.currency, amount: p.amount }))),
    ]),
  });
  const unassigned = tx.filter((t) => ['open', 'partial'].includes(transactionState(t)));
  return {
    open: { count: open.length, amount: openAmount(open) },
    overdue: { count: overdue.length, amount: openAmount(overdue) },
    month: period(monthRange(today)),
    year: period(yearRange(today)),
    unassigned: { count: unassigned.length, amount: sumByCurrency(unassigned.map((t) => ({ currency: t.currency, amount: allocationSummary(t).remaining }))) },
  };
}

/** G09 Projekte/Start: offene Aufgaben – überfällig und diese Woche (heute bis Sonntag) fällig, nach Fälligkeit. */
export function dueTaskBuckets(tasks: Task[], today: IsoDate): { overdue: Task[]; today: Task[]; week: Task[] } {
  const [, sun] = weekRange(today);
  const open = live(tasks)
    .filter((t) => t.status !== 'done' && t.dueDate)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!) || a.title.localeCompare(b.title, 'de-CH'));
  return { overdue: open.filter((t) => t.dueDate! < today), today: open.filter((t) => t.dueDate === today), week: open.filter((t) => t.dueDate! > today && t.dueDate! <= sun) };
}

/** G09 Projekte: nächste Projektfälligkeiten – nicht abgeschlossene Projekte mit Fälligkeit, überfällige zuerst. */
export const projectDeadlines = (projects: Project[]) =>
  live(projects)
    .filter((p) => p.status !== 'done' && p.dueDate)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!) || a.name.localeCompare(b.name, 'de-CH'));

/** Termine ab `from` (laufende mehrtägige eingeschlossen) bis `to`, nach Beginn. */
export const appointmentsBetween = (appointments: Appointment[], from: IsoDate, to: IsoDate) =>
  live(appointments)
    .filter((a) => a.endDate >= from && a.startDate <= to)
    .sort((a, b) => appointmentStart(a).localeCompare(appointmentStart(b)) || a.title.localeCompare(b.title, 'de-CH'));

const TICKET_PRIO: Record<Ticket['priority'], number> = { urgent: 0, high: 1, normal: 2, low: 3 };
/** Offene Tickets: nach Priorität, dann ältestes zuerst. */
export const openTicketsByPriority = (tickets: Ticket[]) =>
  live(tickets)
    .filter((t) => t.status !== 'closed')
    .sort((a, b) => TICKET_PRIO[a.priority] - TICKET_PRIO[b.priority] || a.createdAt.localeCompare(b.createdAt));
