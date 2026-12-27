/**
 * Bürozeiten für die SLA-Uhr (Reiny 22.12.2026, „so wie es in der Schweiz üblich ist“): Die Uhr läuft nur an
 * Arbeitstagen innerhalb der Bürozeit (Vorgabe Montag bis Freitag, 8 bis 17 Uhr, Ortszeit der Installation) und steht an
 * den gewählten Feiertagen. Ersetzt „rund um die Uhr“ vom 20.12.2026. Reine Funktionen – gemeinsam für Server und Mock.
 */
import { perTimeZone } from './region';
import type { IsoDateTime } from './common';


/** Feiertage der Schweiz (Bund und häufige kantonale); die Auswahl gilt für die ganze Installation */
export const SLA_HOLIDAYS = [
  { key: 'neujahr', label: 'Neujahr (1. Januar)' },
  { key: 'berchtoldstag', label: 'Berchtoldstag (2. Januar)' },
  { key: 'josefstag', label: 'Josefstag (19. März)' },
  { key: 'karfreitag', label: 'Karfreitag' },
  { key: 'ostermontag', label: 'Ostermontag' },
  { key: 'tag_der_arbeit', label: 'Tag der Arbeit (1. Mai)' },
  { key: 'auffahrt', label: 'Auffahrt' },
  { key: 'pfingstmontag', label: 'Pfingstmontag' },
  { key: 'fronleichnam', label: 'Fronleichnam' },
  { key: 'bundesfeiertag', label: 'Bundesfeiertag (1. August)' },
  { key: 'maria_himmelfahrt', label: 'Mariä Himmelfahrt (15. August)' },
  { key: 'allerheiligen', label: 'Allerheiligen (1. November)' },
  { key: 'maria_empfaengnis', label: 'Mariä Empfängnis (8. Dezember)' },
  { key: 'weihnachten', label: 'Weihnachten (25. Dezember)' },
  { key: 'stephanstag', label: 'Stephanstag (26. Dezember)' },
] as const;
export type SlaHolidayKey = (typeof SLA_HOLIDAYS)[number]['key'];

export const SLA_WEEKDAYS = [
  { day: 1, label: 'Mo' },
  { day: 2, label: 'Di' },
  { day: 3, label: 'Mi' },
  { day: 4, label: 'Do' },
  { day: 5, label: 'Fr' },
  { day: 6, label: 'Sa' },
  { day: 7, label: 'So' },
] as const;

export interface SlaCalendar {
  /** Arbeitstage 1 = Montag … 7 = Sonntag */
  days: number[];
  /** Beginn und Ende der Bürozeit „HH:MM“ (Ende bis „24:00“) */
  start: string;
  end: string;
  holidays: SlaHolidayKey[];
}

/** Vorgabe: Montag bis Freitag 8–17 Uhr, Feiertage wie in den meisten Deutschschweizer Kantonen */
export const SLA_DEFAULT_CALENDAR: SlaCalendar = {
  days: [1, 2, 3, 4, 5],
  start: '08:00',
  end: '17:00',
  holidays: ['neujahr', 'berchtoldstag', 'karfreitag', 'ostermontag', 'auffahrt', 'pfingstmontag', 'bundesfeiertag', 'weihnachten', 'stephanstag'],
};

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Länge eines Arbeitstags in Minuten */
export const slaDayMinutes = (c: SlaCalendar) => minutesOf(c.end) - minutesOf(c.start);

export function slaCalendarIssues(c: Partial<SlaCalendar>): string[] {
  const e: string[] = [];
  const keys = new Set<string>(SLA_HOLIDAYS.map((h) => h.key));
  if (!Array.isArray(c.days) || !c.days.length || c.days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) e.push('Mindestens ein Arbeitstag ist nötig.');
  if (typeof c.start !== 'string' || typeof c.end !== 'string' || !TIME_RE.test(c.start) || !TIME_RE.test(c.end)) e.push('Bürozeit im Format HH:MM angeben.');
  else if (minutesOf(c.end) <= minutesOf(c.start)) e.push('Das Ende der Bürozeit muss nach dem Beginn liegen.');
  if (!Array.isArray(c.holidays) || c.holidays.some((h) => !keys.has(h))) e.push('Unbekannter Feiertag.');
  return e;
}

