/**
 * Werte der Kacheln (Regel 113) als reine Funktionen: Server und Testdaten liefern nur die Datensätze (`TileFacts`),
 * gerechnet wird überall gleich. Beträge, offene Rechnungen und Verträge nutzen dieselben Regeln wie Belege, Dashboards
 * und Verträge, damit Bildschirm und CMX nie verschiedene Zahlen zeigen.
 */
import { regionCurrency, regionNumber, perTimeZone } from './region';
import type { IsoDate } from './common';
import { addDays, monthRange, sumByCurrency, weekRange } from './dashboards';
import type { Weather } from './dashboard-info';
import { addMonths } from './agreements';
import type { MonitorHealth } from './monitor';
import type { Receipt } from './domain';
import { positionTotal, receiptTotals, settledBy } from './rules';
import { publicBlock, TILE_LIMITS, TILE_TYPES, tileMetric, tilePeriodsFor, tileSource, tileTitle, tileTypesFor, type DisplayTileInput, type TileMetric, type TilePeriod, type TileShape, type TileType, type TileUnit } from './display-tiles';

/* ------------------------------------------------------------------------------- Ergebnis */
export type TileHealth = 'ok' | 'warning' | 'critical';
export interface TilePart {
  label: string;
  value: number;
  health?: TileHealth | null;
  /** Text statt Zahl, z. B. „seit 2 Tagen“ */
  text?: string;
}
export interface TileData {
  /** blocked = auf öffentlichen Vorlagen gesperrt, missing = gewählter Datensatz gelöscht, nodata = noch keine Werte */
  state: 'ok' | 'blocked' | 'missing' | 'nodata';
  message: string;
  unit: TileUnit;
  currency: string;
  value: number | null;
  /** „41 / 42“ */
  of: number | null;
  compare: number | null;
  compareText: string;
  caption: string;
  health: TileHealth | null;
  series: { names: string[]; points: { label: string; values: (number | null)[] }[] };
  parts: TilePart[];
  table: { columns: string[]; rows: { cells: string[]; health?: TileHealth | null }[] };
  /** Standbilder; nur Typ „Kamera“; öffentlich ohne Namen der Kamera */
  images: { label: string; src: string; time: string }[];
  weather: { place: string; temperature: number | null; code: number | null; isDay: boolean | null } | null;
}
/** Kachel, wie sie der Bildschirm erhält: ohne internen Namen und ohne Kennungen */
export interface TileView {
  type: TileType;
  /** Datenquelle: bestimmt Symbol und Farbe */
  source: string;
  title: string;
  better: 'more' | 'less';
  warn: number | null;
  crit: number | null;
  target: number | null;
  text: string;
  data: TileData;
}

/* ------------------------------------------------------------------------------- Datensätze */
export interface Named {
  id: string;
  name: string;
}
export type TileReceipt = Pick<Receipt, 'id' | 'number' | 'subject' | 'area' | 'type' | 'status' | 'paymentStatus' | 'receiptDate' | 'dueDate' | 'validUntil' | 'paidOn' | 'currency' | 'vatIncluded' | 'manualAmount' | 'positions' | 'partialPayments' | 'assignedPayments' | 'contactId' | 'archived' | 'deletedAt'>;
export interface TileFacts {
  /** Datensätze für Schritt 2 „Welche genau“; auch Prüfung, ob es einen gewählten Datensatz noch gibt */
  subjects: Named[];
  receipts?: TileReceipt[];
  contactNames?: Map<string, string>;
  /** Kontakt → Adressbuch */
  contactBooks?: Map<string, string>;
  payments?: { bankAccountId: string | null; date: IsoDate; amount: number; currency: string; counterparty: string; unassigned: boolean; reversal: boolean }[];
  articles?: { id: string; name: string; kind: string; createdAt: string }[];
  contacts?: { id: string; name: string; kind: string; bookId: string | null; createdAt: string; deletedAt: string | null }[];
  agreements?: { number: string; title: string; contactId: string | null; startDate: IsoDate; endDate: IsoDate | null; interval: string; monthly: number; currency: string }[];
  servers?: { id: string; name: string; up: boolean | null; cpu: number | null; ram: number | null; disk: number | null; updates: number | null; security: number | null }[];
  instances?: { id: string; name: string; up: boolean | null; response: number | null; wpUpdates: number | null; uptime: { day: IsoDate; up: number; total: number }[] }[];
  monitors?: { id: string; name: string; up: boolean | null; response: number | null }[];
  hosts?: { id: string; name: string; updates: number | null; security: number | null; reboot: boolean }[];
  files?: { name: string; mime: string; area: string; size: number; createdAt: string; modifiedAt: string; deletedAt: string | null }[];
  tickets?: { number: string; subject: string; status: string; priority: string; groupId: string | null; createdAt: string; closedAt: string | null; dueDate: IsoDate | null }[];
  projects?: { id: string; name: string; status: string; progress: number; dueDate: IsoDate | null }[];
  tasks?: { title: string; status: string; projectId: string | null; dueDate: IsoDate | null }[];
  time?: { date: IsoDate; minutes: number; billable: boolean; userId: string | null; project: string }[];
  appointments?: { title: string; startDate: IsoDate; startTime: string | null; endDate: IsoDate; location: string; userIds: string[] }[];
  inventory?: { status: string; categoryId: string | null; createdAt: string }[];
  incidents?: { summary: string; source: string; severity: string; open: boolean; createdAt: string }[];
  security?: { levels: TilePart[]; critical: number | null; high: number | null; rules: TilePart[]; agents: [number, number] | null } | null;
  backups?: { lastAt: string | null; snapshots: { source: string }[]; websites: { name: string; health: TileHealth; text: string }[] };
  devices?: { name: string; online: boolean; platform: string; vulnerabilities: number | null; contactId: string | null }[];
  /** gespeicherter Verlauf der Überwachung, nach Zeit sortiert */
  history?: { subject: string; metric: string; at: string; value: number }[];
  /** nur die gewählten Kameras; image '' = kein Bild */
  cameras?: { id: string; image: string; at: string }[];
  /** Kameras mit „Darf öffentlich gezeigt werden“ */
  publicCameras?: ReadonlySet<string>;
  weather?: Weather | null;
}

