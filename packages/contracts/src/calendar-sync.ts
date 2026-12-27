/**
 * Phase 6 (G25): Abgleich der Termine mit dem eigenen Stalwart-Kalender (CalDAV, iCalendar RFC 5545).
 * Persönlich je Benutzer: abgeglichen werden die Termine, an denen der Benutzer teilnimmt. Gemeinsam übertragen
 * werden Titel, Beginn/Ende (ganztägig), Ort und Beschreibung; Teilnehmende, Kontakt, Projekt, Videokonferenz und
 * Erinnerung bleiben in CMX. Fremde Angaben im Kalender (Teilnehmende, Alarme, Kategorien, X-…) bleiben erhalten.
 * Serientermine werden nicht übernommen (CMX kennt keine Wiederholungen). Reine Regeln ohne Abhängigkeiten.
 */
import { regionTimeZone } from './region';
import type { IsoDate, IsoDateTime } from './common';
import type { AddressBookSyncInput, ContactSyncState, SyncConflictKind, SyncResolution, SyncRunResult, SyncRunState } from './address-books';
import { foldLine } from './vcard';
import { zonedLocalToMs, zurichLocalOf, zurichLocalToIso } from './work';

/* ------------------------------------------------------------------------------------------ Typen */

export interface CalendarSync {
  enabled: boolean;
  /** CalDAV-Adresse des eigenen Stalwart-Kalenders (Sammlung), z. B. https://mail.example.ch/dav/cal/name/default/ */
  url: string;
  username: string;
  hasPassword: boolean;
  state: SyncRunState;
  lastRunAt: IsoDateTime | null;
  lastSuccessAt: IsoDateTime | null;
  error: string | null;
  /** Termine mit offenem Konflikt (Entscheid im Termin) */
  conflicts: number;
  /** Termine, die beim letzten Lauf nicht übertragen werden konnten */
  failed: number;
  /** Einträge im Kalender, die nicht übernommen werden (Serientermine, ungültig, älter als das Zeitfenster) */
  skipped: number;
  last: SyncRunResult | null;
}
export type CalendarSyncInput = AddressBookSyncInput;

/** Lesbare Kurzfassung eines Termins (Konfliktvergleich im Termin) */
export interface EventSummary {
  title: string;
  when: string;
  location: string;
}

export interface AppointmentSyncInfo {
  state: ContactSyncState;
  conflict: { kind: SyncConflictKind; local: EventSummary | null; remote: EventSummary | null; detectedAt: IsoDateTime } | null;
  error: string | null;
  syncedAt: IsoDateTime | null;
}

export const CAL_SYNC_RESOLUTION_TEXT: Record<SyncConflictKind, Record<SyncResolution, string>> = {
  changed: { local: 'CMX-Stand behalten', remote: 'Kalender-Stand übernehmen' },
  remote_deleted: { local: 'Im Kalender wiederherstellen', remote: 'Absage übernehmen' },
  local_deleted: { local: 'Auch im Kalender löschen', remote: 'Kalender-Stand wiederherstellen' },
};
export const CAL_SYNC_CONFLICT_TEXT: Record<SyncConflictKind, string> = {
  changed: 'Dieser Termin wurde in CMX und in deinem Stalwart-Kalender unterschiedlich geändert.',
  remote_deleted: 'Dieser Termin wurde in deinem Stalwart-Kalender gelöscht, in CMX aber inzwischen geändert.',
  local_deleted: 'Dieser Termin wurde in CMX gelöscht oder du nimmst nicht mehr teil, im Kalender wurde er aber inzwischen geändert.',
};

/** Neue Einträge in beide Richtungen nur, wenn sie nicht länger als so viele Tage zurückliegen (alte Historie bleibt unberührt). */
export const CALDAV_PAST_DAYS = 90;
export const CALDAV_TITLE_MAX = 300;
export const CALDAV_TEXT_MAX = 20_000;

/* ------------------------------------------------------------------------------------------ Lesen */

