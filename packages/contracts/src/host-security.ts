/**
 * 7.4 Host-Sicherheit wie Altversion (CMX Server: HostSecurity, WordPressSecurity, Host-Reparatur). Status je Server
 * nur lesend über den CMX-Zugang; WAF/GeoBlocking je WordPress-Domain im festen CMX-Layout `/etc/caddy/cmx/<domain>.caddy`
 * (Caddy mit Coraza/OWASP CRS und MaxMind-Geolocation), angewendet nur nach Freigabe; Schwachstellen aus Wordfence
 * Intelligence; Host-Reparatur (gestoppten Container starten) nach Freigabe im 5-Minuten-Fenster.
 */
import type { Id, IsoDateTime } from './common';

export type ComponentState = 'unknown' | 'not_installed' | 'installed' | 'active' | 'inactive' | 'error' | 'no_permission';
export const COMPONENT_STATE_TEXT: Record<string, string> = {
  unknown: 'Unbekannt',
  not_installed: 'Nicht installiert',
  installed: 'Installiert',
  active: 'Aktiv',
  inactive: 'Inaktiv',
  error: 'Fehler',
  no_permission: 'Keine Berechtigung (sudo)',
  connected: 'Verbunden',
  disconnected: 'Getrennt',
  pending: 'Anmeldung ausstehend',
  enabled: 'Aktiviert',
  disabled: 'Deaktiviert',
  yes: 'Ja',
  no: 'Nein',
  writable: 'Eingerichtet',
  readonly: 'Nur lesbar',
  missing: 'Fehlt',
  off: 'Aus',
  detection: 'Erkennungsmodus',
  blocking: 'Blockieren',
};

export interface HostSecurityDomain {
  domain: string;
  wafMode: 'off' | 'detection' | 'blocking' | 'unknown';
  /** „off“, „allow:CH,DE“ oder „block:CN,RU“ */
  geo: string;
  /** Snippet in der Caddy-Konfiguration eingebunden */
  imported: boolean;
}

export interface CorazaEvent {
  at: IsoDateTime;
  domain: string | null;
  ruleId: number;
  message: string;
  uri: string;
}

export interface CrowdsecDecision {
  value: string;
  scope: string;
  origin: string;
  scenario: string;
  duration: string;
}

export interface HostSecurity {
  checkedAt: IsoDateTime | null;
  caddy: string;
  coraza: string;
  geoip: string;
  /** CMX-Layout /etc/caddy/cmx (writable/readonly/missing) */
  cmxLayout: string;
  crowdsec: string;
  crowdsecBouncers: number | null;
  wazuh: string;
  wazuhConnection: string;
  wazuhFim: string;
  firewall: string;
  sshPasswordAuth: string;
  sshRootLogin: string;
  securityUpdates: number | null;
  rebootRequired: boolean | null;
  sudo: boolean | null;
  geoDbAt: IsoDateTime | null;
  domains: HostSecurityDomain[];
  events: CorazaEvent[];
  decisions: CrowdsecDecision[];
  error: string | null;
  /** wie Altversion: ein aktiver Dienst allein belegt keine Blockierung */
  effectiveness: 'unverified';
}

export interface HostIssue {
  tone: 'danger' | 'warning';
  text: string;
}

/** Handlungsbedarf aus dem gelesenen Stand (keine Wirksamkeitsaussage) */
export function hostIssues(h: HostSecurity): HostIssue[] {
  const out: HostIssue[] = [];
  if (h.sshPasswordAuth === 'yes') out.push({ tone: 'warning', text: 'SSH-Anmeldung mit Passwort erlaubt' });
  if (h.sshRootLogin === 'yes') out.push({ tone: 'warning', text: 'SSH-Anmeldung als root erlaubt' });
  if (h.securityUpdates) out.push({ tone: h.securityUpdates >= 10 ? 'danger' : 'warning', text: `${h.securityUpdates} Sicherheitsupdates ausstehend` });
  if (h.rebootRequired) out.push({ tone: 'warning', text: 'Neustart nach Updates erforderlich' });
  if (h.crowdsec !== 'active' && h.crowdsec !== 'unknown') out.push({ tone: 'warning', text: 'CrowdSec läuft nicht' });
  if (h.wazuh === 'active' && h.wazuhConnection !== 'connected') out.push({ tone: 'warning', text: 'Wazuh-Agent nicht mit dem Manager verbunden' });
  if (h.firewall === 'inactive') out.push({ tone: 'warning', text: 'Keine aktive Firewall erkannt' });
  if (h.domains.some((d) => !d.imported)) out.push({ tone: 'warning', text: 'WAF-Konfiguration einer Domain ist in Caddy nicht eingebunden' });
  return out;
}

