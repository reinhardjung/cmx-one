/**
 * Geräte-Überwachung pro Kunde (Reiny 20.12.2026): CMX übernimmt die Geräte aus FleetDM alle 15 Minuten. Ein Gerät
 * gehört zum Kunden, dem das Inventar-Gerät mit derselben Seriennummer zugeordnet ist; Geräte ohne Treffer weist man
 * unter Monitor → FleetDM („Nicht zugeordnet“) einem Kontakt von Hand zu.
 */
import type { Id } from './common';

/** Abgleich mit FleetDM (Minuten) */
export const FLEET_SYNC_MINUTES = 15;

export type FleetHostStatus = 'online' | 'offline';
/** Wie das Gerät zum Kunden kam: über die Seriennummer im Inventar oder von Hand */
export type FleetAssignment = 'serial' | 'manual';

export interface FleetHost {
  /** Host-ID in FleetDM */
  id: number;
  name: string;
  /** z. B. „macOS 15.2“, „Windows 11 Pro 24H2“ */
  os: string;
  platform: string;
  serial: string;
  model: string;
  status: FleetHostStatus;
  seenAt: string | null;
  failingPolicies: number;
  /** verschiedene CVE in der installierten Software; null = noch nicht ermittelt */
  vulnerabilities: number | null;
  /** Seite des Geräts in FleetDM (neuer Tab), sonst null */
  url: string | null;
  contactId: Id | null;
  assignment: FleetAssignment | null;
}

export interface FleetContactHosts {
  /** FleetDM ist angebunden (CMX_FLEET_URL + Token) */
  configured: boolean;
  simulated: boolean;
  /** letzter erfolgreicher Abgleich */
  syncedAt: string | null;
  hosts: FleetHost[];
}
