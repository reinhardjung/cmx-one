/**
 * Altversion „Beleg per E-Mail versenden“ (3.5): persönliche SMTP-Einstellungen, ausdrücklich bestätigte
 * Versandaufträge mit eingefrorenem PDF, Terminversand, wiederkehrender Versand und Versandhistorie.
 * Gemeinsame Regeln für Server und Frontend Edition.
 */
import type { FieldError } from './common';

export type SmtpTls = 'starttls' | 'smtps';

export interface MailSettings {
  smtpHost: string;
  smtpPort: number;
  smtpTls: SmtpTls;
  fromAddress: string;
  fromName: string;
  smtpUser: string;
  /** Passwort wird nie zurückgegeben */
  passwordConfigured: boolean;
  /** IANA-Zeitzone für Versandtermine */
  timezone: string;
  /** 0 = noch nie gespeichert */
  version: number;
  /** Server, Absender und Zeitzone vorhanden */
  configured: boolean;
}

export interface MailSettingsInput {
  smtpHost: string;
  smtpPort: number;
  smtpTls: SmtpTls;
  fromAddress: string;
  fromName: string;
  smtpUser: string;
  timezone: string;
  /** neues Passwort; leer/fehlend = bisheriges bleibt */
  password?: string;
  /** gespeichertes Passwort ausdrücklich löschen */
  clearPassword?: boolean;
  expectedVersion: number;
}

export type DeliveryState = 'pending' | 'leased' | 'sending' | 'accepted' | 'failed' | 'unknown' | 'cancelled';
export const DELIVERY_STATE_TEXT: Record<DeliveryState, string> = {
  pending: 'Eingeplant',
  leased: 'Wird vorbereitet',
  sending: 'Übergabe an SMTP läuft',
  accepted: 'An SMTP übergeben',
  failed: 'Fehlgeschlagen',
  unknown: 'SMTP-Annahme unklar – kein automatischer Neuversand',
  cancelled: 'Abgebrochen',
};

export interface ReceiptDelivery {
  id: string;
  receiptId: string;
  receiptVersion: number;
  recipient: string;
  subject: string;
  body: string;
  pdfName: string;
  attachments: string[];
  state: DeliveryState;
  /** gewählter Versandtermin (sonst sofort) */
  scheduledAt: string | null;
  acceptedAt: string | null;
  createdAt: string;
  attempts: number;
  error: string;
  /** aus einem Versandplan erzeugt */
  ruleId: string | null;
}

export interface DeliveryAttachment {
  name: string;
  mime: string;
  /** Base64 */
  content: string;
}

export interface SendReceiptCommand {
  receiptId: string;
  /** gespeicherte Belegversion, deren PDF versendet wird */
  receiptVersion: number;
  /** 32 Hexzeichen; dieselbe ID mit demselben Inhalt liefert denselben Auftrag */
  requestId: string;
  to: string;
  subject: string;
  body: string;
  pdf: { name: string; content: string };
  attachments: DeliveryAttachment[];
  /** Termin als lokale Zeit „YYYY-MM-DDTHH:mm“ in timezone; fehlt = sofort */
  sendLocal?: string;
  timezone?: string;
  /** Sofortversand erst nach so vielen Sekunden übergeben (Zeit zum Abbrechen, höchstens 30) */
  delaySeconds?: number;
  confirmed: boolean;
}

export type DeliveryFrequency = 'never' | 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'halfyearly' | 'yearly' | 'every5min';
export const DELIVERY_FREQUENCY_TEXT: Record<DeliveryFrequency, string> = {
  never: 'Nie',
  daily: 'Täglich',
  weekly: 'Wöchentlich',
  monthly: 'Monatlich',
  quarterly: 'Vierteljährlich',
  halfyearly: 'Halbjährlich',
  yearly: 'Jährlich',
  every5min: 'Alle 5 Minuten (Test)',
};
/**
 * „Alle 5 Minuten“ (Reiny 22.12.2026) ist ein Testlauf nur für die Administration: nach höchstens so vielen Versänden
 * endet der Plan von selbst, damit ein vergessener Test keinen Kunden mit Belegen überschwemmt.
 */
