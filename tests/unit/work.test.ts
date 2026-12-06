import { appointmentIssues, durationInput, parseDuration, runningMinutes, timeBillingIssues, timeEntryIssues, timePositions, zurichLocalToIso, type AppointmentInput, type TimeEntry } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

describe('G26 Zeiterfassung – Regeln', () => {
  it('Dauer-Eingabe: h:mm, Minuten, Stunden mit Komma/Punkt; ausserhalb 1–1440 ungültig', () => {
    expect(parseDuration('1:30')).toBe(90);
    expect(parseDuration('90')).toBe(90);
    expect(parseDuration('45 min')).toBe(45);
    expect(parseDuration('1,5 h')).toBe(90);
    expect(parseDuration('2.25h')).toBe(135);
    expect(parseDuration('0:00')).toBeNull();
    expect(parseDuration('25:00')).toBeNull();
    expect(parseDuration('abc')).toBeNull();
    expect(durationInput(135)).toBe('2:15');
  });

  it('Timer: gerundete Minuten, mindestens 1, höchstens 1440', () => {
    expect(runningMinutes('2026-11-26T09:00:00Z', '2026-11-26T09:00:20Z')).toBe(1);
    expect(runningMinutes('2026-11-26T09:00:00Z', '2026-11-26T09:44:40Z')).toBe(45);
    expect(runningMinutes('2026-11-20T09:00:00Z', '2026-11-26T09:00:00Z')).toBe(1440);
  });

  it('genau ein Bezug; laufender Timer darf 0 Minuten haben', () => {
    const base = { userId: null, date: '2026-11-26', minutes: 30, description: '', billable: false, rate: null, taskId: 't', ticketId: null, projectId: null };
    expect(timeEntryIssues(base, false)).toEqual([]);
    expect(timeEntryIssues({ ...base, ticketId: 'x' }, false).map((e) => e.field)).toEqual(['target']);
    expect(timeEntryIssues({ ...base, minutes: 0 }, false).map((e) => e.field)).toEqual(['minutes']);
    expect(timeEntryIssues({ ...base, minutes: 0 }, true)).toEqual([]);
    expect(timeEntryIssues({ ...base, rate: -1 }, false).map((e) => e.field)).toEqual(['rate']);
  });

  const te = (p: Partial<TimeEntry>): TimeEntry => ({
    id: 'x', version: 1, createdAt: '2026-11-26T08:00:00Z', updatedAt: '', createdBy: null, updatedBy: null, deletedAt: null, archived: false,
    userId: 'u1', date: '2026-11-24', minutes: 90, description: 'Konzept', billable: true, rate: 150, taskId: 't', ticketId: null, projectId: null, runningSince: null, receiptId: null, targetTitle: 'Website', contactId: 'c1', ...p,
  });

  it('Übernahme: Gründe für Ablehnung', () => {
    expect(timeBillingIssues([te({})], null)).toEqual([]);
    expect(timeBillingIssues([], null)).toEqual(['Keine Zeiteinträge gewählt.']);
    expect(timeBillingIssues([te({ billable: false })], null)[0]).toContain('Nicht verrechenbar');
    expect(timeBillingIssues([te({ receiptId: 'r' })], null)[0]).toContain('bereits verrechnet');
    expect(timeBillingIssues([te({ rate: null })], null)[0]).toContain('Satz');
    expect(timeBillingIssues([te({}), te({ id: 'y', contactId: 'c2' })], null)[0]).toContain('verschiedenen Kontakten');
    expect(timeBillingIssues([te({})], 'c9')[0]).toContain('anderen Kontakt');
  });

  it('Belegpositionen: chronologisch, Stunden mit 2 Dezimalen, Notiz mit Datum/Person/Dauer', () => {
    const p = timePositions([te({ id: 'b', date: '2026-11-25', minutes: 20, description: '' }), te({ id: 'a' })], { newId: () => 'n', userName: () => 'Kim Berger', vatPercent: 8.1 });
    expect(p.map((x) => [x.title, x.quantity, x.unitPrice, x.vatPercent])).toEqual([
      ['Konzept', 1.5, 150, 8.1],
      ['Website', 0.33, 150, 8.1],
    ]);
    expect(p[0]!.note).toBe('24.11.2026 · Kim Berger · 1 h 30 min · Website');
    expect(p[1]!.note).toBe('25.11.2026 · Kim Berger · 0 h 20 min');
  });
});

describe('G25 Termine – Regeln', () => {
  const a: AppointmentInput = { title: 'Kick-off', description: '', location: '', allDay: false, startDate: '2026-11-26', startTime: '14:00', endDate: '2026-11-26', endTime: '15:00', userIds: [], contactIds: [], contactId: null, projectId: null, meetingId: null, reminderMinutes: 30 };
  it('prüft Titel, Uhrzeiten, Reihenfolge und Erinnerung; ganztägig ohne Uhrzeit', () => {
    expect(appointmentIssues(a)).toEqual([]);
    expect(appointmentIssues({ ...a, title: ' ' }).map((e) => e.field)).toEqual(['title']);
    expect(appointmentIssues({ ...a, endTime: '13:00' }).map((e) => e.field)).toEqual(['endDate']);
    expect(appointmentIssues({ ...a, startTime: '25:00' }).map((e) => e.field)).toEqual(['startTime']);
    expect(appointmentIssues({ ...a, reminderMinutes: 7 }).map((e) => e.field)).toEqual(['reminderMinutes']);
    expect(appointmentIssues({ ...a, allDay: true, startTime: '', endTime: '' })).toEqual([]);
  });

  it('Zürcher Ortszeit → UTC mit Sommer- und Winterzeit', () => {
    expect(zurichLocalToIso('2026-11-26', '14:00')).toBe('2026-11-26T13:00:00.000Z');
    expect(zurichLocalToIso('2026-07-01', '09:30')).toBe('2026-07-01T07:30:00.000Z');
  });
});
