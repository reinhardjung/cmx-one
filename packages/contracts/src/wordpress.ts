/**
 * Shop → Home: Übersicht aller WordPress-Instanzen mit den wichtigsten Kennzahlen (Altversion 7.3 „WordPress“).
 * Die Messwerte stammen aus der WordPress-Anbindung (WP-CLI auf dem Server); bis dahin liefert der Server nur
 * die Instanzen ohne Messwerte. Reine Regeln ohne Abhängigkeiten.
 */
import type { Id, IsoDate, IsoDateTime } from './common';
import type { HealthStatus } from './domain';

export interface WpComponent {
  slug: string;
  name: string;
  version: string;
  active: boolean;
  /** Verfügbare neuere Version, sonst null */
  updateVersion: string | null;
}

export interface WpPhpError {
  at: IsoDateTime;
  level: 'fatal' | 'error' | 'warning' | 'notice' | 'deprecated';
  message: string;
  /** Datei:Zeile relativ zur Installation (ohne Serverpfad) */
  source: string;
}

export interface WpSiteStatus {
  checkedAt: IsoDateTime;
  wpVersion: string;
  /** Verfügbares Core-Update, sonst null */
  wpUpdate: string | null;
  phpVersion: string;
  dbVersion: string;
  plugins: WpComponent[];
  themes: WpComponent[];
  /** PHP-Fehler der letzten 24 Stunden (Anzahl je Stufe aus debug.log bzw. PHP-Fehlerprotokoll) */
  phpErrors24h: number;
  phpFatal24h: number;
  recentErrors: WpPhpError[];
  /** Ablauf des TLS-Zertifikats */
  sslValidUntil: IsoDate | null;
  httpStatus: number | null;
  responseMs: number | null;
  lastBackupAt: IsoDateTime | null;
  /** WP_DEBUG_DISPLAY aktiv – Fehler sind öffentlich sichtbar */
  debugDisplay: boolean;
  autoUpdates: boolean;
  adminUsers: number;
  /** Speicherbelegung der Installation (Dateien + Datenbank) in Byte */
  diskBytes: number | null;
}

export interface WpSite {
  instanceId: Id;
  name: string;
  domain: string;
  status: HealthStatus;
  serverId: Id | null;
  serverName: string;
  contactId: Id | null;
  /** null = noch keine Messwerte (WordPress-Anbindung noch nicht eingerichtet bzw. noch nie abgefragt) */
  site: WpSiteStatus | null;
  /** Letzter Abfragefehler (Messwerte bleiben vom letzten Erfolg erhalten) */
  error: string | null;
}

/* ------------------------------------------------------------------------------------------ Regeln */

/** Offizielles Ende der Sicherheitsunterstützung je PHP-Version (php.net/supported-versions). */
export const PHP_SECURITY_END: Record<string, IsoDate> = {
  '7.4': '2022-11-28',
  '8.0': '2023-11-26',
  '8.1': '2025-12-31',
  '8.2': '2026-12-31',
  '8.3': '2027-12-31',
  '8.4': '2028-12-31',
  '8.5': '2029-12-31',
};
export type PhpSupport = 'supported' | 'ending' | 'eol' | 'unknown';
export const PHP_SUPPORT_TEXT: Record<PhpSupport, string> = { supported: 'unterstützt', ending: 'Unterstützung endet bald', eol: 'keine Sicherheitsupdates mehr', unknown: 'unbekannt' };

/** „ending“ = weniger als 90 Tage bis zum Ende der Sicherheitsupdates. */
export function phpSupport(version: string, today: IsoDate): PhpSupport {
  const m = version.match(/^(\d+)\.(\d+)/);
  if (!m) return 'unknown';
  const minor = `${m[1]}.${m[2]}`;
  const end = PHP_SECURITY_END[minor];
  if (!end) return Number(m[1]) < 7 || (Number(m[1]) === 7 && Number(m[2]) < 4) ? 'eol' : 'unknown';
  if (end < today) return 'eol';
  const days = (Date.parse(end) - Date.parse(today)) / 86_400_000;
  return days <= 90 ? 'ending' : 'supported';
}