export const EVERY5MIN_MAX_RUNS = 12;
/**
 * Was je Termin versendet wird (Reiny 22.12.2026): „resend“ = genau das bestätigte PDF erneut (keine neuen Belege);
 * „invoice“ = der Beleg dient als Vorlage, jeder Termin erstellt eine neue Rechnung (eigene Nummer, Datum,
 * Leistungszeitraum) und versendet sie.
 */
export type DeliveryRuleMode = 'resend' | 'invoice';
export const DELIVERY_RULE_MODE_TEXT: Record<DeliveryRuleMode, string> = {
  resend: 'Gleiches PDF erneut (keine neue Rechnung)',
  invoice: 'Jedes Mal neue Rechnung (neue Nummer)',
};
export type DeliveryRuleState = 'active' | 'paused' | 'finished' | 'blocked';
export const DELIVERY_RULE_STATE_TEXT: Record<DeliveryRuleState, string> = { active: 'Aktiv', paused: 'Gestoppt', finished: 'Beendet', blocked: 'Angehalten' };

export interface DeliveryRule {
  id: string;
  receiptId: string;
  receiptVersion: number;
  version: number;
  frequency: DeliveryFrequency;
  mode: DeliveryRuleMode;
  /** Anzahl Versände seit dem letzten Bestätigen (Grenze bei „Alle 5 Minuten“) */
  runs: number;
  startDate: string;
  endDate: string | null;
  /** HH:mm (24 Stunden) */
  sendTime: string;
  timezone: string;
  to: string;
  subject: string;
  body: string;
  nextAt: string | null;
  lastAt: string | null;
  state: DeliveryRuleState;
  lastError: string;
  pdfSha256: string;
  attachments: string[];
}

export interface DeliveryRuleInput {
  receiptVersion: number;
  frequency: DeliveryFrequency;
  /** fehlt = „resend“ */
  mode?: DeliveryRuleMode;
  startDate: string;
  endDate: string | null;
  sendTime: string;
  timezone: string;
  to: string;
  subject: string;
  body: string;
  pdf: { name: string; content: string };
  attachments: DeliveryAttachment[];
  confirmed: boolean;
  /** 0 = neuer Plan */
  expectedVersion: number;
}

export const MAX_ATTACHMENTS = 10;
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const MAX_DELIVERY_PDF_BYTES = 20 * 1024 * 1024;
export const MAX_DELIVERY_ATTEMPTS = 5;

/** Bewusst schlicht: eine Adresse, keine Anzeigenamen, keine Zeilenumbrüche (Header-Injection). */
export const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
export const isEmail = (s: string) => s.length <= 254 && EMAIL_RE.test(s);
export const HOST_RE = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

