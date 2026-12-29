/**
 * Bereich „Monitoring“ (13.12.2026): CMX-eigene Übersicht über alle eingebundenen Dienste – unabhängig von deren
 * Oberflächen. Jede Quelle liefert eine Kachel (Ampel, Kernzahl, bis zu drei Kennwerte) und eine Detailansicht aus
 * Kennwerten und Tabellen. Daten holt der CMX-Server lesend bei den Diensten (kurz zwischengespeichert).
 */
import type { HostActionRun } from './host-security';

export type MonitorHealth = 'ok' | 'warning' | 'critical' | 'unknown' | 'off';

export const MONITOR_SOURCES = [
  { key: 'uptime-kuma', name: 'Uptime Kuma', label: 'Verfügbarkeit' },
  { key: 'beszel', name: 'Beszel', label: 'Server-Ressourcen' },
  { key: 'wazuh', name: 'Wazuh', label: 'Sicherheit' },
  { key: 'patchmon', name: 'PatchMon', label: 'Updates' },
  { key: 'backup', name: 'Kopia', label: 'Sicherung' },
  { key: 'site-backups', name: 'Website-Sicherungen', label: 'Hosting-Server' },
  { key: 'alarms', name: 'CMX Alarme', label: 'Offene Vorfälle' },
  { key: 'fleet', name: 'FleetDM', label: 'Geräte' },
  { key: 'frigate', name: 'Frigate', label: 'Videoüberwachung' },
  { key: 'umami', name: 'Umami', label: 'Besucherstatistik' },
  { key: 'mail', name: 'Stalwart', label: 'Mail & Kalender' },
  { key: 'meet', name: 'MiroTalk', label: 'Videokonferenz' },
  { key: 'terminal', name: 'Termix', label: 'Terminal' },
] as const;
export type MonitorSourceKey = (typeof MONITOR_SOURCES)[number]['key'];
export const isMonitorSource = (k: string): k is MonitorSourceKey => MONITOR_SOURCES.some((s) => s.key === k);

export interface MonitorFact {
  label: string;
  value: string;
  health?: MonitorHealth;
  /** Klick auf die Kachel öffnet die Liste mit diesem Filter (PatchMon, Regel 162) */
  tile?: PatchTile;
}

/** PatchMon-Host mit dem zugehörigen Server in CMX One (Regel 162) */
export interface MonitorPatchHost {
  updates: number | null;
  security: number | null;
  reboot: boolean | null;
  /** Sicherheitsupdates seit mehr als PATCHMON_SECURITY_DAYS offen */
  overdue: boolean;
  /** meldet sich seit mehr als PATCHMON_STALE_HOURS nicht */
  stale: boolean;
  server: { id: string; name: string; hostname: string; own: boolean } | null;
  /** warum es für diesen Host keine Knöpfe gibt */
  reason: string | null;
  /** laufender oder letzter Neustart bzw. Update-Lauf (24 Stunden) */
  run: Pick<HostActionRun, 'action' | 'label' | 'state' | 'requestedAt' | 'finishedAt'> | null;
}
export type PatchTile = 'hosts' | 'security' | 'updates' | 'reboot' | 'overdue' | 'stale';
/** Kacheln der PatchMon-Seite: Zahl und Liste prüfen mit derselben Funktion (Regel 132) */
export const PATCH_TILES: Record<PatchTile, { label: string; match: (h: Pick<MonitorPatchHost, 'updates' | 'security' | 'reboot' | 'overdue' | 'stale'>) => boolean }> = {
  hosts: { label: 'Alle Hosts', match: () => true },
  security: { label: 'Sicherheitsupdates offen', match: (h) => !!h.security },
  updates: { label: 'Updates offen', match: (h) => !!h.updates },
  reboot: { label: 'Neustart nötig', match: (h) => !!h.reboot },
  overdue: { label: 'Sicherheitsupdates überfällig', match: (h) => h.overdue },
  stale: { label: 'Meldet sich nicht', match: (h) => h.stale },
};
export const isPatchTile = (k: string | null): k is PatchTile => !!k && Object.hasOwn(PATCH_TILES, k);

export interface MonitorTile {
  key: MonitorSourceKey;
  name: string;
  label: string;
  health: MonitorHealth;
  /** Kernaussage, z. B. „12 / 12 online“ */
  headline: string;
  /** grosse Zahl der Kachel (wie die Dashboard-Kennzahlen), z. B. „12 / 12“, und kurze Angabe darunter */
  figure: string;
  caption: string;
  facts: MonitorFact[];
  /** CMX-eigene Detailansicht vorhanden */
  detail: boolean;
  /** weiterführende CMX-Seite (Route ohne '#/'), sonst null */
  route: string | null;
  /** Adresse des Dienstes (Original-Oberfläche), sonst null */
  externalUrl: string | null;
  checkedAt: string;
  /** Grund, falls Daten fehlen (z. B. „nicht angebunden“) */
  note: string | null;
}

export interface MonitorOverview {
  health: MonitorHealth;
  tiles: MonitorTile[];
  checkedAt: string;
  /** Testdaten (Frontend Edition) */
  simulated: boolean;
}

export interface MonitorColumn {
  key: string;
  label: string;
  align?: 'left' | 'right';
}
export interface MonitorRow {
  cells: Record<string, string | number | null>;
  health?: MonitorHealth;
  /** Zellen als Link (nur https/http): öffnet in einem neuen Tab, z. B. Monitor in Uptime Kuma, Ziel-Adresse */
  links?: Record<string, string>;
  /** Start-Knopf mit Auswahl (z. B. Termix: Terminal, Dateien, Serverstatus); jede Wahl öffnet einen neuen Tab */
  launch?: { label: string; hint: string; url: string }[];
  /** Zeile einem Kontakt zuweisen (FleetDM „Nicht zugeordnet“, 20.12.2026): Auswahl in der letzten Spalte */
  assign?: { kind: 'fleet-host'; id: number };
  /** PatchMon-Host: zugehöriger Server und Knöpfe in der Liste einer Kachel (Regel 162) */
  patch?: MonitorPatchHost;
}
export interface MonitorTable {
  title: string;
  columns: MonitorColumn[];
  rows: MonitorRow[];
  empty: string;
  /** kompakt in der Kennzahlen-Zeile, im freien Platz rechts neben der letzten Kachel (17.12.2026) */
  besideFacts?: boolean;
}

export interface MonitorDetail {
  tile: MonitorTile;
  facts: MonitorFact[];
  tables: MonitorTable[];
}

/** schlechteste Ampel gewinnt; „unknown“/„off“ zählen nicht gegen „ok“ */
const RANK: Record<MonitorHealth, number> = { off: 0, unknown: 1, ok: 2, warning: 3, critical: 4 };
export function worstMonitorHealth(list: MonitorHealth[]): MonitorHealth {
  const real = list.filter((h) => h !== 'off');
  if (!real.length) return 'off';
  const w = real.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'ok' as MonitorHealth);
  return w === 'unknown' && real.some((h) => h === 'ok') ? 'ok' : w;
}

export const MONITOR_HEALTH_TEXT: Record<MonitorHealth, string> = {
  ok: 'Im grünen Bereich',
  warning: 'Beobachten',
  critical: 'Handeln',
  unknown: 'Keine Daten',
  off: 'Nicht eingerichtet',
};
