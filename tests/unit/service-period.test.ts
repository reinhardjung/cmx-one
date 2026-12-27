import { monthRangeText, parseServicePeriod, servicePeriodText, stepServicePeriod, wholeMonths } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

const text = (serviceFrom: string | null, serviceTo: string | null, servicePeriod = '') => servicePeriodText({ serviceFrom, serviceTo, servicePeriod });

describe('Leistungszeitraum als Monat und Jahr (Regel 138)', () => {
  it('ein Monat, Quartal, Jahr, über den Jahreswechsel', () => {
    expect(monthRangeText('2026-12-01', '2026-12-31')).toBe('Dezember 2026');
    expect(monthRangeText('2026-10-01', '2026-12-31')).toBe('Oktober bis Dezember 2026');
    expect(monthRangeText('2026-01-01', '2026-12-31')).toBe('Januar bis Dezember 2026');
    expect(monthRangeText('2026-11-01', '2027-01-31')).toBe('November 2026 bis Januar 2027');
  });
  it('ganze Monate ab einem anderen Tag (wiederkehrende Rechnung am 20. oder Monatsende)', () => {
    expect(monthRangeText('2026-12-20', '2027-01-19')).toBe('Dezember 2026');
    expect(monthRangeText('2027-03-15', '2028-03-14')).toBe('März 2027 bis Februar 2028');
    expect(monthRangeText('2027-01-31', '2027-02-27')).toBe('Januar 2027');
    expect(monthRangeText('2027-02-28', '2027-03-30')).toBe('Februar 2027');
  });
  it('angebrochene Zeiträume nennen jeden berührten Monat', () => {
    expect(monthRangeText('2026-12-07', '2026-12-13')).toBe('Dezember 2026');
    expect(monthRangeText('2026-12-31', '2026-12-31')).toBe('Dezember 2026');
    expect(monthRangeText('2026-12-28', '2027-01-03')).toBe('Dezember 2026 bis Januar 2027');
  });
  it('Beleg: von/bis, nur eines davon, nur Monat, nichts', () => {
    expect(text('2026-12-01', '2026-12-31', '2026-12')).toBe('Dezember 2026');
    expect(text('2026-12-05', null)).toBe('Dezember 2026');
    expect(text(null, '2026-12-05')).toBe('Dezember 2026');
    expect(text(null, null, '2026-11')).toBe('November 2026');
    expect(text(null, null)).toBe('');
  });
  it('ganze Monate aus Arbeitstagen', () => {
    expect(wholeMonths('2026-12-05')).toEqual({ servicePeriod: '2026-12', serviceFrom: '2026-12-01', serviceTo: '2026-12-31' });
    expect(wholeMonths('2026-11-05', '2026-12-04')).toEqual({ servicePeriod: '', serviceFrom: '2026-11-01', serviceTo: '2026-12-31' });
  });
  it('letzter und nächster Monat', () => {
    const step = (from: string | null, to: string | null, s: 1 | -1) => servicePeriodText(stepServicePeriod({ servicePeriod: '', serviceFrom: from, serviceTo: to }, s, '2026-12-27'));
    expect(step('2026-12-01', '2026-12-31', 1)).toBe('Januar 2027');
    expect(step('2027-01-01', '2027-01-31', -1)).toBe('Dezember 2026');
    expect(step('2026-10-01', '2026-12-31', -1)).toBe('September 2026');
    expect(step('2026-10-01', '2026-12-31', 1)).toBe('Januar 2027');
    expect(step('2026-12-20', '2027-01-19', 1)).toBe('Januar 2027');
    expect(step(null, null, -1)).toBe('November 2026');
  });
  it('Eingabe', () => {
    const read = (t: string) => {
      const v = parseServicePeriod(t, '2026-12-27');
      return v && servicePeriodText(v);
    };
    for (const t of ['Dezember 2026', 'dez 26', 'Dez. 2026', 'Dezember', '12.2026', '12/26', '2026-12']) expect(read(t), t).toBe('Dezember 2026');
    for (const t of ['Oktober bis Dezember 2026', 'Okt-Dez 2026', 'Okt. – Dez. 2026', '10.2026 - 12.2026', '2026-10 bis 2026-12']) expect(read(t), t).toBe('Oktober bis Dezember 2026');
    expect(read('November bis Februar 2027')).toBe('November 2026 bis Februar 2027');
    expect(read('Maerz 2026')).toBe('März 2026');
    expect(read('')).toBe('');
    for (const t of ['Foo 2026', '13.2026', 'De', 'Dezember 202', 'Dezember 2026 bis Oktober 2026', '01.12.2026']) expect(read(t), t).toBeNull();
  });
});