export interface IcalProperty {
  name: string;
  /** Parameter (Schlüssel gross, Werte ohne Anführungszeichen, Gross-/Kleinschreibung erhalten) */
  params: Record<string, string[]>;
  value: string;
}
export interface IcalComponent {
  type: string;
  props: IcalProperty[];
  children: IcalComponent[];
}

const unfold = (text: string) => text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n[ \t]/g, '');

function splitOutside(s: string, ch: string, max = Infinity): string[] {
  const out: string[] = [];
  let q = false;
  let cur = '';
  for (const c of s) {
    if (c === '"') q = !q;
    if (c === ch && !q && out.length < max) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

function parseLine(line: string): IcalProperty | null {
  let q = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') q = !q;
    else if (line[i] === ':' && !q) {
      colon = i;
      break;
    }
  }
  if (colon < 1) return null;
  const [name, ...pp] = splitOutside(line.slice(0, colon), ';');
  const params: Record<string, string[]> = {};
  for (const p of pp) {
    const eq = p.indexOf('=');
    if (eq < 1) continue;
    (params[p.slice(0, eq).toUpperCase()] ??= []).push(...splitOutside(p.slice(eq + 1), ',').map((v) => v.replace(/^"|"$/g, '')));
  }
  return { name: name!.toUpperCase(), params, value: line.slice(colon + 1) };
}

/** iCalendar-Text in Komponenten zerlegen (gefaltete Zeilen, verschachtelte BEGIN/END). */
export function parseIcal(text: string): IcalComponent[] {
  const roots: IcalComponent[] = [];
  const stack: IcalComponent[] = [];
  for (const raw of unfold(text).split('\n')) {
    const line = raw.trimEnd();
    if (!line) continue;
    const p = parseLine(line);
    if (!p) continue;
    if (p.name === 'BEGIN') {
      const c: IcalComponent = { type: p.value.toUpperCase(), props: [], children: [] };
      (stack.length ? stack[stack.length - 1]!.children : roots).push(c);
      stack.push(c);
    } else if (p.name === 'END') {
      const i = stack.map((c) => c.type).lastIndexOf(p.value.toUpperCase());
      if (i >= 0) stack.length = i;
    } else if (stack.length) stack[stack.length - 1]!.props.push(p);
  }
  return roots;
}

export const unescapeIcalText = (v: string) => v.replace(/\\([\\,;nN])/g, (_m, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
export const escapeIcalText = (v: string) => v.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');

/** Termin, wie ihn CMX und der Kalender gemeinsam kennen (lokale Zürcher Zeit, Ende bei ganztägig einschliesslich). */
export interface CalendarEvent {
  uid: string;
  title: string;
  description: string;
  location: string;
  allDay: boolean;
  startDate: IsoDate;
  startTime: string;
  endDate: IsoDate;
  endTime: string;
}
export type ParsedEvent = { ok: true; event: CalendarEvent } | { ok: false; reason: 'recurring' | 'invalid' };

/** Häufige Windows-Zeitzonennamen (Outlook/Exchange) → IANA */
const WINDOWS_TZ: Record<string, string> = {
  'W. Europe Standard Time': 'Europe/Zurich',
  'Central Europe Standard Time': 'Europe/Budapest',
  'Romance Standard Time': 'Europe/Paris',
  'Central European Standard Time': 'Europe/Warsaw',
  'GMT Standard Time': 'Europe/London',
  'E. Europe Standard Time': 'Europe/Chisinau',
  'FLE Standard Time': 'Europe/Kiev',
  'UTC': 'UTC',
  'Eastern Standard Time': 'America/New_York',
  'Pacific Standard Time': 'America/Los_Angeles',
};
const validTz = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};
/** TZID auflösen; unbekannte Namen gelten als Ortszeit der Installation. */
export function resolveTzid(tzid: string | undefined): string {
  if (!tzid) return regionTimeZone();
  const t = tzid.trim().replace(/^\/+/, '');
  if (WINDOWS_TZ[t]) return WINDOWS_TZ[t]!;
  if (validTz(t)) return t;
  // z. B. „/freeassociation.sourceforge.net/Europe/Zurich“
  const parts = t.split('/');
  for (const n of [2, 3]) {
    const cand = parts.slice(-n).join('/');
    if (parts.length >= n && /^[A-Za-z]+\/[A-Za-z_+-]+(\/[A-Za-z_+-]+)?$/.test(cand) && validTz(cand)) return cand;
  }
  return regionTimeZone();
}

const DATE8 = /^(\d{4})(\d{2})(\d{2})$/;
const DATETIME = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z?)$/;
const isoOf = (y: string, m: string, d: string): IsoDate => `${y}-${m}-${d}`;
const addDays = (d: IsoDate, n: number): IsoDate => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

type When = { kind: 'date'; date: IsoDate } | { kind: 'time'; ms: number | null; date: IsoDate; time: string };

/** Zeitpunkt lesen: Datum, UTC (…Z), mit TZID oder „schwebend“ (gilt als Ortszeit). */
function readWhen(p: IcalProperty | undefined): When | null {
  if (!p) return null;
  const v = p.value.trim();
  const d = v.match(DATE8);
  if (d || (p.params.VALUE?.[0] ?? '').toUpperCase() === 'DATE') return d ? { kind: 'date', date: isoOf(d[1]!, d[2]!, d[3]!) } : null;
  const t = v.match(DATETIME);
  if (!t) return null;
  const date = isoOf(t[1]!, t[2]!, t[3]!);
  const time = `${t[4]}:${t[5]}`;
  const sec = `${time}:${t[6] ?? '00'}`;
  if (t[7]) return { kind: 'time', ms: Date.UTC(Number(t[1]), Number(t[2]) - 1, Number(t[3]), Number(t[4]), Number(t[5]), Number(t[6] ?? 0)), date, time };
  const tz = resolveTzid(p.params.TZID?.[0]);
  if (tz === regionTimeZone()) return { kind: 'time', ms: null, date, time };
  return { kind: 'time', ms: zonedLocalToMs(date, sec, tz), date, time };
}
const zurich = (w: Extract<When, { kind: 'time' }>) => (w.ms === null ? { date: w.date, time: w.time } : zurichLocalOf(w.ms));

/** Dauer (RFC 5545 3.3.6) in Sekunden; null = ungültig */
export function parseIcalDuration(v: string): number | null {
  const m = v.trim().match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m || v.trim() === 'P' || /T$/.test(v.trim())) return null;
  const s = (Number(m[2] ?? 0) * 7 + Number(m[3] ?? 0)) * 86_400 + Number(m[4] ?? 0) * 3600 + Number(m[5] ?? 0) * 60 + Number(m[6] ?? 0);
  return m[1] === '-' ? -s : s;
}

