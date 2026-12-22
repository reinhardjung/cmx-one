import { nextOccurrence, ruleIssues } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

/** Wiederkehrender Versand (Reiny 22.12.2026): halbjährlich und „alle 5 Minuten“ (Test). */
const base = { startDate: '2027-01-31', endDate: null, sendTime: '09:00', timezone: 'Europe/Zurich' };

describe('Versandplan: neue Rhythmen', () => {
  it('halbjährlich: alle 6 Monate, Monatsende bleibt verankert', () => {
    const r = { ...base, frequency: 'halfyearly' as const };
    expect(nextOccurrence(r, new Date('2027-01-01T00:00:00Z'))!.toISOString()).toBe('2027-01-31T08:00:00.000Z');
    expect(nextOccurrence(r, new Date('2027-02-01T00:00:00Z'))!.toISOString()).toBe('2027-07-31T07:00:00.000Z');
    expect(nextOccurrence(r, new Date('2027-08-01T00:00:00Z'))!.toISOString()).toBe('2028-01-31T08:00:00.000Z');
  });

  it('alle 5 Minuten ab Beginn; Ende beachtet', () => {
    const r = { ...base, startDate: '2027-01-05', frequency: 'every5min' as const };
    expect(nextOccurrence(r, new Date('2027-01-04T00:00:00Z'))!.toISOString()).toBe('2027-01-05T08:00:00.000Z');
    expect(nextOccurrence(r, new Date('2027-01-05T08:00:00Z'))!.toISOString()).toBe('2027-01-05T08:05:00.000Z');
    expect(nextOccurrence(r, new Date('2027-01-05T08:07:30Z'))!.toISOString()).toBe('2027-01-05T08:10:00.000Z');
    expect(nextOccurrence({ ...r, endDate: '2027-01-05' }, new Date('2027-01-05T22:58:00Z'))).toBeNull();
  });

  it('Art des Versands wird geprüft', () => {
    const input = { ...base, receiptVersion: 1, frequency: 'monthly' as const, to: 'a@b.ch', subject: 'X', body: 'Y', pdf: { name: 'a.pdf', content: 'eA==' }, attachments: [], confirmed: true, expectedVersion: 0 };
    expect(ruleIssues({ ...input, mode: 'invoice' })).toEqual([]);
    expect(ruleIssues({ ...input, mode: 'x' as never }).map((e) => e.field)).toContain('mode');
  });
});
