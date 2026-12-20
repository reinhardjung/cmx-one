/** Netzwerkdokumentation aus cmx-netscan (Reiny 20.12.2026): Ergebnis des Uploads am Kontakt */
export interface NetscanDocResult {
  /** PDF in Dateien → „Netzwerkdokumentationen“, dem Kontakt zugeordnet */
  fileId: string;
  /** Dateiname, z. B. „Netzwerkdokumentation Familie Muster 2026-12-18.pdf“ */
  name: string;
  devices: number;
  findings: number;
}
