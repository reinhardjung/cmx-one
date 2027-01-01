import { bookingAnyone, bookingPrice, parseSurcharge, surchargeText, bookingIcs, bookingMail, bookingPageHtml, bookingSettingsIssues, BOOKING_DEFAULTS, freeSlots, zurichLocalOf, type BookingMailFacts } from '@cmx/contracts';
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
  const view = { title: '<b>x</b>', minutes: 30, meet: false, company: 'A & B', logo: false, quantity: 3, person: '', variants: [] as { id: string; name: string }[], people: [] as { id: string; name: string }[], anyone: false, slots: [{ position: 1, start: '2026-12-30T08:00:00.000Z', joinUrl: '', movable: false, cancellable: false, past: true }] };
  const page = (o: Partial<Parameters<typeof bookingPageHtml>[1]> = {}) => bookingPageHtml(o.person === undefined ? view : { ...view, slots: [], quantity: 1, anyone: true, people: [{ id: 'a', name: 'Ricco' }, { id: 'b', name: 'Kim' }], person: o.person === 'a' ? 'Ricco' : '' }, { base: '/termin/x', embed: false, variant: null, person: null, days, day: null, month: null, time: null, move: null, cancel: null, contact: null, done: null, ...o });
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
  it('zuerst die Person, danach bleibt sie in jedem Link erhalten', () => {
    const choose = page({ person: null });
    expect(choose).toContain('Mit wem?');
    expect([...choose.matchAll(/\?person=(\w+)"/g)].map((m) => m[1])).toEqual(['a', 'b', 'egal']);
    expect(choose).not.toContain('tag=');
    const ricco = page({ person: 'a', time: '2027-01-05T08:00:00.000Z' });
    expect(ricco).toContain('mit Ricco');
    expect(ricco).toContain('action="/termin/x?person=a"');
    expect(page({ person: 'a' })).toContain('?person=a&amp;tag=2027-01-07');
    expect(page({ person: 'egal' })).not.toContain('mit Ricco');
  });
  it('bei mehreren Varianten zuerst die Variante, dann die Person', () => {
    const v = { ...view, slots: [], quantity: 1, anyone: false, variants: [{ id: 'v1', name: 'Anfänger' }, { id: 'v2', name: 'Profi' }] };
    const o = { base: '/termin/x', embed: false, days, day: null, month: null, time: null, move: null, cancel: null, contact: null, done: null };
    const first = bookingPageHtml(v, { ...o, variant: null, person: null });
    expect(first).toContain('?variante=v2"');
    expect(first).not.toMatch(/Mit wem\?|tag=/);
    const next = bookingPageHtml({ ...v, people: [{ id: 'a', name: 'Ricco' }, { id: 'b', name: 'Kim' }] }, { ...o, variant: 'v2', person: null });
    expect(next).toContain('?variante=v2&amp;person=a"');
  });
  it('Bestätigen nur mit einer freien Zeit', () => {
    expect(page({ time: '2027-01-05T08:00:00.000Z' })).toContain('name="start" value="2027-01-05T08:00:00.000Z"');
    expect(page({ time: '2027-01-05T09:00:00.000Z' })).not.toContain('name="start"');
  });
  it('Kalendereintrag: ein verschobener Termin ersetzt den früheren', () => {
    const ics = bookingIcs({ person: 'Reiny', uid: 'u1', sequence: 2, title: 'Beratung', company: 'Muster AG', start: '2027-01-05T13:00:00.000Z', minutes: 60, joinUrl: '', url: 'https://one.example/termin/x', now: '2027-01-01T00:00:00.000Z' });
    expect(ics).toMatch(/METHOD:PUBLISH[\s\S]*SEQUENCE:2[\s\S]*UID:u1[\s\S]*DTSTART;TZID=Europe\/Zurich:20270105T140000/);
  });
});

describe('Zuschlag je Mitarbeiter (Regel 190)', () => {
  it('mit Prozentzeichen ein Prozentsatz, ohne ein Betrag', () => {
    expect(parseSurcharge('50%')).toEqual({ kind: 'percent', value: 50 });
    expect(parseSurcharge(' 12,5 % ')).toEqual({ kind: 'percent', value: 12.5 });
    expect(parseSurcharge('50')).toEqual({ kind: 'amount', value: 50 });
    expect(parseSurcharge("1'000.50")).toEqual({ kind: 'amount', value: 1000.5 });
    for (const t of ['', ' ', '0', '0%']) expect(parseSurcharge(t)).toBeNull();
    for (const t of ['abc', '-5', '50%%', '%', '5 CHF', '1001%', '1.234']) expect(parseSurcharge(t)).toBeUndefined();
    for (const t of ['50%', '12.5%', '50', '50.50']) expect(surchargeText(parseSurcharge(t)!)).toBe(t);
  });
  it('Preis auf Rappen, „Egal wer“ nur unter mindestens zwei Personen zum normalen Preis', () => {
    expect(bookingPrice(200, parseSurcharge('50%')!)).toBe(300);
    expect(bookingPrice(200, parseSurcharge('50')!)).toBe(250);
    expect(bookingPrice(99.95, parseSurcharge('10%')!)).toBe(109.95);
    expect(bookingPrice(1.35, parseSurcharge('10%')!)).toBe(1.49);
    expect(bookingPrice(200, null)).toBe(200);
    const s = parseSurcharge('50%')!;
    expect([[null, null], [null, s], [s, s]].map((l) => bookingAnyone(l.map((surcharge) => ({ surcharge }))))).toEqual([true, false, false]);
  });
});
