/**
 * Altversion Portal/Dashboard (8.3): Wetter neben der Uhr (Open-Meteo über den CMX-Server, Ort durch die Administration),
 * Kachel „Neue E-Mails“ aus dem persönlichen Postfach (IMAP, nur lesend) und Systemstatus für die Administration.
 */
import type { FieldError, IsoDateTime } from './common';
import { HOST_RE, isTimeZone } from './mail';

/* ------------------------------------------------------------------------------- Wetter */
export interface WeatherPlace {
  name: string;
  /** Kanton/Bundesland o. Ä. */
  region: string;
  country: string;
  latitude: number;
  longitude: number;
  /** IANA-Zeitzone des Orts */
  timezone: string;
}

export interface WeatherSettings {
  enabled: boolean;
  place: WeatherPlace;
}

export interface WeatherNow {
  temperature: number;
  code: number;
  isDay: boolean;
}

export interface WeatherHour {
  /** Beginn der Stunde (UTC) */
  time: IsoDateTime;
  temperature: number | null;
  code: number | null;
  isDay: boolean | null;
}

export interface Weather {
  enabled: boolean;
  place: WeatherPlace;
  current: WeatherNow | null;
  hourly: WeatherHour[];
  fetchedAt: IsoDateTime | null;
  /** letzte gültige Daten, weil der Wetterdienst gerade nicht antwortet */
  stale: boolean;
  /** Wetterdienst nicht erreichbar und keine verwertbaren letzten Werte */
  error: string | null;
}

export const DEFAULT_WEATHER_PLACE: WeatherPlace = { name: 'Zürich', region: 'Zürich', country: 'Schweiz', latitude: 47.3769, longitude: 8.5417, timezone: 'Europe/Zurich' };

/** WMO-Wettercodes (Open-Meteo) */
const WEATHER_TEXT: Record<number, string> = {
  0: 'Klar',
  1: 'Überwiegend klar',
  2: 'Teilweise bewölkt',
  3: 'Bedeckt',
  45: 'Nebel',
  48: 'Raureifnebel',
  51: 'Leichter Nieselregen',
  53: 'Nieselregen',
  55: 'Starker Nieselregen',
  56: 'Gefrierender Nieselregen',
  57: 'Starker gefrierender Nieselregen',
  61: 'Leichter Regen',
  63: 'Regen',
  65: 'Starker Regen',
  66: 'Gefrierender Regen',
  67: 'Starker gefrierender Regen',
  71: 'Leichter Schneefall',
  73: 'Schneefall',
  75: 'Starker Schneefall',
  77: 'Schneegriesel',
  80: 'Leichte Regenschauer',
  81: 'Regenschauer',
  82: 'Heftige Regenschauer',
  85: 'Schneeschauer',
  86: 'Starke Schneeschauer',
  95: 'Gewitter',
  96: 'Gewitter mit Hagel',
  99: 'Schweres Gewitter mit Hagel',
};
export const isWeatherCode = (c: unknown): c is number => typeof c === 'number' && c in WEATHER_TEXT;
export const weatherText = (code: number | null) => (code !== null && WEATHER_TEXT[code]) || 'Wetterlage unbekannt';

/** Symbolgruppe für die Darstellung */
export type WeatherKind = 'clear' | 'partly' | 'cloudy' | 'fog' | 'drizzle' | 'rain' | 'snow' | 'thunder' | 'unknown';
export function weatherKind(code: number | null): WeatherKind {
  if (code === null || !isWeatherCode(code)) return 'unknown';
  if (code <= 1) return 'clear';
  if (code === 2) return 'partly';
  if (code === 3) return 'cloudy';
  if (code === 45 || code === 48) return 'fog';
  if (code >= 51 && code <= 57) return 'drizzle';
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  return 'thunder';
}

/**
 * 24 Stundenwerte ab der laufenden Stunde (Heute) bzw. ab derselben Stunde morgen (Morgen), wie in der Altversion.
 * Fehlende Werte bleiben leer und werden nie aus Nachbarstunden übernommen.
 */
export function forecastWindow(hours: WeatherHour[], now: Date, day: 'today' | 'tomorrow'): WeatherHour[] {
  const sorted = [...hours].sort((a, b) => a.time.localeCompare(b.time));
  let i = -1;
  for (let k = 0; k < sorted.length; k++) if (Date.parse(sorted[k]!.time) <= now.getTime()) i = k;
  if (i < 0) return [];
  const start = Date.parse(sorted[i]!.time) + (day === 'tomorrow' ? 24 * 3600_000 : 0);
  const byTime = new Map(sorted.map((h) => [Date.parse(h.time), h]));
  return Array.from({ length: 24 }, (_, n) => {
    const t = start + n * 3600_000;
    return byTime.get(t) ?? { time: new Date(t).toISOString(), temperature: null, code: null, isDay: null };
  });
}