/** Ostersonntag (gregorianisch, Algorithmus nach Meeus/Jones/Butcher) als [Monat, Tag] */
function easter(y: number): [number, number] {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  return [month, ((h + l - 7 * m + 114) % 31) + 1];
}
const ymd = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const shift = (y: number, m: number, d: number, days: number) => {
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return ymd(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
};

/** Daten (JJJJ-MM-TT) der gewählten Feiertage eines Jahres */
export function slaHolidayDates(year: number, keys: readonly SlaHolidayKey[]): Set<string> {
  const [em, ed] = easter(year);
  const all: Record<SlaHolidayKey, string> = {
    neujahr: ymd(year, 1, 1),
    berchtoldstag: ymd(year, 1, 2),
    josefstag: ymd(year, 3, 19),
    karfreitag: shift(year, em, ed, -2),
    ostermontag: shift(year, em, ed, 1),
    tag_der_arbeit: ymd(year, 5, 1),
    auffahrt: shift(year, em, ed, 39),
    pfingstmontag: shift(year, em, ed, 50),
    fronleichnam: shift(year, em, ed, 60),
    bundesfeiertag: ymd(year, 8, 1),
    maria_himmelfahrt: ymd(year, 8, 15),
    allerheiligen: ymd(year, 11, 1),
    maria_empfaengnis: ymd(year, 12, 8),
    weihnachten: ymd(year, 12, 25),
    stephanstag: ymd(year, 12, 26),
  };
  return new Set(keys.map((k) => all[k]));
}

const zoneFmt = perTimeZone((timeZone) => new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
/** Abstand Ortszeit – UTC in Minuten zum Zeitpunkt t */
function offsetMin(t: number): number {
  const p = Object.fromEntries(zoneFmt().formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  const local = Date.UTC(+p.year!, +p.month! - 1, +p.day!, +p.hour!, +p.minute!, +p.second!);
  return Math.round((local - Math.floor(t / 1000) * 1000) / 60_000);
}
/** Ortszeit (Datum, Minuten seit Mitternacht) → UTC-Millisekunden */
function zurichToUtc(y: number, m: number, d: number, minutes: number): number {
  const guess = Date.UTC(y, m - 1, d) + minutes * 60_000;
  const t = guess - offsetMin(guess) * 60_000;
  return guess - offsetMin(t) * 60_000;
}
function zurichDate(t: number): { y: number; m: number; d: number } {
  const p = Object.fromEntries(zoneFmt().formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return { y: +p.year!, m: +p.month!, d: +p.day! };
}

/** Bürozeit-Fenster [von, bis) in UTC-Millisekunden, Tag für Tag ab dem Tag von `from` */
function* windows(c: SlaCalendar, from: number): Generator<[number, number]> {
  let { y, m, d } = zurichDate(from);
  const holidays = new Map<number, Set<string>>();
  const s = minutesOf(c.start), e = minutesOf(c.end);
  for (let i = 0; i < 366 * 5; i++) {
    const date = new Date(Date.UTC(y, m - 1, d));
    const wd = ((date.getUTCDay() + 6) % 7) + 1;
    if (!holidays.has(y)) holidays.set(y, slaHolidayDates(y, c.holidays));
    if (c.days.includes(wd) && !holidays.get(y)!.has(ymd(y, m, d))) yield [zurichToUtc(y, m, d, s), zurichToUtc(y, m, d, e)];
    const next = new Date(Date.UTC(y, m - 1, d + 1));
    y = next.getUTCFullYear(); m = next.getUTCMonth() + 1; d = next.getUTCDate();
  }
}

/** Bürozeit zwischen zwei Zeitpunkten (Millisekunden); ohne Kalender die ganze Dauer */
export function slaBusinessMs(c: SlaCalendar | null | undefined, from: number, to: number): number {
  if (to <= from) return 0;
  if (!c) return to - from;
  let sum = 0;
  for (const [a, b] of windows(c, from)) {
    if (a >= to) break;
    if (b > from) sum += Math.min(b, to) - Math.max(a, from);
  }
  return sum;
}

/** Zeitpunkt, an dem ab `from` die Bürozeit `ms` verbraucht ist */
export function slaAddBusinessMs(c: SlaCalendar | null | undefined, from: number, ms: number): number {
  if (!c) return from + ms;
  if (ms <= 0) return from;
  let left = ms;
  for (const [a, b] of windows(c, from)) {
    if (b <= from) continue;
    const s = Math.max(a, from);
    if (b - s >= left) return s + left;
    left -= b - s;
  }
  return from + ms;
}

/** Läuft die Bürozeit gerade? */
export const slaInBusinessHours = (c: SlaCalendar | null | undefined, t: IsoDateTime) => !c || slaBusinessMs(c, new Date(t).getTime(), new Date(t).getTime() + 60_000) > 0;
