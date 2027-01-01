/**
 * Terminbuchung durch Kunden (1.1.2027, Reiny, Regel 190). Was buchbar ist, steht am Artikel (Dienstleistung mit Dauer,
 * auf Wunsch als Online-Meeting), wann, legt jeder Benutzer unter Einstellungen → Kalender fest. Reine Regeln und fertiges
 * HTML ohne Abhängigkeiten, gemeinsam für Server, Mock und Oberfläche.
 */
import { publicPage } from './article-page';
import type { Busy } from './calendar-busy';
import { eventToIcs } from './calendar-sync';
import type { FieldError, Id, IsoDate, IsoDateTime } from './common';
import { escapeHtml } from './light-text';
import { zoneDay, zoneTime } from './region';
import type { ArticleVariant } from './domain';
import { zurichLocalToIso } from './work';

/* ------------------------------------------------------------------------------------------ Einstellungen */
export const BOOKING_MINUTES = [15, 30, 45, 60, 90, 120, 180, 240] as const;
export const BOOKING_MINUTES_MAX = 480;
/** so weit im Voraus können Kunden buchen */
export const BOOKING_DAYS = 60;
export const BOOKING_LEAD_HOURS = [2, 4, 12, 24, 48, 72, 168] as const;
/** einmalige Erinnerung, wenn nach dem Kauf kein Termin gewählt wurde */
export const BOOKING_REMIND_DAYS = 3;
export const BOOKING_CALENDARS_MAX = 10;
export const BOOKING_HOURS_PER_DAY = 2;

export interface BookingHours {
  /** 1 = Montag … 7 = Sonntag */
  day: number;
  start: string;
  end: string;
}
export interface BookingCalendar {
  id: Id;
  label: string;
  /** nur der Name des Anbieters; die Adresse selbst ist geheim und wird nie angezeigt */
  host: string;
  lastSuccessAt: IsoDateTime | null;
  error: string | null;
}
export interface BookingSettings {
  enabled: boolean;
  leadHours: number;
  hours: BookingHours[];
  calendars: BookingCalendar[];
}
export interface BookingSettingsInput {
  enabled: boolean;
  leadHours: number;
  hours: BookingHours[];
  /** id null = neu; url fehlt = unverändert */
  calendars: { id: Id | null; label: string; url?: string }[];
}
export const BOOKING_DEFAULTS: BookingSettings = {
  enabled: false,
  leadHours: 24,
  hours: [1, 2, 3, 4, 5].flatMap((day) => [
    { day, start: '09:00', end: '12:00' },
    { day, start: '13:30', end: '17:00' },
  ]),
  calendars: [],
};
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
export function bookingSettingsIssues(s: BookingSettingsInput): FieldError[] {
  const e: FieldError[] = [];
  if (!Number.isInteger(s.leadHours) || s.leadHours < 0 || s.leadHours > 720) e.push({ field: 'leadHours', message: 'Vorlauf zwischen 0 und 720 Stunden.' });
  for (let day = 1; day <= 7; day++) {
    const list = s.hours.filter((h) => h.day === day);
    const field = `hours.${day}`;
    if (list.length > BOOKING_HOURS_PER_DAY) e.push({ field, message: `Höchstens ${BOOKING_HOURS_PER_DAY} Zeiten pro Tag.` });
    else if (list.some((h) => !TIME.test(h.start) || !TIME.test(h.end))) e.push({ field, message: 'Uhrzeit fehlt oder ist ungültig.' });
    else if (list.some((h) => h.start >= h.end)) e.push({ field, message: 'Das Ende muss nach dem Beginn liegen.' });
    else if (list.length === 2 && [...list].sort((a, b) => a.start.localeCompare(b.start)).some((h, i, l) => i > 0 && h.start < l[i - 1]!.end)) e.push({ field, message: 'Die Zeiten überschneiden sich.' });
  }
  if (s.hours.some((h) => !Number.isInteger(h.day) || h.day < 1 || h.day > 7)) e.push({ field: 'hours', message: 'Wochentag ist ungültig.' });
  if (s.enabled && !s.hours.length) e.push({ field: 'hours', message: 'Bitte mindestens einen Tag mit Zeiten wählen.' });
  if (s.calendars.length > BOOKING_CALENDARS_MAX) e.push({ field: 'calendars', message: `Höchstens ${BOOKING_CALENDARS_MAX} Kalender.` });
  s.calendars.forEach((c, i) => {
    if (!c.label.trim() || c.label.length > 100) e.push({ field: `calendars.${i}.label`, message: c.label.trim() ? 'Bezeichnung mit höchstens 100 Zeichen.' : 'Bitte eine Bezeichnung eintragen.' });
    if ((c.id === null || c.url !== undefined) && !bookingCalendarUrl(c.url ?? '')) e.push({ field: `calendars.${i}.url`, message: 'Adresse mit https:// oder webcal:// eingeben.' });
  });
  return e;
}
/** Freigabe-Adresse eines Kalenders; webcal:// ist dasselbe wie https:// */
export function bookingCalendarUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim().replace(/^webcals?:/i, 'https:'));
    return u.protocol === 'https:' && !u.port && !u.username && !u.password && u.hostname.includes('.') && u.href.length <= 2000 ? u.href : null;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------------------------------ Wer bietet es an, zu welchem Preis */