export const wpUpdateCount = (s: WpSiteStatus) => (s.wpUpdate ? 1 : 0) + s.plugins.filter((p) => p.updateVersion).length + s.themes.filter((t) => t.updateVersion).length;

/** Tage bis Ablauf des Zertifikats (negativ = abgelaufen), null = unbekannt */
export const sslDaysLeft = (s: WpSiteStatus, today: IsoDate) => (s.sslValidUntil ? Math.floor((Date.parse(s.sslValidUntil) - Date.parse(today)) / 86_400_000) : null);

export type WpIssueTone = 'danger' | 'warning';
export interface WpIssue {
  tone: WpIssueTone;
  text: string;
}

/** Handlungsbedarf einer Website, wichtigster zuerst. */
export function wpIssues(s: WpSiteStatus, today: IsoDate): WpIssue[] {
  const out: WpIssue[] = [];
  const php = phpSupport(s.phpVersion, today);
  if (s.httpStatus !== null && (s.httpStatus >= 500 || s.httpStatus === 0)) out.push({ tone: 'danger', text: `Website antwortet mit Fehler ${s.httpStatus || 'keine Verbindung'}` });
  const ssl = sslDaysLeft(s, today);
  if (ssl !== null && ssl < 0) out.push({ tone: 'danger', text: 'TLS-Zertifikat abgelaufen' });
  else if (ssl !== null && ssl <= 14) out.push({ tone: 'warning', text: `TLS-Zertifikat läuft in ${ssl} Tagen ab` });
  if (s.phpFatal24h > 0) out.push({ tone: 'danger', text: `${s.phpFatal24h} schwere PHP-Fehler in 24 h` });
  if (php === 'eol') out.push({ tone: 'danger', text: `PHP ${s.phpVersion} erhält keine Sicherheitsupdates mehr` });
  else if (php === 'ending') out.push({ tone: 'warning', text: `Sicherheitsupdates für PHP ${s.phpVersion} enden bald` });
  if (s.debugDisplay) out.push({ tone: 'warning', text: 'PHP-Fehler werden öffentlich angezeigt (WP_DEBUG_DISPLAY)' });
  if (s.wpUpdate) out.push({ tone: 'warning', text: `WordPress ${s.wpUpdate} verfügbar` });
  const pu = s.plugins.filter((p) => p.updateVersion).length + s.themes.filter((t) => t.updateVersion).length;
  if (pu) out.push({ tone: 'warning', text: `${pu} Plugin-/Theme-Updates verfügbar` });
  if (s.phpErrors24h - s.phpFatal24h > 0) out.push({ tone: 'warning', text: `${s.phpErrors24h - s.phpFatal24h} PHP-Warnungen in 24 h` });
  const inactive = s.plugins.filter((p) => !p.active).length;
  if (inactive >= 3) out.push({ tone: 'warning', text: `${inactive} inaktive Plugins (entfernen verringert die Angriffsfläche)` });
  if (!s.lastBackupAt || Date.parse(today) - Date.parse(s.lastBackupAt) > 2 * 86_400_000) out.push({ tone: 'warning', text: s.lastBackupAt ? 'Letzte Sicherung älter als 2 Tage' : 'Keine Sicherung bekannt' });
  return out;
}

/** Gesamtzustand für Ampel und Sortierung */
export function wpState(site: WpSite, today: IsoDate): 'ok' | 'warning' | 'danger' | 'unknown' {
  if (!site.site) return 'unknown';
  const issues = wpIssues(site.site, today);
  return issues.some((i) => i.tone === 'danger') ? 'danger' : issues.length ? 'warning' : 'ok';
}

/** Ist die Instanz eine WordPress-Installation? (Anwendung „WordPress“, auch mit Zusatz) */
export const isWordPress = (application: string) => /^\s*wordpress\b/i.test(application);
