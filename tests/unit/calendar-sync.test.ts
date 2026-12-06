import {
  eventCanonical,
  eventInWindow,
  eventSummary,
  eventToIcs,
  mergeForeignEventProperties,
  parseEventIcs,
  parseIcalDuration,
  resolveTzid,
  syncInputIssues,
  zurichLocalOf,
  zurichLocalToIso,
  type CalendarEvent,
} from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

/** Phase 6 (G25): reine Regeln für den Kalender-Abgleich (iCalendar RFC 5545). */
const ev = (p: Partial<CalendarEvent> = {}): Omit<CalendarEvent, 'uid'> => ({
  title: 'Kundentermin',
  description: '',
  location: '',
  allDay: false,
  startDate: '2026-12-12',
  startTime: '09:00',
  endDate: '2026-12-12',
  endTime: '10:30',
  ...p,
});
const cal = (body: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//DE\r\n${body.trim().replace(/\n/g, '\r\n')}\r\nEND:VCALENDAR\r\n`;
const parsed = (ics: string) => {
  const p = parseEventIcs(ics);
  if (!p.ok) throw new Error(`nicht lesbar: ${p.reason}`);
  return p.event;
};

describe('Kalender-Abgleich: Schreiben und Lesen', () => {
  it('Termin mit Uhrzeit: Zürcher Zeit mit VTIMEZONE, Rundgang ergibt denselben Inhalt', () => {
    const e = ev({ description: 'Zeile 1\nZeile 2; mit, Zeichen\\', location: 'Sitzungszimmer, 2. OG' });
    const ics = eventToIcs(e, 'urn:uuid:abc', '2026-12-06T10:00:00.000Z');
    expect(ics).toContain('BEGIN:VTIMEZONE\r\nTZID:Europe/Zurich');
    expect(ics).toContain('DTSTART;TZID=Europe/Zurich:20261212T090000');
    expect(ics).toContain('DTEND;TZID=Europe/Zurich:20261212T103000');
    expect(ics).toContain('DTSTAMP:20261206T100000Z');
    expect(ics).toContain('LOCATION:Sitzungszimmer\\, 2. OG');
    expect(ics).toContain('DESCRIPTION:Zeile 1\\nZeile 2\\; mit\\, Zeichen\\\\');
    expect(ics.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75)).toBe(true);
    const back = parsed(ics);
    expect(back.uid).toBe('urn:uuid:abc');
    expect(eventCanonical(back)).toBe(eventCanonical(e));
  });

  it('Ganztägig: Ende im Kalender ausschliesslich (Folgetag), in CMX einschliesslich; ohne VTIMEZONE', () => {
    const e = ev({ allDay: true, startTime: '', endTime: '', startDate: '2026-12-24', endDate: '2026-12-26' });
    const ics = eventToIcs(e, 'u1', '2026-12-06T10:00:00Z');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261224');
    expect(ics).toContain('DTEND;VALUE=DATE:20261227');
    expect(ics).not.toContain('VTIMEZONE');
    expect(parsed(ics)).toMatchObject({ allDay: true, startDate: '2026-12-24', endDate: '2026-12-26', startTime: '', endTime: '' });
    // Jahreswechsel und Monatsende
    expect(parsed(cal('BEGIN:VEVENT\nUID:x\nDTSTART;VALUE=DATE:20261231\nDTEND;VALUE=DATE:20270101\nEND:VEVENT'))).toMatchObject({ startDate: '2026-12-31', endDate: '2026-12-31' });
    // ohne DTEND: ein Tag; mit DURATION
    expect(parsed(cal('BEGIN:VEVENT\nUID:x\nDTSTART:20260301\nEND:VEVENT'))).toMatchObject({ allDay: true, endDate: '2026-03-01' });
    expect(parsed(cal('BEGIN:VEVENT\nUID:x\nDTSTART;VALUE=DATE:20260301\nDURATION:P3D\nEND:VEVENT'))).toMatchObject({ endDate: '2026-03-03' });
  });

  it('Zeitzonen: UTC, andere Zone, schwebend, Windows-Namen und unbekannte TZID; Sommerzeit', () => {
    // Winter: UTC+1
    expect(parsed(cal('BEGIN:VEVENT\nUID:x\nDTSTART:20261212T080000Z\nDTEND:20261212T093000Z\nEND:VEVENT'))).toMatchObject({ startTime: '09:00', endTime: '10:30' });
    // Sommer: UTC+2
    expect(parsed(cal('BEGIN:VEVENT\nUID:x\nDTSTART:20260715T080000Z\nDTEND:20260715T090000Z\nEND:VEVENT'))).toMatchObject({ startTime: '10:00', endTime: '11:00' });
    // New York (UTC-5 im Dezember) → Zürich
    expect(parsed(cal('BEGIN:VEVENT\nUID:x\nDTSTART;TZID=America/New_York:20261212T090000\nDTEND;TZID=America/New_York:20261212T100000\nEND:VEVENT'))).toMatchObject({ startTime: '15:00', endTime: '16:00' });
    // über Mitternacht: London 23:30 → Zürich 00:30 am Folgetag
    expect(parsed(cal('BEGIN:VEVENT\nUID:x\nDTSTART;TZID="Europe/London":20261212T233000\nDURATION:PT1H\nEND:VEVENT'))).toMatchObject({ startDate: '2026-12-13', startTime: '00:30', endTime: '01:30' });
    // schwebend und Outlook-Name gelten als Zürcher Zeit
    expect(parsed(cal('BEGIN:VEVENT\nUID:x\nDTSTART:20261212T090000\nDTEND:20261212T100000\nEND:VEVENT'))).toMatchObject({ startTime: '09:00' });
    expect(resolveTzid('W. Europe Standard Time')).toBe('Europe/Zurich');
    expect(resolveTzid('/freeassociation.sourceforge.net/Europe/Berlin')).toBe('Europe/Berlin');
    expect(resolveTzid('Erfundene Zone')).toBe('Europe/Zurich');
    // Umstellung: 29.03.2026 02:30 existiert nicht; 01:30 UTC = 03:30 Zürich
    expect(parsed(cal('BEGIN:VEVENT\nUID:x\nDTSTART:20260329T013000Z\nEND:VEVENT'))).toMatchObject({ startTime: '03:30' });
    expect(zurichLocalToIso('2026-07-15', '10:00')).toBe('2026-07-15T08:00:00.000Z');
    expect(zurichLocalOf(Date.parse('2026-12-12T08:00:00Z'))).toEqual({ date: '2026-12-12', time: '09:00' });
  });

  it('DURATION, fehlendes Ende, Ende vor Beginn, Sekunden, gefaltete Zeilen und leerer Titel', () => {
    expect(parseIcalDuration('PT1H30M')).toBe(5400);
    expect(parseIcalDuration('P1W')).toBe(604800);
    expect(parseIcalDuration('P1DT2H')).toBe(93600);
    expect(parseIcalDuration('P')).toBeNull();
    expect(parseIcalDuration('PT')).toBeNull();
    expect(parsed(cal('BEGIN:VEVENT\nUID:x\nDTSTART;TZID=Europe/Zurich:20261212T090000\nDURATION:PT1H30M\nEND:VEVENT'))).toMatchObject({ endDate: '2026-12-12', endTime: '10:30' });
    expect(parsed(cal('BEGIN:VEVENT\nUID:x\nDTSTART;TZID=Europe/Zurich:20261212T090000\nEND:VEVENT'))).toMatchObject({ endTime: '09:00' });
    expect(parsed(cal('BEGIN:VEVENT\nUID:x\nDTSTART;TZID=Europe/Zurich:20261212T090000\nDTEND;TZID=Europe/Zurich:20261212T080000\nEND:VEVENT'))).toMatchObject({ endTime: '09:00' });
    expect(parsed(cal('BEGIN:VEVENT\nUID:x\nDTSTART;TZID=Europe/Zurich:20261212T090045\nEND:VEVENT')).startTime).toBe('09:00');
    const folded = parsed(cal('BEGIN:VEVENT\nUID:x\nDTSTART:20261212T090000\nSUMMARY:Sehr langer Ti\n tel mit Fortsetzung\nEND:VEVENT'));
    expect(folded.title).toBe('Sehr langer Titel mit Fortsetzung');
    expect(parsed(cal('BEGIN:VEVENT\nUID:x\nDTSTART:20261212T090000\nSUMMARY:\nEND:VEVENT')).title).toBe('(Ohne Titel)');
  });

  it('Serientermine und ungültige Einträge werden nicht übernommen', () => {
    expect(parseEventIcs(cal('BEGIN:VEVENT\nUID:x\nDTSTART:20261212T090000\nRRULE:FREQ=WEEKLY\nEND:VEVENT'))).toEqual({ ok: false, reason: 'recurring' });
    expect(parseEventIcs(cal('BEGIN:VEVENT\nUID:x\nDTSTART:20261212T090000\nEND:VEVENT\nBEGIN:VEVENT\nUID:x\nRECURRENCE-ID:20261219T090000\nDTSTART:20261219T100000\nEND:VEVENT'))).toEqual({
      ok: false,
      reason: 'recurring',
    });
    expect(parseEventIcs(cal('BEGIN:VTODO\nUID:x\nSUMMARY:Aufgabe\nEND:VTODO'))).toEqual({ ok: false, reason: 'invalid' });
    expect(parseEventIcs(cal('BEGIN:VEVENT\nDTSTART:20261212T090000\nEND:VEVENT'))).toEqual({ ok: false, reason: 'invalid' });
    expect(parseEventIcs('kein Kalender')).toEqual({ ok: false, reason: 'invalid' });
    // RRULE in der Zeitzonendefinition ist kein Serientermin
    expect(parseEventIcs(eventToIcs(ev(), 'u', '2026-12-06T10:00:00Z')).ok).toBe(true);
  });
});

