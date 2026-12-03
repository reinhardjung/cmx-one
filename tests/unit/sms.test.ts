import { smsNumber, smsSegments, smsSendIssues, smsSettingsIssues } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';

/** 8.5 SMS: Regeln wie Altversion (smsly.number, Absender 3–11 Zeichen, 1530 Zeichen). */
describe('SMS – Regeln', () => {
  it('Nummern ins internationale Format', () => {
    expect(smsNumber('079 123 45 67')).toBe('+41791234567');
    expect(smsNumber('+41 (0)79 123 45 67')).toBe('+41791234567');
    expect(smsNumber('0041 79 123 45 67')).toBe('+41791234567');
    expect(smsNumber('+49 151 2345678')).toBe('+491512345678');
    expect(smsNumber('12345')).toBeNull();
    expect(smsNumber('abc')).toBeNull();
  });
  it('SMS-Teile: GSM 160/153, Unicode 70/67, Sonderzeichen zählen doppelt', () => {
    expect(smsSegments('')).toEqual({ parts: 0, unicode: false });
    expect(smsSegments('ä'.repeat(160))).toEqual({ parts: 1, unicode: false });
    expect(smsSegments('a'.repeat(161))).toEqual({ parts: 2, unicode: false });
    expect(smsSegments('€'.repeat(80))).toEqual({ parts: 1, unicode: false });
    expect(smsSegments('€'.repeat(81))).toEqual({ parts: 2, unicode: false });
    expect(smsSegments('Grüsse 🙂')).toEqual({ parts: 1, unicode: true });
    expect(smsSegments('ł'.repeat(71))).toEqual({ parts: 2, unicode: true });
  });
  it('Einstellungen und Versand prüfen', () => {
    expect(smsSettingsIssues({ sender: 'ab' })).toHaveLength(1);
    expect(smsSettingsIssues({ sender: 'CMXOne', apiKey: 'kurz' })).toEqual([{ field: 'apiKey', message: 'Ungültiger SMSly-API-Schlüssel.' }]);
    expect(smsSettingsIssues({ sender: 'CMXOne', apiKey: 'x'.repeat(20) })).toEqual([]);
    expect(smsSendIssues({ idempotencyKey: 'abcdefgh', recipient: '+41791234567', message: 'Hallo' })).toEqual([]);
    expect(smsSendIssues({ idempotencyKey: 'kurz', recipient: '0791234567', message: '' }).map((e) => e.field)).toEqual(['recipient', 'message', 'idempotencyKey']);
  });
});