/* ---------------------------------------------------------------------------------- WAF und GeoBlocking */
export type WafMode = 'off' | 'detection' | 'blocking';
export type GeoMode = 'off' | 'allow' | 'block';
export const WAF_MODE_TEXT: Record<WafMode, string> = { off: 'Aus', detection: 'Erkennungsmodus (nur protokollieren)', blocking: 'Blockieren' };
export const GEO_MODE_TEXT: Record<GeoMode, string> = { off: 'Aus', allow: 'Nur diese Länder erlauben', block: 'Diese Länder sperren' };

export interface WafExclusion {
  ruleId: number;
  /** genauer Pfad dieser Domain, ohne Platzhalter */
  exactPath: string;
  reason: string;
}

export interface WpSecurityPolicy {
  wafMode: WafMode;
  anomalyThreshold: number;
  geoMode: GeoMode;
  /** ISO-3166-Ländercodes, z. B. ["CH","DE","AT"] */
  geoCountries: string[];
  exclusions: WafExclusion[];
}

export interface WpSecurityState {
  policy: WpSecurityPolicy;
  version: number;
  appliedVersion: number | null;
  appliedAt: IsoDateTime | null;
  domain: string;
  /** auf dem Server gelesener Stand dieser Domain (aus dem Sicherheitsstatus) */
  observed: HostSecurityDomain | null;
  findings: VulnFinding[];
  source: VulnSourceStatus;
}

export const DEFAULT_WP_POLICY: WpSecurityPolicy = { wafMode: 'detection', anomalyThreshold: 5, geoMode: 'off', geoCountries: [], exclusions: [] };
export const COUNTRY_RE = /^[A-Z]{2}$/;
export const EXACT_PATH_RE = /^\/[A-Za-z0-9._~/%-]{0,255}$/;

export function wpPolicyIssues(p: WpSecurityPolicy): { field: string; message: string }[] {
  const e: { field: string; message: string }[] = [];
  if (!['off', 'detection', 'blocking'].includes(p.wafMode)) e.push({ field: 'wafMode', message: 'WAF-Modus wählen.' });
  if (!Number.isInteger(p.anomalyThreshold) || p.anomalyThreshold < 5 || p.anomalyThreshold > 100) e.push({ field: 'anomalyThreshold', message: 'Anomalielimit 5–100.' });
  if (!['off', 'allow', 'block'].includes(p.geoMode)) e.push({ field: 'geoMode', message: 'GeoBlocking-Modus wählen.' });
  if (p.geoCountries.length > 100 || p.geoCountries.some((c) => !COUNTRY_RE.test(c)) || new Set(p.geoCountries).size !== p.geoCountries.length) e.push({ field: 'geoCountries', message: 'Eindeutige Ländercodes mit zwei Grossbuchstaben (z. B. CH, DE).' });
  if (p.geoMode !== 'off' && !p.geoCountries.length) e.push({ field: 'geoCountries', message: 'Mindestens ein Land angeben.' });
  if (p.geoMode === 'allow' && !p.geoCountries.includes('CH')) e.push({ field: 'geoCountries', message: 'Bei „Nur erlauben“ muss die Schweiz (CH) enthalten sein, sonst sperrt sich die Administration aus.' });
  if (p.exclusions.length > 50) e.push({ field: 'exclusions', message: 'Höchstens 50 Ausnahmen.' });
  p.exclusions.forEach((x, i) => {
    if (!Number.isInteger(x.ruleId) || x.ruleId < 900000 || x.ruleId > 999999) e.push({ field: `exclusions.${i}.ruleId`, message: 'CRS-Regel 900000–999999.' });
    if (!EXACT_PATH_RE.test(x.exactPath) || /[*?]/.test(x.exactPath)) e.push({ field: `exclusions.${i}.exactPath`, message: 'Genauer Pfad ohne Platzhalter, z. B. /wp-admin/post.php.' });
    if (!x.reason.trim() || x.reason.length > 500 || /[\u0000-\u001f\u007f]/.test(x.reason)) e.push({ field: `exclusions.${i}.reason`, message: 'Begründung (1–500 Zeichen) angeben.' });
  });
  return e;
}

