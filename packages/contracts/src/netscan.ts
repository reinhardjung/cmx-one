/** Netzwerkdokumentation aus cmx-netscan (Reiny 20.12.2026): Ergebnis des Uploads am Kontakt */
export interface NetscanDocResult {
  /** PDF in Dateien → „Netzwerkdokumentationen“, beim Upload am Kontakt diesem zugeordnet */
  fileId: string;
  /** Dateiname, z. B. „Netzwerkdokumentation Familie Muster 2026-12-18.pdf“ */
  name: string;
  devices: number;
  findings: number;
}

/** Wessen Netz? Ein Kontakt oder ein freier Name; `networkId` = bestätigtes Netz aus einem früheren Scan */
export interface NetscanOwner {
  networkId: string | null;
  contactId: string | null;
  name: string;
}

/** Was in der Ergebnisdatei steht, dazu der Kunde, falls dieses Netz schon einmal gescannt wurde */
export interface NetscanCheck {
  /** Name, der beim Scannen eingegeben wurde; '' = keiner */
  name: string;
  cidr: string;
  router: string;
  /** Zeit auf dem Rechner, der gescannt hat, ohne Zeitzone (2026-12-18T14:32) */
  scannedAt: string;
  devices: number;
  known: NetscanOwner | null;
}

export interface NetscanScan {
  id: string;
  scannedAt: string;
  router: string;
  devices: number;
  findings: number;
  uploadedAt: string;
  uploadedBy: string;
  /** null, wenn in Dateien gelöscht */
  reportFile: { id: string; name: string } | null;
  dataFile: { id: string; name: string } | null;
}
export interface NetscanNetwork {
  id: string;
  name: string;
  contactId: string | null;
  cidr: string;
  /** neueste zuerst */
  scans: NetscanScan[];
}
export interface NetscanOverview {
  /** zuletzt gescanntes zuerst */
  networks: NetscanNetwork[];
  /** Berichte aus der Zeit vor der Liste „Netze“: ohne Netzadresse */
  older: NetscanReport[];
}

/** PDF in Dateien → „Netzwerkdokumentationen“ */
export interface NetscanReport {
  id: string;
  name: string;
  createdAt: string;
}

/** Veröffentlichte Fassung von cmx-netscan (macOS und Linux), dieselbe wie auf https://cloudmeister.ch/netz-check/ */
export const NETSCAN_VERSION = '3.2';
export const NETSCAN_URL = 'https://cloudmeister.ch/wp-content/uploads/cmx-netscan-v3-2.zip';
export const NETSCAN_COMMAND = `cd ~/Downloads && curl -fsSLo cmx-netscan.zip ${NETSCAN_URL} && unzip -oq cmx-netscan.zip && bash cmx-netscan.sh`;
