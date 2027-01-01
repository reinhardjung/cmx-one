/**
 * Belegte Zeiten aus Kalendern (1.1.2027, Reiny, Regel 190): Serientermine ausrechnen und aus einem Kalender nur das
 * behalten, was es dafür braucht. Titel, Orte und Beschreibungen werden nie gespeichert. Was sich nicht sicher
 * ausrechnen lässt, gilt als belegt – lieber eine freie Zeit zu wenig als eine Doppelbuchung.
 */
import { parseIcal, parseIcalDuration, resolveTzid, type IcalComponent, type IcalProperty } from './calendar-sync';
import { foldLine } from './vcard';
import { zonedLocalToMs } from './work';
import { regionTimeZone } from './region';

/** Zeitraum in Millisekunden (UTC), Ende ausschliesslich */
export interface Busy {
  start: number;
  end: number;
}

const DAY = 86_400_000;
const iso = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
/** Tage seit 1970 (reine Kalenderrechnung ohne Zeitzone) */
const dayNo = (y: number, m: number, d: number) => Math.round(Date.UTC(y, m - 1, d) / DAY);
const ymd = (day: number) => {
  const d = new Date(day * DAY);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
};
/** 0 = Montag … 6 = Sonntag */
const weekday = (day: number) => (((day + 3) % 7) + 7) % 7;
const monthDays = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/* ------------------------------------------------------------------------------------------ Zeitangaben */
interface Stamp {
  day: number;
  /** HH:MM:SS; '' = ganzer Tag */
  time: string;
  /** Zeitzone, in der Tag und Uhrzeit gelten */
  tz: string;
}
const stampMs = (s: Stamp) => zonedLocalToMs(iso(s.day), s.time || '00:00', s.tz);

function readStamp(v: string, params: Record<string, string[]>): Stamp | null {
  const m = v.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z?))?$/);
  if (!m) return null;
  const day = dayNo(Number(m[1]), Number(m[2]), Number(m[3]));
  if (!m[4]) return { day, time: '', tz: regionTimeZone() };
  return { day, time: `${m[4]}:${m[5]}:${m[6] ?? '00'}`, tz: m[7] ? 'UTC' : resolveTzid(params.TZID?.[0]) };
}
const prop = (c: IcalComponent, name: string) => c.props.find((p) => p.name === name);
const stampsOf = (p: IcalProperty) => p.value.split(',').flatMap((v) => readStamp(v.split('/')[0]!, p.params) ?? []);

