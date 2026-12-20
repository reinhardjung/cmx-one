/**
 * WordPress-Wartung (20.12.2026, Ersatz für WP Remote): Zustand je WordPress-Instanz (Core, Plugins, Themes, PHP-Fehler),
 * bekannte Sicherheitslücken aus WPVulnerability (wpvulnerability.net, ohne Schlüssel), sichere Updates mit Sicherung und
 * automatischem Zurücksetzen, Malware-Prüfung und Domain-Ablauf. Reine Regeln ohne Abhängigkeiten.
 */
import type { Id, IsoDate, IsoDateTime } from './common';

export type WpKind = 'core' | 'plugin' | 'theme';
export const WP_KIND_TEXT: Record<WpKind, string> = { core: 'WordPress', plugin: 'Plugin', theme: 'Theme' };

export interface WpComponent {
  kind: Exclude<WpKind, 'core'>;
  slug: string;
  name: string;
  version: string;
  /** aktiv (Plugin) bzw. aktives Theme */
  active: boolean;
  /** neuere Version auf wordpress.org, sonst null */
  update: string | null;
}

export type WpErrorLevel = 'fatal' | 'error' | 'warning' | 'notice' | 'deprecated';
export interface WpPhpError {
  level: WpErrorLevel;
  message: string;
}

export interface WpHealth {
  home: number;
  login: number;
  ms: number;
  errorPage: boolean;
  php: boolean;
}

export type WpSeverity = 'critical' | 'high' | 'medium' | 'low' | 'unknown';
export const WP_SEVERITY_TEXT: Record<WpSeverity, string> = { critical: 'kritisch', high: 'hoch', medium: 'mittel', low: 'niedrig', unknown: 'unbekannt' };

export interface WpVulnerability {
  kind: WpKind;
  slug: string;
  /** installierte Version */
  version: string;
  title: string;
  cve: string | null;
  cvss: number | null;
  severity: WpSeverity;
  /** behoben ab dieser Version (null = noch keine Korrektur) */
  fixedIn: string | null;
  link: string | null;
  firstSeenAt: IsoDateTime;
}

export interface WpScan {
  checkedAt: IsoDateTime;
  coreModified: string[];
  pluginModified: { plugin: string; file: string; message: string }[];
  uploadsPhp: string[];
  patterns: string[];
  /** null = ClamAV auf dem Server nicht installiert */
  clamav: string[] | null;
}
export const wpScanFindings = (s: WpScan) => s.coreModified.length + s.pluginModified.length + s.uploadsPhp.length + s.patterns.length + (s.clamav?.length ?? 0);

export type WpRunKind = 'update' | 'scan' | 'restore' | 'login';
export type WpRunState = 'running' | 'ok' | 'fail' | 'rolled_back';
export const WP_RUN_STATE_TEXT: Record<WpRunState, string> = { running: 'Läuft', ok: 'Erfolgreich', fail: 'Fehlgeschlagen', rolled_back: 'Automatisch zurückgesetzt' };
export interface WpRunStep {
  step: string;
  state: 'running' | 'ok' | 'fail' | 'warn';
  msg: string;
}
export interface WpRun {
  id: Id;
  kind: WpRunKind;
  state: WpRunState;
  summary: string;
  startedAt: IsoDateTime;
  finishedAt: IsoDateTime | null;
  snapshot: string | null;
  /** Bildvergleich nach dem Update: grösste Abweichung in Prozent, null = nicht verglichen */
  visualDiff: number | null;
  steps: WpRunStep[];
  error: string | null;
}

export interface WpVisualPage {
  path: string;
  /** Abweichung in Prozent der Pixel; null = keine Aufnahme möglich */
  diff: number | null;
}

export interface WpDomainExpiry {
  domain: string;
  expiresAt: IsoDate | null;
  /** rdap, infomaniak, hosttech, manual; null = unbekannt */
  source: string | null;
  checkedAt: IsoDateTime | null;
  error: string | null;
}

