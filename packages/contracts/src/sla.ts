/**
 * SLAs für Tickets (Reiny 20.12.2026): Reaktions- und Lösungszeit je Service-Level und Priorität. Die Stufen stehen in
 * der Nachschlagetabelle „Service-Level“ (Tickets), die Zeiten je Stufe darunter. Der Service-Level hängt am
 * Abo-Artikel; ein Ticket bekommt die Stufe über das laufende Abo (Vertrag) seines Kontakts bzw. dessen Organisation
 * (bei mehreren die strengste). Die Uhr läuft nur in den Bürozeiten (Reiny 22.12.2026, sla-calendar.ts; vorher rund um
 * die Uhr); „Wartet“ (auf den Kunden) und „Geschlossen“ halten sie zusätzlich an. Fristen sind Bürominuten.
 * Als Reaktion zählt die erste öffentliche Antwort (die automatische Eingangsbestätigung zählt nicht), gelöst ist das
 * Ticket mit „Geschlossen“. Gewarnt wird bei 75 % der Frist, ein zweites Mal bei Überschreitung.
 * Reine Funktionen – gemeinsam für Server und Mock.
 */
import type { Id, IsoDateTime } from './common';
import type { Priority, TicketStatus } from './domain';
import { slaAddBusinessMs, slaBusinessMs, type SlaCalendar } from './sla-calendar';

/** Zeiten einer Stufe für eine Priorität (Minuten) */
export interface SlaTime {
  priority: Priority;
  responseMinutes: number;
  resolveMinutes: number;
}
/** Zeiten je Service-Level (Nachschlagewert) */
export interface SlaLevelTimes {
  levelId: Id;
  times: SlaTime[];
}

export const SLA_PRIORITIES: readonly Priority[] = ['urgent', 'high', 'normal', 'low'];
/** Warnung, wenn dieser Anteil der Frist verbraucht ist (Reiny 20.12.2026: 75 %) */
export const SLA_WARN_RATIO = 0.75;
/** Statuswerte, in denen die Uhr steht */
export const SLA_PAUSED: readonly TicketStatus[] = ['waiting', 'closed'];
/** höchstens 1 Jahr je Frist */
export const SLA_MAX_MINUTES = 525_600;

/** Vorgaben für eine neue Stufe (in Stunden: dringend 1/8, hoch 4/24, normal 8/72, niedrig 24/168) */
export const SLA_DEFAULT_TIMES: SlaTime[] = [
  { priority: 'urgent', responseMinutes: 60, resolveMinutes: 8 * 60 },
  { priority: 'high', responseMinutes: 4 * 60, resolveMinutes: 24 * 60 },
  { priority: 'normal', responseMinutes: 8 * 60, resolveMinutes: 72 * 60 },
  { priority: 'low', responseMinutes: 24 * 60, resolveMinutes: 168 * 60 },
];

export function slaTimesIssues(times: unknown): string[] {
  if (!Array.isArray(times)) return ['Ungültige Zeiten.'];
  const e: string[] = [];
  const seen = new Set<string>();
  for (const t of times as Partial<SlaTime>[]) {
    if (!t || typeof t !== 'object' || !SLA_PRIORITIES.includes(t.priority as Priority)) {
      e.push('Ungültige Priorität.');
      continue;
    }
    if (seen.has(t.priority!)) e.push('Jede Priorität nur einmal.');
    seen.add(t.priority!);
    for (const [k, l] of [['responseMinutes', 'Reaktionszeit'], ['resolveMinutes', 'Lösungszeit']] as const) {
      const v = t[k];
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > SLA_MAX_MINUTES) e.push(`${l} muss zwischen 1 Minute und 1 Jahr liegen.`);
    }
    if (typeof t.responseMinutes === 'number' && typeof t.resolveMinutes === 'number' && t.resolveMinutes < t.responseMinutes) e.push('Die Lösungszeit darf nicht kürzer als die Reaktionszeit sein.');
  }
  return [...new Set(e)];
}

/** Stand einer Frist: läuft, bald fällig (≥ 75 %), überschritten, erfüllt (rechtzeitig), erfüllt, aber zu spät */
export type SlaClockState = 'running' | 'warning' | 'breached' | 'met' | 'late';
export interface SlaClock {
  state: SlaClockState;
  limitMinutes: number;
  /** verbrauchte Zeit ohne Pausen (Minuten, gerundet) */
  usedMinutes: number;
  /** läuft die Uhr gerade nicht (Wartet/Geschlossen)? */
  paused: boolean;
  /** voraussichtlicher Ablauf, wenn die Uhr weiterläuft (null, wenn erfüllt) */
  dueAt: IsoDateTime | null;
}
export interface TicketSla {
  levelId: Id;
  level: string;
  response: SlaClock;
  resolve: SlaClock;
}
/** Grundlage der Berechnung (vom Server bzw. Mock zusammengestellt) */
export interface TicketSlaBasis {
  levelId: Id;
  level: string;
  responseMinutes: number;
  resolveMinutes: number;
  createdAt: IsoDateTime;
  status: TicketStatus;
  /** Statuswechsel (wie Verlauf); fehlt der Anfang, gilt „offen“ ab createdAt */
  history: { status: TicketStatus; at: IsoDateTime }[];
  /** erste öffentliche Antwort eines Benutzers */
  firstResponseAt: IsoDateTime | null;
  /** Bürozeiten (null = rund um die Uhr) */
  calendar?: SlaCalendar | null;
}

