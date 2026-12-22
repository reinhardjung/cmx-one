import {
  fillPlaceholders,
  formatSlaMinutes,
  SLA_DEFAULT_CALENDAR,
  slaAddBusinessMs,
  slaBusinessMs,
  slaCalendarIssues,
  slaHolidayDates,
  helpEntryUrl,
  knowledgeIssues,
  knowledgeMatches,
  slaActiveMs,
  slaAtRisk,
  slaBreached,
  slaClockText,
  slaTimesIssues,
  SLA_DEFAULT_TIMES,
  strictestSla,
  ticketSla,
  type TicketSlaBasis,
} from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

/** Wissen (Textbausteine, Hilfeseite) und SLA-Fristen (20.12.2026): reine Regeln. */
const T0 = '2026-12-20T08:00:00.000Z';
const at = (min: number) => new Date(new Date(T0).getTime() + min * 60_000).toISOString();
const basis = (over: Partial<TicketSlaBasis> = {}): TicketSlaBasis => ({
  levelId: 'l1',
  level: 'Standard',
  responseMinutes: 240,
  resolveMinutes: 480,
  createdAt: T0,
  status: 'open',
  history: [{ status: 'open', at: T0 }],
  firstResponseAt: null,
  ...over,
});

describe('SLA-Uhr', () => {
  it('läuft rund um die Uhr, „Wartet“ und „Geschlossen“ halten sie an', () => {
    expect(slaActiveMs(T0, [], at(90))).toBe(90 * 60_000);
    const h = [
      { status: 'open' as const, at: T0 },
      { status: 'waiting' as const, at: at(60) },
      { status: 'in_progress' as const, at: at(180) },
    ];
    expect(slaActiveMs(T0, h, at(200))).toBe(80 * 60_000);
  });

  it('Warnung ab 75 %, Überschreitung danach, Antwort erfüllt die Reaktion', () => {
    expect(ticketSla(basis(), at(170)).response.state).toBe('running');
    expect(ticketSla(basis(), at(180)).response.state).toBe('warning');
    expect(ticketSla(basis(), at(241)).response.state).toBe('breached');
    const s = ticketSla(basis({ firstResponseAt: at(30) }), at(380));
    expect(s.response.state).toBe('met');
    expect(s.resolve.state).toBe('warning');
    expect(slaAtRisk(s)).toBe(true);
    expect(slaBreached(s)).toBe(false);
    const late = ticketSla(basis({ firstResponseAt: at(300) }), at(310));
    expect(late.response.state).toBe('late');
    expect(slaBreached(late)).toBe(true);
  });

  it('geschlossene Tickets: Lösung erfüllt oder zu spät', () => {
    const ok = ticketSla(basis({ status: 'closed', history: [{ status: 'open', at: T0 }, { status: 'closed', at: at(100) }] }), at(900));
    expect(ok.resolve.state).toBe('met');
    expect(ok.response.state).toBe('met');
    const late = ticketSla(basis({ status: 'closed', history: [{ status: 'open', at: T0 }, { status: 'closed', at: at(600) }] }), at(900));
    expect(late.resolve.state).toBe('late');
  });

  it('Zeiten prüfen, strengste Stufe, Texte', () => {
    expect(slaTimesIssues(SLA_DEFAULT_TIMES)).toEqual([]);
    expect(slaTimesIssues([{ priority: 'urgent', responseMinutes: 60, resolveMinutes: 30 }]).length).toBeGreaterThan(0);
    expect(strictestSla([{ responseMinutes: 240, resolveMinutes: 480 }, { responseMinutes: 60, resolveMinutes: 900 }])?.responseMinutes).toBe(60);
    expect(formatSlaMinutes(45)).toBe('45 Min.');
    expect(formatSlaMinutes(200)).toBe('3 Std. 20 Min.');
    expect(formatSlaMinutes(1440 * 2 + 240)).toBe('52 Std.');
    expect(slaClockText(ticketSla(basis({ status: 'waiting', history: [{ status: 'waiting', at: T0 }] }), at(60)).response)).toBe('noch 4 Std. (angehalten)');
  });
});

