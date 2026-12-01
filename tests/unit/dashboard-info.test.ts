import { DEFAULT_WEATHER_PLACE, forecastWindow, mailboxIssues, placeIssues, weatherKind, weatherText, worstHealth, type MailboxSettingsInput, type WeatherHour } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { parseMail } from '../../apps/server/src/mail/mime';
import { parseForecast } from '../../apps/server/src/routes/dashboard-info';

const H = (iso: string, temperature: number | null = 1): WeatherHour => ({ time: iso, temperature, code: 3, isDay: true });

describe('Wetter (8.3)', () => {
  it('Wettercodes: Text und Symbolgruppe, unbekannte Codes neutral', () => {
    expect([weatherText(0), weatherText(63), weatherText(99), weatherText(1234), weatherText(null)]).toEqual(['Klar', 'Regen', 'Schweres Gewitter mit Hagel', 'Wetterlage unbekannt', 'Wetterlage unbekannt']);
    expect([0, 1, 2, 3, 45, 53, 65, 81, 73, 86, 95, 7].map(weatherKind)).toEqual(['clear', 'clear', 'partly', 'cloudy', 'fog', 'drizzle', 'rain', 'rain', 'snow', 'snow', 'thunder', 'unknown']);
  });

  it('Vorhersage: 24 Stunden ab der laufenden Stunde bzw. morgen zur selben Stunde; Lücken bleiben leer', () => {
    const hours = Array.from({ length: 60 }, (_, i) => H(new Date(Date.UTC(2026, 11, 1, i)).toISOString(), i));
    hours.splice(20, 1); // fehlende Stunde
    const now = new Date(Date.UTC(2026, 11, 1, 9, 42));
    const today = forecastWindow(hours, now, 'today');
    expect(today).toHaveLength(24);
    expect(today[0]!.time).toBe('2026-12-01T09:00:00.000Z');
    expect(today[11]).toEqual({ time: '2026-12-01T20:00:00.000Z', temperature: null, code: null, isDay: null });
    const tomorrow = forecastWindow(hours, now, 'tomorrow');
    expect(tomorrow[0]!.time).toBe('2026-12-02T09:00:00.000Z');
    expect(tomorrow.at(-1)).toEqual({ time: '2026-12-03T08:00:00.000Z', temperature: 56, code: 3, isDay: true });
    expect(forecastWindow(hours, new Date(Date.UTC(2026, 11, 2, 0, 5)), 'tomorrow').at(-1)).toEqual({ time: '2026-12-03T23:00:00.000Z', temperature: null, code: null, isDay: null });
    expect(forecastWindow(hours, new Date(Date.UTC(2026, 10, 30)), 'today')).toEqual([]);
  });

  it('Open-Meteo-Antwort wird geprüft: Zeitzone, Zahlen, Codes; ohne verwertbare Daten Fehler', () => {
    const ok = parseForecast({ timezone: 'Europe/Zurich', current: { temperature_2m: -2.5, weather_code: 71, is_day: 0 }, hourly: { time: [1796083200, 'x', 1796090400], temperature_2m: [1, 2, 'warm'], weather_code: [3, 3, 500], is_day: [1, 1, 2] } }, 'Europe/Zurich');
    expect(ok.current).toEqual({ temperature: -2.5, code: 71, isDay: false });
    expect(ok.hourly).toEqual([
      { time: '2026-12-01T00:00:00.000Z', temperature: 1, code: 3, isDay: true },
      { time: '2026-12-01T02:00:00.000Z', temperature: null, code: null, isDay: null },
    ]);
    expect(() => parseForecast({ timezone: 'Europe/Berlin', current: { temperature_2m: 1, weather_code: 0, is_day: 1 } }, 'Europe/Zurich')).toThrow(/Zeitzone/);
    expect(() => parseForecast({ current: { temperature_2m: 'x' } }, 'Europe/Zurich')).toThrow(/Keine Wetterdaten/);
    expect(() => parseForecast('<html>', 'Europe/Zurich')).toThrow();
  });

  it('Ort: Name, Koordinaten und Zeitzone werden geprüft', () => {
    expect(placeIssues(DEFAULT_WEATHER_PLACE)).toEqual([]);
    expect(placeIssues({ ...DEFAULT_WEATHER_PLACE, latitude: 91 })).toHaveLength(1);
    expect(placeIssues({ ...DEFAULT_WEATHER_PLACE, longitude: Number.NaN })).toHaveLength(1);
    expect(placeIssues({ ...DEFAULT_WEATHER_PLACE, timezone: 'Mars/Olympus' })).toHaveLength(1);
    expect(placeIssues({ ...DEFAULT_WEATHER_PLACE, name: ' ' })).toHaveLength(1);
    expect(placeIssues(null)).toHaveLength(1);
  });
});

describe('Persönliches Postfach (8.3)', () => {
  const base: MailboxSettingsInput = { imapHost: 'mail.example.ch', imapPort: 993, imapTls: 'imaps', username: 'me@example.ch', folder: 'INBOX', webmailUrl: '', expectedVersion: 0 };
  it('Server, Port, Verschlüsselung, Ordner und Webmail-Adresse', () => {
    const f = (p: Partial<MailboxSettingsInput>) => mailboxIssues({ ...base, ...p }).map((e) => e.field);
    expect(f({})).toEqual([]);
    expect(f({ imapHost: 'a b', imapPort: 70000, imapTls: 'plain' as never })).toEqual(['imapHost', 'imapPort', 'imapTls']);
    expect(f({ folder: 'IN"BOX' })).toEqual(['folder']);
    expect(f({ folder: '' })).toEqual(['folder']);
    expect(f({ webmailUrl: 'http://mail.example.ch' })).toEqual(['webmailUrl']);
    expect(f({ webmailUrl: 'javascript:alert(1)' })).toEqual(['webmailUrl']);
    expect(f({ webmailUrl: 'https://mail.example.ch/?inbox' })).toEqual([]);
    expect(f({ username: 'a\r\nb', password: 'x\ny' })).toEqual(['username', 'password']);
  });
  it('Date-Kopfzeile wird als Zeitpunkt gelesen', () => {
    const m = parseMail(Buffer.from('From: a@b.ch\r\nDate: Tue, 1 Dec 2026 10:00:00 +0100 (CET)\r\nSubject: x\r\n\r\n'));
    expect(m.date).toBe('2026-12-01T09:00:00.000Z');
    expect(parseMail(Buffer.from('From: a@b.ch\r\nDate: irgendwann\r\n\r\n')).date).toBeNull();
  });
});

describe('Systemstatus (8.3)', () => {
  it('Gesamtzustand ist der schlechteste Einzelzustand', () => {
    expect(worstHealth([])).toBe('healthy');
    expect(worstHealth(['healthy', 'unknown'])).toBe('unknown');
    expect(worstHealth(['unknown', 'warning', 'healthy'])).toBe('warning');
    expect(worstHealth(['warning', 'critical'])).toBe('critical');
  });
});
