import { afterEach, describe, expect, it } from 'vitest';
import {
  COUNTRY_CATALOG,
  countryDetails,
  currencySymbol,
  eventToIcs,
  homeCountry,
  parseEventIcs,
  receiptNumberBase,
  REGION_COUNTRIES,
  regionNumber,
  setRegion,
  swissNumber,
  withHomeCountry,
  zurichLocalToIso,
} from '@cmx/contracts';
import { formatMoney, parseNumberInput } from '@cmx/core';
import { applyRegion } from '../../apps/web/src/app/region';

const two = { minimumFractionDigits: 2 };
afterEach(() => applyRegion('CH', 'Europe/Zurich'));

describe('Land der Installation (Regel 137)', () => {
  it('Schweiz bleibt wie bisher', () => {
    expect(regionNumber(-1234567.5, two)).toBe(new Intl.NumberFormat('de-CH', two).format(-1234567.5));
    expect(swissNumber(1949.75)).toBe("1'949.75");
    expect(formatMoney(1234.5, 'EUR')).toBe(new Intl.NumberFormat('de-CH', { style: 'currency', currency: 'EUR' }).format(1234.5));
  });
  it('Zahlenformat folgt dem Land, die Währung bleibt vorne (Regel 119)', () => {
    applyRegion('DE', 'Europe/Berlin');
    expect(regionNumber(1234567.5, two)).toBe('1.234.567,50');
    expect(swissNumber(1949.75)).toBe('1.949,75');
    expect(swissNumber(-12)).toBe('-12,00');
    expect(formatMoney(1234.5)).toMatch(/^EUR\s1\.234,50$/);
    applyRegion('US', 'America/New_York');
    expect(swissNumber(1949.75)).toBe('1,949.75');
    applyRegion('FR', 'Europe/Paris');
    expect(swissNumber(1949.75)).toBe('1\u00a0949,75');
  });
  it('eingetippte Zahlen: Tausenderzeichen nie als Dezimalzeichen lesen', () => {
    expect(parseNumberInput("1'234.50")).toBe(1234.5);
    expect(parseNumberInput('12,5')).toBe(12.5);
    expect(parseNumberInput('')).toBeNull();
    applyRegion('US', 'America/New_York');
    expect(parseNumberInput('1,234')).toBe(1234);
    applyRegion('DE', 'Europe/Berlin');
    expect(parseNumberInput('1234,5')).toBe(1234.5);
  });
  it('Zeitzone: Belegnummer und Termine in der Ortszeit', () => {
    const at = new Date('2026-12-27T08:00:00Z');
    expect(receiptNumberBase('invoice', at)).toBe('RE-261227-090000');
    setRegion('EE');
    expect(receiptNumberBase('invoice', at)).toBe('RE-261227-100000');
    expect(zurichLocalToIso('2026-07-01', '10:00')).toBe('2026-07-01T07:00:00.000Z');
    const e = { title: 'Termin', description: '', location: '', allDay: false, startDate: '2026-07-01', startTime: '10:00', endDate: '2026-07-01', endTime: '11:00' };
    const ics = eventToIcs(e, 'u1', at.toISOString());
    expect(ics).toContain('DTSTART:20260701T070000Z');
    expect(ics).not.toContain('Zurich');
    expect(parseEventIcs(ics)).toMatchObject({ ok: true, event: e });
  });
  it('jedes wählbare Land hat Währung und gültige Zeitzone', () => {
    for (const c of REGION_COUNTRIES) expect(() => { setRegion(c); regionNumber(1.5); receiptNumberBase('invoice', new Date()); }).not.toThrow();
    expect(COUNTRY_CATALOG.filter((c) => !REGION_COUNTRIES.includes(c.code)).map((c) => c.code)).toEqual(expect.not.arrayContaining(['CH', 'DE', 'AT', 'EE']));
    expect(currencySymbol('EUR')).toBe('€');
    expect(countryDetails('CH')).toMatch(/^CHF · Schweizer Franken · 1.234\.50 · Europe\/Zurich$/);
    expect(countryDetails('DE')).toBe('EUR (€) · Euro · 1.234,50 · Europe/Berlin');
  });
  it('neues Land steht zuoberst; bestehende Einstellungen ergeben ihr Land', () => {
    const list = [{ code: 'CH', name: 'Schweiz', currency: 'CHF' }, { code: 'DE', name: 'Deutschland', currency: 'EUR' }];
    expect(homeCountry(list, 'CHF')).toBe('CH');
    expect(homeCountry(list, 'EUR')).toBe('DE');
    const sel = { contacts: ['CH', 'AT'], articles: ['CH'], receipts: ['CH', 'DE'] };
    const n = withHomeCountry('AT', list, sel);
    expect(n.currency).toBe('EUR');
    expect(homeCountry(n.defaultCountries, n.currency)).toBe('AT');
    expect(n.moduleCountries).toEqual({ contacts: ['AT', 'CH'], articles: ['AT', 'CH'], receipts: ['AT', 'CH', 'DE'] });
  });
});