export function isTimeZone(tz: string): boolean {
  if (!tz || tz.length > 100) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Dekodierte Base64-Länge ohne Dekodieren */
export const base64Size = (b64: string) => Math.floor((b64.replace(/[^A-Za-z0-9+/]/g, '').length * 3) / 4);

export function mailSettingsIssues(s: MailSettingsInput): FieldError[] {
  const e: FieldError[] = [];
  if (s.smtpHost && !HOST_RE.test(s.smtpHost)) e.push({ field: 'smtpHost', message: 'Ungültiger Servername.' });
  if (!Number.isInteger(s.smtpPort) || s.smtpPort < 1 || s.smtpPort > 65535) e.push({ field: 'smtpPort', message: 'Port 1–65535.' });
  if (s.smtpTls !== 'starttls' && s.smtpTls !== 'smtps') e.push({ field: 'smtpTls', message: 'STARTTLS oder SMTPS wählen.' });
  if (s.fromAddress && !isEmail(s.fromAddress)) e.push({ field: 'fromAddress', message: 'Ungültige Absender-E-Mail.' });
  if (/[\r\n]/.test(s.fromName) || s.fromName.length > 255) e.push({ field: 'fromName', message: 'Ungültiger Absendername.' });
  if (/[\r\n]/.test(s.smtpUser) || s.smtpUser.length > 255) e.push({ field: 'smtpUser', message: 'Ungültiger Benutzername.' });
  if (s.password !== undefined && (s.password.length > 1000 || /[\r\n]/.test(s.password))) e.push({ field: 'password', message: 'Ungültiges Passwort.' });
  if (!isTimeZone(s.timezone)) e.push({ field: 'timezone', message: 'Unbekannte Zeitzone.' });
  return e;
}

function attachmentIssues(list: DeliveryAttachment[]): FieldError[] {
  if (!Array.isArray(list)) return [{ field: 'attachments', message: 'Anhänge ungültig.' }];
  if (list.length > MAX_ATTACHMENTS) return [{ field: 'attachments', message: `Höchstens ${MAX_ATTACHMENTS} Anhänge.` }];
  let total = 0;
  for (const a of list) {
    if (!a || typeof a.name !== 'string' || !a.name.trim() || a.name.length > 255 || /[\r\n"\\/]/.test(a.name)) return [{ field: 'attachments', message: 'Ungültiger Dateiname.' }];
    if (typeof a.mime !== 'string' || !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(a.mime)) return [{ field: 'attachments', message: `„${a.name}“: unbekannter Dateityp.` }];
    if (typeof a.content !== 'string') return [{ field: 'attachments', message: 'Anhang ohne Inhalt.' }];
    total += base64Size(a.content);
  }
  if (total > MAX_ATTACHMENT_BYTES) return [{ field: 'attachments', message: 'Anhänge zusammen höchstens 8 MiB.' }];
  return [];
}

function messageIssues(c: { to: string; subject: string; body: string; pdf: { name: string; content: string }; attachments: DeliveryAttachment[]; confirmed: boolean }): FieldError[] {
  const e: FieldError[] = [];
  if (!isEmail(c.to?.trim() ?? '')) e.push({ field: 'to', message: 'Gültige Empfänger-E-Mail angeben.' });
  if (!c.subject?.trim() || c.subject.length > 500 || /[\r\n]/.test(c.subject)) e.push({ field: 'subject', message: 'Betreff (höchstens 500 Zeichen, einzeilig).' });
  if (!c.body?.trim() || c.body.length > 20000) e.push({ field: 'body', message: 'Nachricht erforderlich.' });
  if (!c.pdf || typeof c.pdf.content !== 'string' || !c.pdf.content || base64Size(c.pdf.content) > MAX_DELIVERY_PDF_BYTES) e.push({ field: 'pdf', message: 'Beleg-PDF fehlt oder ist zu gross.' });
  if (!c.pdf?.name || !/\.pdf$/i.test(c.pdf.name) || /[\r\n"\\/]/.test(c.pdf.name) || c.pdf.name.length > 255) e.push({ field: 'pdf', message: 'Ungültiger PDF-Name.' });
  e.push(...attachmentIssues(c.attachments));
  if (c.confirmed !== true) e.push({ field: 'confirmed', message: 'Versand ausdrücklich bestätigen.' });
  return e;
}

export function sendIssues(c: SendReceiptCommand): FieldError[] {
  const e = messageIssues(c);
  if (!/^[a-f0-9]{32}$/.test(c.requestId ?? '')) e.push({ field: 'requestId', message: 'Ungültige Anfrage-ID.' });
  if (c.delaySeconds !== undefined && !(Number.isInteger(c.delaySeconds) && c.delaySeconds >= 0 && c.delaySeconds <= 30)) e.push({ field: 'delaySeconds', message: 'Höchstens 30 Sekunden.' });
  if (c.sendLocal !== undefined) {
    if (!c.timezone || !isTimeZone(c.timezone)) e.push({ field: 'timezone', message: 'Zeitzone wählen.' });
    else if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(c.sendLocal) || localToUtc(c.sendLocal.slice(0, 10), c.sendLocal.slice(11), c.timezone, true) === null) e.push({ field: 'sendLocal', message: 'Diese lokale Uhrzeit gibt es in der Zeitzone nicht.' });
  }
  return e;
}

export function ruleIssues(r: DeliveryRuleInput): FieldError[] {
  const e = r.frequency === 'never' ? [] : messageIssues(r);
  if (!(r.frequency in DELIVERY_FREQUENCY_TEXT)) e.push({ field: 'frequency', message: 'Versandrhythmus wählen.' });
  if (r.mode !== undefined && !(r.mode in DELIVERY_RULE_MODE_TEXT)) e.push({ field: 'mode', message: 'Wählen, was versendet wird.' });
  if (r.frequency !== 'never') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(r.startDate ?? '')) e.push({ field: 'startDate', message: 'Beginn angeben.' });
    if (r.endDate !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(r.endDate) || r.endDate < r.startDate)) e.push({ field: 'endDate', message: 'Ende liegt vor dem Beginn.' });
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(r.sendTime ?? '')) e.push({ field: 'sendTime', message: 'Uhrzeit HH:MM (24 Stunden).' });
    if (!isTimeZone(r.timezone)) e.push({ field: 'timezone', message: 'Unbekannte Zeitzone.' });
  }
  return e;
}

