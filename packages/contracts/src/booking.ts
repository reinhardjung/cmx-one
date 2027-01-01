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

/** Artikel, für den Kunden einen Termin wählen; dieselbe Bedingung steht in apps/server/src/booking/core.ts in SQL */
export const isBookable = (a: { kind: string; bookingMinutes?: number | null }): boolean => a.kind === 'service' && !!a.bookingMinutes;
/** Die Felder gibt es nur bei Dienstleistungen mit Dauer */
export function normalizeBookingFields<T extends { kind: string; bookingMinutes?: number | null; bookingMeet?: boolean; bookingOpen?: boolean }>(a: T): Pick<T, 'bookingMinutes' | 'bookingMeet' | 'bookingOpen'> {
  const on = isBookable(a);
  return { bookingMinutes: on ? a.bookingMinutes! : null, bookingMeet: on && a.bookingMeet === true, bookingOpen: on && a.bookingOpen === true };
}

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

export type BookingMailKind = 'invite' | 'reminder' | 'confirm' | 'moved';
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
}
const hello = (name: string) => `Guten Tag${name ? ` ${name}` : ''}`;
const bye = (company: string) => `Freundliche Grüsse${company ? `\n${company}` : ''}`;
export function bookingMail(kind: BookingMailKind, f: BookingMailFacts): { subject: string; text: string } {
  const what = `${f.title}, ${bookingLength(f.minutes)}${f.meet ? ', online' : ''}`;
  const parts = (subject: string, ...lines: string[]) => ({ subject, text: [hello(f.name), ...lines, bye(f.company)].join('\n\n') });
  if (kind === 'invite') return parts(`Termin wählen: ${f.title}`, `Vielen Dank für den Kauf. Jetzt ${f.open === 1 ? 'lässt sich der Termin' : `lassen sich die ${f.open} Termine`} wählen:\n${what}`, f.url, 'Über denselben Link lässt sich ein Termin später verschieben.');
  if (kind === 'reminder') return parts(`Termin noch offen: ${f.title}`, `Es ist noch kein Termin gewählt:\n${what}`, `Hier stehen die freien Zeiten:\n${f.url}`);
  const when = f.start ? bookingWhen(f.start, f.minutes) : '';
  return parts(
    `${kind === 'moved' ? 'Termin verschoben' : 'Termin gebucht'}: ${f.title}`,
    `${kind === 'moved' ? 'Der neue Termin:' : 'Der Termin:'}\n${f.title}\n${when}`,
    ...(f.joinUrl ? [`Das Gespräch findet online statt. Bitte zur vereinbarten Zeit diesen Link öffnen:\n${f.joinUrl}`] : []),
    ...(f.open > 0 ? [`Noch zu wählen: ${f.open === 1 ? 'ein Termin' : `${f.open} Termine`}\n${f.url}`] : []),
    `Passt die Zeit nicht mehr? Hier lässt sich der Termin verschieben:\n${f.url}`,
  );
}
/** E-Mail an die Person, bei der gebucht wurde */
export function bookingHostMail(f: { title: string; minutes: number; start: IsoDateTime; customer: string; email: string; moved: boolean; url: string; noMeet: boolean }): { subject: string; text: string } {
  return {
    subject: `${f.moved ? 'Termin verschoben' : 'Neuer Termin'}: ${f.title} mit ${f.customer}`,
    text: [`${f.customer}${f.email ? ` (${f.email})` : ''} hat einen Termin ${f.moved ? 'verschoben' : 'gebucht'}:\n${f.title}\n${bookingWhen(f.start, f.minutes)}`, `Termin in CMX One:\n${f.url}`, ...(f.noMeet ? ['Der Meet-Link fehlt, weil Online-Meetings in dieser Installation nicht eingerichtet sind. Bitte gib dem Kunden selbst Bescheid, wie ihr euch trefft.'] : [])].join('\n\n'),
  };
}
/** Kalendereintrag für den Kunden; eine höhere Folgenummer ersetzt den früheren Eintrag */
export function bookingIcs(f: { uid: string; sequence: number; title: string; company: string; start: IsoDateTime; minutes: number; joinUrl: string; url: string; now: IsoDateTime }): string {
  const end = Date.parse(f.start) + f.minutes * MIN;
  const ics = eventToIcs(
    {
      title: [f.title, f.company].filter(Boolean).join(' · '),
      description: [f.joinUrl ? `Am Meeting teilnehmen: ${f.joinUrl}` : '', `Termin verschieben: ${f.url}`].filter(Boolean).join('\n'),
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
  return ics.replace('CALSCALE:GREGORIAN', 'CALSCALE:GREGORIAN\r\nMETHOD:PUBLISH').replace('BEGIN:VEVENT', `BEGIN:VEVENT\r\nSEQUENCE:${f.sequence}`);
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
  /** gebuchte Termine */
  slots: { position: number; start: IsoDateTime; joinUrl: string; movable: boolean; past: boolean }[];
}
export interface BookingPageOptions {
  /** /termin/<Code> */
  base: string;
  embed: boolean;
  days: FreeDay[];
  /** ab diesem Tag anzeigen */
  from: IsoDate | null;
  /** diesen gebuchten Termin verschieben */
  move: number | null;
  /** offene Buchung ohne Kauf: Angaben zur Person, signierter Zeitpunkt des Ladens */
  contact: { stamp: string; values?: BookingContactInput } | null;
  /** gerade gebucht oder verschoben */
  done: 'booked' | 'moved' | null;
  error?: string;
}

const attr = (s: string) => escapeHtml(s).replace(/"/g, '&quot;');
const PAGE_DAYS = 5;
const CSS = `.times{display:grid;grid-template-columns:repeat(auto-fill,minmax(82px,1fr));gap:8px}
fieldset{border:0;margin:18px 0 0;padding:0;min-width:0}legend{font-weight:650;font-size:15px;padding:0;margin-bottom:8px}
.t{position:relative;margin:0}.t input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.t span{display:flex;align-items:center;justify-content:center;min-height:44px;border-radius:12px;border:1px solid var(--line);background:var(--tile);font-variant-numeric:tabular-nums}
.t input:checked+span{background:var(--brand);color:var(--ink);border-color:var(--brand)}.t input:focus-visible+span{outline:3px solid var(--text);outline-offset:2px}
.nav{display:flex;justify-content:space-between;gap:12px;margin-top:16px}.nav a,.go a{color:inherit;font-weight:600;font-size:15px;display:inline-block;padding:8px 0}
.slot{background:var(--tile);border-radius:14px;padding:12px 16px;margin-top:12px}.slot b{display:block}.go{display:flex;flex-wrap:wrap;gap:0 18px}
.ok{background:#e2f5e9;color:#17663a;border-radius:12px;padding:10px 14px;margin:0 0 14px;font-weight:600}
@media(prefers-color-scheme:dark){.ok{background:#17352a;color:#8fe0ae}}
input[type=radio]{padding:0}`;
/** in den Shop oder eine Website eingebettet: ohne Rahmen und Kopf, die Seite aussen gibt den Platz */
const EMBED_CSS = `body{background:transparent;min-height:0}main{max-width:none;padding:0}.card{border-radius:0;box-shadow:none;background:transparent}.body{padding:4px}`;
/** meldet der einbettenden Seite die Höhe */
export const BOOKING_EMBED_SCRIPT = `(function(){function s(){parent.postMessage({type:'cmx-termin',height:document.documentElement.offsetHeight},'*')}new ResizeObserver(s).observe(document.documentElement);s()})()`;

const shell = (title: string, company: string, embed: boolean, head: string, body: string) =>
  publicPage([title, company].filter(Boolean).join(' · '), `${embed ? '' : head}<div class="body">${body}</div>`, { css: CSS + (embed ? EMBED_CSS : ''), script: embed ? BOOKING_EMBED_SCRIPT : undefined });

export function bookingPageHtml(v: BookingPageView, o: BookingPageOptions): string {
  const q = (p: Record<string, string | number | null>) => {
    const s = Object.entries({ ...p, einbetten: o.embed ? 1 : null }).filter(([, x]) => x !== null).map(([k, x]) => `${k}=${x}`).join('&amp;');
    return `${attr(o.base)}${s ? `?${s}` : ''}`;
  };
  const head = `<div class="band">${v.logo ? `<span class="logo"><img src="${attr(o.base)}/logo" alt="${attr(v.company || 'Logo')}"></span>` : escapeHtml(v.company)}</div>`;
  const moving = o.move === null ? undefined : v.slots.find((s) => s.position === o.move);
  const openCount = v.quantity - v.slots.length;
  const done = o.done ? `<p class="ok" role="status">${o.done === 'moved' ? 'Der Termin ist verschoben.' : 'Der Termin ist gebucht.'} Die Bestätigung kommt gleich per E-Mail.</p>` : '';
  const slots = moving
    ? ''
    : v.slots
        .map(
          (s) =>
            `<section class="slot">${v.quantity > 1 ? `<span class="sub">Termin ${s.position} von ${v.quantity}</span>` : ''}<b>${escapeHtml(bookingWhen(s.start, v.minutes))}</b>${s.past ? '<span class="sub">vorbei</span>' : ''}<div class="go">${!s.past && s.joinUrl ? `<a href="${attr(s.joinUrl)}" target="_blank" rel="noopener noreferrer">Am Meeting teilnehmen</a>` : ''}${s.movable ? `<a href="${q({ termin: s.position })}">Verschieben</a>` : ''}</div></section>`,
        )
        .join('');

  let choose = '';
  if (moving || openCount > 0) {
    const heading = moving ? `<p class="sub">Bisher: ${escapeHtml(bookingWhen(moving.start, v.minutes))}</p><h2 style="margin-top:16px">Neue Zeit wählen</h2>` : `<h2 style="margin-top:18px">${v.quantity > 1 ? `Termin ${v.slots.length + 1} von ${v.quantity} wählen` : 'Zeit wählen'}</h2>`;
    const i = Math.max(0, o.from ? o.days.findIndex((d) => d.day >= o.from!) : 0);
    const shown = o.days.slice(i, i + PAGE_DAYS);
    const nav = (d: FreeDay | undefined, text: string) => (d ? `<a href="${q({ ab: d.day, termin: moving ? moving.position : null })}">${text}</a>` : '<span></span>');
    const err = o.error ? `<p class="err" role="alert">${escapeHtml(o.error)}</p>` : '';
    if (!shown.length) choose = `${heading}${err}<p class="sub">Im Moment ist keine Zeit frei. Bitte später noch einmal nachsehen.</p>`;
    else {
      const c = o.contact?.values;
      const field = (k: keyof BookingContactInput, label: string, extra: string) => `<label>${label}<input name="${k}" maxlength="${BOOKING_INPUT_MAX[k]}" value="${attr(c?.[k] ?? '')}" ${extra}></label>`;
      const contact = o.contact
        ? `${field('name', 'Vor- und Nachname', 'autocomplete="name" required')}${field('company', 'Firma (freiwillig)', 'autocomplete="organization"')}${field('email', 'E-Mail', 'type="email" autocomplete="email" inputmode="email" required')}${field('phone', 'Telefon (freiwillig)', 'type="tel" autocomplete="tel"')}<label>Worum geht es? (freiwillig)<textarea name="message" maxlength="${BOOKING_INPUT_MAX.message}">${escapeHtml(c?.message ?? '')}</textarea></label><div class="x" aria-hidden="true"><label>Bitte leer lassen<input name="_falle" tabindex="-1" autocomplete="off"></label></div><input type="hidden" name="_t" value="${attr(o.contact.stamp)}">`
        : '';
      choose = `${heading}${err}<form method="post" action="${q({})}">${moving ? `<input type="hidden" name="termin" value="${moving.position}">` : ''}${shown
        .map((d) => `<fieldset><legend>${escapeHtml(dayText(d.day))}</legend><div class="times">${d.times.map((t) => `<label class="t"><input type="radio" name="start" value="${t}" required><span>${zoneTime(t)}</span></label>`).join('')}</div></fieldset>`)
        .join('')}<nav class="nav" aria-label="Weitere Tage">${nav(i > 0 ? o.days[Math.max(0, i - PAGE_DAYS)] : undefined, 'Frühere Tage')}${nav(o.days[i + PAGE_DAYS], 'Spätere Tage')}</nav>${contact}<button class="btn" type="submit">${moving ? 'Termin verschieben' : 'Termin buchen'}</button></form>${moving ? `<p class="staff"><a href="${q({})}">Nicht verschieben</a></p>` : ''}`;
    }
  }
  return shell(v.title, v.company, o.embed, head, `${done}<h1>${escapeHtml(v.title)}</h1><p class="sub">${bookingLength(v.minutes)}${v.meet ? ' · Online-Meeting' : ''}</p>${slots}${choose}`);
}
export const bookingMessageHtml = (title: string, text: string, o: { embed?: boolean } = {}): string => shell(title, '', !!o.embed, '', `<h1>${escapeHtml(title)}</h1><p class="sub">${escapeHtml(text)}</p>`);
