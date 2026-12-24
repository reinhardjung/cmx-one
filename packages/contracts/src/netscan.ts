/** Netzwerkdokumentation aus cmx-netscan (Reiny 20.12.2026): Ergebnis des Uploads am Kontakt */
export interface NetscanDocResult {
  /** PDF in Dateien → „Netzwerkdokumentationen“, beim Upload am Kontakt diesem zugeordnet */
  fileId: string;
  /** Dateiname, z. B. „Netzwerkdokumentation Familie Muster 2026-12-18.pdf“ */
  name: string;
  devices: number;
  findings: number;
}

/** Bericht auf der Seite „NetScan“: jedes PDF in Dateien → „Netzwerkdokumentationen“, neueste zuerst */
export interface NetscanReport {
  id: string;
  name: string;
  createdAt: string;
}

/** Veröffentlichte Fassung von cmx-netscan (macOS und Linux), dieselbe wie auf https://cloudmeister.ch/netz-check/ */
export const NETSCAN_VERSION = '3.2';
export const NETSCAN_URL = 'https://cloudmeister.ch/wp-content/uploads/cmx-netscan-v3-2.zip';
export const NETSCAN_COMMAND = `cd ~/Downloads && curl -fsSLo cmx-netscan.zip ${NETSCAN_URL} && unzip -oq cmx-netscan.zip && bash cmx-netscan.sh`;
