/**
 * Welle 4 – Arbeit organisieren: Termine im Kalender (G25) und Zeiterfassung (G26).
 * Reine Typen und Regeln ohne Abhängigkeiten – gemeinsam für Server, Mock und Oberfläche.
 */
import { regionTimeZone } from './region';
import type { FieldError, Id, IsoDate, IsoDateTime, RecordMeta } from './common';
import type { AppointmentSyncInfo } from './calendar-sync';
import type { Note, ReceiptPosition } from './domain';
import { lightPreview } from './light-text';

/* =========================================================================================
 * G25 Termine
 * ======================================================================================= */

/** Erinnerung vor Beginn (Minuten); null = keine */
export const REMINDER_OPTIONS: { minutes: number; label: string }[] = [
  { minutes: 0, label: 'Zu Beginn' },
  { minutes: 5, label: '5 Minuten vorher' },
  { minutes: 10, label: '10 Minuten vorher' },
  { minutes: 15, label: '15 Minuten vorher' },
  { minutes: 30, label: '30 Minuten vorher' },
  { minutes: 60, label: '1 Stunde vorher' },
  { minutes: 120, label: '2 Stunden vorher' },
  { minutes: 1440, label: '1 Tag vorher' },
];

/**
 * Termin mit lokaler Zeit (Zeitzone des Landes, sonst Europe/Zurich): Datum und Uhrzeit getrennt, damit ganztägige Termine ohne Uhrzeit
 * auskommen und ein späterer CalDAV-Abgleich die Zeitzone ausdrücklich setzen kann.
 */
export interface Appointment extends RecordMeta {
  /** Kachel „Interne Notizen“ (Regel 106); nur fürs Team, nie für Kunden */
  notes?: Note[];
  title: string;
  description: string;
  location: string;
  allDay: boolean;
  startDate: IsoDate;
  /** HH:mm; '' bei ganztägigen Terminen */
  startTime: string;
  endDate: IsoDate;
  endTime: string;
  /** Teilnehmende Benutzer */
  userIds: Id[];
  /** Teilnehmende Kontakte */
  contactIds: Id[];
  /** Verknüpfung (Kontakt-Karte rechts) */
  contactId: Id | null;
  projectId: Id | null;
  /** Videokonferenz (MiroTalk), aus dem Termin erzeugt */
  meetingId: Id | null;
  reminderMinutes: number | null;
  /** Phase 6: Abgleich mit dem eigenen Stalwart-Kalender (nur lesend, nur für den angemeldeten Benutzer; fehlt ohne Abgleich) */
  sync?: AppointmentSyncInfo | null;
}
export type AppointmentInput = Omit<Appointment, keyof RecordMeta>;

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function appointmentIssues(a: AppointmentInput): FieldError[] {
  const e: FieldError[] = [];
  if (!a.title.trim()) e.push({ field: 'title', message: 'Titel ist erforderlich.' });
  if (!DATE_RE.test(a.startDate ?? '')) e.push({ field: 'startDate', message: 'Beginn ist erforderlich.' });
  if (!DATE_RE.test(a.endDate ?? '')) e.push({ field: 'endDate', message: 'Ende ist erforderlich.' });
  if (!a.allDay) {
    if (!TIME_RE.test(a.startTime ?? '')) e.push({ field: 'startTime', message: 'Uhrzeit HH:MM.' });
    if (!TIME_RE.test(a.endTime ?? '')) e.push({ field: 'endTime', message: 'Uhrzeit HH:MM.' });
  }
  if (!e.length && appointmentEnd(a) < appointmentStart(a)) e.push({ field: 'endDate', message: 'Ende liegt vor dem Beginn.' });
  if (a.reminderMinutes !== null && !REMINDER_OPTIONS.some((o) => o.minutes === a.reminderMinutes)) e.push({ field: 'reminderMinutes', message: 'Ungültige Erinnerung.' });
  if (a.userIds.length > 100 || a.contactIds.length > 100) e.push({ field: 'contactIds', message: 'Höchstens 100 Teilnehmende.' });
  return e;
}

/** Sortierbarer lokaler Zeitpunkt „YYYY-MM-DDTHH:mm“ (ganztägig: Tagesbeginn bzw. Tagesende) */
export const appointmentStart = (a: Pick<AppointmentInput, 'allDay' | 'startDate' | 'startTime'>) => `${a.startDate}T${a.allDay ? '00:00' : a.startTime}`;
export const appointmentEnd = (a: Pick<AppointmentInput, 'allDay' | 'endDate' | 'endTime'>) => `${a.endDate}T${a.allDay ? '23:59' : a.endTime}`;

