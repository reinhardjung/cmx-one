/**
 * 7.4 Host-Sicherheit wie Altversion (CMX Server: HostSecurity, Host-Reparatur). Status je Server nur lesend über den
 * CMX-Zugang; WAF/GeoBlocking je Instanz-Domain im festen CMX-Layout `/etc/caddy/cmx/<domain>.caddy` (Caddy mit
 * Coraza/OWASP CRS und MaxMind-Geolocation), angewendet nur nach Freigabe; Host-Reparatur (gestoppten Container starten)
 * nach Freigabe im 5-Minuten-Fenster.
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
  /** eigener CMX-Server dieser Installation (dort gehören Caddy, Coraza, GeoIP, CrowdSec zur Installation) */
  own?: boolean;
}

/**
 * Reparaturen auf dem eigenen CMX-Server (17.12.2026): ausgeführt vom Reparatur-Dienst des Servers (systemd
 * cmx-hostsec.path → deploy/host-security/cmx-hostsec.sh, als root) – derselbe Weg wie System → Updates. CMX legt nur
 * den Auftrag ab; nur diese festen Aktionen sind möglich. Ergebnis und Ausgabe kommen als Notiz an den Server.
 */
export type HostActionKind = 'crowdsec_install' | 'crowdsec_start' | 'firewall_enable' | 'wazuh_start' | 'prepare' | 'reboot' | 'updates_reboot' | 'doctor';
export const HOST_ACTIONS: Record<HostActionKind, { label: string; confirm: string }> = {
  crowdsec_install: { label: 'CrowdSec installieren', confirm: 'Installiert CrowdSec mit Firewall-Sperre (SSH und Web) und startet es. Dauert etwa 2 Minuten.' },
  crowdsec_start: { label: 'CrowdSec starten', confirm: 'Startet CrowdSec und die Firewall-Sperre neu und richtet den Autostart ein.' },
  firewall_enable: { label: 'Firewall einschalten', confirm: 'Schaltet die Firewall mit den Regeln der Installation ein. Offen bleiben SSH, Web und die Ports der eingeschalteten Dienste.' },
  wazuh_start: { label: 'Wazuh-Agent starten', confirm: 'Startet den Wazuh-Agent neu und richtet den Autostart ein.' },
  prepare: { label: 'Fehlendes einrichten', confirm: 'Richtet Leserechte für den Sicherheitsstatus, das CMX-Layout und die GeoIP-Datenbank ein.' },
  reboot: { label: 'Server neu starten', confirm: 'Startet den Server in einer Minute neu. CMX One ist dann einige Minuten nicht erreichbar.' },
  updates_reboot: { label: 'Updates installieren und neu starten', confirm: 'Installiert alle offenen Updates und startet den Server danach neu. CMX One ist dann einige Minuten nicht erreichbar. Klappt die Installation nicht, wird nicht neu gestartet.' },
  doctor: { label: 'Doctor ausführen', confirm: 'Prüft die Installation (DNS, HTTPS, Container, Dienste) und ändert nichts. Die Ausgabe kommt als Notiz an den Server.' },
};
/** Andere Server (22.12.2026, Regel 162): Neustart und Updates über den CMX-Zugang – CMX One läuft dabei weiter */
export const HOSTING_REBOOT_CONFIRM = 'Startet den Server in einer Minute neu. Die Websites auf diesem Server sind dann einige Minuten nicht erreichbar.';
export const REMOTE_UPDATES_CONFIRM = 'Installiert alle offenen Updates und startet den Server danach neu. Die Websites auf diesem Server sind dann einige Minuten nicht erreichbar. Klappt die Installation nicht, wird nicht neu gestartet.';
export const REMOTE_FIREWALL_CONFIRM = 'Schaltet die Firewall auf diesem Server ein. Der SSH-Zugang und alles, was heute von aussen erreichbar ist, bleibt offen, alles andere ist danach zu. Kommt CMX One danach nicht mehr auf den Server, schaltet er die Firewall nach 3 Minuten selbst wieder aus.';
/** Rückfrage vor einer Aktion; `own` = eigener CMX-Server */
export const hostActionConfirm = (action: HostActionKind, own: boolean): string =>
  `${!own && action === 'reboot' ? HOSTING_REBOOT_CONFIRM : !own && action === 'updates_reboot' ? REMOTE_UPDATES_CONFIRM : !own && action === 'firewall_enable' ? REMOTE_FIREWALL_CONFIRM : HOST_ACTIONS[action].confirm} Das Ergebnis kommt als Notiz an den Server.`;