describe('Kalender-Abgleich: Vergleich und fremde Angaben', () => {
  it('Fingerabdruck unabhängig von DTSTAMP, Faltung, Zeilenenden und fremden Angaben', () => {
    const a = parsed(eventToIcs(ev({ description: 'Text' }), 'u', '2026-12-06T10:00:00Z'));
    const remote = cal('BEGIN:VEVENT\nUID:u\nDTSTAMP:20270101T000000Z\nDTSTART;TZID=Europe/Zurich:20261212T090000\nDTEND;TZID=Europe/Zurich:20261212T103000\nSUMMARY:Kundentermin\nDESCRIPTION:Text\nCATEGORIES:Arbeit\nBEGIN:VALARM\nTRIGGER:-PT15M\nACTION:DISPLAY\nEND:VALARM\nEND:VEVENT');
    expect(eventCanonical(parsed(remote))).toBe(eventCanonical(a));
    expect(eventCanonical(ev({ title: 'Anders' }))).not.toBe(eventCanonical(ev()));
    expect(eventCanonical(ev({ endTime: '11:00' }))).not.toBe(eventCanonical(ev()));
  });

  it('fremde Angaben (Alarm, Teilnehmende, Kategorien, X-…) bleiben beim Zurückschreiben erhalten; verwaltete werden ersetzt', () => {
    const remote = cal(
      'BEGIN:VEVENT\nUID:u\nDTSTAMP:20270101T000000Z\nDTSTART:20261212T090000\nSUMMARY:Alt\nLOCATION:Alt\nORGANIZER:mailto:anna@example.invalid\nATTENDEE;CN="Beat, Muster":mailto:beat@example.invalid\nCATEGORIES:Arbeit\nX-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC\nSEQUENCE:3\nBEGIN:VALARM\nTRIGGER:-PT15M\nACTION:DISPLAY\nDESCRIPTION:Erinnerung\nEND:VALARM\nEND:VEVENT',
    );
    const own = eventToIcs(ev({ title: 'Neu' }), 'u', '2026-12-06T10:00:00Z');
    const merged = mergeForeignEventProperties(own, remote);
    expect(merged).toContain('ATTENDEE;CN="Beat, Muster":mailto:beat@example.invalid');
    expect(merged).toContain('ORGANIZER:mailto:anna@example.invalid');
    expect(merged).toContain('CATEGORIES:Arbeit');
    expect(merged).toContain('SEQUENCE:3');
    expect(merged).toContain('BEGIN:VALARM\r\nTRIGGER:-PT15M\r\nACTION:DISPLAY\r\nDESCRIPTION:Erinnerung\r\nEND:VALARM');
    expect(merged).not.toContain('SUMMARY:Alt');
    expect(merged).not.toContain('LOCATION:Alt');
    expect(merged.match(/^DESCRIPTION:/gm)).toHaveLength(1); // nur die des Alarms
    const back = parsed(merged);
    expect(back).toMatchObject({ title: 'Neu', startTime: '09:00' });
    expect(mergeForeignEventProperties(own, null)).toBe(own);
  });

  it('Kurzfassung, Zeitfenster und Eingabeprüfung', () => {
    expect(eventSummary(ev({ location: 'Zürich' }))).toEqual({ title: 'Kundentermin', when: '12.12.2026 09:00 – 10:30', location: 'Zürich' });
    expect(eventSummary(ev({ allDay: true, endDate: '2026-12-14' })).when).toBe('12.12.2026 – 14.12.2026 (ganztägig)');
    expect(eventInWindow({ endDate: '2026-09-07' }, '2026-12-06')).toBe(true);
    expect(eventInWindow({ endDate: '2026-09-06' }, '2026-12-06')).toBe(false);
    expect(syncInputIssues({ enabled: true, url: '', username: 'a' }, true, false, 'CalDAV-Adresse')[0]).toEqual({ field: 'url', message: 'CalDAV-Adresse ist erforderlich.' });
    expect(syncInputIssues({ enabled: true, url: 'http://mail.example.invalid/dav/cal/a/default/', username: 'a' }, true)[0]!.field).toBe('url');
  });
});