/** Lokale Wanduhrzeit (Datum + HH:mm) einer Zeitzone → Millisekunden UTC, Sommer-/Winterzeit berücksichtigt. */
export function zonedLocalToMs(date: IsoDate, time: string, timeZone: string): number {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  const [h, mi, s = 0] = (time || '00:00').split(':').map(Number) as [number, number, number?];
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const offsetAt = (t: number) => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)) - Math.floor(t / 1000) * 1000;
  };
  let t = wall - offsetAt(wall);
  t = wall - offsetAt(t);
  return t;
}

/** Ortszeit der Installation (Datum + HH:mm) → ISO-Zeitpunkt (UTC), Sommer-/Winterzeit berücksichtigt. */
export const zurichLocalToIso = (date: IsoDate, time: string): IsoDateTime => new Date(zonedLocalToMs(date, time, regionTimeZone())).toISOString();

/** Zeitpunkt → Ortszeit der Installation (Datum, HH:mm) */
export function zurichLocalOf(ms: number): { date: IsoDate; time: string } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: regionTimeZone(), hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

/** Liegt der Termin (auch mehrtägig) an diesem Tag? */
export const appointmentOnDay = (a: Pick<AppointmentInput, 'startDate' | 'endDate'>, day: IsoDate) => a.startDate <= day && day <= a.endDate;

/* =========================================================================================
 * G26 Zeiterfassung
 * ======================================================================================= */

export type TimeTarget = { taskId: Id } | { ticketId: Id } | { projectId: Id };

/**
 * Zeiteintrag je Aufgabe, Ticket oder Projekt (genau ein Bezug). Offene verrechenbare Zeit wird als Positionen in
 * einen Beleg übernommen und ist danach verrechnet (receiptId).
 */
export interface TimeEntry extends RecordMeta {
  userId: Id | null;
  date: IsoDate;
  /** Dauer in Minuten; 0 solange der Timer läuft */
  minutes: number;
  description: string;
  billable: boolean;
  /** Stundensatz in der Belegwährung; null = noch offen (für die Übernahme erforderlich) */
  rate: number | null;
  taskId: Id | null;
  ticketId: Id | null;
  projectId: Id | null;
  /** Timer läuft seit (nur lesend; Start/Stopp über eigene Aktionen) */
  runningSince: IsoDateTime | null;
  /** Verrechnet in diesem Beleg (nur lesend) */
  receiptId: Id | null;
  /** Nur lesend: Bezeichnung des Bezugs, Projekt (auch über Aufgabe/Ticket) und Kontakt für die Verrechnung */
  targetTitle?: string;
  effectiveProjectId?: Id | null;
  contactId?: Id | null;
  /** Nur lesend: gehört zu einem Projekt zum Festpreis – nur zur Kontrolle, wird nicht verrechnet */
  covered?: boolean;
}
export type TimeEntryInput = Pick<TimeEntry, 'userId' | 'date' | 'minutes' | 'description' | 'billable' | 'rate' | 'taskId' | 'ticketId' | 'projectId'>;

export const TIME_ENTRY_MAX_MINUTES = 1440;
export const TIME_DESCRIPTION_MAX = 2000;

export function timeEntryIssues(t: TimeEntryInput, running: boolean): FieldError[] {
  const e: FieldError[] = [];
  const targets = [t.taskId, t.ticketId, t.projectId].filter(Boolean).length;
  if (targets !== 1) e.push({ field: 'target', message: 'Genau eine Aufgabe, ein Ticket oder ein Projekt wählen.' });
  if (!DATE_RE.test(t.date ?? '')) e.push({ field: 'date', message: 'Datum ist erforderlich.' });
  if (!running && !(Number.isInteger(t.minutes) && t.minutes > 0 && t.minutes <= TIME_ENTRY_MAX_MINUTES)) e.push({ field: 'minutes', message: 'Dauer 1–1440 Minuten.' });
  if (t.rate !== null && !(Number.isFinite(t.rate) && t.rate >= 0 && t.rate <= 100_000)) e.push({ field: 'rate', message: 'Satz 0–100 000.' });
  if ((t.description ?? '').length > TIME_DESCRIPTION_MAX) e.push({ field: 'description', message: 'Beschreibung zu lang.' });
  return e;
}