export const isHostAction = (s: unknown): s is HostActionKind => typeof s === 'string' && s in HOST_ACTIONS;
export type HostActionState = 'queued' | 'running' | 'succeeded' | 'failed' | 'unknown_result';
export const HOST_ACTION_STATE_TEXT: Record<HostActionState, string> = { queued: 'Wartet', running: 'Läuft', succeeded: 'Erledigt', failed: 'Fehlgeschlagen', unknown_result: 'Ergebnis unklar' };
export interface HostActionRun {
  id: Id;
  action: HostActionKind;
  label: string;
  state: HostActionState;
  requestedAt: IsoDateTime;
  finishedAt: IsoDateTime | null;
  actorName: string;
  output: string;
}
export interface HostActions {
  /** eigener CMX-Server mit eingerichtetem Reparatur-Dienst oder anderer Server mit CMX-Zugang (dort nur `kinds`) */
  available: boolean;
  /** mögliche Aktionen; ohne Angabe alle (eigener CMX-Server) */
  kinds?: HostActionKind[];
  /** Grund, wenn nicht verfügbar (leer beim fremden Server) */
  reason: string | null;
  runs: HostActionRun[];
}

export interface HostIssue {
  /** stabile Kennung (auch für den Alarm je Server) */
  key: string;
  tone: 'danger' | 'warning';
  text: string;
  /** passende Reparatur (ausführbar auf dem eigenen CMX-Server, der Neustart auch auf Hosting-Servern) */
  fix?: HostActionKind;
}

/**
 * Handlungsbedarf aus dem gelesenen Stand (keine Wirksamkeitsaussage). `own` = eigener CMX-Server: dort gehören Caddy,
 * Coraza, GeoIP, CrowdSec und Firewall zur Installation, ihr Fehlen ist ein Problem.
 */
export function hostIssues(h: HostSecurity, own = false): HostIssue[] {
  const out: HostIssue[] = [];
  if (h.sshPasswordAuth === 'yes') out.push({ key: 'ssh_password', tone: 'warning', text: 'SSH-Anmeldung mit Passwort erlaubt' });
  if (h.sshRootLogin === 'yes') out.push({ key: 'ssh_root', tone: 'warning', text: 'SSH-Anmeldung als root erlaubt' });
  if (h.securityUpdates) out.push({ key: 'updates', tone: h.securityUpdates >= 10 ? 'danger' : 'warning', text: `${h.securityUpdates} Sicherheitsupdates ausstehend` });
  if (h.rebootRequired) out.push({ key: 'reboot', tone: 'warning', text: 'Neustart nach Updates erforderlich', fix: 'reboot' });
  if (h.crowdsec === 'not_installed') out.push({ key: 'crowdsec', tone: 'warning', text: 'CrowdSec ist nicht installiert', fix: 'crowdsec_install' });
  else if (h.crowdsec !== 'active' && h.crowdsec !== 'unknown') out.push({ key: 'crowdsec', tone: 'warning', text: 'CrowdSec läuft nicht', fix: 'crowdsec_start' });
  if (h.wazuh === 'installed' || h.wazuh === 'inactive') out.push({ key: 'wazuh', tone: 'warning', text: 'Wazuh-Agent läuft nicht', fix: 'wazuh_start' });
  if (h.wazuh === 'active' && h.wazuhConnection !== 'connected') out.push({ key: 'wazuh_connection', tone: 'warning', text: 'Wazuh-Agent nicht mit dem Manager verbunden', fix: 'wazuh_start' });
  if (h.firewall === 'inactive') out.push({ key: 'firewall', tone: 'danger', text: 'Keine aktive Firewall erkannt', fix: 'firewall_enable' });
  if (own) {
    if (h.caddy !== 'active' && h.caddy !== 'unknown') out.push({ key: 'caddy', tone: 'danger', text: 'Caddy (Webserver von CMX One) läuft nicht' });
    if (h.coraza === 'not_installed') out.push({ key: 'coraza', tone: 'warning', text: 'Web-Firewall (Coraza) fehlt – kommt mit dem nächsten Update von CMX One' });
    if (h.geoip === 'missing') out.push({ key: 'geoip', tone: 'warning', text: 'GeoIP-Datenbank fehlt', fix: 'prepare' });
    if (h.sudo === false || h.firewall === 'no_permission' || h.crowdsec === 'no_permission') out.push({ key: 'permissions', tone: 'warning', text: 'Leserechte für den Sicherheitsstatus fehlen', fix: 'prepare' });
  }
  if (h.domains.some((d) => !d.imported)) out.push({ key: 'waf_import', tone: 'warning', text: 'WAF-Konfiguration einer Domain ist in Caddy nicht eingebunden' });
  return out;
}