/* ------------------------------------------------------------------------------- Zeit und Zahlen */
const dayFmt = perTimeZone((timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }));
const hourFmt = perTimeZone((timeZone) => new Intl.DateTimeFormat('de-CH', { timeZone, hour: '2-digit', minute: '2-digit' }));
/** Kalendertag am Ort der Installation zu einem Zeitpunkt */
export const zurichDay = (iso: string | Date): IsoDate => dayFmt().format(typeof iso === 'string' ? new Date(iso) : iso);
const r2 = (n: number) => Math.round(n * 100) / 100;
const r1 = (n: number) => Math.round(n * 10) / 10;
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const dm = (d: IsoDate) => `${d.slice(8, 10)}.${d.slice(5, 7)}.`;
const dmy = (d: IsoDate | null | undefined) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '–');
const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const WEEKDAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const money = (n: number, c: string) => `${c} ${n < 0 ? '-' : ''}${regionNumber(Math.abs(n), { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const daysBetween = (a: IsoDate, b: IsoDate) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

interface Bucket {
  label: string;
  from: IsoDate;
  to: IsoDate;
}
const range = (from: IsoDate, to: IsoDate): Bucket[] => {
  const out: Bucket[] = [];
  const n = daysBetween(from, to) + 1;
  for (let i = 0; i < n; i++) {
    const d = addDays(from, i);
    out.push({ label: n <= 7 ? WEEKDAYS[(new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7]! : `${Number(d.slice(8, 10))}.`, from: d, to: d });
  }
  return out;
};
const months = (firstMonth: IsoDate, today: IsoDate): Bucket[] => {
  const out: Bucket[] = [];
  for (let m = `${firstMonth.slice(0, 7)}-01`; m <= today; m = addMonths(m, 1)) out.push({ label: MONTHS[Number(m.slice(5, 7)) - 1]!, from: m, to: monthRange(m)[1] < today ? monthRange(m)[1] : today });
  return out;
};
/** Abschnitte des Zeitraums bis heute */
export function tileBuckets(p: TilePeriod, today: IsoDate): Bucket[] {
  switch (p) {
    case 'today':
    case 'last24h':
      return range(today, today);
    case 'last7':
      return range(addDays(today, -6), today);
    case 'last30':
      return range(addDays(today, -29), today);
    case 'week':
      return range(weekRange(today)[0], today);
    case 'month':
      return range(monthRange(today)[0], today);
    case 'year':
      return months(`${today.slice(0, 4)}-01-01`, today);
    case 'last12m':
      return months(addMonths(`${today.slice(0, 7)}-01`, -11), today);
  }
}
/** gleich langer Vergleichszeitraum davor: laufende Woche, Monat und Jahr bis zum gleichen Tag */
export function tilePrevious(p: TilePeriod, today: IsoDate): { from: IsoDate; to: IsoDate; text: string } {
  const from = tileBuckets(p, today)[0]!.from;
  switch (p) {
    case 'today':
    case 'last24h':
      return { from: addDays(today, -1), to: addDays(today, -1), text: 'als gestern' };
    case 'last7':
      return { from: addDays(from, -7), to: addDays(today, -7), text: 'als in den 7 Tagen davor' };
    case 'last30':
      return { from: addDays(from, -30), to: addDays(today, -30), text: 'als in den 30 Tagen davor' };
    case 'week':
      return { from: addDays(from, -7), to: addDays(today, -7), text: 'als letzte Woche bis dahin' };
    case 'month':
      return { from: addMonths(from, -1), to: addMonths(today, -1), text: 'als letzten Monat bis dahin' };
    case 'year':
      return { from: addMonths(from, -12), to: addMonths(today, -12), text: 'als letztes Jahr bis dahin' };
    case 'last12m':
      return { from: addMonths(from, -12), to: addDays(from, -1), text: 'als in den 12 Monaten davor' };
  }
}
const STOCK_BACK: Partial<Record<TilePeriod, string>> = { today: 'als gestern', last24h: 'als vor 24 Stunden', last7: 'als vor 7 Tagen', last30: 'als vor 30 Tagen', last12m: 'als vor einem Jahr' };
const backDay = (p: TilePeriod, today: IsoDate) => (p === 'last7' ? addDays(today, -7) : p === 'last30' ? addDays(today, -30) : p === 'last12m' ? addMonths(today, -12) : addDays(today, -1));

/* ------------------------------------------------------------------------------- Berechnung */
export interface TileContext {
  now: string;
  /** öffentliche Vorlage: nichts, was gesperrt ist, verlässt diese Funktion */
  isPublic?: boolean;
}
type Part = Partial<Omit<TileData, 'series' | 'table'>> & { series?: TileData['series']; table?: TileData['table'] };
interface Run {
  f: TileFacts;
  metric: TileMetric;
  period: TilePeriod;
  today: IsoDate;
  now: string;
  isPublic: boolean;
  /** leer = alle */
  has: (id: string | null | undefined) => boolean;
  all: boolean;
}
export const emptyTileData = (unit: TileUnit = 'count'): TileData => ({ state: 'ok', message: '', unit, currency: '', value: null, of: null, compare: null, compareText: '', caption: '', health: null, series: { names: [], points: [] }, parts: [], table: { columns: [], rows: [] }, images: [], weather: null });

const by = <T>(rows: T[], key: (r: T) => string, value: (r: T) => number = () => 1): TilePart[] => {
  const map = new Map<string, number>();
  for (const r of rows) map.set(key(r), (map.get(key(r)) ?? 0) + value(r));
  return [...map].map(([label, v]) => ({ label, value: r2(v) })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, 'de-CH'));
};
const one = (names: string[], points: { label: string; value: number | null }[]): TileData['series'] => ({ names, points: points.map((p) => ({ label: p.label, values: [p.value] })) });

/** im Zeitraum entstanden: Summe, Verlauf, Vergleich */
function flow<T>(r: Run, rows: T[], day: (x: T) => IsoDate | null | undefined, value: (x: T) => number, name = ''): Part {
  const bs = tileBuckets(r.period, r.today);
  const perDay = new Map<string, number>();
  for (const x of rows) {
    const d = day(x)?.slice(0, 10);
    if (d) perDay.set(d, (perDay.get(d) ?? 0) + value(x));
  }
  const total = (from: IsoDate, to: IsoDate) => {
    let s = 0;
    for (const [d, v] of perDay) if (d >= from && d <= to) s += v;
    return r2(s);
  };
  const prev = tilePrevious(r.period, r.today);
  return {
    value: total(bs[0]!.from, r.today),
    compare: total(prev.from, prev.to),
    compareText: prev.text,
    series: one([name || r.metric.label], bs.map((b) => ({ label: b.label, value: total(b.from, b.to) }))),
  };
}
/** Bestand zu einem Tag, auch rückblickend */
function stock(r: Run, at: (day: IsoDate) => number): Part {
  const bs = tileBuckets(r.period, r.today);
  return { value: r2(at(r.today)), compare: r2(at(backDay(r.period, r.today))), compareText: STOCK_BACK[r.period] ?? '', series: one([r.metric.label], bs.map((b) => ({ label: b.label, value: r2(at(b.to)) }))) };
}
const inPeriod = (r: Run, d: string | null | undefined) => !!d && d.slice(0, 10) >= tileBuckets(r.period, r.today)[0]!.from && d.slice(0, 10) <= r.today;
const mainCurrency = (rows: { currency: string }[]) => by(rows, (x) => x.currency)[0]?.label ?? regionCurrency();
/** Beträge nur in der häufigsten Währung; andere nennt die Angabe darunter */
function oneCurrency<T extends { currency: string }>(rows: T[]): { rows: T[]; currency: string; caption: string } {
  const currency = mainCurrency(rows);
  const other = sumByCurrency(rows.filter((x) => x.currency !== currency).map((x) => ({ currency: x.currency, amount: 0 }))).map((x) => x.currency);
  return { rows: rows.filter((x) => x.currency === currency), currency, caption: other.length ? `ohne ${other.join(', ')}` : '' };
}

/* ---- Belege */
const live = (x: { archived?: boolean; deletedAt?: string | null }) => !x.archived && !x.deletedAt;
const asReceipts = (rs: TileReceipt[]) => rs as Receipt[];
const paidDay = (x: TileReceipt) => x.paidOn ?? [...x.partialPayments, ...(x.assignedPayments ?? [])].map((p) => p.date).sort().at(-1) ?? null;
const gross = (x: TileReceipt) => receiptTotals(x).gross;
function openAt(x: TileReceipt, day: IsoDate, today: IsoDate): boolean {
  if (day >= today) return x.paymentStatus !== 'paid';
  if (x.receiptDate > day) return false;
  if (x.paymentStatus !== 'paid') return true;
  const p = paidDay(x);
  return !!p && p > day;
}
const openAmountAt = (x: TileReceipt, day: IsoDate, today: IsoDate) =>
  day >= today ? receiptTotals(x).open : r2(gross(x) - sum([...x.partialPayments, ...(x.assignedPayments ?? [])].filter((p) => p.date <= day).map((p) => ('transactionId' in p ? settledBy(x, p.amount) : p.amount))));
function receipts(r: Run): Part {
  const names = r.f.contactNames ?? new Map<string, string>();
  const who = (x: TileReceipt) => (x.contactId ? (names.get(x.contactId) ?? '–') : '–');
  const rows = (r.f.receipts ?? []).filter((x) => live(x) && (r.all || r.has(x.contactId)));
  const invoices = rows.filter((x) => x.type === 'invoice' && x.status !== 'cancelled');
  // gleiche Grundlage wie „Offene Rechnungen“ im Dashboard (openInvoices): alles ausser Einkauf
  const sales = invoices.filter((x) => x.area !== 'purchase');
  const supplier = invoices.filter((x) => x.area === 'purchase');
  const due = (x: TileReceipt) => x.dueDate?.slice(0, 10) ?? null;
  const late = (x: TileReceipt, day: IsoDate) => !!due(x) && due(x)! < day && (day < r.today || receiptTotals(x).open > 0.004);
  const table = (xs: TileReceipt[]): TileData['table'] => ({
    columns: ['Nummer', 'Kontakt', 'Fällig', 'Offen'],
    rows: [...xs]
      .sort((a, b) => (due(a) ?? '9').localeCompare(due(b) ?? '9'))
      .slice(0, TILE_LIMITS.rows)
      .map((x) => ({ cells: [x.number || 'Entwurf', who(x), dmy(due(x)), money(receiptTotals(x).open, x.currency)], health: late(x, r.today) ? 'critical' : null })),
  });
  const count = (xs: TileReceipt[], extra: (x: TileReceipt, d: IsoDate) => boolean = () => true) => stock(r, (d) => xs.filter((x) => openAt(x, d, r.today) && extra(x, d)).length);
  const amount = (xs: TileReceipt[], extra: (x: TileReceipt, d: IsoDate) => boolean = () => true) => {
    const c = oneCurrency(xs);
    return { ...stock(r, (d) => sum(c.rows.filter((x) => openAt(x, d, r.today) && extra(x, d)).map((x) => openAmountAt(x, d, r.today)))), currency: c.currency, caption: c.caption };
  };
  const open = sales.filter((x) => openAt(x, r.today, r.today));
  const week = weekRange(r.today);
  const dueWeek = open.filter((x) => due(x) && due(x)! >= week[0] && due(x)! <= week[1]);
  const total = (xs: TileReceipt[], f: (x: TileReceipt) => number) => {
    const c = oneCurrency(xs);
    return { value: r2(sum(c.rows.map(f))), currency: c.currency, caption: c.caption };
  };
  const billed = rows.filter((x) => x.area === 'sales' && x.status !== 'cancelled' && (x.type === 'invoice' || x.type === 'credit_note'));
  const signed = (x: TileReceipt) => (x.type === 'credit_note' ? -1 : 1) * gross(x);
  switch (r.metric.key) {
    case 'revenue': {
      const c = oneCurrency(billed);
      return { ...flow(r, c.rows, (x) => x.receiptDate, signed), currency: c.currency, caption: c.caption };
    }
    case 'revenue-years': {
      const c = oneCurrency(billed);
      const y = Number(r.today.slice(0, 4));
      const month = (year: number, m: number) => {
        const key = `${year}-${String(m).padStart(2, '0')}`;
        return key > r.today.slice(0, 7) ? null : r2(sum(c.rows.filter((x) => x.receiptDate.startsWith(key)).map(signed)));
      };
      return { currency: c.currency, series: { names: [String(y), String(y - 1)], points: MONTHS.map((label, i) => ({ label, values: [month(y, i + 1), month(y - 1, i + 1)] })) } };
    }
    case 'open': {
      const lateNow = open.filter((x) => late(x, r.today));
      return {
        ...count(sales),
        caption: lateNow.length ? `davon ${lateNow.length} überfällig` : 'keine überfällig',
        parts: [
          { label: 'Überfällig', value: lateNow.length, health: 'critical' },
          { label: 'Diese Woche fällig', value: dueWeek.filter((x) => !late(x, r.today)).length, health: 'warning' },
          { label: 'Später fällig', value: open.filter((x) => !late(x, r.today) && !dueWeek.includes(x)).length, health: 'ok' },
        ],
        table: table(open),
      };
    }
    case 'open-amount':
      return amount(sales);
    case 'due-week':
      return { value: dueWeek.length, caption: `bis ${dm(week[1])}`, table: table(dueWeek) };
    case 'due-week-amount':
      return total(dueWeek, (x) => receiptTotals(x).open);
    case 'overdue':
      return { ...count(sales, late), table: table(open.filter((x) => late(x, r.today))) };
    case 'overdue-amount':
      return amount(sales, late);
    case 'ageing': {
      const c = oneCurrency(open.filter((x) => late(x, r.today)));
      const age = (x: TileReceipt) => daysBetween(due(x)!, r.today);
      const part = (label: string, health: TileHealth, f: (n: number) => boolean) => ({ label, health, value: r2(sum(c.rows.filter((x) => f(age(x))).map((x) => receiptTotals(x).open))) });
      return { currency: c.currency, caption: c.caption, parts: [part('Bis 30 Tage', 'ok', (n) => n <= 30), part('31 bis 60 Tage', 'warning', (n) => n > 30 && n <= 60), part('Über 60 Tage', 'critical', (n) => n > 60)] };
    }
    case 'largest': {
      const c = oneCurrency(open);
      const top = [...c.rows].sort((a, b) => receiptTotals(b).open - receiptTotals(a).open).slice(0, TILE_LIMITS.parts);
      return { currency: c.currency, caption: c.caption, parts: top.map((x) => ({ label: [who(x), x.number].filter((t) => t && t !== '–').join(' · ') || x.subject, value: receiptTotals(x).open })), table: { ...table(top), rows: top.map((x) => table([x]).rows[0]!) } };
    }
    case 'forecast': {
      // offene Kunden- und Lieferantenrechnungen nach Fälligkeit: überfällig, laufender und die nächsten fünf Monate, ohne Fälligkeit
      const c = oneCurrency([...open, ...supplier.filter((x) => openAt(x, r.today, r.today))]);
      const line = (label: string, f: (d: IsoDate | null) => boolean, health: TileHealth | null = null) => {
        const part = (buy: boolean) => r2(sum(c.rows.filter((x) => (x.area === 'purchase') === buy && f(due(x))).map((x) => receiptTotals(x).open)));
        const [a, b] = [part(false), part(true)];
        return { any: a !== 0 || b !== 0, row: { cells: [label, money(a, c.currency), money(b, c.currency), money(r2(a - b), c.currency)], health } };
      };
      const first = `${r.today.slice(0, 7)}-01`;
      const next = Array.from({ length: 6 }, (_, i) => addMonths(first, i));
      const lines = [
        line('Überfällig', (d) => !!d && d < r.today, 'critical'),
        ...next.map((m0) => line(`${MONTHS[Number(m0.slice(5, 7)) - 1]} ${m0.slice(0, 4)}`, (d) => !!d && d >= r.today && d.slice(0, 7) === m0.slice(0, 7))),
        line('Später', (d) => !!d && d >= addMonths(first, 6)),
        line('Ohne Fälligkeit', (d) => !d),
      ];
      return { currency: c.currency, caption: c.caption, table: { columns: ['Zeitraum', 'Eingänge', 'Ausgänge', 'Saldo'], rows: lines.filter((x, i) => x.any || (i > 0 && i < 4)).map((x) => x.row) } };
    }
    case 'supplier-open':
      return { ...count(supplier), table: table(supplier.filter((x) => openAt(x, r.today, r.today))) };
    case 'supplier-amount':
      return amount(supplier);
    case 'quotes':
    case 'quotes-amount': {
      const q = rows.filter((x) => x.type === 'quote' && x.area !== 'purchase' && x.status === 'sent' && (!x.validUntil || x.validUntil >= r.today));
      if (r.metric.key === 'quotes-amount') return total(q, gross);
      return { value: q.length, table: { columns: ['Nummer', 'Kontakt', 'Gültig bis', 'Betrag'], rows: q.slice(0, TILE_LIMITS.rows).map((x) => ({ cells: [x.number || 'Entwurf', who(x), dmy(x.validUntil), money(gross(x), x.currency)] })) } };
    }
    default: {
      const TYPE: Record<string, string> = { quote: 'Offerte', order_confirmation: 'Auftragsbestätigung', delivery_note: 'Lieferschein', invoice: 'Rechnung', credit_note: 'Gutschrift', receipt: 'Quittung' };
      return { ...flow(r, rows, (x) => x.receiptDate, () => 1), parts: by(rows.filter((x) => inPeriod(r, x.receiptDate)), (x) => TYPE[x.type] ?? x.type) };
    }
  }
}
function payments(r: Run): Part {
  const rows = (r.f.payments ?? []).filter((x) => r.all || r.has(x.bankAccountId));
  if (r.metric.key === 'unassigned') {
    const open = rows.filter((x) => x.unassigned).sort((a, b) => b.date.localeCompare(a.date));
    return { value: open.length, table: { columns: ['Datum', 'Gegenseite', 'Betrag'], rows: open.slice(0, TILE_LIMITS.rows).map((x) => ({ cells: [dmy(x.date), x.counterparty || '–', money(x.amount, x.currency)] })) } };
  }
  if (r.metric.key === 'in-out') {
    const c = oneCurrency(rows.filter((x) => !x.reversal));
    const line = (sign: 1 | -1) => flow(r, c.rows.filter((x) => x.amount * sign > 0), (x) => x.date, (x) => Math.abs(x.amount)).series!.points;
    const [a, b] = [line(1), line(-1)];
    return { currency: c.currency, series: { names: ['Einnahmen', 'Ausgaben'], points: a.map((p, i) => ({ label: p.label, values: [p.values[0]!, b[i]!.values[0]!] })) } };
  }
  const out = r.metric.key === 'outgoing';
  const c = r.metric.key === 'incoming-count' ? { rows, currency: '', caption: '' } : oneCurrency(rows);
  const used = c.rows.filter((x) => !x.reversal && (out ? x.amount < 0 : x.amount > 0));
  return {
    ...flow(r, used, (x) => x.date, (x) => (r.metric.key === 'incoming-count' ? 1 : Math.abs(x.amount))),
    currency: c.currency,
    caption: c.caption,
    table: { columns: ['Datum', 'Von', 'Betrag'], rows: used.filter((x) => inPeriod(r, x.date)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, TILE_LIMITS.rows).map((x) => ({ cells: [dmy(x.date), x.counterparty || '–', money(Math.abs(x.amount), x.currency)] })) },
  };
}
/** verkaufte Artikelpositionen wie im Artikel-Dashboard: Rechnungen und Quittungen abzüglich Gutschriften */
const soldPositions = (rs: TileReceipt[]) =>
  asReceipts(rs)
    .filter((x) => live(x) && x.area !== 'purchase' && x.status !== 'cancelled' && ['invoice', 'receipt', 'credit_note'].includes(x.type))
    .flatMap((x) => x.positions.filter((p) => p.kind === 'article' && p.articleId).map((p) => ({ articleId: p.articleId!, contactId: x.contactId, date: x.receiptDate, currency: x.currency, quantity: (x.type === 'credit_note' ? -1 : 1) * (p.quantity ?? 0), amount: (x.type === 'credit_note' ? -1 : 1) * positionTotal(p) })));
function articles(r: Run): Part {
  const list = r.f.articles ?? [];
  if (r.metric.key === 'count') {
    const used = list.filter((x) => r.all || r.has(x.id)).map((x) => ({ ...x, day: zurichDay(x.createdAt) }));
    return { ...stock(r, (d) => used.filter((x) => x.day <= d).length), parts: by(used, (x) => (x.kind === 'service' ? 'Dienstleistungen' : 'Produkte')) };
  }
  const name = new Map(list.map((x) => [x.id, x.name]));
  const amount = r.metric.key === 'revenue';
  const all = soldPositions(r.f.receipts ?? []).filter((x) => r.all || r.has(x.articleId));
  const c = amount ? oneCurrency(all) : { rows: all, currency: '', caption: '' };
  const value = (x: (typeof all)[number]) => (amount ? x.amount : x.quantity);
  const parts = by(c.rows.filter((x) => inPeriod(r, x.date)), (x) => name.get(x.articleId) ?? 'Gelöschter Artikel', value).filter((x) => x.value > 0);
  return { ...flow(r, c.rows, (x) => x.date, value), currency: c.currency, caption: c.caption, parts, table: { columns: ['Artikel', amount ? 'Umsatz' : 'Menge'], rows: parts.slice(0, TILE_LIMITS.rows).map((p) => ({ cells: [p.label, amount ? money(p.value, c.currency) : String(p.value)] })) } };
}
function contacts(r: Run): Part {
  if (r.metric.key === 'top') {
    const names = r.f.contactNames ?? new Map<string, string>();
    const sales = asReceipts(r.f.receipts ?? []).filter((x) => live(x) && x.area === 'sales' && x.status !== 'cancelled' && (x.type === 'invoice' || x.type === 'credit_note') && x.contactId && inPeriod(r, x.receiptDate) && (r.all || r.has(r.f.contactBooks?.get(x.contactId))));
    const c = oneCurrency(sales);
    const parts = by(c.rows, (x) => names.get(x.contactId!) ?? 'Gelöschter Kontakt', (x) => (x.type === 'credit_note' ? -1 : 1) * receiptTotals(x).gross).filter((p) => p.value > 0);
    return { currency: c.currency, caption: c.caption, parts, table: { columns: ['Kunde', 'Umsatz'], rows: parts.slice(0, TILE_LIMITS.rows).map((p) => ({ cells: [p.label, money(p.value, c.currency)] })) } };
  }
  const used = (r.f.contacts ?? []).filter((x) => r.all || r.has(x.bookId)).map((x) => ({ ...x, day: zurichDay(x.createdAt), gone: x.deletedAt ? zurichDay(x.deletedAt) : null }));
  const now = used.filter((x) => !x.gone);
  if (r.metric.key === 'new')
    return { ...flow(r, now, (x) => x.day, () => 1), table: { columns: ['Kontakt', 'Erfasst'], rows: [...now].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, TILE_LIMITS.rows).map((x) => ({ cells: [x.name, dmy(x.day)] })) } };
  return { ...stock(r, (d) => used.filter((x) => x.day <= d && (!x.gone || x.gone > d)).length), parts: by(now, (x) => (x.kind === 'person' ? 'Personen' : 'Organisationen')) };
}
function agreements(r: Run): Part {
  const rows = (r.f.agreements ?? []).filter((x) => r.all || r.has(x.contactId));
  const activeAt = (x: (typeof rows)[number], d: IsoDate) => x.startDate <= d && (!x.endDate || x.endDate >= d);
  const active = rows.filter((x) => activeAt(x, r.today));
  if (r.metric.key === 'recurring') {
    const c = oneCurrency(rows);
    return { ...stock(r, (d) => sum(c.rows.filter((x) => activeAt(x, d)).map((x) => x.monthly))), currency: c.currency, caption: c.caption || 'ohne MWST' };
  }
  if (r.metric.key === 'active') return { ...stock(r, (d) => rows.filter((x) => activeAt(x, d)).length), parts: by(active, (x) => (x.interval === 'year' ? 'Jährlich' : 'Monatlich')) };
  const end = addDays(r.today, 90);
  const soon = active.filter((x) => x.endDate && x.endDate <= end).sort((a, b) => a.endDate!.localeCompare(b.endDate!));
  return { value: soon.length, table: { columns: ['Vertrag', 'Kunde', 'Endet'], rows: soon.slice(0, TILE_LIMITS.rows).map((x) => ({ cells: [`${x.number} ${x.title}`.trim(), (x.contactId && r.f.contactNames?.get(x.contactId)) || '–', dmy(x.endDate)] })) } };
}

/* ---- Überwachung */
/** Verlauf aus den gespeicherten Messwerten; mehrere Datensätze: bis drei einzeln, sonst zusammengefasst */
function sampled(r: Run, rows: { id: string; name: string; v: number | null }[], agg: 'max' | 'avg' | 'sum'): Part {
  const used = rows.filter((x) => r.all || r.has(x.id));
  const join = (xs: number[]) => (!xs.length ? null : agg === 'max' ? Math.max(...xs) : agg === 'sum' ? sum(xs) : Math.round(sum(xs) / xs.length));
  const now = used.filter((x): x is typeof x & { v: number } => x.v != null);
  const hist = (r.f.history ?? []).filter((h) => h.metric === r.metric.key && used.some((x) => x.id === h.subject));
  const end = Date.parse(r.now);
  const hours = r.period === 'last24h';
  const step = hours ? 3600_000 : 86400_000;
  const n = hours ? 24 : r.period === 'last30' ? 30 : 7;
  const keyOf = (t: number) => (hours ? String(Math.floor(t / step)) : zurichDay(new Date(t)));
  const buckets = Array.from({ length: n }, (_, i) => {
    const t = end - (n - 1 - i) * step;
    return { key: keyOf(t), label: hours ? hourFmt().format(new Date(Math.floor(t / step) * step)) : n <= 7 ? WEEKDAYS[(new Date(`${keyOf(t)}T12:00:00Z`).getUTCDay() + 6) % 7]! : `${Number(keyOf(t).slice(8, 10))}.` };
  });
  const cells = new Map<string, number[]>();
  for (const h of hist) {
    const k = `${h.subject}|${keyOf(Date.parse(h.at))}`;
    cells.set(k, [...(cells.get(k) ?? []), h.value]);
  }
  // Stunden bzw. Tage: Auslastung und Antwortzeit gemittelt, Anzahlen als letzter Stand
  const cell = (id: string, key: string) => {
    const xs = cells.get(`${id}|${key}`);
    return !xs?.length ? null : agg === 'sum' ? xs.at(-1)! : r1(sum(xs) / xs.length);
  };
  // öffentlich nie einzelne Namen: dann eine gemeinsame Linie
  const single = !r.isPublic && used.length > 1 && used.length <= 3;
  const series: TileData['series'] = single
    ? { names: used.map((x) => x.name), points: buckets.map((b) => ({ label: b.label, values: used.map((x) => cell(x.id, b.key)) })) }
    : one([r.metric.label], buckets.map((b) => ({ label: b.label, value: join(used.map((x) => cell(x.id, b.key)).filter((v): v is number => v != null)) })));
  const target = end - (hours ? 24 : n === 7 ? 7 * 24 : 30 * 24) * 3600_000;
  const back = used.map((x) => hist.filter((h) => h.subject === x.id && Math.abs(Date.parse(h.at) - target) <= 3 * 3600_000).sort((a, b) => Math.abs(Date.parse(a.at) - target) - Math.abs(Date.parse(b.at) - target))[0]?.value).filter((v): v is number => v != null);
  const caption = used.length > 1 ? (agg === 'max' ? `höchster Wert von ${used.length}` : agg === 'avg' ? `Durchschnitt von ${used.length}` : '') : '';
  return {
    value: join(now.map((x) => x.v)),
    compare: back.length === now.length ? join(back) : null,
    compareText: STOCK_BACK[r.period] ?? '',
    caption,
    series,
    parts: now.map((x) => ({ label: x.name, value: x.v })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, 'de-CH')),
  };
}
const upPart = (x: { name: string; up: boolean | null; response?: number | null }): TilePart => ({ label: x.name, value: x.up ? 1 : 0, health: x.up == null ? 'warning' : x.up ? 'ok' : 'critical', text: x.up == null ? 'Keine Daten' : x.up ? (x.response != null ? `${x.response} ms` : 'Online') : 'Ausfall' });
const HEALTH_RANK: Record<string, number> = { critical: 0, warning: 1, ok: 2 };
function online(rows: { name: string; up: boolean | null; response?: number | null }[]): Part {
  const known = rows.filter((x) => x.up != null);
  const down = known.filter((x) => !x.up).length;
  if (!known.length) return { value: null };
  return { value: known.length - down, of: known.length, caption: down ? `${down} ${down === 1 ? 'Ausfall' : 'Ausfälle'}` : 'kein Ausfall', health: down ? 'critical' : 'ok', parts: rows.map(upPart).sort((a, b) => HEALTH_RANK[a.health!]! - HEALTH_RANK[b.health!]! || a.label.localeCompare(b.label, 'de-CH')) };
}
const pct = (v: number | null) => (v == null ? '–' : `${Math.round(v)} %`);
function servers(r: Run): Part {
  const rows = (r.f.servers ?? []).filter((x) => r.all || r.has(x.id));
  const k = r.metric.key;
  if (k === 'online') return online(rows);
  if (k === 'overview')
    return { table: { columns: ['Server', 'CPU', 'RAM', 'Platte', 'Updates'], rows: rows.slice(0, TILE_LIMITS.rows).map((x) => ({ cells: [x.name, pct(x.cpu), pct(x.ram), pct(x.disk), x.updates == null ? '–' : String(x.updates)], health: x.up === false ? 'critical' : Math.max(x.ram ?? 0, x.disk ?? 0) >= 90 ? 'critical' : Math.max(x.cpu ?? 0, x.ram ?? 0, x.disk ?? 0) >= 80 ? 'warning' : 'ok' })) } };
  const f = k as 'cpu' | 'ram' | 'disk' | 'updates' | 'security';
  return sampled(r, rows.map((x) => ({ id: x.id, name: x.name, v: x[f] })), f === 'updates' || f === 'security' ? 'sum' : 'max');
}
function instances(r: Run): Part {
  const rows = (r.f.instances ?? []).filter((x) => r.all || r.has(x.id));
  if (r.metric.key === 'online') return online(rows);
  if (r.metric.key === 'response') return sampled(r, rows.map((x) => ({ id: x.id, name: x.name, v: x.response })), 'avg');
  if (r.metric.key === 'availability') {
    const rate = (xs: typeof rows, from: IsoDate, to: IsoDate) => {
      const d = xs.flatMap((x) => x.uptime.filter((u) => u.day >= from && u.day <= to));
      const total = sum(d.map((u) => u.total));
      return total ? r2((sum(d.map((u) => u.up)) / total) * 100) : null;
    };
    const bs = tileBuckets(r.period, r.today);
    const prev = tilePrevious(r.period, r.today);
    return {
      value: rate(rows, bs[0]!.from, r.today),
      compare: rate(rows, prev.from, prev.to),
      compareText: prev.text,
      series: one([r.metric.label], bs.map((b) => ({ label: b.label, value: rate(rows, b.from, b.to) }))),
      parts: rows.flatMap((x) => { const v = rate([x], bs[0]!.from, r.today); return v == null ? [] : [{ label: x.name, value: v }]; }).sort((a, b) => a.value - b.value),
    };
  }
  const wp = rows.filter((x) => x.wpUpdates != null).map((x) => ({ label: x.name, value: x.wpUpdates! })).sort((a, b) => b.value - a.value);
  return { value: wp.length ? sum(wp.map((x) => x.value)) : null, parts: wp, table: { columns: ['Website', 'Updates'], rows: wp.slice(0, TILE_LIMITS.rows).map((x) => ({ cells: [x.label, String(x.value)] })) } };
}
function reachability(r: Run): Part {
  const rows = (r.f.monitors ?? []).filter((x) => r.all || r.has(x.id));
  return r.metric.key === 'online' ? online(rows) : sampled(r, rows.map((x) => ({ id: x.id, name: x.name, v: x.response })), 'avg');
}
function updates(r: Run): Part {
  const rows = (r.f.hosts ?? []).filter((x) => r.all || r.has(x.id));
  if (r.metric.key === 'reboot') {
    const need = rows.filter((x) => x.reboot);
    return { value: need.length, of: null, caption: `von ${rows.length} Hosts`, table: { columns: ['Host', 'Updates', 'Sicherheit'], rows: need.slice(0, TILE_LIMITS.rows).map((x) => ({ cells: [x.name, String(x.updates ?? '–'), String(x.security ?? '–')] })) } };
  }
  const f = r.metric.key as 'updates' | 'security';
  return {
    ...sampled(r, rows.map((x) => ({ id: x.id, name: x.name, v: x[f] })), 'sum'),
    table: { columns: ['Host', 'Updates', 'Sicherheit'], rows: [...rows].sort((a, b) => (b.security ?? 0) - (a.security ?? 0) || (b.updates ?? 0) - (a.updates ?? 0)).slice(0, TILE_LIMITS.rows).map((x) => ({ cells: [x.name, String(x.updates ?? '–'), String(x.security ?? '–')], health: x.security ? 'warning' : 'ok' })) },
  };
}
function security(r: Run): Part {
  const s = r.f.security;
  if (!s) return { value: null };
  if (r.metric.key === 'levels') return { parts: s.levels };
  if (r.metric.key === 'rules') return { parts: s.rules, table: { columns: ['Meldung', 'Anzahl'], rows: s.rules.slice(0, TILE_LIMITS.rows).map((x) => ({ cells: [x.label, String(x.value)] })) } };
  if (r.metric.key === 'agents') return s.agents ? { value: s.agents[0], of: s.agents[1], health: s.agents[0] < s.agents[1] ? 'warning' : 'ok' } : { value: null };
  return { ...sampled({ ...r, all: true }, [{ id: '', name: '', v: r.metric.key === 'critical' ? s.critical : s.high }], 'sum') };
}
const SEVERITY: Record<string, [string, TileHealth]> = { critical: ['Kritisch', 'critical'], warning: ['Warnung', 'warning'], info: ['Info', 'ok'] };
function since(iso: string, now: string): string {
  const min = Math.max(0, Math.round((Date.parse(now) - Date.parse(iso)) / 60_000));
  return min < 60 ? `seit ${min} Min.` : min < 48 * 60 ? `seit ${Math.round(min / 60)} Std.` : `seit ${Math.round(min / 1440)} Tagen`;
}
function incidents(r: Run): Part {
  const rows = r.f.incidents ?? [];
  if (r.metric.key === 'new') return flow(r, rows, (x) => zurichDay(x.createdAt), () => 1);
  const open = rows.filter((x) => x.open).sort((a, b) => HEALTH_RANK[SEVERITY[a.severity]?.[1] ?? 'ok']! - HEALTH_RANK[SEVERITY[b.severity]?.[1] ?? 'ok']! || b.createdAt.localeCompare(a.createdAt));
  const crit = open.filter((x) => x.severity === 'critical').length;
  return {
    value: open.length,
    caption: open.length ? `${crit} kritisch` : 'alles ruhig',
    health: crit ? 'critical' : open.some((x) => x.severity === 'warning') ? 'warning' : 'ok',
    parts: r.metric.names && open.length ? open.map((x) => ({ label: x.summary, value: 1, health: SEVERITY[x.severity]?.[1] ?? 'ok', text: since(x.createdAt, r.now) })) : [],
    table: { columns: ['Vorfall', 'Schwere', 'Seit'], rows: open.slice(0, TILE_LIMITS.rows).map((x) => ({ cells: [x.summary, SEVERITY[x.severity]?.[0] ?? x.severity, since(x.createdAt, r.now)], health: SEVERITY[x.severity]?.[1] ?? 'ok' })) },
  };
}
const SNAPSHOT: Record<string, string> = { database: 'Datenbank', storage: 'Dateien', 'pocket-id': 'Anmeldung', rustdesk: 'Fernwartung' };
function backups(r: Run): Part {
  const b = r.f.backups;
  if (!b) return { value: null };
  if (r.metric.key === 'age') {
    if (!b.lastAt) return { value: null };
    const h = Math.max(0, (Date.parse(r.now) - Date.parse(b.lastAt)) / 3600_000);
    return { value: h < 10 ? r1(h) : Math.round(h), caption: `${zurichDay(b.lastAt) === r.today ? 'heute' : dmy(zurichDay(b.lastAt))} ${hourFmt().format(new Date(b.lastAt))}`, health: h > 50 ? 'critical' : h > 26 ? 'warning' : 'ok' };
  }
  if (r.metric.key === 'snapshots') return { value: b.snapshots.length, parts: by(b.snapshots, (x) => SNAPSHOT[x.source] ?? x.source) };
  const ok = b.websites.filter((x) => x.health === 'ok').length;
  return b.websites.length ? { value: ok, of: b.websites.length, health: b.websites.some((x) => x.health === 'critical') ? 'critical' : ok < b.websites.length ? 'warning' : 'ok', parts: b.websites.map((x) => ({ label: x.name, value: x.health === 'ok' ? 1 : 0, health: x.health, text: x.text })) } : { value: null };
}
const PLATFORM: Record<string, string> = { darwin: 'macOS', windows: 'Windows', ios: 'iOS', ipados: 'iPadOS', android: 'Android', chrome: 'ChromeOS' };
function devices(r: Run): Part {
  const rows = (r.f.devices ?? []).filter((x) => r.all || r.has(x.contactId));
  if (r.metric.key === 'platform') return { parts: by(rows, (x) => PLATFORM[x.platform] ?? 'Linux') };
  if (r.metric.key === 'vulnerabilities') {
    const known = rows.filter((x) => x.vulnerabilities != null);
    return { value: known.length ? sum(known.map((x) => x.vulnerabilities!)) : null, parts: known.map((x) => ({ label: x.name, value: x.vulnerabilities! })).sort((a, b) => b.value - a.value) };
  }
  const on = rows.filter((x) => x.online).length;
  return { value: on, of: rows.length, parts: [...rows].sort((a, b) => Number(a.online) - Number(b.online) || a.name.localeCompare(b.name, 'de-CH')).map((x) => ({ label: x.name, value: x.online ? 1 : 0, health: x.online ? 'ok' : 'warning', text: x.online ? 'Online' : 'Offline' })) };
}

/* ---- Arbeit */
const AREA: Record<string, string> = { files: 'Dateien', images: 'Bilder', videos: 'Videos', projects: 'Projekte', support: 'Support', emails: 'E-Mails', business: 'Business', office: 'Office', dms: 'DMS' };
export const TILE_FILE_AREAS: Named[] = Object.entries(AREA).map(([id, name]) => ({ id, name }));
export const fileKind = (mime: string) => (mime === 'application/pdf' ? 'PDF' : mime.startsWith('image/') ? 'Bilder' : mime.startsWith('video/') ? 'Videos' : /word|sheet|excel|presentation|powerpoint|opendocument|text\//.test(mime) ? 'Dokumente' : 'Andere');
function files(r: Run): Part {
  const used = (r.f.files ?? []).filter((x) => r.all || r.has(x.area)).map((x) => ({ ...x, day: zurichDay(x.createdAt), gone: x.deletedAt ? zurichDay(x.deletedAt) : null }));
  const now = used.filter((x) => !x.gone);
  const at = (d: IsoDate) => used.filter((x) => x.day <= d && (!x.gone || x.gone > d));
  if (r.metric.key === 'new') return flow(r, now, (x) => x.day, () => 1);
  if (r.metric.key === 'recent') return { table: { columns: ['Datei', 'Geändert'], rows: [...now].sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt)).slice(0, TILE_LIMITS.rows).map((x) => ({ cells: [x.name, dmy(zurichDay(x.modifiedAt))] })) } };
  const size = r.metric.key === 'size';
  return { ...stock(r, (d) => (size ? sum(at(d).map((x) => x.size)) : at(d).length)), parts: by(now, (x) => fileKind(x.mime), (x) => (size ? x.size : 1)) };
}
const PRIO: [string, string][] = [['urgent', 'Dringend'], ['high', 'Hoch'], ['normal', 'Normal'], ['low', 'Niedrig']];
function dueText(d: IsoDate, today: IsoDate): string {
  const n = daysBetween(today, d);
  return n === 0 ? 'heute' : n === 1 ? 'morgen' : n === -1 ? 'seit gestern' : n < 0 ? `seit ${-n} Tagen` : n < 7 ? `in ${n} Tagen` : dmy(d);
}
function tickets(r: Run): Part {
  const rows = (r.f.tickets ?? []).filter((x) => r.all || r.has(x.groupId)).map((x) => ({ ...x, day: zurichDay(x.createdAt), end: x.closedAt ? zurichDay(x.closedAt) : null }));
  const open = rows.filter((x) => x.status !== 'closed');
  const late = open.filter((x) => x.dueDate && x.dueDate < r.today);
  const label = (x: (typeof rows)[number]) => [x.number, x.subject].filter(Boolean).join(' · ');
  const order = (xs: typeof rows) => [...xs].sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9') || a.createdAt.localeCompare(b.createdAt));
  const health = (x: (typeof rows)[number]): TileHealth => (x.dueDate && x.dueDate < r.today ? 'critical' : x.dueDate && x.dueDate <= addDays(r.today, 1) ? 'warning' : 'ok');
  const STATUS: Record<string, string> = { open: 'Neu', in_progress: 'In Arbeit', waiting: 'Wartet' };
  const table = (xs: typeof rows): TileData['table'] => ({ columns: ['Ticket', 'Status', 'Fällig'], rows: order(xs).slice(0, TILE_LIMITS.rows).map((x) => ({ cells: [label(x), STATUS[x.status] ?? '', x.dueDate ? dueText(x.dueDate, r.today) : '–'], health: health(x) })) });
  switch (r.metric.key) {
    case 'open':
      return { ...stock(r, (d) => (d >= r.today ? open.length : rows.filter((x) => x.day <= d && (x.status !== 'closed' || (!!x.end && x.end > d))).length)), parts: Object.entries(STATUS).map(([k, l]) => ({ label: l, value: open.filter((x) => x.status === k).length })), table: table(open) };
    case 'new':
      return flow(r, rows, (x) => x.day, () => 1);
    case 'closed':
      return flow(r, rows.filter((x) => x.status === 'closed'), (x) => x.end, () => 1);
    case 'flow': {
      const a = flow(r, rows.filter((x) => x.status === 'closed'), (x) => x.end, () => 1).series!.points;
      const b = flow(r, rows, (x) => x.day, () => 1).series!.points;
      return { series: { names: ['Erledigt', 'Neu'], points: a.map((p, i) => ({ label: p.label, values: [p.values[0]!, b[i]!.values[0]!] })) } };
    }
    case 'unread': {
      const xs = open.filter((x) => x.status === 'open').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      return { value: xs.length, caption: xs[0] ? `ältestes ${since(xs[0].createdAt, r.now)}` : 'nichts offen' };
    }
    case 'overdue':
      return { value: late.length, caption: `von ${open.length} offenen`, table: table(late) };
    case 'due': {
      const xs = open.filter((x) => x.dueDate);
      return { parts: order(xs).slice(0, TILE_LIMITS.parts).map((x) => ({ label: label(x), value: 1, health: health(x), text: dueText(x.dueDate!, r.today) })), table: table(xs) };
    }
    case 'priority':
      return { parts: PRIO.map(([k, l]) => ({ label: l, value: open.filter((x) => x.priority === k).length })) };
    default: {
      const name = new Map(r.f.subjects.map((s) => [s.id, s.name]));
      return { parts: by(open, (x) => (x.groupId && name.get(x.groupId)) || 'Ohne Gruppe') };
    }
  }
}
function projects(r: Run): Part {
  const rows = (r.f.projects ?? []).filter((x) => r.all || r.has(x.id));
  const running = rows.filter((x) => x.status === 'in_progress');
  const late = rows.filter((x) => x.status !== 'done' && x.dueDate && x.dueDate < r.today);
  const isLate = (x: (typeof rows)[number]) => late.includes(x);
  const table = (xs: typeof rows): TileData['table'] => ({ columns: ['Projekt', 'Fällig', 'Fortschritt'], rows: [...xs].sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9')).slice(0, TILE_LIMITS.rows).map((x) => ({ cells: [x.name, dmy(x.dueDate), `${x.progress} %`], health: isLate(x) ? 'critical' : 'ok' })) });
  if (r.metric.key === 'running') return { value: running.length, caption: late.length ? `${late.length} überfällig` : '', table: table(running) };
  if (r.metric.key === 'overdue') return { value: late.length, table: table(late) };
  if (r.metric.key === 'state') return { parts: ([['planned', 'Geplant'], ['in_progress', 'In Arbeit'], ['on_hold', 'Pausiert'], ['done', 'Abgeschlossen']] as const).map(([k, l]) => ({ label: l, value: rows.filter((x) => x.status === k).length })) };
  const shown = r.all ? running : rows;
  return { value: shown.length ? Math.round(sum(shown.map((x) => x.progress)) / shown.length) : null, caption: shown.length > 1 ? `Durchschnitt von ${shown.length}` : '', parts: [...shown].sort((a, b) => b.progress - a.progress).map((x) => ({ label: x.name, value: x.progress, health: isLate(x) ? 'critical' : 'ok', text: `${x.progress} %` })) };
}
function tasks(r: Run): Part {
  const rows = (r.f.tasks ?? []).filter((x) => x.status !== 'done' && (r.all || r.has(x.projectId)));
  const late = rows.filter((x) => x.dueDate && x.dueDate < r.today);
  const table = (xs: typeof rows): TileData['table'] => ({ columns: ['Aufgabe', 'Fällig'], rows: [...xs].sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9')).slice(0, TILE_LIMITS.rows).map((x) => ({ cells: [x.title, x.dueDate ? dueText(x.dueDate, r.today) : '–'], health: x.dueDate && x.dueDate < r.today ? 'critical' : 'ok' })) });
  if (r.metric.key === 'open') return { value: rows.length, caption: late.length ? `${late.length} überfällig` : '', parts: [{ label: 'Offen', value: rows.filter((x) => x.status === 'open').length }, { label: 'In Arbeit', value: rows.filter((x) => x.status === 'in_progress').length }], table: table(rows) };
  if (r.metric.key === 'overdue') return { value: late.length, table: table(late) };
  const [from, to] = weekRange(r.today);
  const week = rows.filter((x) => x.dueDate && x.dueDate >= from && x.dueDate <= to);
  return { value: week.length, caption: `bis ${dm(to)}`, table: table(week) };
}
function time(r: Run): Part {
  const rows = (r.f.time ?? []).filter((x) => r.all || r.has(x.userId));
  const user = new Map(r.f.subjects.map((s) => [s.id, s.name]));
  const h = (x: { minutes: number }) => x.minutes / 60;
  const yes = rows.filter((x) => x.billable);
  const round = (p: Part): Part => ({ ...p, value: r1(p.value ?? 0), compare: r1(p.compare ?? 0), series: { names: p.series!.names, points: p.series!.points.map((x) => ({ label: x.label, values: x.values.map((v) => r1(v ?? 0)) })) } });
  const a = round(flow(r, yes, (x) => x.date, h, 'Verrechenbar'));
  if (r.metric.key === 'projects') return { parts: by(rows.filter((x) => inPeriod(r, x.date)), (x) => x.project || 'Ohne Projekt', h).map((p) => ({ ...p, value: r1(p.value) })) };
  if (r.metric.key === 'share') {
    const t = round(flow(r, rows, (x) => x.date, h));
    const share = (x: number | null | undefined, y: number | null | undefined) => (y ? Math.round(((x ?? 0) / y) * 100) : null);
    return { value: share(a.value, t.value), compare: share(a.compare, t.compare), compareText: a.compareText, series: one([r.metric.label], t.series!.points.map((p, i) => ({ label: p.label, value: share(a.series!.points[i]!.values[0], p.values[0]) }))) };
  }
  const used = r.metric.key === 'billable' ? yes : rows;
  const parts = by(used.filter((x) => inPeriod(r, x.date)), (x) => (x.userId && user.get(x.userId)) || '–', h).map((p) => ({ ...p, value: r1(p.value) }));
  if (r.metric.key === 'billable') return { ...a, parts };
  const no = round(flow(r, rows.filter((x) => !x.billable), (x) => x.date, h)).series!.points;
  return { ...round(flow(r, rows, (x) => x.date, h)), caption: `${a.value} Std. verrechenbar`, stack: { names: ['Verrechenbar', 'Intern'], points: a.series!.points.map((p, i) => ({ label: p.label, values: [p.values[0]!, no[i]!.values[0]!] })) }, parts } as Part;
}
function calendar(r: Run): Part {
  const rows = (r.f.appointments ?? []).filter((x) => r.all || x.userIds.some((u) => r.has(u))).sort((a, b) => a.startDate.localeCompare(b.startDate) || (a.startTime ?? '').localeCompare(b.startTime ?? ''));
  const today = rows.filter((x) => x.startDate <= r.today && x.endDate >= r.today);
  const next = r.metric.key === 'today' ? today : rows.filter((x) => x.endDate >= r.today);
  return { value: today.length, table: { columns: ['Termin', 'Wann', 'Ort'], rows: next.slice(0, TILE_LIMITS.rows).map((x) => ({ cells: [x.title, `${x.startDate <= r.today ? 'heute' : dm(x.startDate)}${x.startTime ? ` ${x.startTime}` : ''}`, x.location || '–'] })) } };
}
function inventory(r: Run): Part {
  const rows = (r.f.inventory ?? []).filter((x) => r.all || r.has(x.categoryId));
  if (r.metric.key === 'state') return { parts: by(rows, (x) => x.status) };
  const days = rows.map((x) => zurichDay(x.createdAt));
  return stock(r, (d) => days.filter((x) => x <= d).length);
}

const COMPUTE: Record<string, (r: Run) => Part> = { receipts, payments, articles, contacts, agreements, servers, instances, reachability, updates, security, incidents, backups, devices, files, tickets, projects, tasks, time, calendar, inventory };

/** Ampel aus den Grenzwerten der Kachel */
export function thresholdHealth(v: number | null, t: Pick<DisplayTileInput, 'better' | 'warn' | 'crit'>): TileHealth | null {
  if (v == null || (t.warn == null && t.crit == null)) return null;
  const hit = (limit: number | null) => limit != null && (t.better === 'less' ? v >= limit : v <= limit);
  return hit(t.crit) ? 'critical' : hit(t.warn) ? 'warning' : 'ok';
}

const NOTHING: Pick<TileData, 'series' | 'parts' | 'table'> = { series: { names: [], points: [] }, parts: [], table: { columns: [], rows: [] } };
/** nur, was der Typ zeigt: Namen aus anderen Darstellungen verlassen den Server nicht */
function only(d: TileData & { stack?: TileData['series'] }, needs: TileShape): TileData {
  const { stack, ...x } = d;
  const seriesOf = needs === 'stack' ? (stack ?? NOTHING.series) : x.series;
  return {
    ...x,
    // Zahl: kleiner Verlauf unter dem Wert, ohne Bezeichnungen und nur als eine Linie
    series: needs === 'series' || needs === 'stack' ? seriesOf : needs === 'value' && x.series.names.length === 1 ? { names: [''], points: x.series.points.map((p) => ({ label: '', values: p.values })) } : NOTHING.series,
    parts: needs === 'parts' || needs === 'share' || needs === 'status' ? x.parts.slice(0, TILE_LIMITS.parts) : [],
    table: needs === 'table' ? { columns: x.table.columns, rows: x.table.rows.slice(0, TILE_LIMITS.rows) } : NOTHING.table,
  };
}
const hasData = (d: TileData, needs: TileShape) =>
  needs === 'value' ? d.value != null : needs === 'series' || needs === 'stack' ? d.series.points.some((p) => p.values.some((v) => v != null)) : needs === 'weather' ? !!d.weather : true;

/** Werte einer Kachel für ihren Typ, fertig für den Bildschirm */
export function tileData(t: DisplayTileInput, facts: TileFacts, ctx: TileContext): TileData {
  const src = tileSource(t.source);
  const metric = tileMetric(t.source, t.metric);
  const needs = TILE_TYPES.find((x) => x.key === t.type)?.needs;
  if (!src || !metric || !needs) return { ...emptyTileData(), state: 'nodata', message: 'Diese Datenquelle gibt es nicht.' };
  const base = emptyTileData(metric.unit);
  if (ctx.isPublic && publicBlock(t, facts.publicCameras)) return { ...base, state: 'blocked', message: 'Auf öffentlichen Bildschirmen gesperrt' };
  if (needs === 'clock' || needs === 'text') return base;
  if (needs === 'weather') {
    const w = facts.weather;
    return w?.current ? { ...base, weather: { place: w.place.name, temperature: w.current.temperature, code: w.current.code, isDay: w.current.isDay } } : { ...base, state: 'nodata', message: w?.enabled === false ? 'Wetter ist ausgeschaltet' : 'Keine Wetterdaten' };
  }
  // gewählte Datensätze, die es nicht mehr gibt: klar sagen statt still falsche Zahlen zeigen
  const known = new Set(facts.subjects.map((s) => s.id));
  const gone = t.subjects.filter((s) => !known.has(s.id));
  const chosen = new Set(t.subjects.map((s) => s.id));
  if (gone.length) return { ...base, state: 'missing', message: ctx.isPublic ? 'Datenquelle gibt es nicht mehr' : `${src.subject?.one ?? 'Datensatz'} „${gone.map((s) => s.label).join('“, „')}“ gibt es nicht mehr` };
  if (needs === 'camera') {
    const images = t.subjects.flatMap((c) => {
      const x = facts.cameras?.find((k) => k.id === c.id);
      return x?.image ? [{ label: ctx.isPublic ? '' : facts.subjects.find((k) => k.id === c.id)!.name, src: x.image, time: hourFmt().format(new Date(x.at)) }] : [];
    });
    return images.length ? { ...base, images } : { ...base, state: 'nodata', message: 'Kein Kamerabild' };
  }
  const run: Run = { f: facts, metric, period: t.period, today: zurichDay(ctx.now), now: ctx.now, isPublic: !!ctx.isPublic, all: !chosen.size, has: (id) => !!id && chosen.has(id) };
  const raw = COMPUTE[src.key]!(run);
  // Vorfälle: Balken und Donut nach Quelle, Statusliste je Vorfall
  if (src.key === 'incidents' && metric.key === 'open' && needs !== 'status') raw.parts = by((facts.incidents ?? []).filter((x) => x.open), (x) => x.source);
  const d = only({ ...base, ...raw } as TileData & { stack?: TileData['series'] }, needs);
  if (!hasData(d, needs)) return { ...base, state: 'nodata', message: metric.kind === 'sampled' && needs === 'series' ? 'Verlauf wird ab jetzt gespeichert' : 'Keine Daten' };
  const parts = d.parts.map((p) => ({ ...p, health: thresholdHealth(p.value, t) ?? p.health ?? null }));
  return { ...d, compare: t.compare ? d.compare : null, compareText: t.compare ? d.compareText : '', health: thresholdHealth(d.value, t) ?? d.health, parts: needs === 'status' ? parts.map((p) => ({ ...p, health: p.health ?? 'ok' })) : parts };
}
export const tileView = (t: DisplayTileInput, facts: TileFacts, ctx: TileContext): TileView => ({ type: t.type, source: t.source, title: tileTitle(t), better: t.better, warn: t.warn, crit: t.crit, target: t.target, text: t.text, data: tileData(t, facts, ctx) });

/** Vorschau: dieselben Einstellungen in jedem passenden Typ */
export function tilePreviews(t: DisplayTileInput, facts: TileFacts, ctx: TileContext): TileView[] {
  const metric = tileMetric(t.source, t.metric);
  if (!metric) return [];
  return tileTypesFor(metric).map((x) => {
    const periods = tilePeriodsFor(metric, x.key);
    return tileView({ ...t, type: x.key, period: !periods.length || periods.includes(t.period) ? t.period : 'last7' }, facts, ctx);
  });
}

export const tileHealthOf = (h: MonitorHealth | undefined): TileHealth | null => (h === 'ok' || h === 'warning' || h === 'critical' ? h : null);
