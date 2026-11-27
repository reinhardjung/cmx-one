import { describe, expect, it } from 'vitest';
import { parseDateInput } from '@cmx/core';

/** G02: Datumseingabe unabhängig von Browsersprache, Wert immer ISO. */
describe('parseDateInput', () => {
  const today = '2026-11-26';
  it('akzeptiert Schweizer Schreibweisen', () => {
    expect(parseDateInput('26.11.2026', today)).toBe('2026-11-26');
    expect(parseDateInput('2.3.2026', today)).toBe('2026-03-02');
    expect(parseDateInput('26.11.26', today)).toBe('2026-11-26');
    expect(parseDateInput('26.11.', today)).toBe('2026-11-26');
    expect(parseDateInput('26.11', today)).toBe('2026-11-26');
    expect(parseDateInput('26112026', today)).toBe('2026-11-26');
    expect(parseDateInput('261126', today)).toBe('2026-11-26');
  });
  it('akzeptiert ISO und „heute“', () => {
    expect(parseDateInput('2026-11-26', today)).toBe('2026-11-26');
    expect(parseDateInput('heute', today)).toBe(today);
  });
  it('leer ist leer, Unsinn und unmögliche Daten sind ungültig', () => {
    expect(parseDateInput('  ', today)).toBe('');
    expect(parseDateInput('abc', today)).toBeNull();
    expect(parseDateInput('31.02.2026', today)).toBeNull();
    expect(parseDateInput('11/02/2026', today)).toBeNull();
    expect(parseDateInput('29.02.2028', today)).toBe('2028-02-29');
  });
});