const prop = (c: IcalComponent, name: string) => c.props.find((p) => p.name === name);
const text = (c: IcalComponent, name: string, max: number) => unescapeIcalText(prop(c, name)?.value ?? '').replace(/\r\n|\r/g, '\n').slice(0, max);

/** Genau einen (nicht wiederkehrenden) Termin aus einem Kalenderobjekt lesen. */
export function parseEventIcs(ics: string): ParsedEvent {
  const cal = parseIcal(ics).find((c) => c.type === 'VCALENDAR');
  const events = cal?.children.filter((c) => c.type === 'VEVENT') ?? [];
  if (!events.length) return { ok: false, reason: 'invalid' };
  if (events.length > 1 || events.some((e) => e.props.some((p) => p.name === 'RRULE' || p.name === 'RDATE' || p.name === 'RECURRENCE-ID'))) return { ok: false, reason: 'recurring' };
  const e = events[0]!;
  const uid = (prop(e, 'UID')?.value ?? '').trim();
  const start = readWhen(prop(e, 'DTSTART'));
  if (!uid || !start) return { ok: false, reason: 'invalid' };
  const endProp = readWhen(prop(e, 'DTEND'));
  const dur = prop(e, 'DURATION') ? parseIcalDuration(prop(e, 'DURATION')!.value) : null;
  const base = {
    uid,
    title: (text(e, 'SUMMARY', CALDAV_TITLE_MAX * 2).trim().replace(/\s+/g, ' ') || '(Ohne Titel)').slice(0, CALDAV_TITLE_MAX),
    description: text(e, 'DESCRIPTION', CALDAV_TEXT_MAX),
    location: text(e, 'LOCATION', 1000).trim(),
  };
  if (start.kind === 'date') {
    // Ende ist im Kalender ausschliesslich (Folgetag), in CMX einschliesslich
    let endDate = start.date;
    if (endProp) endDate = endProp.kind === 'date' ? addDays(endProp.date, -1) : endProp.date;
    else if (dur !== null) endDate = addDays(start.date, Math.max(1, Math.ceil(dur / 86_400)) - 1);
    if (endDate < start.date) endDate = start.date;
    return { ok: true, event: { ...base, allDay: true, startDate: start.date, startTime: '', endDate, endTime: '' } };
  }
  const s = zurich(start);
  let end = s;
  if (endProp?.kind === 'time') end = zurich(endProp);
  else if (endProp?.kind === 'date') end = { date: endProp.date, time: '00:00' };
  else if (dur !== null) end = zurichLocalOf((start.ms ?? zonedLocalToMs(start.date, start.time, regionTimeZone())) + dur * 1000);
  if (`${end.date}T${end.time}` < `${s.date}T${s.time}`) end = s;
  return { ok: true, event: { ...base, allDay: false, startDate: s.date, startTime: s.time, endDate: end.date, endTime: end.time } };
}