/**
 * Alarm aus dem stündlichen Sicherheitsstatus (Alarmregel S1): diese Punkte werden zum System-Ticket. Eigener Server:
 * sobald sie auftreten; andere Server: wenn sie neu auftreten (vorher in Ordnung). „Neustart nötig“ nur als Ticket.
 */
export const HOST_ALARM_KEYS: Record<string, { severity: 'warning' | 'critical'; email: boolean }> = {
  crowdsec: { severity: 'warning', email: true },
  firewall: { severity: 'critical', email: true },
  wazuh: { severity: 'warning', email: true },
  wazuh_connection: { severity: 'warning', email: true },
  ssh_password: { severity: 'warning', email: true },
  ssh_root: { severity: 'warning', email: true },
  caddy: { severity: 'critical', email: true },
  coraza: { severity: 'warning', email: true },
  geoip: { severity: 'warning', email: true },
  permissions: { severity: 'warning', email: true },
  reboot: { severity: 'warning', email: false },
};

/* ---------------------------------------------------------------------------------- Offene Ports (Regel 184) */
export interface ServerPort {
  /** z. B. 8080/tcp oder 9000-9005/udp */
  port: string;
  label: string;
  program: string;
  /** open = noch nicht entschieden, close = schliessen */
  state: 'open' | 'allowed' | 'close';
  /** vom Server bestätigt geschlossen */
  applied: boolean;
  failed: boolean;
  /** ohne Antwort schliesst CMX One dann selbst; leer = bleibt offen */
  closeAt: IsoDateTime | null;
  decidedAt: IsoDateTime | null;
  decidedBy: string | null;
}
export interface ServerPorts {
  serverId: Id;
  ports: ServerPort[];
}

/* ---------------------------------------------------------------------------------- WAF und GeoBlocking */
export type WafMode = 'auto' | 'detection' | 'blocking' | 'off';
export type GeoMode = 'off' | 'allow' | 'block';
export const WAF_MODE_TEXT: Record<WafMode, string> = { auto: 'Automatisch (empfohlen)', detection: 'Erkennungsmodus (nur protokollieren)', blocking: 'Blockieren', off: 'Aus' };
/** „Automatisch“ (Regel 184): ab so vielen Punkten weist die Web-Firewall je Stufe ab (Stufe 0 beobachtet nur) */
export const WAF_STAGE_LIMITS = [null, 15, 10, 5] as const;
export const WAF_STAGE_TEXT = ['beobachtet nur', 'blockiert eindeutige Angriffe', 'blockiert auch wahrscheinliche Angriffe', 'blockiert alle verdächtigen Anfragen'] as const;
/** was auf dem Server gilt */
export function wafEffective(p: Pick<SiteSecurityPolicy, 'wafMode' | 'anomalyThreshold'>, stage: number): { mode: 'off' | 'detection' | 'blocking'; threshold: number } {
  if (p.wafMode !== 'auto') return { mode: p.wafMode, threshold: p.anomalyThreshold };
  const limit = WAF_STAGE_LIMITS[stage] ?? null;
  // beobachten: ab 5 Punkten aufschreiben, sonst fehlt die Grundlage für die nächste Stufe
  return limit === null ? { mode: 'detection', threshold: 5 } : { mode: 'blocking', threshold: Math.max(limit, p.anomalyThreshold) };
}
export const GEO_MODE_TEXT: Record<GeoMode, string> = { off: 'Aus', allow: 'Nur diese Länder erlauben', block: 'Diese Länder sperren' };

export interface WafExclusion {
  ruleId: number;
  /** genauer Pfad dieser Domain, ohne Platzhalter */
  exactPath: string;
  reason: string;
}

export interface SiteSecurityPolicy {
  wafMode: WafMode;
  anomalyThreshold: number;
  geoMode: GeoMode;
  /** ISO-3166-Ländercodes, z. B. ["CH","DE","AT"] */
  geoCountries: string[];
  exclusions: WafExclusion[];
}