/** Ländercodes aus Freitext („ch, de at“) */
export const parseCountries = (s: string) => [...new Set(s.toUpperCase().split(/[\s,;]+/).filter(Boolean))];

/* ---------------------------------------------------------------------------------- Schwachstellen */
export interface VulnSourceStatus {
  provider: 'wordfence';
  state: 'not_configured' | 'configured' | 'fetching' | 'available' | 'unavailable';
  checkedAt: IsoDateTime | null;
  error: string | null;
  advisories: number;
}
export interface VulnSourceSettings extends VulnSourceStatus {
  keyConfigured: boolean;
  version: number;
}

export interface VulnFinding {
  advisoryId: string;
  kind: 'core' | 'plugin' | 'theme';
  slug: string;
  detectedVersion: string;
  title: string;
  cve: string | null;
  cvss: number | null;
  fixVersions: string[];
  referenceUrl: string;
}

/** Versionsvergleich numerisch je Abschnitt */
export function compareVersion(a: string, b: string): number {
  const pa = a.split(/[.+_-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(/[.+_-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

/** Liegt die Version im betroffenen Bereich (Wordfence affected_versions)? „*“ = offen */
export function versionAffected(v: string, r: { from: string; fromIncl: boolean; to: string; toIncl: boolean }): boolean {
  if (!v) return false;
  if (r.from !== '*') {
    const c = compareVersion(v, r.from);
    if (c < 0 || (c === 0 && !r.fromIncl)) return false;
  }
  if (r.to !== '*') {
    const c = compareVersion(v, r.to);
    if (c > 0 || (c === 0 && !r.toIncl)) return false;
  }
  return true;
}

export const WORDFENCE_NOTICE = 'Schwachstellendaten: Wordfence Intelligence, © Defiant Inc. Nutzung gemäss Wordfence Intelligence Terms and Conditions.';

/* ---------------------------------------------------------------------------------- Serveraufträge */
export type ServerJobAction = 'security_status' | 'containers' | 'container_start' | 'waf_apply';
export type ServerJobState = 'queued' | 'running' | 'succeeded' | 'failed' | 'unknown_result' | 'cancelled' | 'expired';
export const SERVER_JOB_TEXT: Record<ServerJobAction, string> = {
  security_status: 'Sicherheitsstatus abrufen',
  containers: 'Gestoppte Container lesen',
  container_start: 'Container starten (Host-Reparatur)',
  waf_apply: 'WAF/GeoBlocking anwenden',
};
export const SERVER_JOB_STATE_TEXT: Record<ServerJobState, string> = {
  queued: 'Eingeplant',
  running: 'Wird ausgeführt',
  succeeded: 'Erfolgreich',
  failed: 'Fehlgeschlagen',
  unknown_result: 'Ergebnis unklar',
  cancelled: 'Abgebrochen',
  expired: 'Fenster abgelaufen',
};

export interface ServerJob {
  id: Id;
  serverId: Id;
  action: ServerJobAction;
  label: string;
  state: ServerJobState;
  exitCode: number | null;
  output: string;
  error: string | null;
  actorName: string;
  createdAt: IsoDateTime;
  finishedAt: IsoDateTime | null;
  windowEnd: IsoDateTime | null;
}

export interface HostContainer {
  containerId: string;
  imageId: string;
  name: string;
  project: string;
  service: string;
  state: string;
  observedAt: IsoDateTime;
}

export interface HostIntent {
  intentHash: string;
  effects: string;
  steps: string[];
  /** Ausführung nur in diesem Fenster (Host-Reparatur: 5 Minuten) */
  window: { start: IsoDateTime; end: IsoDateTime } | null;
}