export function placeIssues(p: unknown): FieldError[] {
  const x = p as Partial<WeatherPlace> | null;
  if (!x || typeof x !== 'object') return [{ field: 'place', message: 'Ort fehlt.' }];
  const e: FieldError[] = [];
  const text = (v: unknown, max: number) => typeof v === 'string' && v.length <= max && !/[\u0000-\u001f]/.test(v);
  if (!text(x.name, 120) || !x.name!.trim()) e.push({ field: 'place', message: 'Ortsname fehlt.' });
  if (!text(x.region ?? '', 120) || !text(x.country ?? '', 120)) e.push({ field: 'place', message: 'Ungültige Ortsangabe.' });
  if (typeof x.latitude !== 'number' || !Number.isFinite(x.latitude) || Math.abs(x.latitude) > 90) e.push({ field: 'place', message: 'Ungültige Breite.' });
  if (typeof x.longitude !== 'number' || !Number.isFinite(x.longitude) || Math.abs(x.longitude) > 180) e.push({ field: 'place', message: 'Ungültige Länge.' });
  if (typeof x.timezone !== 'string' || !isTimeZone(x.timezone)) e.push({ field: 'place', message: 'Unbekannte Zeitzone.' });
  return e;
}

/* ------------------------------------------------------------------------------- Persönliches Postfach */
export interface MailboxSettings {
  imapHost: string;
  imapPort: number;
  imapTls: 'imaps' | 'starttls';
  username: string;
  folder: string;
  /** optional: Webmail für „Postfach öffnen“ */
  webmailUrl: string;
  passwordConfigured: boolean;
  /** 0 = noch nie gespeichert */
  version: number;
  configured: boolean;
}

export interface MailboxSettingsInput {
  imapHost: string;
  imapPort: number;
  imapTls: 'imaps' | 'starttls';
  username: string;
  folder: string;
  webmailUrl: string;
  /** neues Passwort; leer/fehlend = bisheriges bleibt */
  password?: string;
  /** Postfach trennen: Passwort löschen */
  clearPassword?: boolean;
  expectedVersion: number;
}

export interface UnreadMail {
  uid: number;
  fromName: string;
  fromAddress: string;
  subject: string;
  date: IsoDateTime | null;
}

export interface UnreadMailbox {
  configured: boolean;
  /** Anzahl ungelesener Nachrichten im Ordner */
  unread: number;
  /** neueste ungelesene zuerst (höchstens 10) */
  items: UnreadMail[];
  checkedAt: IsoDateTime | null;
  webmailUrl: string;
  /** Postfach nicht erreichbar (letzte Prüfung) */
  error: string | null;
}

export const MAX_UNREAD_ITEMS = 10;

export function mailboxIssues(s: MailboxSettingsInput): FieldError[] {
  const e: FieldError[] = [];
  if (s.imapHost && !HOST_RE.test(s.imapHost)) e.push({ field: 'imapHost', message: 'Ungültiger Servername.' });
  if (!Number.isInteger(s.imapPort) || s.imapPort < 1 || s.imapPort > 65535) e.push({ field: 'imapPort', message: 'Port 1–65535.' });
  if (s.imapTls !== 'imaps' && s.imapTls !== 'starttls') e.push({ field: 'imapTls', message: 'IMAPS oder STARTTLS wählen.' });
  if (typeof s.username !== 'string' || /[\r\n]/.test(s.username) || s.username.length > 255) e.push({ field: 'username', message: 'Ungültiger Benutzername.' });
  if (typeof s.folder !== 'string' || !s.folder.trim() || s.folder.length > 200 || /["\\\r\n]/.test(s.folder)) e.push({ field: 'folder', message: 'Ungültiger Ordner.' });
  if (s.webmailUrl && !/^https:\/\/[^\s"<>]+$/i.test(s.webmailUrl)) e.push({ field: 'webmailUrl', message: 'Webmail-Adresse muss mit https:// beginnen.' });
  if (s.webmailUrl.length > 500) e.push({ field: 'webmailUrl', message: 'Webmail-Adresse zu lang.' });
  if (s.password !== undefined && (s.password.length > 1000 || /[\r\n]/.test(s.password))) e.push({ field: 'password', message: 'Ungültiges Passwort.' });
  return e;
}

/* ------------------------------------------------------------------------------- Systemstatus */
export type HealthState = 'healthy' | 'warning' | 'critical' | 'unknown';
export const SYSTEM_HEALTH_TEXT: Record<HealthState, string> = { healthy: 'In Ordnung', warning: 'Warnung', critical: 'Störung', unknown: 'Unbekannt' };

export interface SystemCheck {
  key: 'database' | 'storage' | 'memory' | 'load' | 'encryption' | 'mailOut' | 'ticketInbox' | 'receiptDelivery';
  label: string;
  state: HealthState;
  detail: string;
  /** Zielansicht in der App (Hash-Route) */
  href?: string | null;
}

export interface SystemStatus {
  state: HealthState;
  checkedAt: IsoDateTime;
  version: string;
  uptimeSeconds: number;
  checks: SystemCheck[];
}

const RANK: Record<HealthState, number> = { healthy: 0, unknown: 1, warning: 2, critical: 3 };
export const worstHealth = (list: HealthState[]): HealthState => list.reduce<HealthState>((a, b) => (RANK[b] > RANK[a] ? b : a), 'healthy');