/* ------------------------------------------------------------------------------------------ Schreiben */

const VTIMEZONE_ZURICH = [
  'BEGIN:VTIMEZONE',
  'TZID:Europe/Zurich',
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0200',
  'TZNAME:CEST',
  'DTSTART:19700329T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100',
  'TZNAME:CET',
  'DTSTART:19701025T030000',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
  'END:STANDARD',
  'END:VTIMEZONE',
];
const compact = (d: IsoDate) => d.replace(/-/g, '');
const stamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Termin als Kalenderobjekt (VCALENDAR mit genau einem VEVENT): in der Schweiz mit VTIMEZONE Europe/Zurich, sonst in UTC. */
export function eventToIcs(e: Omit<CalendarEvent, 'uid'>, uid: string, updatedAt: IsoDateTime): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CMX One//Kalender//DE', 'CALSCALE:GREGORIAN'];
  const zurichTime = regionTimeZone() === 'Europe/Zurich';
  if (!e.allDay && zurichTime) lines.push(...VTIMEZONE_ZURICH);
  lines.push('BEGIN:VEVENT', `UID:${uid.replace(/[\r\n]/g, '')}`, `DTSTAMP:${stamp(updatedAt)}`);
  if (e.allDay) lines.push(`DTSTART;VALUE=DATE:${compact(e.startDate)}`, `DTEND;VALUE=DATE:${compact(addDays(e.endDate, 1))}`);
  else if (zurichTime) lines.push(`DTSTART;TZID=Europe/Zurich:${compact(e.startDate)}T${e.startTime.replace(':', '')}00`, `DTEND;TZID=Europe/Zurich:${compact(e.endDate)}T${e.endTime.replace(':', '')}00`);
  else lines.push(`DTSTART:${stamp(zurichLocalToIso(e.startDate, e.startTime))}`, `DTEND:${stamp(zurichLocalToIso(e.endDate, e.endTime))}`);
  lines.push(`SUMMARY:${escapeIcalText(e.title.trim())}`);
  if (e.location.trim()) lines.push(`LOCATION:${escapeIcalText(e.location.trim())}`);
  if (e.description.trim()) lines.push(`DESCRIPTION:${escapeIcalText(e.description)}`);
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