/* ------------------------------------------------------------------------------- Zeitzonen und Termine */

/** Versatz der Zeitzone in Minuten zum Zeitpunkt t (positiv östlich von UTC). */
function offsetMinutes(t: number, tz: string): number {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(t));
  const v = (k: string) => Number(p.find((x) => x.type === k)?.value);
  return Math.round((Date.UTC(v('year'), v('month') - 1, v('day'), v('hour'), v('minute'), v('second')) - Math.floor(t / 1000) * 1000) / 60000);
}

/**
 * Lokales Datum + Uhrzeit in einer IANA-Zone → UTC-Zeitpunkt.
 * strict: eine in der Zone nicht existierende Uhrzeit (Zeitumstellung) → null; sonst wird sie nach vorne verschoben.
 */
export function localToUtc(date: string, time: string, tz: string, strict = false): Date | null {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [hh, mm] = time.split(':').map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const o1 = offsetMinutes(guess, tz);
  let t = guess - o1 * 60000;
  const o2 = offsetMinutes(t, tz);
  if (o2 !== o1) t = guess - o2 * 60000;
  const back = new Date(t + offsetMinutes(t, tz) * 60000);
  const same = back.getUTCFullYear() === y && back.getUTCMonth() === m - 1 && back.getUTCDate() === d && back.getUTCHours() === hh && back.getUTCMinutes() === mm;
  if (!same) {
    if (strict) return null;
    // Lücke bei der Zeitumstellung: auf die erste gültige Minute danach
    t = guess - Math.min(o1, o2) * 60000;
  }
  return new Date(t);
}

/** Heutiges Datum (YYYY-MM-DD) in einer Zone */
export function todayIn(tz: string, now = new Date()): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  return ['year', 'month', 'day'].map((k) => p.find((x) => x.type === k)!.value).join('-');
}

/** Uhrzeit (HH:MM) in einer Zone */
export function timeIn(tz: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
}

