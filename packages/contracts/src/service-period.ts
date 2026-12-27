import type { IsoDate } from './common';
import type { ReceiptInput } from './domain';

/**
 * Leistungszeitraum immer als Monat und Jahr (27.12.2026, Reiny, Regel 138): „Dezember 2026“, über mehrere Monate
 * „Oktober bis Dezember 2026“ bzw. „November 2026 bis Januar 2027“. Gespeichert bleiben Tage (von/bis).
 */
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];

/** Fortlaufende Nummer des Monats; so lassen sich Monate zählen und vergleichen */
const monthIndex = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;
const dayOf = (d: string) => Number(d.slice(8, 10));
const lastDay = (index: number) => new Date(Date.UTC(Math.floor(index / 12), (index % 12) + 1, 0)).getUTCDate();
const isoOf = (index: number, day: number): IsoDate => `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

const firstDate = (index: number) => isoOf(index, 1);
const lastDate = (index: number) => isoOf(index, lastDay(index));

/** Letzter genannter Monat. Ganze Monate ab einem beliebigen Tag (20.12.–19.1.) zählen als so viele Monate, wie sie dauern. */
function lastMonth(from: IsoDate, to: IsoDate): number {
  const start = monthIndex(from);
  const end = monthIndex(to);
  const next = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  const nextIndex = monthIndex(next);
  // Monatsende: 31.1. → 28.2. → 31.3. sind ebenfalls ganze Monate
  const same = dayOf(next) === dayOf(from) || (dayOf(next) < dayOf(from) && dayOf(next) === lastDay(nextIndex)) || (dayOf(next) > dayOf(from) && dayOf(from) === lastDay(start));
  return nextIndex > start && same ? nextIndex - 1 : end;
}

/** „Dezember 2026“, „Oktober bis Dezember 2026“, „November 2026 bis Januar 2027“ */
export function monthRangeText(from: IsoDate, to: IsoDate): string {
  const a = monthIndex(from);
  const b = Math.max(a, lastMonth(from, to));
  const name = (i: number) => MONTHS[i % 12]!;
  const year = (i: number) => Math.floor(i / 12);
  if (a === b) return `${name(a)} ${year(a)}`;
  return year(a) === year(b) ? `${name(a)} bis ${name(b)} ${year(b)}` : `${name(a)} ${year(a)} bis ${name(b)} ${year(b)}`;
}

/** Leistungszeitraum eines Belegs als Text; leer = keiner angegeben. */
export function servicePeriodText(r: Pick<ReceiptInput, 'servicePeriod' | 'serviceFrom' | 'serviceTo'>): string {
  const from = r.serviceFrom || r.serviceTo;
  const to = r.serviceTo || r.serviceFrom;
  if (from && to) return monthRangeText(from, to);
  return /^\d{4}-\d{2}$/.test(r.servicePeriod) ? monthRangeText(`${r.servicePeriod}-01`, lastDate(monthIndex(r.servicePeriod))) : r.servicePeriod;
}

type ServicePeriod = Pick<ReceiptInput, 'servicePeriod' | 'serviceFrom' | 'serviceTo'>;
export const NO_SERVICE_PERIOD: ServicePeriod = { servicePeriod: '', serviceFrom: null, serviceTo: null };

/** Ganze Kalendermonate, in denen die Tage `from` bis `to` liegen */
export function wholeMonths(from: IsoDate, to: IsoDate = from): ServicePeriod {
  const a = monthIndex(from);
  const b = monthIndex(to);
  return { servicePeriod: a === b ? from.slice(0, 7) : '', serviceFrom: firstDate(a), serviceTo: lastDate(b) };
}

/** Monat vor dem ersten bzw. nach dem letzten Monat des Zeitraums; ohne Zeitraum vom heutigen Monat aus */
export function stepServicePeriod(r: ServicePeriod, step: 1 | -1, today: IsoDate): ServicePeriod {
  const from = r.serviceFrom || r.serviceTo || (r.servicePeriod ? `${r.servicePeriod}-01` : today);
  const index = step < 0 ? monthIndex(from) - 1 : lastMonth(from, r.serviceTo || from) + 1;
  return wholeMonths(firstDate(index));
}

const yearOf = (y: string, today: string) => (y.length === 4 ? Number(y) : Math.floor(Number(today.slice(0, 4)) / 100) * 100 + Number(y));

/** Ein Monat aus der Eingabe: „Dezember 2026“, „Dez 26“, „12.2026“, „2026-12“, „Dezember“ (Jahr offen) */
function parseMonth(text: string, today: string): { month: number; year: number | null } | null {
  let m = /^(\d{1,2})[./](\d{4}|\d{2})$/.exec(text);
  let month = m ? Number(m[1]) : 0;
  let year = m ? m[2]! : '';
  if (!m && (m = /^(\p{L}{3,})\.?(?:\s*(\d{4}|\d{2}))?$/u.exec(text))) {
    const name = m[1]!.replace('ae', 'ä');
    month = MONTHS.findIndex((x) => x.toLowerCase().startsWith(name)) + 1;
    year = m[2] ?? '';
  }
  if (month < 1 || month > 12) return null;
  const y = year ? yearOf(year, today) : null;
  return y !== null && y < 1000 ? null : { month, year: y };
}

/** Eingabe im Feld → Zeitraum in ganzen Monaten; leer = keiner, null = nicht verstanden. */
export function parseServicePeriod(text: string, today: IsoDate): ServicePeriod | null {
  const t = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!t) return NO_SERVICE_PERIOD;
  const parts = t.replace(/\b(\d{4})-(\d{1,2})\b/g, '$2.$1').split(/ bis | ?[–—-] ?/);
  if (parts.length > 2) return null;
  const first = parseMonth(parts[0]!, today);
  const last = parts.length === 2 ? parseMonth(parts[1]!, today) : first;
  if (!first || !last) return null;
  const endYear = last.year ?? first.year ?? Number(today.slice(0, 4));
  // „November bis Februar 2027“ beginnt im Vorjahr
  const startYear = first.year ?? (first.month > last.month ? endYear - 1 : endYear);
  const a = startYear * 12 + first.month - 1;
  const b = endYear * 12 + last.month - 1;
  return b < a ? null : wholeMonths(firstDate(a), firstDate(b));
}
