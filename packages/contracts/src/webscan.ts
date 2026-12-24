/** WebScan (Reiny 24.12.2026): Prüfung von aussen, das Gegenstück zu cmx-netscan. Eigene Seite, ohne Bezug zu Kontakten. */
export interface WebscanInput {
  /** Kunde oder Standort, steht im Bericht */
  name: string;
  /** Server, von dem aus gescannt wird; null = der Server von CMX One selbst */
  serverId: string | null;
  /** öffentliche IP, Hostname oder Netz bis 16 Adressen: Portscan */
  targets: string[];
  /** nur DNS, Mail-Schutz, Webseite und Zertifikat */
  domains: string[];
}

/** Wem gehört die Adresse? Wird vor dem Scan zur Bestätigung gezeigt. */
export interface WebscanTarget {
  ip: string;
  hostname: string;
  owner: string;
  country: string;
}

export interface WebscanCheck {
  targets: WebscanTarget[];
  /** Adresse des Scanners, damit die Firewall des Kunden sie für die Dauer des Scans ausnehmen kann; '' = unbekannt */
  scannerIp: string;
}

export interface WebscanRun extends WebscanInput {
  id: string;
  /** Name des Scanners zur Zeit des Scans */
  scanner: string;
  state: 'running' | 'succeeded' | 'failed';
  /** aktueller Schritt, solange der Scan läuft */
  step: string;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
  actorName: string;
  /** Bericht und Rohdaten (JSON, CSV) in Dateien → „WebScans“; null, wenn gelöscht oder nicht erstellt */
  reportFile: { id: string; name: string } | null;
  dataFile: { id: string; name: string } | null;
  ports: number;
  findings: number;
  urgent: number;
  /** offene Ports antworteten während des Scans nicht mehr: die Firewall hat den Scanner vermutlich gesperrt */
  blocked: boolean;
}

export interface WebscanOverview {
  /** neueste zuerst */
  runs: WebscanRun[];
  /** Server mit geprüftem CMX-Zugang */
  servers: { id: string; name: string }[];
}

/** Neuen Scanner-Server einbinden: CMX trägt seinen Schlüssel mit der einmaligen Kennwort-Anmeldung selbst ein */
export interface WebscanScannerInput {
  name: string;
  ipAddress: string;
  /** Benutzer der Erstanmeldung (meist root) */
  username: string;
  /** nur für die Erstanmeldung, nie gespeichert */
  password: string;
  /** bestätigter Host-Schlüssel (SHA256:…) aus der ersten Antwort */
  fingerprint?: string;
}
export type WebscanScannerResult = { state: 'confirm'; fingerprint: string } | { state: 'ready'; serverId: string };

export const WEBSCAN_MAX_ENTRIES = 10;

/** Eingabe mit Komma, Leerzeichen oder Zeilenumbruch getrennt → Liste ohne Doppelte */
export const webscanEntries = (text: string): string[] => [...new Set(text.split(/[\s,;]+/).filter(Boolean))];