export interface SiteSecurityState {
  policy: SiteSecurityPolicy;
  /** Stufe im Modus „Automatisch“ (0 bis 3) */
  wafStage: number;
  version: number;
  appliedVersion: number | null;
  appliedAt: IsoDateTime | null;
  domain: string;
  /** auf dem Server gelesener Stand dieser Domain (aus dem Sicherheitsstatus) */
  observed: HostSecurityDomain | null;
}

export const DEFAULT_SITE_POLICY: SiteSecurityPolicy = { wafMode: 'auto', anomalyThreshold: 5, geoMode: 'off', geoCountries: [], exclusions: [] };
export const COUNTRY_RE = /^[A-Z]{2}$/;
export const EXACT_PATH_RE = /^\/[A-Za-z0-9._~/%-]{0,255}$/;

export function sitePolicyIssues(p: SiteSecurityPolicy): { field: string; message: string }[] {
  const e: { field: string; message: string }[] = [];
  if (!(p.wafMode in WAF_MODE_TEXT)) e.push({ field: 'wafMode', message: 'WAF-Modus wählen.' });
  if (!Number.isInteger(p.anomalyThreshold) || p.anomalyThreshold < 5 || p.anomalyThreshold > 100) e.push({ field: 'anomalyThreshold', message: 'Anomalielimit 5–100.' });
  if (!['off', 'allow', 'block'].includes(p.geoMode)) e.push({ field: 'geoMode', message: 'GeoBlocking-Modus wählen.' });
  if (p.geoCountries.length > 100 || p.geoCountries.some((c) => !COUNTRY_RE.test(c)) || new Set(p.geoCountries).size !== p.geoCountries.length) e.push({ field: 'geoCountries', message: 'Eindeutige Ländercodes mit zwei Grossbuchstaben (z. B. CH, DE).' });
  if (p.geoMode !== 'off' && !p.geoCountries.length) e.push({ field: 'geoCountries', message: 'Mindestens ein Land angeben.' });
  if (p.geoMode === 'allow' && !p.geoCountries.includes('CH')) e.push({ field: 'geoCountries', message: 'Bei „Nur erlauben“ muss die Schweiz (CH) enthalten sein, sonst sperrt sich die Administration aus.' });
  if (p.exclusions.length > 50) e.push({ field: 'exclusions', message: 'Höchstens 50 Ausnahmen.' });
  p.exclusions.forEach((x, i) => {
    if (!Number.isInteger(x.ruleId) || x.ruleId < 900000 || x.ruleId > 999999) e.push({ field: `exclusions.${i}.ruleId`, message: 'CRS-Regel 900000–999999.' });
    if (!EXACT_PATH_RE.test(x.exactPath) || /[*?]/.test(x.exactPath)) e.push({ field: `exclusions.${i}.exactPath`, message: 'Genauer Pfad ohne Platzhalter, z. B. /admin/login.' });
    if (!x.reason.trim() || x.reason.length > 500 || /[\u0000-\u001f\u007f]/.test(x.reason)) e.push({ field: `exclusions.${i}.reason`, message: 'Begründung (1–500 Zeichen) angeben.' });
  });
  return e;
}

/** Ländercodes aus Freitext („ch, de at“) */
export const parseCountries = (s: string) => [...new Set(s.toUpperCase().split(/[\s,;]+/).filter(Boolean))];

/* ---------------------------------------------------------------------------------- Serveraufträge */
export type ServerJobAction = 'security_status' | 'containers' | 'container_start' | 'waf_apply' | 'app_version' | 'reboot' | 'updates_reboot' | 'firewall_enable';
export type ServerJobState = 'queued' | 'running' | 'succeeded' | 'failed' | 'unknown_result' | 'cancelled' | 'expired';
export const SERVER_JOB_TEXT: Record<ServerJobAction, string> = {
  security_status: 'Sicherheitsstatus abrufen',
  containers: 'Gestoppte Container lesen',
  container_start: 'Container starten (Host-Reparatur)',
  waf_apply: 'WAF/GeoBlocking anwenden',
  app_version: 'Installierte Version lesen',
  reboot: 'Server neu starten',
  updates_reboot: 'Updates installieren und neu starten',
  firewall_enable: 'Firewall einschalten',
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
