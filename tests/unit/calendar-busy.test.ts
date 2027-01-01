import { busyFromIcs, busyIcs, zurichLocalOf } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

const cal = (...events: string[]) => `BEGIN:VCALENDAR\nVERSION:2.0\n${events.map((e) => `BEGIN:VEVENT\n${e.trim()}\nEND:VEVENT`).join('\n')}\nEND:VCALENDAR\n`;
const from = Date.parse('2027-01-01T00:00:00Z');
const to = Date.parse('2027-03-01T00:00:00Z');
const starts = (ics: string, a = from, b = to) => busyFromIcs(ics, a, b).map((x) => `${zurichLocalOf(x.start).date} ${zurichLocalOf(x.start).time}`);
const at = (rule: string, start = 'DTSTART;TZID=Europe/Zurich:20270104T090000', end = 'DTEND;TZID=Europe/Zurich:20270104T100000') => cal(`UID:1\n${start}\n${end}\n${rule}`);

describe('Serientermine ausrechnen (Regel 190)', () => {
  it('täglich, wöchentlich, mit Abstand, Anzahl und Ende', () => {
    expect(starts(at('RRULE:FREQ=DAILY;COUNT=3'))).toEqual(['2027-01-04 09:00', '2027-01-05 09:00', '2027-01-06 09:00']);
    expect(starts(at('RRULE:FREQ=DAILY;INTERVAL=10;UNTIL=20270125T080000Z'))).toEqual(['2027-01-04 09:00', '2027-01-14 09:00', '2027-01-24 09:00']);
    expect(starts(at('RRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20270113'))).toEqual(['2027-01-04 09:00', '2027-01-06 09:00', '2027-01-11 09:00', '2027-01-13 09:00']);
    expect(starts(at('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,SU;WKST=SU;COUNT=4', 'DTSTART;TZID=Europe/Zurich:20270105T090000', 'DURATION:PT1H'))).toEqual(['2027-01-05 09:00', '2027-01-17 09:00', '2027-01-19 09:00', '2027-01-31 09:00']);
  });
  it('monatlich und jährlich, auch letzter Freitag, letzter Werktag und 31.', () => {
    expect(starts(at('RRULE:FREQ=MONTHLY;BYDAY=-1FR'))).toEqual(['2027-01-29 09:00', '2027-02-26 09:00']);
    expect(starts(at('RRULE:FREQ=MONTHLY;BYDAY=2TU'))).toEqual(['2027-01-12 09:00', '2027-02-09 09:00']);
    expect(starts(at('RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1'))).toEqual(['2027-01-29 09:00', '2027-02-26 09:00']);
    expect(starts(at('RRULE:FREQ=MONTHLY', 'DTSTART;TZID=Europe/Zurich:20261031T090000', 'DURATION:PT1H'), Date.parse('2026-10-01T00:00Z'), Date.parse('2027-04-01T00:00Z'))).toEqual(['2026-10-31 09:00', '2026-12-31 09:00', '2027-01-31 09:00', '2027-03-31 09:00']);
    expect(starts(at('RRULE:FREQ=YEARLY;BYMONTH=2;BYDAY=3MO', 'DTSTART;TZID=Europe/Zurich:20100215T090000', 'DURATION:PT1H'))).toEqual(['2027-02-15 09:00']);
    expect(starts(at('RRULE:FREQ=YEARLY', 'DTSTART;VALUE=DATE:19800110', 'DURATION:P1D'))).toEqual(['2027-01-10 00:00']);
  });
  it('bleibt über die Sommerzeit bei der Ortszeit', () => {
    const s = starts(at('RRULE:FREQ=WEEKLY', 'DTSTART;TZID=Europe/Zurich:20200106T090000', 'DURATION:PT1H'), Date.parse('2027-03-22T00:00Z'), Date.parse('2027-04-06T00:00Z'));
    expect(s).toEqual(['2027-03-22 09:00', '2027-03-29 09:00', '2027-04-05 09:00']);
  });
  it('Ausnahmen: gestrichen, verschoben, abgesagt, zusätzlich', () => {
    const ics = cal(
      'UID:s\nDTSTART;TZID=Europe/Zurich:20270104T090000\nDTEND;TZID=Europe/Zurich:20270104T100000\nRRULE:FREQ=WEEKLY;COUNT=5\nEXDATE;TZID=Europe/Zurich:20270111T090000\nRDATE;TZID=Europe/Zurich:20270220T080000',
      'UID:s\nRECURRENCE-ID;TZID=Europe/Zurich:20270118T090000\nDTSTART;TZID=Europe/Zurich:20270119T140000\nDTEND;TZID=Europe/Zurich:20270119T150000',
      'UID:s\nRECURRENCE-ID:20270125T080000Z\nDTSTART;TZID=Europe/Zurich:20270125T090000\nSTATUS:CANCELLED',
    );
    expect(starts(ics)).toEqual(['2027-01-04 09:00', '2027-01-19 14:00', '2027-02-01 09:00', '2027-02-20 08:00']);
  });
  it('unbekannte Regeln gelten als belegt, frei markierte nicht', () => {
    expect(starts(at('RRULE:FREQ=YEARLY;BYWEEKNO=5'), Date.parse('2027-01-11T00:00Z'), Date.parse('2027-01-13T00:00Z'))).toEqual(['2027-01-11 09:00', '2027-01-12 09:00']);
    expect(starts(at('RRULE:FREQ=DAILY\nTRANSP:TRANSPARENT'))).toEqual([]);
    // ganzer Tag
    const [b] = busyFromIcs(at('RRULE:FREQ=HOURLY'), Date.parse('2027-01-11T06:00Z'), Date.parse('2027-01-11T07:00Z'));
    expect(zurichLocalOf(b!.start).time).toBe('00:00');
  });
  it('mehrtägig und ohne Ende', () => {
    expect(busyFromIcs(cal('UID:1\nDTSTART;VALUE=DATE:20270105\nDTEND;VALUE=DATE:20270108'), from, to)).toEqual([{ start: Date.parse('2027-01-04T23:00Z'), end: Date.parse('2027-01-07T23:00Z') }]);
    expect(busyFromIcs(cal('UID:1\nDTSTART:20270105T080000Z'), from, to)).toEqual([{ start: Date.parse('2027-01-05T08:00Z'), end: Date.parse('2027-01-05T08:30Z') }]);
  });
  it('kürzt auf Zeitangaben, ohne dass sich das Ergebnis ändert', () => {
    const ics = cal(
      'UID:arzt@privat\nSUMMARY:Arzttermin\nLOCATION:Spital\nDESCRIPTION:geheim\nATTENDEE;CN="Muster, Anna":mailto:a@example.ch\nDTSTART;TZID="Europe/Zurich":20270104T090000\nDTEND;TZID=Europe/Zurich:20270104T100000\nRRULE:FREQ=WEEKLY;COUNT=3',
      'UID:arzt@privat\nSUMMARY:Arzt verschoben\nRECURRENCE-ID;TZID=Europe/Zurich:20270111T090000\nDTSTART;TZID=Europe/Zurich:20270112T090000',
      'UID:alt\nSUMMARY:Vergangen\nDTSTART:20200105T080000Z\nDTEND:20200105T090000Z',
    );
    const short = busyIcs(ics, from)!;
    expect(short).not.toMatch(/Arzt|Spital|geheim|Muster|privat|2020/);
    expect(busyFromIcs(short, from, to)).toEqual(busyFromIcs(ics, from, to));
    expect(busyIcs('<html>')).toBeNull();
  });
});
