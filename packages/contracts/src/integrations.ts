/**
 * Welle 7: Oberflächen für Integrationen mit definiertem Adaptervertrag (Anbindung Phase 6, ADR-07).
 * Bis zur Anbindung liefern Mock und Server simulierte Werte – in der Oberfläche immer als „simuliert“ gekennzeichnet.
 * G32 Überwachung (Beszel, Uptime Kuma) · G04 Video (Frigate) · G08 Display (ScreenTinker).
 */
import type { Id, IsoDateTime } from './common';

/* ------------------------------------------------------------------------------- G32 Überwachung */
export interface ServerMonitoring {
  source: 'beszel';
  simulated: boolean;
  /** Phase 6: Beszel in der Installation angebunden */
  connected: boolean;
  /** passender Beszel-Eintrag gefunden (Name, Hostname oder IP) */
  matched: boolean;
  cpuPercent: number | null;
  ramPercent: number | null;
  diskPercent: number | null;
  uptimeSeconds: number | null;
  /** zuletzt gemeldet */
  reportedAt: IsoDateTime | null;
}
export type ReachabilityState = 'up' | 'down' | 'unknown';
export const REACHABILITY_TEXT: Record<ReachabilityState, string> = { up: 'Erreichbar', down: 'Nicht erreichbar', unknown: 'Unbekannt' };
export interface InstanceReachability {
  source: 'uptime-kuma';
  simulated: boolean;
  /** Phase 6: Uptime Kuma in der Installation angebunden */
  connected: boolean;
  /** passender Monitor gefunden (Domain oder Name) */
  matched: boolean;
  state: ReachabilityState;
  responseMs: number | null;
  uptimePercent24h: number | null;
  checkedAt: IsoDateTime | null;
}

/** stabile Pseudozufallszahl 0..1 aus einer ID (Simulation ohne Zufall: gleiche Werte in Mock, Server und Tests) */
export function stableRandom(seed: string, salt = ''): number {
  let h = 2166136261;
  for (const ch of seed + salt) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}

type HealthLike = 'active' | 'warning' | 'error' | 'unknown';
/** Simulierte Beszel-Werte: RAM/Festplatte aus den Stammdaten, CPU und Laufzeit stabil aus der ID; ohne Messung (Status unbekannt) leer */
export function simulatedServerMonitoring(s: { id: Id; status: HealthLike; ramUsagePercent: number | null; diskUsagePercent: number | null; updatedAt: IsoDateTime }): ServerMonitoring {
  if (s.status === 'unknown') return { source: 'beszel', simulated: true, connected: false, matched: true, cpuPercent: null, ramPercent: null, diskPercent: null, uptimeSeconds: null, reportedAt: null };
  const cpu = Math.round(5 + stableRandom(s.id, 'cpu') * (s.status === 'error' ? 90 : s.status === 'warning' ? 75 : 55));
  return {
    source: 'beszel',
    simulated: true,
    connected: false,
    matched: true,
    cpuPercent: Math.min(100, cpu),
    ramPercent: s.ramUsagePercent,
    diskPercent: s.diskUsagePercent,
    uptimeSeconds: s.status === 'error' ? null : Math.round((1 + stableRandom(s.id, 'up') * 60) * 86_400),
    reportedAt: s.updatedAt,
  };
}
/** Simulierte Uptime-Kuma-Werte aus dem Status der Instanz */
export function simulatedReachability(i: { id: Id; status: HealthLike; updatedAt: IsoDateTime }): InstanceReachability {
  if (i.status === 'unknown') return { source: 'uptime-kuma', simulated: true, connected: false, matched: true, state: 'unknown', responseMs: null, uptimePercent24h: null, checkedAt: null };
  const down = i.status === 'error';
  return {
    source: 'uptime-kuma',
    simulated: true,
    connected: false,
    matched: true,
    state: down ? 'down' : 'up',
    responseMs: down ? null : Math.round((i.status === 'warning' ? 900 : 80) + stableRandom(i.id, 'rt') * 400),
    uptimePercent24h: Math.round((down ? 70 + stableRandom(i.id, 'u') * 20 : i.status === 'warning' ? 97 + stableRandom(i.id, 'u') * 2 : 99.5 + stableRandom(i.id, 'u') * 0.5) * 100) / 100,
    checkedAt: i.updatedAt,
  };
}
/** Phase 6: Zustand der Überwachungsanbindungen (Konfiguration der Installation, letzte Abfrage) */
export interface MonitoringSourceStatus {
  configured: boolean;
  /** Ziel ohne Zugangsdaten, z. B. https://beszel.example.ch */
  endpoint: string;
  lastRunAt: IsoDateTime | null;
  lastOkAt: IsoDateTime | null;
  /** feste Fehlercodes, nie Fremdtexte: denied, unreachable, timeout, http_error, invalid_response */
  errorCode: string | null;
  /** zugeordnete CMX-Einträge / Einträge im Dienst */
  matched: number;
  total: number;
}
export interface MonitoringStatus {
  beszel: MonitoringSourceStatus;
  uptimeKuma: MonitoringSourceStatus;
  /** Testdaten statt Messwerten (nur ohne Anbindung und ausserhalb der Produktion) */
  simulated: boolean;
}
export const MONITORING_ERROR_TEXT: Record<string, string> = {
  denied: 'Anmeldung abgelehnt – Zugangsdaten prüfen',
  unreachable: 'Dienst nicht erreichbar',
  timeout: 'Zeitüberschreitung',
  http_error: 'Fehlerhafte Antwort des Dienstes',
  invalid_response: 'Antwort nicht lesbar',
};

