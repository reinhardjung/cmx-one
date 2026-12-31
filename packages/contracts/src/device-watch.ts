/**
 * Linux-PCs von Kunden überwachen und vom Netz trennen (31.12.2026, Reiny, Regel 189): Ein Gerät im Inventar bekommt über
 * einen einmaligen Befehl den Wazuh-Agenten und das kleine Programm cmx-geraet. Getrennt wird nur per Klick, nie von selbst.
 */
import type { IsoDateTime } from './common';

/** Der Befehl zum Aufnehmen gilt so lange und nur einmal */
export const DEVICE_LINK_HOURS = 24;
/** Automatische Sperre: so viele falsche Anmeldungen derselben Adresse in so vielen Minuten, dann so lange gesperrt */
export const DEVICE_BLOCK_FAILS = 10;
export const DEVICE_BLOCK_WINDOW_MINUTES = 10;
export const DEVICE_BLOCK_MINUTES = 60;
/** Antwortet ein PC auf «Überwachung beenden» so lange nicht, entfernt CMX One ihn trotzdem */
export const DEVICE_END_DAYS = 7;

/** nicht überwacht, Befehl erstellt, überwacht, wird beendet */
export type DeviceWatchState = 'off' | 'link' | 'active' | 'ending';
export type DeviceNetState = 'connected' | 'separating' | 'separated' | 'reconnecting';

export interface DeviceWatch {
  /** Wazuh ist eingerichtet */
  configured: boolean;
  simulated: boolean;
  state: DeviceWatchState;
  /** Befehl für den PC des Kunden, solange er gilt */
  command: string | null;
  commandUntil: IsoDateTime | null;
  /** hat sich seit der Aufnahme gemeldet; null = noch nie */
  online: boolean | null;
  lastSeen: IsoDateTime | null;
  net: DeviceNetState;
  /** Zeitpunkt der Bestätigung des PCs bzw. des Auftrags, solange sie fehlt */
  netAt: IsoDateTime | null;
  /** wer zuletzt getrennt oder verbunden hat; leer = vor Ort am PC */
  netBy: string | null;
  /** Der PC konnte sich nicht trennen (Adresse von Wazuh unbekannt); CMX One versucht es weiter */
  netFailed: boolean;
  /** zurzeit von selbst gesperrte Adressen */
  blocked: { address: string; until: IsoDateTime }[];
}
