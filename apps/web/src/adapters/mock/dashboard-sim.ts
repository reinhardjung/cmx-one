import type { UnreadMail, WeatherHour, WeatherNow, WeatherPlace } from '@cmx/contracts';

/** 8.3 Frontend Edition: simulierte Wettervorhersage und Postfachinhalte – keine Verbindung nach aussen. */
export const MOCK_PLACES: WeatherPlace[] = [
  { name: 'Zürich', region: 'Zürich', country: 'Schweiz', latitude: 47.3769, longitude: 8.5417, timezone: 'Europe/Zurich' },
  { name: 'Bern', region: 'Bern', country: 'Schweiz', latitude: 46.9481, longitude: 7.4474, timezone: 'Europe/Zurich' },
  { name: 'Basel', region: 'Basel-Stadt', country: 'Schweiz', latitude: 47.5584, longitude: 7.5733, timezone: 'Europe/Zurich' },
  { name: 'Luzern', region: 'Luzern', country: 'Schweiz', latitude: 47.0505, longitude: 8.3054, timezone: 'Europe/Zurich' },
  { name: 'St. Gallen', region: 'St. Gallen', country: 'Schweiz', latitude: 47.4239, longitude: 9.3748, timezone: 'Europe/Zurich' },
  { name: 'Lugano', region: 'Tessin', country: 'Schweiz', latitude: 46.0101, longitude: 8.96, timezone: 'Europe/Zurich' },
  { name: 'Genf', region: 'Genf', country: 'Schweiz', latitude: 46.2022, longitude: 6.1457, timezone: 'Europe/Zurich' },
  { name: 'Berlin', region: 'Berlin', country: 'Deutschland', latitude: 52.5244, longitude: 13.4105, timezone: 'Europe/Berlin' },
  { name: 'Bergen', region: 'Vestland', country: 'Norwegen', latitude: 60.392, longitude: 5.328, timezone: 'Europe/Oslo' },
];

export const MOCK_UNREAD: Omit<UnreadMail, 'uid' | 'date'>[] = [
  { fromName: 'Toni Fischer', fromAddress: 'toni@intern.example.invalid', subject: 'Offerte Netzwerkerneuerung' },
  { fromName: 'Buchhaltung', fromAddress: 'buchhaltung@kunde.example.invalid', subject: 'Rückfrage zu Rechnung RE-2026-0042' },
  { fromName: '', fromAddress: 'noreply@lieferant.example.invalid', subject: 'Lieferavis: Bestellung 77812' },
];

const CODES = [0, 1, 2, 3, 61, 3, 2, 1];

/** gleichmässiger Tagesgang; Stunden ab gestern 00:00 Uhr (UTC-Stunden) für drei Tage */
export function simulatedForecast(now: Date): { current: WeatherNow; hourly: WeatherHour[] } {
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - 24 * 3600_000;
  const hourly: WeatherHour[] = Array.from({ length: 96 }, (_, i) => {
    const t = start + i * 3600_000;
    const h = new Date(t).getUTCHours();
    const isDay = h >= 6 && h < 17;
    return { time: new Date(t).toISOString(), temperature: Math.round((4 + 5 * Math.sin(((h - 9) / 24) * 2 * Math.PI)) * 10) / 10, code: CODES[Math.floor(i / 6) % CODES.length]!, isDay };
  });
  const cur = hourly.filter((x) => Date.parse(x.time) <= now.getTime()).at(-1)!;
  return { current: { temperature: cur.temperature!, code: cur.code!, isDay: cur.isDay! }, hourly };
}