/* ------------------------------------------------------------------------------------------ Wiederholungen */
interface Rule {
  freq: string;
  interval: number;
  count: number | null;
  until: Stamp | null;
  byDay: { n: number; day: number }[];
  byMonthDay: number[];
  byMonth: number[];
  bySetPos: number[];
  wkst: number;
  /** enthält Angaben, die hier nicht ausgerechnet werden */
  unknown: boolean;
}
const DAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const KNOWN = new Set(['FREQ', 'INTERVAL', 'COUNT', 'UNTIL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'BYSETPOS', 'WKST']);

function readRule(p: IcalProperty): Rule {
  const parts = new Map(p.value.split(';').map((x) => [x.slice(0, x.indexOf('=')).trim().toUpperCase(), x.slice(x.indexOf('=') + 1).trim().toUpperCase()]));
  const nums = (k: string) => (parts.get(k) ?? '').split(',').filter(Boolean).map(Number);
  const byDay = (parts.get('BYDAY') ?? '').split(',').filter(Boolean).map((x) => {
    const m = x.match(/^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/);
    return m ? { n: Number(m[1] ?? 0), day: DAYS.indexOf(m[2]!) } : { n: NaN, day: -1 };
  });
  const r: Rule = {
    freq: parts.get('FREQ') ?? '',
    interval: Math.max(1, Math.floor(Number(parts.get('INTERVAL') ?? 1)) || 1),
    count: parts.has('COUNT') ? Number(parts.get('COUNT')) : null,
    until: parts.has('UNTIL') ? readStamp(parts.get('UNTIL')!, {}) : null,
    byDay,
    byMonthDay: nums('BYMONTHDAY'),
    byMonth: nums('BYMONTH'),
    bySetPos: nums('BYSETPOS'),
    wkst: Math.max(0, DAYS.indexOf(parts.get('WKST') ?? 'MO')),
    unknown: [...parts.keys()].some((k) => k && !KNOWN.has(k)),
  };
  r.unknown ||=
    !['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(r.freq) ||
    byDay.some((d) => d.day < 0) ||
    [...r.byMonthDay, ...r.byMonth, ...r.bySetPos].some((n) => !Number.isInteger(n) || n === 0) ||
    (r.count !== null && !Number.isInteger(r.count)) ||
    (parts.has('UNTIL') && !r.until) ||
    (byDay.some((d) => d.n) && !['MONTHLY', 'YEARLY'].includes(r.freq));
  return r;
}

/** Tage eines Monats nach BYMONTHDAY und BYDAY; ohne beides der Tag des ersten Termins */
function daysInMonth(r: Rule, y: number, m: number, startDay: number): number[] {
  const len = monthDays(y, m);
  const first = dayNo(y, m, 1);
  if (!r.byDay.length && !r.byMonthDay.length) return startDay <= len ? [first + startDay - 1] : [];
  const all = Array.from({ length: len }, (_, i) => i + 1);
  return all
    .filter((d) => !r.byMonthDay.length || r.byMonthDay.includes(d) || r.byMonthDay.includes(d - len - 1))
    .filter((d) => !r.byDay.length || r.byDay.some((x) => x.day === weekday(first + d - 1) && (x.n === 0 || (x.n > 0 ? Math.ceil(d / 7) === x.n : Math.ceil((len - d + 1) / 7) === -x.n))))
    .map((d) => first + d - 1);
}

/** Tage, an denen die Serie beginnt, aufsteigend, ab dem ersten Termin bis `last` (höchstens) */
function* ruleDays(r: Rule, start: number, from: number, last: number): Generator<number> {
  const s = ymd(start);
  const weekStart = start - ((weekday(start) - r.wkst + 7) % 7);
  // ohne COUNT zählt die Vergangenheit nicht: gleich in die Nähe des gesuchten Zeitraums springen
  const length = { DAILY: 1, WEEKLY: 7, MONTHLY: 28, YEARLY: 365 }[r.freq]! * r.interval;
  const jump = { DAILY: 1, WEEKLY: 7, MONTHLY: 31, YEARLY: 366 }[r.freq]! * r.interval;
  let k = r.count === null ? Math.max(0, Math.floor((from - start) / jump) - 1) : 0;
  let left = r.count ?? Infinity;
  const inMonth = (m: number) => !r.byMonth.length || r.byMonth.includes(m);
  for (let guard = 0; guard < 40_000; guard++, k++) {
    if (start + (k - 1) * length > last + 31) return;
    let days: number[];
    if (r.freq === 'DAILY') {
      const d = start + k * r.interval;
      const x = ymd(d);
      days = inMonth(x.m) && (!r.byMonthDay.length || r.byMonthDay.includes(x.d) || r.byMonthDay.includes(x.d - monthDays(x.y, x.m) - 1)) && (!r.byDay.length || r.byDay.some((b) => b.day === weekday(d))) ? [d] : [];
    } else if (r.freq === 'WEEKLY') {
      const w = weekStart + k * 7 * r.interval;
      const want = r.byDay.length ? r.byDay.map((b) => b.day) : [weekday(start)];
      days = Array.from({ length: 7 }, (_, i) => w + i).filter((d) => want.includes(weekday(d)) && inMonth(ymd(d).m));
    } else if (r.freq === 'MONTHLY') {
      const n = s.y * 12 + s.m - 1 + k * r.interval;
      const [y, m] = [Math.floor(n / 12), (n % 12) + 1];
      days = inMonth(m) ? daysInMonth(r, y, m, s.d) : [];
    } else {
      const y = s.y + k * r.interval;
      if (r.byDay.some((b) => b.n) && !r.byMonth.length) {
        // der n-te Wochentag des Jahres
        const [a, z] = [dayNo(y, 1, 1), dayNo(y, 12, 31)];
        days = Array.from({ length: z - a + 1 }, (_, i) => a + i).filter((d) => r.byDay.some((b) => b.day === weekday(d) && (b.n === 0 || (b.n > 0 ? Math.floor((d - a) / 7) + 1 === b.n : Math.floor((z - d) / 7) + 1 === -b.n))));
      } else {
        const months = r.byMonth.length ? [...r.byMonth].sort((a, b) => a - b) : r.byDay.length || r.byMonthDay.length ? Array.from({ length: 12 }, (_, i) => i + 1) : [s.m];
        days = months.filter((m) => m >= 1 && m <= 12).flatMap((m) => daysInMonth(r, y, m, s.d));
      }
    }
    if (r.bySetPos.length) days = days.filter((_, i) => r.bySetPos.includes(i + 1) || r.bySetPos.includes(i - days.length));
    for (const d of days) {
      if (d < start) continue;
      if (left-- <= 0 || d > last) return;
      yield d;
    }
  }
}

/* ------------------------------------------------------------------------------------------ Belegt */
const MIN_LENGTH = 30 * 60_000;
const freeEvent = (e: IcalComponent) => (prop(e, 'TRANSP')?.value ?? '').trim().toUpperCase() === 'TRANSPARENT' || (prop(e, 'STATUS')?.value ?? '').trim().toUpperCase() === 'CANCELLED';

/** Ende zu einem Beginn: ganze Tage zählen in Kalendertagen, sonst in Millisekunden */
function lengthOf(e: IcalComponent, start: Stamp): (s: Stamp) => number {
  const end = prop(e, 'DTEND') ? readStamp(prop(e, 'DTEND')!.value, prop(e, 'DTEND')!.params) : null;
  const dur = prop(e, 'DURATION') ? parseIcalDuration(prop(e, 'DURATION')!.value) : null;
  if (!start.time) {
    const days = Math.max(1, end ? end.day - start.day + (end.time ? 1 : 0) : dur !== null ? Math.ceil(dur / 86_400) : 1);
    return (s) => stampMs({ ...s, day: s.day + days });
  }
  const ms = Math.max(MIN_LENGTH, end ? stampMs(end) - stampMs(start) : (dur ?? 0) * 1000);
  return (s) => stampMs(s) + ms;
}

/** Belegte Zeiten eines Kalenders (ICS) im Zeitraum, Serien ausgerechnet; frei markierte und abgesagte Termine zählen nicht */
export function busyFromIcs(ics: string, from: number, to: number): Busy[] {
  const events = parseIcal(ics).filter((c) => c.type === 'VCALENDAR').flatMap((c) => c.children.filter((x) => x.type === 'VEVENT'));
  const out: Busy[] = [];
  const add = (start: number, end: number) => {
    if (end > from && start < to) out.push({ start, end });
  };
  const moved = new Map<string, Stamp[]>();
  for (const e of events) {
    const r = prop(e, 'RECURRENCE-ID');
    const s = r && readStamp(r.value, r.params);
    if (s) moved.set(uidOf(e), [...(moved.get(uidOf(e)) ?? []), s]);
  }
  for (const e of events) {
    const sp = prop(e, 'DTSTART');
    const start = sp && readStamp(sp.value, sp.params);
    if (!start || freeEvent(e)) continue;
    const endOf = lengthOf(e, start);
    const emit = (s: Stamp) => add(stampMs(s), endOf(s));
    const rules = e.props.filter((p) => p.name === 'RRULE');
    const extra = e.props.filter((p) => p.name === 'RDATE').flatMap(stampsOf);
    if (prop(e, 'RECURRENCE-ID') || (!rules.length && !extra.length)) {
      emit(start);
      continue;
    }
    const off = [...e.props.filter((p) => p.name === 'EXDATE').flatMap(stampsOf), ...(moved.get(uidOf(e)) ?? [])];
    const offAt = new Set(off.filter((s) => s.time).map(stampMs));
    const offDays = new Set(off.filter((s) => !s.time).map((s) => s.day));
    const long = endOf(start) - stampMs(start);
    const firstDay = Math.floor((from - long) / DAY) - 1;
    const lastDay = Math.ceil(to / DAY) + 1;
    const occurrence = (s: Stamp) => {
      if (!offDays.has(s.day) && !(s.time && offAt.has(stampMs(s)))) emit(s);
    };
    if (!rules.length) occurrence(start);
    for (const p of rules) {
      const r = readRule(p);
      const untilMs = r.until ? (r.until.time ? zonedLocalToMs(iso(r.until.day), r.until.time, /Z/i.test(p.value.match(/UNTIL=([^;]*)/i)?.[1] ?? '') ? 'UTC' : start.tz) : Infinity) : Infinity;
      const untilDay = r.until && !r.until.time ? r.until.day : Infinity;
      if (r.unknown) {
        // nicht sicher auszurechnen: jeden Tag zu dieser Zeit belegt, bei kürzerem Takt den ganzen Tag
        const whole = /^(HOURLY|MINUTELY|SECONDLY)$/.test(r.freq);
        for (let d = Math.max(start.day, firstDay); d <= Math.min(lastDay, untilDay); d++) {
          const s = { ...start, day: d };
          if (stampMs(s) > untilMs) break;
          if (whole) add(stampMs({ ...s, time: '' }), stampMs({ ...s, day: d + 1, time: '' }));
          else emit(s);
        }
        continue;
      }
      for (const d of ruleDays(r, start.day, firstDay, Math.min(lastDay, untilDay))) {
        if (d < firstDay) continue;
        const s = { ...start, day: d };
        if (stampMs(s) > untilMs) break;
        occurrence(s);
      }
    }
    for (const s of extra) occurrence(s);
  }
  return mergeBusy(out);
}
const uidOf = (e: IcalComponent) => (prop(e, 'UID')?.value ?? '').trim();

/** überlappende und angrenzende Zeiten zusammenfassen */
export function mergeBusy(list: Busy[]): Busy[] {
  const out: Busy[] = [];
  for (const b of [...list].sort((a, z) => a.start - z.start)) {
    const last = out[out.length - 1];
    if (last && b.start <= last.end) last.end = Math.max(last.end, b.end);
    else out.push({ ...b });
  }
  return out;
}

/* ------------------------------------------------------------------------------------------ Nur Zeitangaben behalten */
const KEEP = new Set(['DTSTART', 'DTEND', 'DURATION', 'RRULE', 'RDATE', 'EXDATE', 'RECURRENCE-ID', 'TRANSP', 'STATUS']);
const line = (p: IcalProperty) =>
  foldLine(
    `${p.name}${Object.entries(p.params)
      .filter(([k]) => k === 'TZID' || k === 'VALUE')
      .map(([k, v]) => `;${k}=${/[:;,]/.test(v[0] ?? '') ? `"${v[0]}"` : v[0]}`)
      .join('')}:${p.value.replace(/[\r\n]/g, '')}`,
  );

/**
 * Kalender auf reine Zeitangaben kürzen: ohne Titel, Ort, Beschreibung, Teilnehmende und Kennungen. Einzelne Termine, die vor
 * `since` endeten, fallen weg. null = kein lesbarer Kalender.
 */
export function busyIcs(ics: string, since?: number): string | null {
  const cals = parseIcal(ics).filter((c) => c.type === 'VCALENDAR');
  if (!cals.length) return null;
  const uids = new Map<string, number>();
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0'];
  for (const e of cals.flatMap((c) => c.children.filter((x) => x.type === 'VEVENT'))) {
    const s = prop(e, 'DTSTART');
    const start = s && readStamp(s.value, s.params);
    if (!start) continue;
    const series = e.props.some((p) => p.name === 'RRULE' || p.name === 'RDATE' || p.name === 'RECURRENCE-ID');
    if (!series && (freeEvent(e) || (since !== undefined && lengthOf(e, start)(start) < since))) continue;
    const uid = uidOf(e);
    if (!uids.has(uid)) uids.set(uid, uids.size + 1);
    out.push('BEGIN:VEVENT', `UID:${uids.get(uid)}`, ...e.props.filter((p) => KEEP.has(p.name)).map(line), 'END:VEVENT');
  }
  out.push('END:VCALENDAR');
  return `${out.join('\r\n')}\r\n`;
}