/** Zuschlag eines Mitarbeiters auf den Artikelpreis: Prozentsatz oder Betrag je Termin in der Währung des Artikels */
export interface BookingSurcharge {
  kind: 'percent' | 'amount';
  value: number;
}
export interface BookingPerson {
  id: Id;
  name: string;
  /** hat buchbare Zeiten festgelegt */
  ready: boolean;
  surcharge: BookingSurcharge | null;
}
/** „50%“ = Prozentsatz, „50“ = Betrag, leer oder 0 = kein Zuschlag; undefined = keine gültige Eingabe */
export function parseSurcharge(text: string): BookingSurcharge | null | undefined {
  const m = /^(\d{1,9})(?:[.,](\d{1,2}))?(%?)$/.exec(text.replace(/[\s'’]/g, ''));
  if (!m) return text.trim() === '' ? null : undefined;
  const value = Number(`${m[1]}.${m[2] ?? 0}`);
  if (m[3] && value > 1000) return undefined;
  return value ? { kind: m[3] ? 'percent' : 'amount', value } : null;
}
export const surchargeText = (s: BookingSurcharge | null): string => (!s ? '' : s.kind === 'percent' ? `${s.value}%` : Number.isInteger(s.value) ? String(s.value) : s.value.toFixed(2));
/** Preis je Termin bei dieser Person, auf Rappen gerundet */
export const bookingPrice = (price: number, s: BookingSurcharge | null): number => Math.round((s?.kind === 'percent' ? price * (1 + s.value / 100) : price + (s?.value ?? 0)) * 100 + 1e-6) / 100;
/** „Egal wer“ gilt zum normalen Preis, also nur unter Personen ohne Zuschlag, und erst ab zwei davon */
export const bookingAnyone = (people: Pick<BookingPerson, 'surcharge'>[]): boolean => people.filter((p) => !p.surcharge).length > 1;

/** Artikel, für den Kunden einen Termin wählen; dieselbe Bedingung steht in apps/server/src/booking/core.ts in SQL */
export const isBookable = (a: { kind: string; bookingMinutes?: number | null }): boolean => a.kind === 'service' && !!a.bookingMinutes;
/** Die Felder gibt es nur bei Dienstleistungen mit Dauer */
export function normalizeBookingFields<T extends { kind: string; bookingMinutes?: number | null; bookingMeet?: boolean; bookingOpen?: boolean; bookingUserIds?: Id[] }>(a: T): Pick<T, 'bookingMinutes' | 'bookingMeet' | 'bookingOpen' | 'bookingUserIds'> {
  const on = isBookable(a);
  return { bookingMinutes: on ? a.bookingMinutes! : null, bookingMeet: on && a.bookingMeet === true, bookingOpen: on && a.bookingOpen === true, bookingUserIds: on ? [...new Set(a.bookingUserIds ?? [])] : [] };
}
/** Eigene Personen je Variante gibt es nur ab zwei Varianten, jede Person einmal */
export const normalizeBookingVariants = (a: { kind: string; bookingMinutes?: number | null; variants: ArticleVariant[] }): ArticleVariant[] =>
  a.variants.map((v) => ({ ...v, bookingUsers: isBookable(a) && a.variants.length > 1 ? (v.bookingUsers ?? []).filter((u, i, l) => u.userId && l.findIndex((x) => x.userId === u.userId) === i) : [] }));
export const bookingFieldIssues = (a: { kind: string; bookingMinutes?: number | null; bookingUserIds?: Id[] }): FieldError[] => (isBookable(a) && !a.bookingUserIds?.length ? [{ field: 'bookingUserIds', message: 'Bitte mindestens eine Person wählen.' }] : []);

/* ------------------------------------------------------------------------------------------ Freie Zeiten */
const MIN = 60_000;
export interface FreeDay {
  day: IsoDate;
  /** Beginn als Zeitpunkt (UTC) */
  times: IsoDateTime[];
}
const nextDay = (d: IsoDate) => new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Freie Zeiten ab jetzt: innerhalb der festgelegten Zeiten, mit Vorlauf, ohne Feiertage und ohne jede Überschneidung */
export function freeSlots(o: { now: number; minutes: number; leadHours: number; hours: BookingHours[]; busy: Busy[]; closed: (day: IsoDate) => boolean }): FreeDay[] {
  const earliest = o.now + o.leadHours * 60 * MIN;
  const step = o.minutes <= 15 ? 15 : 30;
  const out: FreeDay[] = [];
  let day = zoneDay(o.now);
  for (let i = 0; i <= BOOKING_DAYS; i++, day = nextDay(day)) {
    const weekday = ((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
    const windows = o.hours.filter((h) => h.day === weekday).sort((a, b) => a.start.localeCompare(b.start));
    if (!windows.length || o.closed(day)) continue;
    const times: IsoDateTime[] = [];
    for (const w of windows) {
      const end = Date.parse(zurichLocalToIso(day, w.end));
      for (let t = Date.parse(zurichLocalToIso(day, w.start)); t + o.minutes * MIN <= end; t += step * MIN) {
        if (t < earliest || o.busy.some((b) => b.start < t + o.minutes * MIN && b.end > t)) continue;
        times.push(new Date(t).toISOString());
      }
    }
    if (times.length) out.push({ day, times });
  }
  return out;
}

/* ------------------------------------------------------------------------------------------ Texte */
// Ohne Anrede: Der Online-Shop siezt, die übrigen Kundenseiten duzen, und hier landen beide
const WEEKDAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const dayText = (d: IsoDate) => `${WEEKDAYS[new Date(`${d}T12:00:00Z`).getUTCDay()]}, ${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
/** „Dienstag, 05.01.2027, 14:00 bis 14:30 Uhr“ */
export const bookingWhen = (start: IsoDateTime, minutes: number): string => `${dayText(zoneDay(start))}, ${zoneTime(start)} bis ${zoneTime(Date.parse(start) + minutes * MIN)} Uhr`;
export const bookingLength = (minutes: number): string => (minutes >= 60 && minutes % 60 === 0 ? `${minutes / 60} Stunde${minutes === 60 ? '' : 'n'}` : `${minutes} Minuten`);

export const BOOKING_TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Adresse der Terminwahl: nach dem Kauf mit eigener Kennung, offen mit der Artikelnummer */
export const bookingUrl = (origin: string, code: string, embed = false): string => `${origin.replace(/\/$/, '')}/termin/${code}${embed ? '?einbetten=1' : ''}`;

export type BookingMailKind = 'invite' | 'reminder' | 'confirm' | 'moved' | 'cancelled';
export interface BookingMailFacts {
  title: string;
  minutes: number;
  meet: boolean;
  company: string;
  name: string;
  url: string;
  /** noch zu wählende Termine */
  open: number;
  /** bestätigter Termin */
  start: IsoDateTime | null;
  joinUrl: string;
  /** Person, bei der der Termin stattfindet; leer = noch offen */
  person: string;
}
const hello = (name: string) => `Guten Tag${name ? ` ${name}` : ''}`;
const bye = (company: string) => `Freundliche Grüsse${company ? `\n${company}` : ''}`;
export function bookingMail(kind: BookingMailKind, f: BookingMailFacts): { subject: string; text: string } {
  const by = f.person ? `\nmit ${f.person}` : '';
  const what = `${f.title}, ${bookingLength(f.minutes)}${f.meet ? ', online' : ''}${by}`;
  const parts = (subject: string, ...lines: string[]) => ({ subject, text: [hello(f.name), ...lines, bye(f.company)].join('\n\n') });
  if (kind === 'invite') return parts(`Termin wählen: ${f.title}`, `Vielen Dank für den Kauf. Jetzt ${f.open === 1 ? 'lässt sich der Termin' : `lassen sich die ${f.open} Termine`} wählen:\n${what}`, f.url, 'Über denselben Link lässt sich ein Termin später verschieben oder absagen.');
  if (kind === 'reminder') return parts(`Termin noch offen: ${f.title}`, `Es ist noch kein Termin gewählt:\n${what}`, `Hier stehen die freien Zeiten:\n${f.url}`);
  const when = f.start ? bookingWhen(f.start, f.minutes) : '';
  if (kind === 'cancelled') return parts(`Termin abgesagt: ${f.title}`, `Dieser Termin ist abgesagt:\n${f.title}${by}\n${when}`, ...(f.open > 0 ? [`Hier lässt sich ein neuer Termin wählen:\n${f.url}`] : []));
  return parts(
    `${kind === 'moved' ? 'Termin verschoben' : 'Termin gebucht'}: ${f.title}`,
    `${kind === 'moved' ? 'Der neue Termin:' : 'Der Termin:'}\n${f.title}${by}\n${when}`,
    ...(f.joinUrl ? [`Das Gespräch findet online statt. Bitte zur vereinbarten Zeit diesen Link öffnen:\n${f.joinUrl}`] : []),
    ...(f.open > 0 ? [`Noch zu wählen: ${f.open === 1 ? 'ein Termin' : `${f.open} Termine`}\n${f.url}`] : []),
    `Passt die Zeit nicht mehr? Hier lässt sich der Termin verschieben oder absagen:\n${f.url}`,
  );
}
/** E-Mail an die Person, bei der gebucht wurde */
export function bookingHostMail(f: { title: string; minutes: number; start: IsoDateTime; customer: string; email: string; change: 'booked' | 'moved' | 'cancelled'; url: string; noMeet: boolean }): { subject: string; text: string } {
  const [subject, verb] = { booked: ['Neuer Termin', 'gebucht'], moved: ['Termin verschoben', 'verschoben'], cancelled: ['Termin abgesagt', 'abgesagt'] }[f.change] as [string, string];
  return {
    subject: `${subject}: ${f.title} mit ${f.customer}`,
    text: [`${f.customer}${f.email ? ` (${f.email})` : ''} hat einen Termin ${verb}:\n${f.title}\n${bookingWhen(f.start, f.minutes)}`, ...(f.url ? [`Termin in CMX One:\n${f.url}`] : []), ...(f.noMeet ? ['Der Meet-Link fehlt, weil Online-Meetings in dieser Installation nicht eingerichtet sind. Bitte gib dem Kunden selbst Bescheid, wie ihr euch trefft.'] : [])].join('\n\n'),
  };
}
/** Kalendereintrag für den Kunden; eine höhere Folgenummer ersetzt den früheren Eintrag */
export function bookingIcs(f: { person: string; uid: string; sequence: number; title: string; company: string; start: IsoDateTime; minutes: number; joinUrl: string; url: string; now: IsoDateTime; cancelled?: boolean }): string {
  const end = Date.parse(f.start) + f.minutes * MIN;
  const ics = eventToIcs(
    {
      title: [f.title, f.company].filter(Boolean).join(' · '),
      description: [f.person ? `Mit ${f.person}` : '', f.joinUrl ? `Am Meeting teilnehmen: ${f.joinUrl}` : '', `Termin verschieben oder absagen: ${f.url}`].filter(Boolean).join('\n'),
      location: f.joinUrl,
      allDay: false,
      startDate: zoneDay(f.start),
      startTime: zoneTime(f.start),
      endDate: zoneDay(end),
      endTime: zoneTime(end),
    },
    f.uid,
    f.now,
  );
  return ics.replace('CALSCALE:GREGORIAN', 'CALSCALE:GREGORIAN\r\nMETHOD:PUBLISH').replace('BEGIN:VEVENT', `BEGIN:VEVENT\r\nSEQUENCE:${f.sequence}${f.cancelled ? '\r\nSTATUS:CANCELLED' : ''}`);
}

/* ------------------------------------------------------------------------------------------ Seite */
export const BOOKING_INPUT_MAX = { name: 120, company: 160, email: 254, phone: 40, message: 2000 } as const;
export interface BookingContactInput {
  name: string;
  company: string;
  email: string;
  phone: string;
  message: string;
}
export interface BookingPageView {
  title: string;
  minutes: number;
  meet: boolean;
  company: string;
  logo: boolean;
  quantity: number;
  /** bei wem; leer = noch offen oder „Egal wer“ */
  person: string;
  /** Auswahl ohne Kauf: Varianten des Artikels (ab zwei), sonst leer */
  variants: { id: Id; name: string }[];
  /** danach, wer es anbietet (ab zwei Personen), sonst leer */
  people: { id: Id; name: string }[];
  anyone: boolean;
  /** gebuchte Termine */
  slots: { position: number; start: IsoDateTime; joinUrl: string; movable: boolean; cancellable: boolean; past: boolean }[];
}
export interface BookingPageOptions {
  /** /termin/<Code> */
  base: string;
  embed: boolean;
  days: FreeDay[];
  /** gewählter Tag, angezeigter Monat (JJJJ-MM) und gewählte Zeit; null = erster freier Tag, noch keine Zeit */
  day: IsoDate | null;
  month: string | null;
  time: IsoDateTime | null;
  /** gewählte Variante; null = noch nicht gewählt */
  variant: string | null;
  /** gewählte Person (Kennung) oder „egal“; null = noch nicht gewählt */
  person: string | null;
  /** diesen gebuchten Termin verschieben */
  move: number | null;
  /** Rückfrage vor dem Absagen dieses gebuchten Termins */
  cancel: number | null;
  /** offene Buchung ohne Kauf: Angaben zur Person, signierter Zeitpunkt des Ladens */
  contact: { stamp: string; values?: BookingContactInput } | null;
  /** gerade gebucht, verschoben oder abgesagt */
  done: 'booked' | 'moved' | 'cancelled' | null;
  error?: string;
}

const attr = (s: string) => escapeHtml(s).replace(/"/g, '&quot;');
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const ICONS = {
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5l3 2',
  video: 'M4 7h10a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1ZM15 11l6-3v8l-6-3',
  calendar: 'M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM4 10h16M8 3v4M16 3v4',
  left: 'M15 6l-6 6 6 6',
  right: 'M9 6l6 6-6 6',
  check: 'M5 12l5 5 9-10',
  person: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM5 20c0-3.5 3-6 7-6s7 2.5 7 6',
  people: 'M9 5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM3 19c0-3 2.6-5 6-5s6 2 6 5M16 5.3a3.5 3.5 0 0 1 0 6.4M17.5 14.3c2.1.7 3.5 2.4 3.5 4.7',
} as const;
const icon = (k: keyof typeof ICONS) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[k]}"/></svg>`;
const CSS = `:root{--soft:color-mix(in srgb,var(--brand) 11%,var(--card));--on:color-mix(in srgb,var(--brand) 82%,var(--text))}
.body{padding:22px 22px 24px}.meta{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:8px;color:var(--sub);font-size:15px}.meta span{display:inline-flex;align-items:center;gap:6px}.meta svg{width:18px;height:18px}
.step{margin-top:22px;padding-top:20px;border-top:1px solid var(--line)}.step h2{font-size:17px;margin:0}
.mon{display:flex;align-items:center;justify-content:space-between;margin:12px 0 6px;font-weight:650}
.mon a,.mon i{width:40px;height:40px;border-radius:50%;display:grid;place-items:center;color:var(--on)}.mon a:hover{background:var(--soft)}.mon i{color:var(--line)}
.cal{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;text-align:center;font-variant-numeric:tabular-nums}
.cal small{color:var(--sub);font-size:12px;padding:4px 0}.cal a,.cal span{justify-self:center;width:100%;max-width:44px;aspect-ratio:1;border-radius:50%;display:grid;place-items:center;text-decoration:none}
.cal span{color:var(--sub);opacity:.45}.cal a{background:var(--soft);color:var(--on);font-weight:650}.cal a:hover{box-shadow:inset 0 0 0 2px var(--brand)}.cal a[aria-current]{background:var(--brand);color:var(--ink)}
.day{scroll-margin-top:12px}.day h3{font-size:16px;margin:22px 0 0}.day h4{font-size:13px;font-weight:600;color:var(--sub);margin:14px 0 8px}
.times{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.times a{display:grid;place-items:center;min-height:46px;border-radius:12px;border:1px solid color-mix(in srgb,var(--brand) 40%,var(--line));color:var(--on);font-weight:650;text-decoration:none;font-variant-numeric:tabular-nums}.times a:hover{background:var(--brand);border-color:var(--brand);color:var(--ink)}
.pickd,.slot{display:flex;gap:14px;align-items:flex-start;background:var(--soft);border-radius:16px;padding:14px 16px;margin-top:14px}.pickd>svg,.slot>svg{color:var(--on);margin-top:2px;width:22px;height:22px}.pickd b,.slot b{display:block}.pickd a,.go a{color:var(--on);font-weight:600;font-size:15px;display:inline-block;padding:6px 0}
.who{display:grid;gap:10px;margin-top:14px}.who a{display:flex;align-items:center;gap:14px;padding:14px 16px;border-radius:16px;border:1px solid var(--line);color:var(--text);font-weight:650;text-decoration:none}.who a:hover{border-color:var(--brand);background:var(--soft)}.who span{width:40px;height:40px;border-radius:50%;background:var(--soft);color:var(--on);display:grid;place-items:center;flex:none}.who i{margin-left:auto;color:var(--sub)}.who svg{width:22px;height:22px;display:block}
.go{display:flex;flex-wrap:wrap;gap:0 18px}
.ok{display:flex;align-items:center;gap:10px;background:#e2f5e9;color:#17663a;border-radius:14px;padding:12px 14px;margin:0 0 18px;font-weight:600}
@media(prefers-color-scheme:dark){.ok{background:#17352a;color:#8fe0ae}:root{--on:color-mix(in srgb,var(--brand) 45%,#fff);--soft:color-mix(in srgb,var(--brand) 24%,var(--card))}}`;
/** breiter Bildschirm: Kalender links, Uhrzeiten rechts */
const PICK_CSS = `@media(min-width:720px){main{max-width:780px}.pick{display:grid;grid-template-columns:1fr 1fr;gap:36px}.day h3{margin-top:22px}.body{padding:28px 32px 32px}}`;
/** in den Shop oder eine Website eingebettet: ohne Rahmen und Kopf, die Seite aussen gibt den Platz */
const EMBED_CSS = `body{background:transparent;min-height:0}main{max-width:none;padding:0}.card{border-radius:0;box-shadow:none;background:transparent}.body{padding:4px}`;
/** meldet der einbettenden Seite die Höhe */
export const BOOKING_EMBED_SCRIPT = `(function(){function s(){parent.postMessage({type:'cmx-termin',height:document.documentElement.offsetHeight},'*')}new ResizeObserver(s).observe(document.documentElement);s()})()`;

const shell = (title: string, company: string, embed: boolean, head: string, body: string, css = '') =>
  publicPage([title, company].filter(Boolean).join(' · '), `${embed ? '' : head}<div class="body">${body}</div>`, { css: CSS + css + (embed ? EMBED_CSS : ''), script: embed ? BOOKING_EMBED_SCRIPT : undefined });

const monthOf = (day: IsoDate) => day.slice(0, 7);
const shiftMonth = (m: string, n: number) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 + n, 1)).toISOString().slice(0, 7);

/**
 * Seite für Kunden, ohne JavaScript: Tag im Monatskalender wählen, dann die Uhrzeit, dann bestätigen. Jeder Schritt ist ein Link,
 * gebucht wird erst mit dem Absenden des Formulars.
 */
export function bookingPageHtml(v: BookingPageView, o: BookingPageOptions): string {
  const q = (p: Record<string, string | number | null | undefined>) => {
    const s = Object.entries({ variante: o.variant, person: o.person, ...p, einbetten: o.embed ? 1 : null }).filter(([, x]) => x !== null && x !== undefined).map(([k, x]) => `${k}=${x}`).join('&amp;');
    return `${attr(o.base)}${s ? `?${s}` : ''}`;
  };
  const head = `<div class="band">${v.logo ? `<span class="logo"><img src="${attr(o.base)}/logo" alt="${attr(v.company || 'Logo')}"></span>` : escapeHtml(v.company)}</div>`;
  const moving = o.move === null ? undefined : v.slots.find((s) => s.position === o.move);
  const cancelling = o.cancel === null ? undefined : v.slots.find((s) => s.position === o.cancel);
  const termin = moving?.position;
  const openCount = v.quantity - v.slots.length;
  const err = o.error ? `<p class="err" role="alert">${escapeHtml(o.error)}</p>` : '';
  const box = (k: keyof typeof ICONS, start: IsoDateTime, before: string, after: string, cls: string) =>
    `<div class="${cls}">${icon(k)}<div>${before}<b>${escapeHtml(dayText(zoneDay(start)))}</b>${zoneTime(start)} bis ${zoneTime(Date.parse(start) + v.minutes * MIN)} Uhr${after}</div></div>`;
  const nth = (n: number) => (v.quantity > 1 ? `<span class="sub">Termin ${n} von ${v.quantity}</span>` : '');
  const done = o.done ? `<p class="ok" role="status">${icon('check')}<span>${{ booked: 'Der Termin ist gebucht.', moved: 'Der Termin ist verschoben.', cancelled: 'Der Termin ist abgesagt.' }[o.done]} Die Bestätigung kommt gleich per <span style="white-space:nowrap">E-Mail</span>.</span></p>` : '';
  const slots = v.slots
    .map((s) =>
      box(
        'calendar',
        s.start,
        nth(s.position),
        `${s.past ? '<br><span class="sub">vorbei</span>' : ''}<div class="go">${!s.past && s.joinUrl ? `<a href="${attr(s.joinUrl)}" target="_blank" rel="noopener noreferrer">Am Meeting teilnehmen</a>` : ''}${s.movable ? `<a href="${q({ termin: s.position })}">Verschieben</a>` : ''}${s.cancellable ? `<a href="${q({ absagen: s.position })}">Absagen</a>` : ''}</div>`,
        'slot',
      ),
    )
    .join('');

  let choose = '';
  let css = '';
  const time = o.time && o.days.some((d) => d.times.includes(o.time!)) ? o.time : null;
  if (cancelling)
    choose = `<section class="step"><h2>Diesen Termin absagen?</h2>${box('calendar', cancelling.start, nth(cancelling.position), '', 'pickd')}${err}<form method="post" action="${q({})}"><input type="hidden" name="absagen" value="${cancelling.position}"><button class="btn" type="submit">Termin absagen</button></form><p class="staff"><a href="${q({})}">Nicht absagen</a></p></section>`;
  else if (moving || openCount > 0) {
    const before = moving ? `<p class="sub">Bisher: ${escapeHtml(bookingWhen(moving.start, v.minutes))}</p>` : '';
    const back = moving ? `<p class="staff"><a href="${q({})}">Nicht verschieben</a></p>` : '';
    const row = (k: 'person' | 'people' | 'calendar', p: Record<string, string>, name: string) => `<a href="${q(p)}" rel="nofollow"><span>${icon(k)}</span>${escapeHtml(name)}<i>${icon('right')}</i></a>`;
    if (v.variants.length && !o.variant) choose = `<section class="step"><h2>Was soll es sein?</h2>${err}<div class="who">${v.variants.map((x) => row('calendar', { variante: x.id }, x.name)).join('')}</div></section>`;
    else if (v.people.length && !o.person) {
      choose = `<section class="step"><h2>Mit wem?</h2>${err}<div class="who">${v.people.map((p) => row('person', { person: p.id }, p.name)).join('')}${v.anyone ? row('people', { person: 'egal' }, 'Egal, wer zuerst Zeit hat') : ''}</div></section>`;
    } else if (!o.days.length) choose = `<section class="step"><h2>${moving ? 'Neue Zeit wählen' : 'Termin wählen'}</h2>${before}${err}<p class="sub">Im Moment ist keine Zeit frei. Bitte später noch einmal nachsehen.</p>${back}</section>`;
    else if (time) {
      const c = o.contact?.values;
      const field = (k: keyof BookingContactInput, label: string, extra: string) => `<label>${label}<input name="${k}" maxlength="${BOOKING_INPUT_MAX[k]}" value="${attr(c?.[k] ?? '')}" ${extra}></label>`;
      const contact = o.contact
        ? `${field('name', 'Vor- und Nachname', 'autocomplete="name" required')}${field('company', 'Firma (freiwillig)', 'autocomplete="organization"')}${field('email', 'E-Mail', 'type="email" autocomplete="email" inputmode="email" required')}${field('phone', 'Telefon (freiwillig)', 'type="tel" autocomplete="tel"')}<label>Worum geht es? (freiwillig)<textarea name="message" maxlength="${BOOKING_INPUT_MAX.message}">${escapeHtml(c?.message ?? '')}</textarea></label><div class="x" aria-hidden="true"><label>Bitte leer lassen<input name="_falle" tabindex="-1" autocomplete="off"></label></div><input type="hidden" name="_t" value="${attr(o.contact.stamp)}">`
        : '';
      choose = `<section class="step"><h2>${moving ? 'Termin verschieben' : 'Termin bestätigen'}</h2>${before}${box('calendar', time, moving ? '' : nth(v.slots.length + 1), `<br><a href="${q({ tag: zoneDay(time), termin })}">Andere Zeit wählen</a>`, 'pickd')}${err}<form method="post" action="${q({})}"><input type="hidden" name="start" value="${time}">${moving ? `<input type="hidden" name="termin" value="${moving.position}">` : ''}${contact}<button class="btn" type="submit">${moving ? 'Termin verschieben' : 'Termin buchen'}</button></form>${back}</section>`;
    } else {
      css = PICK_CSS;
      const first = monthOf(o.days[0]!.day);
      const last = monthOf(o.days[o.days.length - 1]!.day);
      const wanted = o.month ?? (o.day ? monthOf(o.day) : first);
      const month = wanted < first ? first : wanted > last ? last : wanted;
      const inMonth = new Map(o.days.filter((d) => monthOf(d.day) === month).map((d) => [d.day, d]));
      const chosen = (o.day && inMonth.get(o.day)) || [...inMonth.values()][0];
      const arrow = (to: string, ok: boolean, k: 'left' | 'right', label: string) => (ok ? `<a href="${q({ monat: to, termin })}" aria-label="${label}" rel="nofollow">${icon(k)}</a>` : `<i>${icon(k)}</i>`);
      const lead = (new Date(`${month}-01T12:00:00Z`).getUTCDay() + 6) % 7;
      const count = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
      const cells = Array.from({ length: count }, (_, n) => {
        const day = `${month}-${String(n + 1).padStart(2, '0')}`;
        const at = n ? '' : ` style="grid-column:${lead + 1}"`;
        // eingebettet ohne Sprungmarke: Sie würde die Seite aussen mitbewegen
        return inMonth.has(day) ? `<a href="${q({ tag: day, termin })}${o.embed ? '' : '#zeiten'}" aria-label="${dayText(day)}"${chosen?.day === day ? ' aria-current="date"' : ''} rel="nofollow"${at}>${n + 1}</a>` : `<span${at}>${n + 1}</span>`;
      }).join('');
      const group = (name: string, list: IsoDateTime[]) => (list.length ? `<h4>${name}</h4><div class="times">${list.map((t) => `<a href="${q({ zeit: t, termin })}" rel="nofollow">${zoneTime(t)}</a>`).join('')}</div>` : '');
      choose = `<section class="step"><h2>${moving ? 'Neue Zeit wählen' : v.quantity > 1 ? `Termin ${v.slots.length + 1} von ${v.quantity} wählen` : 'Termin wählen'}</h2>${before}${err}<div class="pick"><div><div class="mon">${arrow(shiftMonth(month, -1), month > first, 'left', 'Früherer Monat')}<span>${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}</span>${arrow(shiftMonth(month, 1), month < last, 'right', 'Späterer Monat')}</div><div class="cal">${['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((d) => `<small>${d}</small>`).join('')}${cells}</div></div><div class="day" id="zeiten">${
        chosen ? `<h3>${escapeHtml(dayText(chosen.day))}</h3>${group('Vormittag', chosen.times.filter((t) => zoneTime(t) < '12:00'))}${group('Nachmittag', chosen.times.filter((t) => zoneTime(t) >= '12:00'))}` : '<h3>In diesem Monat ist nichts frei</h3>'
      }</div></div>${back}</section>`;
    }
  }
  const info = `<p class="meta"><span>${icon('clock')}${bookingLength(v.minutes)}</span>${v.meet ? `<span>${icon('video')}Online-Meeting</span>` : ''}${v.person ? `<span>${icon('person')}mit ${escapeHtml(v.person)}</span>` : ''}</p>${(v.variants.length && o.variant) || (v.people.length && o.person) ? `<p class="go">${v.variants.length && o.variant ? `<a href="${q({ variante: null, person: null })}">Anderes Angebot wählen</a>` : ''}${v.people.length && o.person ? `<a href="${q({ person: null })}">Andere Person wählen</a>` : ''}</p>` : ''}`;
  return shell(v.title, v.company, o.embed, head, `${done}<h1>${escapeHtml(v.title)}</h1>${info}${moving || cancelling || time ? '' : slots}${choose}`, css);
}
export const bookingMessageHtml = (title: string, text: string, o: { embed?: boolean } = {}): string => shell(title, '', !!o.embed, '', `<h1>${escapeHtml(title)}</h1><p class="sub">${escapeHtml(text)}</p>`);