/* ------------------------------------------------------------------------------- Versandzeit der Belege (Regel 151) */
export const SEND_TIME = '09:00';
/** Sekunden, in denen sich ein Sofortversand noch abbrechen lässt */
export const SEND_UNDO_SECONDS = 5;
export interface SendTime {
  date: string;
  time: string;
}
/** Vorgabe: vor 9:00 heute 9:00, danach jetzt */
export function defaultSendTime(tz: string, now = new Date()): SendTime {
  const time = timeIn(tz, now);
  return { date: todayIn(tz, now), time: time < SEND_TIME ? SEND_TIME : time };
}
export const nowSendTime = (tz: string, now = new Date()): SendTime => ({ date: todayIn(tz, now), time: timeIn(tz, now) });
/** Schnellwahl „Morgen“: nächster Tag, 9:00 */
export function tomorrowSendTime(tz: string, now = new Date()): SendTime {
  const d = new Date(`${todayIn(tz, now)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return { date: d.toISOString().slice(0, 10), time: SEND_TIME };
}
/** Zeitpunkt, falls er in der Zukunft liegt; null = sofort senden */
export function sendAt(t: SendTime, tz: string, now = new Date()): Date | null {
  const at = localToUtc(t.date, t.time, tz);
  return at && at.getTime() > now.getTime() ? at : null;
}

const MONTHS: Partial<Record<DeliveryFrequency, number>> = { monthly: 1, quarterly: 3, halfyearly: 6, yearly: 12 };
const DAYS: Partial<Record<DeliveryFrequency, number>> = { daily: 1, weekly: 7 };
const pad = (n: number) => String(n).padStart(2, '0');

/** k-ter Termin ab Beginn (lokales Datum); Monatsenden bleiben am ursprünglichen Tag verankert (31. → 30./28.). */
function occurrenceDate(start: string, f: DeliveryFrequency, k: number): string {
  const [y, m, d] = start.split('-').map(Number) as [number, number, number];
  if (DAYS[f]) {
    const t = new Date(Date.UTC(y, m - 1, d + k * DAYS[f]!));
    return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
  }
  const total = y * 12 + (m - 1) + k * MONTHS[f]!;
  const ny = Math.floor(total / 12);
  const nm = total % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${pad(nm + 1)}-${pad(Math.min(d, last))}`;
}

/**
 * Nächster Versandtermin strikt nach `after`. Verpasste Termine werden übersprungen (höchstens einer je Lauf).
 * null: Plan beendet oder „Nie“.
 */
export function nextOccurrence(r: Pick<DeliveryRule, 'frequency' | 'startDate' | 'endDate' | 'sendTime' | 'timezone'>, after: Date): Date | null {
  if (r.frequency === 'never') return null;
  if (r.frequency === 'every5min') {
    const start = localToUtc(r.startDate, r.sendTime, r.timezone);
    if (!start) return null;
    const step = 5 * 60_000;
    const t = after.getTime() < start.getTime() ? start : new Date(start.getTime() + (Math.floor((after.getTime() - start.getTime()) / step) + 1) * step);
    return r.endDate && todayIn(r.timezone, t) > r.endDate ? null : t;
  }
  const [sy, sm, sd] = r.startDate.split('-').map(Number) as [number, number, number];
  // Schätzung (eher zu früh), dann vorwärts suchen
  const days = Math.max(0, Math.floor((after.getTime() - Date.UTC(sy, sm - 1, sd)) / 86400000) - 2);
  let k = Math.max(0, Math.floor(days / (DAYS[r.frequency] ?? MONTHS[r.frequency]! * 31)) - 1);
  for (let i = 0; i < 1000; i++, k++) {
    const date = occurrenceDate(r.startDate, r.frequency, k);
    if (r.endDate && date > r.endDate) return null;
    const t = localToUtc(date, r.sendTime, r.timezone);
    if (t && t.getTime() > after.getTime()) return t;
  }
  return null;
}

/** Wo man das Postfach einträgt. Meldungen nennen genau diese Stelle; die Oberfläche macht daraus den Link (`MailboxText`). */
export const MAILBOX_PLACE = 'Einstellungen → Belege → Persönlicher E-Mail-Versand';
/** Persönlicher Versand (Belege, Einladungen) ohne Postfach */
export const NO_MAILBOX = `CMX One weiss noch nicht, von welchem Postfach es deine E-Mails verschicken soll. Trage es ein unter ${MAILBOX_PLACE}.`;
/** Wo die Konten für Berichte, Alarme, Shop und Newsletter stehen (`senders.ts`); auch daraus wird ein Link */
export const SENDER_PLACE = 'Einstellungen → E-Mail-Absender';
/** Berichte und Alarme ohne Absender-Konto */
export const NO_SYSTEM_MAILBOX = `CMX One weiss noch nicht, von welchem Postfach es Berichte und Alarme verschicken soll. Trage es ein unter ${SENDER_PLACE}.`;
