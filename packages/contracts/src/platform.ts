/**
 * 7.2 Plattformdienste wie Altversion (CMX Server → Sicherheit): verbundene Dienste der Installation, lesende
 * Prüfaufträge mit Vorschau, Prüfabläufe für alle Dienste, begrenzter Supportzugang und Plattformnachweise.
 * Dienste und Ziele stammen ausschliesslich aus der Installationskonfiguration, nie aus Browsereingaben.
 */
import type { Id, IsoDateTime } from './common';

export const PLATFORM_SERVICE_KEYS = ['cmx-one', 'pocket-id', 'termix', 'ollama', 'rustdesk', 'backup', 'mirotalk', 'beszel', 'uptime-kuma', 'frigate', 'screentinker', 'listmonk'] as const;
export type PlatformServiceKey = (typeof PLATFORM_SERVICE_KEYS)[number];

export type PlatformServiceState = 'not_configured' | 'reachable' | 'authorized' | 'incompatible' | 'degraded' | 'denied' | 'unknown' | 'stale' | 'disabled';
export type PlatformActionState = 'queued' | 'running' | 'succeeded' | 'failed' | 'unknown_result' | 'cancelled';

export const PLATFORM_STATE_TEXT: Record<PlatformServiceState | PlatformActionState, string> = {
  not_configured: 'Nicht geprüft',
  reachable: 'Erreichbar',
  authorized: 'Autorisiert',
  incompatible: 'Inkompatibel',
  degraded: 'Gestört',
  denied: 'Zugriff verweigert',
  unknown: 'Unbekannt',
  stale: 'Veraltet',
  disabled: 'Deaktiviert',
  queued: 'Eingeplant',
  running: 'Wird ausgeführt',
  succeeded: 'Ausführung abgeschlossen',
  failed: 'Fehlgeschlagen',
  unknown_result: 'Ergebnis unklar',
  cancelled: 'Abgebrochen',
};

/** Ergebniscodes der Prüfung (fest, ohne Fremdtexte) */
export const PLATFORM_RESULT_TEXT: Record<string, string> = {
  ok: 'Dienst antwortet',
  model_approved: 'Freigegebenes Modell vorhanden',
  model_missing: 'Freigegebenes Modell fehlt',
  heartbeat_recent: 'Lebenszeichen aktuell',
  heartbeat_old: 'Kein aktuelles Lebenszeichen',
  heartbeat_missing: 'Noch kein Lebenszeichen',
  relay_missing: 'Relay nicht erreichbar',
  unreachable: 'Nicht erreichbar',
  timeout: 'Zeitüberschreitung',
  http_error: 'Fehlerhafte Antwort',
  denied: 'Zugriff verweigert',
  not_configured: 'Nicht mehr in der Installation eingerichtet',
  lease_expired: 'Worker hat das Ergebnis nicht bestätigt',
  database_error: 'Datenbank nicht erreichbar',
};

/** Prüfergebnis älter als eine Stunde gilt als veraltet */
export const PLATFORM_STALE_MS = 60 * 60 * 1000;
/** Supportzugang: fest 30 Minuten, nur lesende Prüfung eines Dienstes */
export const SUPPORT_GRANT_MINUTES = 30;
export const SUPPORT_MANAGER_RE = /^[A-Za-z0-9._-]{1,128}$/;
export const SUPPORT_ORIGIN_RE = /^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/;

export interface PlatformService {
  id: Id;
  key: PlatformServiceKey;
  name: string;
  endpoint: string;
  state: PlatformServiceState;
  observedVersion: string | null;
  checkedAt: IsoDateTime | null;
  resultCode: string;
  version: number;
}

export interface PlatformOverview {
  services: PlatformService[];
  /** letzte Rückmeldung des Plattform-Workers (null = noch nie) */
  workerSeenAt: IsoDateTime | null;
  canManage: boolean;
  simulated?: boolean;
}

export interface PlatformIntent {
  intentHash: string;
  effects: string;
  serviceVersion: number;
}

export interface PlatformAction {
  id: Id;
  actionKey: 'health.check';
  serviceId: Id;
  serviceName: string;
  state: PlatformActionState;
  resultCode: string;
  createdAt: IsoDateTime;
  startedAt: IsoDateTime | null;
  finishedAt: IsoDateTime | null;
  /** Benutzer, Prüfablauf oder Supportzugang */
  origin: string;
  runId: Id | null;
}

export interface PlatformRunPreview {
  previewHash: string;
  effects: string;
  serviceIds: Id[];
}

export interface PlatformRun {
  id: Id;
  createdAt: IsoDateTime;
  completed: number;
  failed: number;
  pending: number;
  canResume: boolean;
}

export interface SupportGrant {
  id: Id;
  managerId: string;
  managerOrigin: string;
  managerSubject: string;
  serviceId: Id;
  serviceName: string;
  createdAt: IsoDateTime;
  expiresAt: IsoDateTime;
  lastUsedAt: IsoDateTime | null;
  state: 'active' | 'expired' | 'revoked';
}

export interface SupportGrantInput {
  managerId: string;
  managerOrigin: string;
  managerSubject: string;
  serviceId: Id;
  /** Wiederholung derselben Anfrage erstellt keine zweite Freigabe */
  requestKey: string;
}

export interface SupportGrantCreated {
  grant: SupportGrant;
  /** einmalig angezeigt; null bei Wiederholung derselben Anfrage */
  token: string | null;
}

export interface PlatformReportItem {
  serviceId: Id;
  serviceName: string;
  actions: number;
  succeeded: number;
  failed: number;
  supportChecks: number;
  /** mittlere Dauer vom Einplanen bis zur Bestätigung (inkl. Wartezeit) */
  meanSeconds: number | null;
  state: PlatformServiceState;
}

export interface PlatformReport {
  from: IsoDateTime;
  to: IsoDateTime;
  items: PlatformReportItem[];
  interpretation: string;
}

export function supportGrantIssues(i: Omit<SupportGrantInput, 'requestKey'>): { field: string; message: string }[] {
  const e: { field: string; message: string }[] = [];
  if (!SUPPORT_MANAGER_RE.test(i.managerId)) e.push({ field: 'managerId', message: 'Kennung: 1–128 Zeichen (Buchstaben, Ziffern, . _ -).' });
  if (!SUPPORT_ORIGIN_RE.test(i.managerOrigin)) e.push({ field: 'managerOrigin', message: 'Nur https-Origin ohne Pfad, z. B. https://support.example.ch.' });
  if (!i.managerSubject.trim() || i.managerSubject.length > 255 || /[\u0000-\u001f\u007f]/.test(i.managerSubject)) e.push({ field: 'managerSubject', message: 'Verantwortliche Identität (1–255 Zeichen) ist erforderlich.' });
  if (!i.serviceId) e.push({ field: 'serviceId', message: 'Dienst wählen.' });
  return e;
}

/** angezeigter Zustand: alte Prüfergebnisse als „Veraltet“ */
export function shownState(s: { state: PlatformServiceState; checkedAt: string | null }, now = Date.now()): PlatformServiceState {
  if (s.state === 'disabled' || s.state === 'not_configured' || !s.checkedAt) return s.state;
  return now - Date.parse(s.checkedAt) > PLATFORM_STALE_MS ? 'stale' : s.state;
}