/** Zustand einer WordPress-Instanz für den Instanz-Editor */
export interface WpSite {
  instanceId: Id;
  domain: string;
  checkedAt: IsoDateTime | null;
  error: string | null;
  core: string;
  coreUpdate: string | null;
  php: string;
  db: string;
  admins: number;
  debugDisplay: boolean;
  /** Anmeldung über Pocket ID eingerichtet */
  oidc: boolean;
  diskBytes: number | null;
  plugins: WpComponent[];
  themes: WpComponent[];
  errors24h: { fatal: number; total: number; recent: WpPhpError[] };
  health: WpHealth | null;
  vulnerabilities: WpVulnerability[];
  scan: WpScan | null;
  domainExpiry: WpDomainExpiry | null;
  runs: WpRun[];
  /** Monatsbericht an diese Adresse (leer = nur in den Dateien) */
  reportEmail: string;
  visual: WpVisualPage[];
  /** tägliche Sicherungen auf dem Hosting-Server; null = unbekannt */
  backups: { count: number; latest: IsoDateTime | null } | null;
  /** Monatsberichte, neuester zuerst */
  reports: WpReport[];
}

export interface WpReport {
  /** erster Tag des Berichtsmonats */
  month: IsoDate;
  fileId: Id | null;
  sentTo: string | null;
  sentAt: IsoDateTime | null;
  error: string | null;
}

export interface WpUpdateInput {
  core?: boolean;
  plugins?: string[];
  themes?: string[];
}

/** Übersicht über alle WordPress-Instanzen (Kacheln über Server → Instanzen) */
export interface WpOverview {
  sites: number;
  vulnerable: number;
  vulnerabilities: number;
  updates: number;
}

/* ------------------------------------------------------------------------------------------ Regeln */

