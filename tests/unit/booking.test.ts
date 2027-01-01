import { bookingIcs, bookingMail, bookingPageHtml, bookingSettingsIssues, BOOKING_DEFAULTS, freeSlots, zurichLocalOf, type BookingMailFacts } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

const local = (day: { times: string[] } | undefined) => (day?.times ?? []).map((t) => zurichLocalOf(Date.parse(t)).time);
const slots = (o: Partial<Parameters<typeof freeSlots>[0]> = {}) => freeSlots({ now: Date.parse('2027-01-04T07:00:00Z'), minutes: 60, leadHours: 0, hours: [{ day: 1, start: '09:00', end: '12:00' }], busy: [], closed: () => false, ...o });

describe('Freie Zeiten (Regel 190)', () => {
  it('nur innerhalb der Zeiten, angrenzende Termine stören nicht', () => {
    expect(local(slots()[0])).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00']);
    const busy = [{ start: Date.parse('2027-01-04T09:00:00Z'), end: Date.parse('2027-01-04T09:30:00Z') }]; // 10:00–10:30
    expect(local(slots({ busy })[0])).toEqual(['09:00', '10:30', '11:00']);
    expect(local(slots({ minutes: 15, hours: [{ day: 1, start: '09:00', end: '09:40' }] })[0])).toEqual(['09:00', '09:15']);
    expect(slots({ minutes: 240 })).toEqual([]);
  });
  it('Vorlauf, Feiertage und die Umstellung auf Sommerzeit', () => {
    expect(slots({ leadHours: 24 })[0]!.day).toBe('2027-01-11');
    expect(slots({ closed: (d) => d === '2027-01-04' })[0]!.day).toBe('2027-01-11');
    const spring = slots({ now: Date.parse('2027-03-22T00:00:00Z') });
    expect(spring.slice(0, 2).map((d) => d.times[0])).toEqual(['2027-03-22T08:00:00.000Z', '2027-03-29T07:00:00.000Z']);
  });
  it('Einstellungen: Ende nach Beginn, keine Überschneidung', () => {
    const bad = (hours: { day: number; start: string; end: string }[]) => bookingSettingsIssues({ ...BOOKING_DEFAULTS, enabled: true, hours, calendars: [] }).length;
    expect(bad([{ day: 1, start: '09:00', end: '12:00' }, { day: 1, start: '13:00', end: '17:00' }])).toBe(0);
    expect(bad([{ day: 1, start: '12:00', end: '09:00' }])).toBeGreaterThan(0);
    expect(bad([{ day: 1, start: '09:00', end: '12:00' }, { day: 1, start: '11:00', end: '17:00' }])).toBeGreaterThan(0);
  });
});

describe('E-Mails und Seite (Regel 190)', () => {
  const facts: BookingMailFacts = { title: 'Beratung', minutes: 60, meet: true, company: 'Muster AG', name: 'Petra Muster', url: 'https://one.example/termin/x', open: 3, start: '2027-01-05T13:00:00.000Z', joinUrl: 'https://meet.example/x' } as BookingMailFacts;
  it('Meet-Link erst mit der Bestätigung', () => {
    expect(bookingMail('invite', facts).text).not.toContain('meet.example');
    expect(bookingMail('reminder', facts).text).not.toContain('meet.example');
    expect(bookingMail('confirm', facts).text).toContain('meet.example');
    expect(bookingMail('confirm', facts).text).toContain('Dienstag, 05.01.2027, 14:00 bis 15:00 Uhr');
  });
  const days = ['2027-01-05', '2027-01-07', '2027-02-02'].map((day) => ({ day, times: [`${day}T08:00:00.000Z`, `${day}T13:00:00.000Z`] }));
  const view = { title: '<b>x</b>', minutes: 30, meet: false, company: 'A & B', logo: false, quantity: 3, slots: [{ position: 1, start: '2026-12-30T08:00:00.000Z', joinUrl: '', movable: false, cancellable: false, past: true }] };
  const page = (o: Partial<Parameters<typeof bookingPageHtml>[1]> = {}) => bookingPageHtml(view, { base: '/termin/x', embed: false, days, day: null, month: null, time: null, move: null, cancel: null, contact: null, done: null, ...o });
  it('Kalender: nur freie Tage anwählbar, Zeiten nur für den gewählten Tag, Monate nur soweit etwas frei ist', () => {
    expect(page()).not.toContain('<b>x</b>');
    expect(page()).toContain('Termin 2 von 3 wählen');
    expect([...page().matchAll(/\?tag=([\d-]+)/g)].map((m) => m[1])).toEqual(['2027-01-05', '2027-01-07']);
    expect([...page({ day: '2027-01-07' }).matchAll(/zeit=([\d-]+)T/g)].map((m) => m[1])).toEqual(['2027-01-07', '2027-01-07']);
    expect(page()).toContain('monat=2027-02');
    expect(page()).not.toContain('monat=2026-12');
    expect(page({ month: '2027-02' })).toContain('Februar 2027');
    expect(page({ month: '2099-01' })).toContain('Februar 2027');
    // 1. Januar 2027 ist ein Freitag
    expect(page()).toContain('<span style="grid-column:5">1</span>');
  });
  it('Bestätigen nur mit einer freien Zeit', () => {
    expect(page({ time: '2027-01-05T08:00:00.000Z' })).toContain('name="start" value="2027-01-05T08:00:00.000Z"');
    expect(page({ time: '2027-01-05T09:00:00.000Z' })).not.toContain('name="start"');
  });
  it('Kalendereintrag: ein verschobener Termin ersetzt den früheren', () => {
    const ics = bookingIcs({ uid: 'u1', sequence: 2, title: 'Beratung', company: 'Muster AG', start: '2027-01-05T13:00:00.000Z', minutes: 60, joinUrl: '', url: 'https://one.example/termin/x', now: '2027-01-01T00:00:00.000Z' });
    expect(ics).toMatch(/METHOD:PUBLISH[\s\S]*SEQUENCE:2[\s\S]*UID:u1[\s\S]*DTSTART;TZID=Europe\/Zurich:20270105T140000/);
  });
});