/** Diese Eigenschaften des VEVENT schreibt CMX; alle anderen (ATTENDEE, ORGANIZER, VALARM, CATEGORIES, X-…) bleiben erhalten. */
const MANAGED_EVENT = new Set(['UID', 'DTSTAMP', 'DTSTART', 'DTEND', 'DURATION', 'SUMMARY', 'DESCRIPTION', 'LOCATION', 'LAST-MODIFIED']);

/**
 * Eigenes Kalenderobjekt schreiben, ohne fremde Inhalte zu verlieren: nicht verwaltete Zeilen des VEVENT im Kalender
 * und verschachtelte Komponenten (z. B. VALARM) werden unverändert übernommen.
 */
export function mergeForeignEventProperties(own: string, remote: string | null): string {
  if (!remote) return own;
  const lines = unfold(remote).split('\n').filter((l) => l.trim());
  const keep: string[] = [];
  let inEvent = false;
  let depth = 0;
  for (const l of lines) {
    const p = parseLine(l);
    if (!p) continue;
    if (!inEvent) {
      if (p.name === 'BEGIN' && p.value.toUpperCase() === 'VEVENT') inEvent = true;
      continue;
    }
    if (depth === 0 && p.name === 'END' && p.value.toUpperCase() === 'VEVENT') break;
    if (p.name === 'BEGIN') depth++;
    if (depth > 0) keep.push(l);
    else if (!MANAGED_EVENT.has(p.name)) keep.push(l);
    if (p.name === 'END') depth--;
  }
  if (!keep.length) return own;
  const i = own.lastIndexOf('END:VEVENT');
  return `${own.slice(0, i)}${keep.map(foldLine).join('\r\n')}\r\n${own.slice(i)}`;
}

/* ------------------------------------------------------------------------------------------ Vergleich */

/** Inhaltlicher Vergleich über die gemeinsam abgeglichenen Felder (unabhängig von Faltung, DTSTAMP und fremden Angaben). */
export function eventCanonical(e: Omit<CalendarEvent, 'uid'>): string {
  const t = (s: string) => s.normalize('NFC').replace(/\r\n|\r/g, '\n').trim();
  return JSON.stringify([t(e.title).replace(/\s+/g, ' '), t(e.description), t(e.location), e.allDay, e.startDate, e.allDay ? '' : e.startTime, e.endDate, e.allDay ? '' : e.endTime]);
}

const dmy = (d: IsoDate) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
export function eventWhen(e: Pick<CalendarEvent, 'allDay' | 'startDate' | 'startTime' | 'endDate' | 'endTime'>): string {
  if (e.allDay) return e.startDate === e.endDate ? `${dmy(e.startDate)} (ganztägig)` : `${dmy(e.startDate)} – ${dmy(e.endDate)} (ganztägig)`;
  return e.startDate === e.endDate ? `${dmy(e.startDate)} ${e.startTime} – ${e.endTime}` : `${dmy(e.startDate)} ${e.startTime} – ${dmy(e.endDate)} ${e.endTime}`;
}
export const eventSummary = (e: Omit<CalendarEvent, 'uid'>): EventSummary => ({ title: e.title, when: eventWhen(e), location: e.location });

/** Liegt das Ende innerhalb des Zeitfensters für neue Einträge? */
export const eventInWindow = (e: Pick<CalendarEvent, 'endDate'>, today: IsoDate) => e.endDate >= addDays(today, -CALDAV_PAST_DAYS);

/** UID eines Kalenderobjekts (für Wiederzuordnung eigener Termine) */
export function icsUid(ics: string): string {
  const ev = parseIcal(ics).find((c) => c.type === 'VCALENDAR')?.children.find((c) => c.type === 'VEVENT');
  return ev ? (prop(ev, 'UID')?.value ?? '').trim() : '';
}
