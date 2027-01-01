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
  it('Seite maskiert Texte, zeigt je fünf Tage und nennt den Stand bei mehreren Terminen', () => {
    const days = Array.from({ length: 7 }, (_, i) => ({ day: `2027-01-0${i + 1}`, times: [`2027-01-0${i + 1}T08:00:00.000Z`] }));
    const view = { title: '<b>x</b>', minutes: 30, meet: false, company: 'A & B', logo: false, quantity: 3, slots: [{ position: 1, start: '2026-12-30T08:00:00.000Z', joinUrl: '', movable: false, past: true }] };
    const page = (from: string | null) => bookingPageHtml(view, { base: '/termin/x', embed: false, days, from, move: null, contact: null, done: null });
    expect(page(null)).not.toContain('<b>x</b>');
    expect(page(null)).toContain('Termin 2 von 3 wählen');
    expect(page(null)).not.toContain('Frühere Tage');
    expect([...page(null).matchAll(/<fieldset>/g)]).toHaveLength(5);
    expect(page('2027-01-06')).toContain('Frühere Tage');
    expect([...page('2027-01-06').matchAll(/<fieldset>/g)]).toHaveLength(2);
  });
  it('Kalendereintrag: ein verschobener Termin ersetzt den früheren', () => {
    const ics = bookingIcs({ uid: 'u1', sequence: 2, title: 'Beratung', company: 'Muster AG', start: '2027-01-05T13:00:00.000Z', minutes: 60, joinUrl: '', url: 'https://one.example/termin/x', now: '2027-01-01T00:00:00.000Z' });
    expect(ics).toMatch(/METHOD:PUBLISH[\s\S]*SEQUENCE:2[\s\S]*UID:u1[\s\S]*DTSTART;TZID=Europe\/Zurich:20270105T140000/);
  });
});