/** Versionen wie WordPress vergleichen (1.2.10 > 1.2.9; 6.8 = 6.8.0; Zusätze wie -beta zählen als kleiner) */
export function compareVersion(a: string, b: string): number {
  const norm = (v: string) => {
    const [main, pre] = v.trim().toLowerCase().split(/[-+~]/, 2) as [string, string | undefined];
    return { nums: main.split('.').map((x) => Number.parseInt(x, 10) || 0), pre: pre ?? '' };
  };
  const x = norm(a);
  const y = norm(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

export type WpvOperator = 'lt' | 'le' | 'gt' | 'ge' | 'eq';
const OPS: Record<WpvOperator, (c: number) => boolean> = { lt: (c) => c < 0, le: (c) => c <= 0, gt: (c) => c > 0, ge: (c) => c >= 0, eq: (c) => c === 0 };

/** Bereich aus WPVulnerability (operator.min_version/min_operator/max_version/max_operator) */
export interface WpvRange {
  minVersion: string | null;
  minOperator: WpvOperator | null;
  maxVersion: string | null;
  maxOperator: WpvOperator | null;
}
export function wpvAffected(version: string, r: WpvRange): boolean {
  if (!version) return false;
  if (!r.minVersion && !r.maxVersion) return false;
  if (r.minVersion && r.minOperator && !OPS[r.minOperator](compareVersion(version, r.minVersion))) return false;
  if (r.maxVersion && r.maxOperator && !OPS[r.maxOperator](compareVersion(version, r.maxVersion))) return false;
  return true;
}

export function severityOf(cvss: number | null, text?: string | null): WpSeverity {
  const t = (text ?? '').toLowerCase();
  if (cvss === null || !Number.isFinite(cvss)) {
    if (t === 'c' || t === 'critical') return 'critical';
    if (t === 'h' || t === 'high') return 'high';
    if (t === 'm' || t === 'medium') return 'medium';
    if (t === 'l' || t === 'low') return 'low';
    return 'unknown';
  }
  if (cvss >= 9) return 'critical';
  if (cvss >= 7) return 'high';
  if (cvss >= 4) return 'medium';
  return cvss > 0 ? 'low' : 'unknown';
}

export interface WpvAdvisory {
  id: string;
  title: string;
  cve: string | null;
  cvss: number | null;
  severity: WpSeverity;
  range: WpvRange;
  /** noch nicht behoben */
  unfixed: boolean;
  link: string | null;
}

const OP = (v: unknown): WpvOperator | null => (v === 'lt' || v === 'le' || v === 'gt' || v === 'ge' || v === 'eq' ? v : null);
const clean = (v: unknown, max = 300) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

/** Antwort von wpvulnerability.net (/plugin/<slug>/, /theme/<slug>/, /core/<version>/) lesen; unbekanntes Format = [] */
export function parseWpvResponse(json: unknown): WpvAdvisory[] {
  if (!json || typeof json !== 'object') return [];
  const data = (json as { data?: unknown }).data;
  const list = data && typeof data === 'object' ? (data as { vulnerability?: unknown }).vulnerability : null;
  if (!Array.isArray(list)) return [];
  const out: WpvAdvisory[] = [];
  for (const v of list.slice(0, 2000)) {
    if (!v || typeof v !== 'object') continue;
    const o = v as Record<string, unknown>;
    const op = (o.operator ?? {}) as Record<string, unknown>;
    const sources = Array.isArray(o.source) ? (o.source as Record<string, unknown>[]) : [];
    const impact = (o.impact ?? {}) as Record<string, unknown>;
    const cvssObj = (impact.cvss ?? impact.cvss3 ?? {}) as Record<string, unknown>;
    const score = Number(cvssObj.score);
    const cvss = Number.isFinite(score) && score >= 0 && score <= 10 ? score : null;
    const cve = sources.map((s) => clean(s?.id, 40)).find((id) => /^CVE-\d{4}-\d{3,}$/.test(id)) ?? null;
    const link = sources.map((s) => clean(s?.link, 300)).find((l) => /^https:\/\//.test(l)) ?? null;
    const range: WpvRange = { minVersion: op.min_version ? clean(op.min_version, 40) : null, minOperator: OP(op.min_operator), maxVersion: op.max_version ? clean(op.max_version, 40) : null, maxOperator: OP(op.max_operator) };
    out.push({
      id: clean(o.uuid ?? cve ?? o.name, 80) || `${range.maxOperator}-${range.maxVersion}`,
      title: clean(o.name, 300) || cve || 'Sicherheitslücke',
      cve,
      cvss,
      severity: severityOf(cvss, cvssObj.severity as string | undefined),
      range,
      unfixed: op.unfixed === '1' || op.unfixed === 1 || op.unfixed === true,
      link,
    });
  }
  return out;
}

/** behoben ab: obere Grenze „lt“ bzw. die Version danach bei „le“ ist unbekannt → nur „lt“ nennt eine Korrektur */
export const fixedInOf = (a: WpvAdvisory): string | null => (!a.unfixed && a.range.maxOperator === 'lt' && a.range.maxVersion ? a.range.maxVersion : null);

/** Treffer für eine installierte Version */
export function matchAdvisories(version: string, list: WpvAdvisory[]): WpvAdvisory[] {
  return list.filter((a) => wpvAffected(version, a.range));
}

export const SEVERITY_RANK: Record<WpSeverity, number> = { critical: 4, high: 3, medium: 2, low: 1, unknown: 0 };

/** Updates gesamt (Core + Plugins + Themes) */
export const wpUpdateCount = (s: Pick<WpSite, 'coreUpdate' | 'plugins' | 'themes'>) => (s.coreUpdate ? 1 : 0) + s.plugins.filter((p) => p.update).length + s.themes.filter((t) => t.update).length;

/** Tage bis Ablauf (negativ = abgelaufen), null = unbekannt */
export const daysUntil = (date: IsoDate | null, today: IsoDate): number | null => (date ? Math.floor((Date.parse(date) - Date.parse(today)) / 86_400_000) : null);

/** Ist die Instanz eine WordPress-Installation? (Typ „WordPress“) */
export const isWordPress = (application: string) => /^\s*wordpress\b/i.test(application);

export const WP_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/;
export const EMAIL_SIMPLE_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

/** Bildvergleich: ab dieser Abweichung (Prozent der Pixel) gilt eine Seite als verändert */
export const VISUAL_DIFF_THRESHOLD = 2;
/** wichtigste Seiten für den Bildvergleich (Startseite und bis zu 4 Seiten aus dem Menü) */
export const VISUAL_MAX_PAGES = 5;