const ms = (s: string) => new Date(s).getTime();

/** Laufzeit ohne Pausen von createdAt bis `until` (Millisekunden, nur Bürozeit, wenn ein Kalender gilt) */
export function slaActiveMs(createdAt: IsoDateTime, history: TicketSlaBasis['history'], until: IsoDateTime, calendar: SlaCalendar | null = null): number {
  const h = [...history].sort((a, b) => ms(a.at) - ms(b.at));
  const segs: { status: TicketStatus; from: number }[] = [];
  if (!h.length || ms(h[0]!.at) > ms(createdAt)) segs.push({ status: 'open', from: ms(createdAt) });
  for (const x of h) segs.push({ status: x.status, from: Math.max(ms(x.at), ms(createdAt)) });
  const end = ms(until);
  let active = 0;
  segs.forEach((s, i) => {
    const to = Math.min(i + 1 < segs.length ? segs[i + 1]!.from : end, end);
    if (to > s.from && !SLA_PAUSED.includes(s.status)) active += slaBusinessMs(calendar, s.from, to);
  });
  return active;
}

function clock(limitMinutes: number, usedMs: number, done: boolean, doneInTime: boolean, paused: boolean, now: IsoDateTime, calendar: SlaCalendar | null): SlaClock {
  const limit = limitMinutes * 60_000;
  const usedMinutes = Math.round(usedMs / 60_000);
  if (done) return { state: doneInTime ? 'met' : 'late', limitMinutes, usedMinutes, paused, dueAt: null };
  const state: SlaClockState = usedMs > limit ? 'breached' : usedMs >= limit * SLA_WARN_RATIO ? 'warning' : 'running';
  return { state, limitMinutes, usedMinutes, paused, dueAt: new Date(usedMs > limit ? ms(now) + (limit - usedMs) : slaAddBusinessMs(calendar, ms(now), limit - usedMs)).toISOString() };
}

/** SLA-Stand eines Tickets zum Zeitpunkt `now` */
export function ticketSla(b: TicketSlaBasis, now: IsoDateTime): TicketSla {
  const paused = SLA_PAUSED.includes(b.status);
  const cal = b.calendar ?? null;
  const used = slaActiveMs(b.createdAt, b.history, now, cal);
  const respAt = b.firstResponseAt && ms(b.firstResponseAt) <= ms(now) ? b.firstResponseAt : null;
  const respUsed = respAt ? slaActiveMs(b.createdAt, b.history, respAt, cal) : used;
  const closed = b.status === 'closed';
  return {
    levelId: b.levelId,
    level: b.level,
    response: clock(b.responseMinutes, respUsed, !!respAt || closed, respUsed <= b.responseMinutes * 60_000, paused, now, cal),
    resolve: clock(b.resolveMinutes, used, closed, used <= b.resolveMinutes * 60_000, paused, now, cal),
  };
}

/** Ticket gilt als „gefährdet“ bzw. „verletzt“ (Kacheln im Ticket-Dashboard) */
export const slaAtRisk = (s: TicketSla | null | undefined) => !!s && (s.response.state === 'warning' || s.resolve.state === 'warning') && !slaBreached(s);
export const slaBreached = (s: TicketSla | null | undefined) => !!s && [s.response, s.resolve].some((c) => c.state === 'breached' || c.state === 'late');

/** Dauer lesbar in Bürozeit: „45 Min.“, „3 Std. 20 Min.“, „18 Std.“ (keine Tage – ein Bürotag hat keine 24 Std.) */
export function formatSlaMinutes(min: number): string {
  const m = Math.max(0, Math.round(Math.abs(min)));
  if (m < 60) return `${m} Min.`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} Std. ${r} Min.` : `${h} Std.`;
}

/** Kurztext einer Frist für Liste und Editor */
export function slaClockText(c: SlaClock): string {
  if (c.state === 'met') return 'erfüllt';
  if (c.state === 'late') return `zu spät (${formatSlaMinutes(c.usedMinutes - c.limitMinutes)} drüber)`;
  if (c.state === 'breached') return `überschritten seit ${formatSlaMinutes(c.usedMinutes - c.limitMinutes)}`;
  return `noch ${formatSlaMinutes(c.limitMinutes - c.usedMinutes)}${c.paused ? ' (angehalten)' : ''}`;
}

/** Die massgebliche Frist für die Spalte „SLA“: zuerst die offene Reaktion, sonst die Lösung */
export function slaMainClock(s: TicketSla): { kind: 'Reaktion' | 'Lösung'; c: SlaClock } {
  const open = (c: SlaClock) => c.state !== 'met' && c.state !== 'late';
  if (open(s.response)) return { kind: 'Reaktion', c: s.response };
  if (open(s.resolve)) return { kind: 'Lösung', c: s.resolve };
  if (s.response.state === 'late') return { kind: 'Reaktion', c: s.response };
  return { kind: 'Lösung', c: s.resolve };
}

/** Strengste Stufe für ein Ticket: kürzeste Reaktionszeit, bei Gleichstand kürzeste Lösungszeit */
export function strictestSla<T extends { responseMinutes: number; resolveMinutes: number }>(cands: T[]): T | null {
  return [...cands].sort((a, b) => a.responseMinutes - b.responseMinutes || a.resolveMinutes - b.resolveMinutes)[0] ?? null;
}