/** Laufzeit lesbar: „12 Tage 3 h“ */
export function formatUptime(seconds: number | null): string {
  if (seconds == null) return '—';
  const d = Math.floor(seconds / 86_400);
  const h = Math.floor((seconds % 86_400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d ? `${d} ${d === 1 ? 'Tag' : 'Tage'} ${h} h` : h ? `${h} h ${m} min` : `${m} min`;
}

/* ------------------------------------------------------------------------------- G04 Video (Frigate) */
export interface VideoConfig {
  /** Frigate angebunden (Phase 6, CMX_FRIGATE_URL) */
  configured: boolean;
  /** Testdaten statt echter Kameras (nur ausserhalb der Produktion ohne Anbindung) */
  simulated: boolean;
  /** Basisadresse der Frigate-Oberfläche für den Browser ('' = keine) – Wiedergabe und Einrichtung dort */
  frigateUrl: string;
}
export type CameraState = 'online' | 'offline';
export interface VideoCamera {
  /** Frigate-Kameraname (gleichzeitig Kennung) */
  id: string;
  /** Frigate-Kameraname (für Verweise) */
  name: string;
  label: string;
  state: CameraState;
  detect: boolean;
  lastDetectionAt: IsoDateTime | null;
  lastDetectionLabel: string | null;
}
export const VIDEO_EVENT_LABELS = ['Person', 'Fahrzeug', 'Tier', 'Sonstiges'] as const;
export type VideoEventLabel = (typeof VIDEO_EVENT_LABELS)[number];
export interface VideoEvent {
  id: string;
  cameraId: string;
  label: VideoEventLabel;
  startedAt: IsoDateTime;
  durationSeconds: number;
  /** Vorschaubild als data:-Adresse (nie Videostrom) */
  thumbnail: string;
}
export interface VideoSnapshot {
  cameraId: string;
  at: IsoDateTime;
  /** Standbild als data:-Adresse */
  image: string;
}
/** Frigate-Objektklassen → Gruppen in CMX (alles andere: „Sonstiges“) */
export const FRIGATE_LABEL_GROUPS: Record<Exclude<VideoEventLabel, 'Sonstiges'>, string[]> = {
  Person: ['person', 'face'],
  Fahrzeug: ['car', 'truck', 'bus', 'motorcycle', 'bicycle', 'boat', 'license_plate', 'van', 'vehicle'],
  Tier: ['dog', 'cat', 'bird', 'horse', 'sheep', 'cow', 'bear', 'deer', 'fox', 'rabbit', 'raccoon', 'squirrel', 'animal'],
};
export function frigateLabelGroup(label: string): VideoEventLabel {
  const l = label.toLowerCase();
  for (const [g, list] of Object.entries(FRIGATE_LABEL_GROUPS)) if (list.includes(l)) return g as VideoEventLabel;
  return 'Sonstiges';
}
/** Anzeigename einer Kamera aus dem Frigate-Namen (front_door → Front door) */
export const frigateCameraLabel = (name: string) => {
  const t = name.replace(/[_-]+/g, ' ').trim();
  return t ? t[0]!.toUpperCase() + t.slice(1) : name;
};
/** Frigate-Kameranamen: Buchstaben, Ziffern, _ und - */
export const FRIGATE_CAMERA_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** Frigate-Ereigniskennungen, z. B. 1733480000.123456-ab12cd */
export const FRIGATE_EVENT_RE = /^[A-Za-z0-9._-]{1,80}$/;
/** Feste Fehlertexte der Frigate-Anbindung (nie Texte des fremden Dienstes) */
export type FrigateError = 'denied' | 'unreachable' | 'timeout' | 'http_error' | 'invalid_response';
export const FRIGATE_ERROR_TEXT: Record<FrigateError, string> = {
  denied: 'Frigate hat die Anmeldung abgelehnt – Zugangsdaten prüfen.',
  unreachable: 'Frigate ist nicht erreichbar.',
  timeout: 'Frigate antwortet nicht (Zeitüberschreitung).',
  http_error: 'Frigate meldet einen Fehler.',
  invalid_response: 'Frigate liefert eine unerwartete Antwort (Version prüfen).',
};
/** Verweise in die Frigate-Oberfläche (0.14+): Live-Ansicht einer Kamera, Ereignis in „Explore“ */
export const frigateCameraPath = (name: string) => `#${encodeURIComponent(name)}`;
export const frigateEventPath = (id: string) => `explore?event_id=${encodeURIComponent(id)}`;

/** Verweis in die Frigate-Oberfläche ('' ohne Adresse) */
export const frigateLink = (base: string, path: string) => (base ? `${base.replace(/\/$/, '')}/${path.replace(/^\//, '')}` : '');

/* ------------------------------------------------------------------------------- G08 Display (ScreenTinker) */
export interface DisplayConfig {
  /** ScreenTinker angebunden (Phase 6, CMX_SCREENTINKER_*) */
  configured: boolean;
  /** Testdaten statt echter Bildschirme (nur ausserhalb der Produktion ohne Anbindung) */
  simulated: boolean;
  /** Adresse der ScreenTinker-Oberfläche für den Browser ('' = keine Verweise) */
  screenTinkerUrl: string;
}
export interface DisplayScreen {
  id: string;
  name: string;
  location: string;
  group: string;
  online: boolean;
  lastSeenAt: IsoDateTime | null;
  playlist: string;
  /** Bildschirm eingeschaltet; null = von ScreenTinker nicht gemeldet */
  screenOn: boolean | null;
  platform: string;
  ipAddress: string;
  resolution: string;
  storageUsedPercent: number | null;
  temperatureC: number | null;
  appVersion: string;
}
export type DisplayCommand = 'reload' | 'screen_on' | 'screen_off';
export const DISPLAY_COMMAND_TEXT: Record<DisplayCommand, string> = { reload: 'Neu laden', screen_on: 'Bildschirm ein', screen_off: 'Bildschirm aus' };
export const isDisplayCommand = (v: unknown): v is DisplayCommand => v === 'reload' || v === 'screen_on' || v === 'screen_off';
/** Zustellung: sofort am Bildschirm, in der Warteschlange von ScreenTinker, oder nur simuliert */
export type DisplayDelivery = 'sent' | 'queued' | 'simulated';
export interface DisplayCommandResult {
  screen: DisplayScreen;
  delivery: DisplayDelivery;
}
/** CMX-Befehl → ScreenTinker-Befehl (alle drei mit Token-Stufe „write“ erlaubt; kein Neustart/Herunterfahren) */
export const SCREENTINKER_COMMAND: Record<DisplayCommand, 'refresh' | 'screen_on' | 'screen_off'> = { reload: 'refresh', screen_on: 'screen_on', screen_off: 'screen_off' };
export const SCREENTINKER_DEVICE_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** Verweis auf einen Bildschirm in der ScreenTinker-Oberfläche */
export const screenTinkerDevicePath = (id: string) => `#/device/${encodeURIComponent(id)}`;
export type ScreenTinkerError = 'denied' | 'scope' | 'unreachable' | 'timeout' | 'http_error' | 'invalid_response' | 'unsupported' | 'refused';
export const SCREENTINKER_ERROR_TEXT: Record<ScreenTinkerError, string> = {
  denied: 'ScreenTinker hat den Zugriff abgelehnt – API-Token prüfen.',
  scope: 'Das API-Token von ScreenTinker darf keine Befehle senden (Stufe „write“ nötig).',
  unreachable: 'ScreenTinker ist nicht erreichbar.',
  timeout: 'ScreenTinker antwortet nicht (Zeitüberschreitung).',
  http_error: 'ScreenTinker meldet einen Fehler.',
  invalid_response: 'ScreenTinker liefert eine unerwartete Antwort (Version prüfen).',
  unsupported: 'Dieser Bildschirm unterstützt den Befehl nicht.',
  refused: 'ScreenTinker hat den Befehl abgewiesen (Bildschirm wird zentral gesteuert).',
};

/* ------------------------------------------------------------------------------- Testdaten (nur Simulation) */
const svg = (body: string) => `data:image/svg+xml;base64,${btoa(String.fromCharCode(...new TextEncoder().encode(body)))}`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** Simuliertes Standbild (Kameraname und Zeitstempel), offline: dunkles Bild mit Hinweis */
export function simulatedStill(label: string, at: Date, offline = false, seed = label): string {
  const hue = Math.round(stableRandom(seed, 'h') * 360);
  const time = at.toLocaleTimeString('de-CH', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const body = offline
    ? `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#1f2937"/><text x="320" y="190" font-family="sans-serif" font-size="22" fill="#9ca3af" text-anchor="middle">${esc(label)} – kein Bild</text></svg>`
    : `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue},35%,38%)"/><stop offset="1" stop-color="hsl(${(hue + 60) % 360},30%,18%)"/></linearGradient></defs><rect width="640" height="360" fill="url(#g)"/><rect x="0" y="0" width="640" height="34" fill="rgba(0,0,0,.45)"/><text x="14" y="23" font-family="sans-serif" font-size="16" fill="#fff">${esc(label)}</text><text x="626" y="23" font-family="monospace" font-size="16" fill="#fff" text-anchor="end">${time}</text><text x="320" y="200" font-family="sans-serif" font-size="14" fill="rgba(255,255,255,.7)" text-anchor="middle">Simuliertes Standbild</text></svg>`;
  return svg(body);
}

const CAMERAS: Omit<VideoCamera, 'lastDetectionAt' | 'lastDetectionLabel'>[] = [
  { id: 'eingang', name: 'eingang', label: 'Eingang', state: 'online', detect: true },
  { id: 'parkplatz', name: 'parkplatz', label: 'Parkplatz', state: 'online', detect: true },
  { id: 'lager', name: 'lager', label: 'Lager', state: 'online', detect: false },
  { id: 'garten', name: 'garten', label: 'Garten', state: 'offline', detect: true },
];
/** Testereignisse relativ zu `now` (die letzten 24 Stunden), neueste zuerst */
export function simulatedVideoEvents(now: Date): VideoEvent[] {
  const out: VideoEvent[] = [];
  const plan: [string, VideoEventLabel, number, number][] = [
    ['eingang', 'Person', 12, 34],
    ['parkplatz', 'Fahrzeug', 47, 21],
    ['eingang', 'Person', 95, 58],
    ['garten', 'Tier', 180, 12],
    ['parkplatz', 'Person', 260, 40],
    ['eingang', 'Fahrzeug', 410, 18],
    ['parkplatz', 'Fahrzeug', 720, 26],
    ['garten', 'Person', 1100, 45],
  ];
  for (const [i, [cam, label, minAgo, dur]] of plan.entries()) {
    const at = new Date(now.getTime() - minAgo * 60_000);
    const c = CAMERAS.find((x) => x.id === cam)!;
    out.push({ id: `evt-${i + 1}`, cameraId: cam, label, startedAt: at.toISOString(), durationSeconds: dur, thumbnail: simulatedStill(`${c.label} · ${label}`, at, false, cam) });
  }
  return out;
}
export function simulatedCameras(now: Date): VideoCamera[] {
  const events = simulatedVideoEvents(now);
  return CAMERAS.map((c) => {
    const last = c.detect ? events.find((e) => e.cameraId === c.id) : undefined;
    return { ...c, lastDetectionAt: last?.startedAt ?? null, lastDetectionLabel: last?.label ?? null };
  });
}

export function simulatedDisplays(now: Date): DisplayScreen[] {
  const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
  return [
    { id: 'scr-empfang', name: 'Empfang', location: 'Zürich, Erdgeschoss', group: 'Büro', online: true, lastSeenAt: ago(1), playlist: 'Willkommen', screenOn: true, platform: 'Raspberry Pi 5 · Linux', ipAddress: '10.0.10.21', resolution: '1920×1080', storageUsedPercent: 38, temperatureC: 52, appVersion: '2.4.1' },
    { id: 'scr-sitzung', name: 'Sitzungszimmer', location: 'Zürich, 1. OG', group: 'Büro', online: true, lastSeenAt: ago(2), playlist: 'Tagesplan', screenOn: false, platform: 'Android TV 12', ipAddress: '10.0.10.34', resolution: '3840×2160', storageUsedPercent: 61, temperatureC: 44, appVersion: '2.4.1' },
    { id: 'scr-kantine', name: 'Kantine', location: 'Zürich, 2. OG', group: 'Information', online: true, lastSeenAt: ago(0), playlist: 'Menüplan', screenOn: true, platform: 'Raspberry Pi 4 · Linux', ipAddress: '10.0.10.40', resolution: '1920×1080', storageUsedPercent: 72, temperatureC: 63, appVersion: '2.3.8' },
    { id: 'scr-lager', name: 'Lager', location: 'Dietikon, Halle B', group: 'Information', online: false, lastSeenAt: ago(185), playlist: 'Sicherheitshinweise', screenOn: true, platform: 'Raspberry Pi 4 · Linux', ipAddress: '10.0.20.12', resolution: '1920×1080', storageUsedPercent: 45, temperatureC: null, appVersion: '2.3.8' },
  ];
}