describe('Wissen', () => {
  it('Platzhalter werden ausgefüllt, fehlende Werte verschwinden sauber', () => {
    expect(fillPlaceholders('Hallo {Vorname}, Ticket {Ticketnummer}. {Unbekannt}', { Vorname: 'Anna', Ticketnummer: 'T-000012' })).toBe(
      'Hallo Anna, Ticket T-000012. {Unbekannt}',
    );
    expect(fillPlaceholders('Hallo {Vorname}, danke', {})).toBe('Hallo, danke');
  });

  it('Suche über Titel, Stichwörter und Text; Pflichtfelder; Link zur Hilfeseite', () => {
    const e = { title: 'Outlook einrichten', keywords: 'mail', body: '<p>Konto <b>hinzufügen</b></p>' };
    expect(knowledgeMatches(e, 'outlook HINZUFÜGEN')).toBe(true);
    expect(knowledgeMatches(e, 'drucker')).toBe(false);
    expect(knowledgeIssues({ title: '' }).some((i) => i.field === 'title')).toBe(true);
    expect(helpEntryUrl('https://help.example.ch/', 'k1')).toBe('https://help.example.ch/#/k1');
  });
});

describe('SLA-Bürozeiten', () => {
  const cal = SLA_DEFAULT_CALENDAR;
  const t = (s: string) => new Date(s).getTime();
  it('zählt nur Bürozeit (Zürich, Sommer- und Winterzeit)', () => {
    // Freitag 16:00 bis Montag 09:00 (Winterzeit, UTC+1) = 1 Std. + 1 Std.
    expect(slaBusinessMs(cal, t('2026-12-04T15:00:00Z'), t('2026-12-07T08:00:00Z'))).toBe(2 * 3600_000);
    // Sommerzeit (UTC+2): Mittwoch 8–17 Uhr = 9 Std.
    expect(slaBusinessMs(cal, t('2026-07-15T00:00:00Z'), t('2026-07-16T00:00:00Z'))).toBe(9 * 3600_000);
    // ohne Kalender rund um die Uhr
    expect(slaBusinessMs(null, t('2026-12-04T15:00:00Z'), t('2026-12-07T08:00:00Z'))).toBe(65 * 3600_000);
  });

  it('Feiertage: Ostern beweglich, 1. August, Weihnachten', () => {
    const d = slaHolidayDates(2027, ['karfreitag', 'ostermontag', 'auffahrt', 'pfingstmontag', 'bundesfeiertag']);
    expect([...d]).toEqual(['2027-03-26', '2027-03-29', '2027-05-06', '2027-05-17', '2027-08-01']);
    // Do 24.12.2026 16:00 → Mo 28.12. 09:00: 25./26.12. frei, Wochenende → 1 Std. + 1 Std.
    expect(slaBusinessMs(cal, t('2026-12-24T15:00:00Z'), t('2026-12-28T08:00:00Z'))).toBe(2 * 3600_000);
  });

  it('Frist und Ablauf in Bürozeit: Premium 4 Std. am Freitagnachmittag läuft am Montag ab', () => {
    const b = basis({ responseMinutes: 240, resolveMinutes: 540, createdAt: '2026-12-04T14:00:00.000Z', history: [], calendar: cal });
    const s = ticketSla(b, '2026-12-05T20:00:00.000Z'); // Samstag: 2 Std. verbraucht (15–17 Uhr)
    expect(s.response.usedMinutes).toBe(120);
    expect(s.response.state).toBe('running');
    expect(s.response.dueAt).toBe('2026-12-07T09:00:00.000Z'); // Montag 10 Uhr Zürich
    expect(slaAddBusinessMs(cal, t('2026-12-04T15:30:00Z'), 3600_000)).toBe(t('2026-12-07T07:30:00Z'));
    expect(slaCalendarIssues({ ...cal, start: '17:00', end: '08:00' })).toHaveLength(1);
    expect(slaCalendarIssues({ ...cal, end: '24:00' })).toEqual([]);
  });
});