/** Laufzeit eines Timers in ganzen Minuten (mindestens 1, höchstens 1440). */
export const runningMinutes = (since: IsoDateTime, now: IsoDateTime) => Math.min(TIME_ENTRY_MAX_MINUTES, Math.max(1, Math.round((new Date(now).getTime() - new Date(since).getTime()) / 60000)));

/**
 * Dauer aus der Eingabe: „1:30“ (h:mm), „90“ (Minuten), „1.5 h“ / „1,5h“ (Stunden), „45 min“.
 * null = nicht lesbar oder ausserhalb 1–1440 Minuten.
 */
export function parseDuration(input: string): number | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, ' ');
  let m: number | null = null;
  let r: RegExpMatchArray | null;
  if ((r = s.match(/^(\d{1,2}):([0-5]\d)$/))) m = Number(r[1]) * 60 + Number(r[2]);
  else if ((r = s.match(/^(\d+)\s?(min|m)?$/))) m = Number(r[1]);
  // Dezimalstunden ohne Einheit mit Komma oder Punkt (1,5 = 1 h 30 min; 15.12.2026)
  else if ((r = s.match(/^(\d{1,2}[.,]\d{1,2})$/))) m = Math.round(Number(r[1]!.replace(',', '.')) * 60);
  else if ((r = s.match(/^(\d+(?:[.,]\d+)?)\s?(h|std)$/))) m = Math.round(Number(r[1]!.replace(',', '.')) * 60);
  return m !== null && m >= 1 && m <= TIME_ENTRY_MAX_MINUTES ? m : null;
}

/** Eingabeform „h:mm“ */
export const durationInput = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;

/** „2 h 15 min“ */
export const formatWorkMinutes = (m: number) => `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;

/** Gründe, warum Einträge nicht übernommen werden können (leer = alles in Ordnung). */
export function timeBillingIssues(entries: Pick<TimeEntry, 'id' | 'billable' | 'receiptId' | 'runningSince' | 'rate' | 'deletedAt' | 'contactId' | 'covered'>[], receiptContactId: Id | null): string[] {
  const out: string[] = [];
  if (!entries.length) out.push('Keine Zeiteinträge gewählt.');
  if (entries.some((x) => x.deletedAt)) out.push('Ein Zeiteintrag liegt im Papierkorb.');
  if (entries.some((x) => !x.billable)) out.push('Nicht verrechenbare Zeit kann nicht übernommen werden.');
  if (entries.some((x) => x.receiptId)) out.push('Ein Zeiteintrag ist bereits verrechnet.');
  if (entries.some((x) => x.runningSince)) out.push('Ein Timer läuft noch – zuerst stoppen.');
  if (entries.some((x) => x.covered)) out.push('Zeit in einem Projekt zum Festpreis dient nur zur Kontrolle und wird nicht verrechnet.');
  if (entries.some((x) => x.rate === null)) out.push('Bei mindestens einem Zeiteintrag fehlt der Satz.');
  const contacts = new Set(entries.map((x) => x.contactId ?? null));
  if (contacts.size > 1) out.push('Die Zeiteinträge gehören zu verschiedenen Kontakten.');
  if (receiptContactId && entries.some((x) => x.contactId && x.contactId !== receiptContactId)) out.push('Die Zeiteinträge gehören zu einem anderen Kontakt als der Beleg.');
  return out;
}

export const formatDmy = (d: IsoDate) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

/** Belegposition eines Zeiteintrags: Menge in Stunden (2 Dezimalen), Preis = Satz, Notiz mit Datum, Person und Dauer. */
export const timePosition = (x: TimeEntry, o: { userName: (id: Id | null) => string; vatPercent: number }): Omit<ReceiptPosition, 'id'> => ({
  kind: 'article',
  title: (lightPreview(x.description).trim() || x.targetTitle || 'Arbeitszeit').slice(0, 300),
  articleId: null,
  variantId: null,
  serverId: null,
  quantity: Math.round((x.minutes / 60) * 100) / 100,
  unitPrice: x.rate,
  discountPercent: null,
  vatPercent: o.vatPercent,
  note: [formatDmy(x.date), o.userName(x.userId), formatWorkMinutes(x.minutes), x.description.trim() && x.targetTitle ? x.targetTitle : ''].filter(Boolean).join(' · '),
  timeEntryId: x.id,
});

export function timePositions(entries: TimeEntry[], o: { newId: () => Id; userName: (id: Id | null) => string; vatPercent: number }): ReceiptPosition[] {
  return [...entries].sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt)).map((x) => ({ id: o.newId(), ...timePosition(x, o) }));
}
