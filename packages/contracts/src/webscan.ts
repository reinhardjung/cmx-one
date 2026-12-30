import type { Id, RecordMeta } from './common';
import type { Note } from './domain';
import type { WebscanConsent } from './scan-consent';

/**
 * WebScan (Reiny 24.12.2026): Prüfung von aussen, das Gegenstück zu NetScan. Seit 29.12.2026 (Regeln 123, 150 und 169) gleich
 * aufgebaut: ein Eintrag je Scan, immer für einen Kunden und immer über den Scanner.
 */
export type WebscanState = 'new' | 'waiting' | 'running' | 'done' | 'failed';
export const WEBSCAN_STATE_TEXT: Record<WebscanState, string> = { new: 'Neu', waiting: 'Wartet', running: 'Läuft', done: 'Abgeschlossen', failed: 'Fehlerhaft' };
/** So viele WebScans laufen höchstens gleichzeitig; weitere warten und starten von selbst */
export const WEBSCAN_PARALLEL = 3;

export interface Webscan extends RecordMeta {
  /** Kunde; für eigene Anschlüsse und Server die eigene Firma. null = Scan ohne Kunde (bis 1.0.80) oder Kontakt gelöscht */
  contactId: Id | null;
  /** eingetragener externer Server, dem der Bericht zugeordnet wird („Jetzt scannen“ an seiner Seite) */
  targetServerId: Id | null;
  /** öffentliche IP, Hostname oder Netz bis 16 Adressen, mit Komma getrennt: Portscan */
  targets: string;
  /** nur DNS, Mail-Schutz, Webseite und Zertifikat, mit Komma getrennt */
  domains: string;
  /** «Wird verrechnet mit» */
  articleId: Id | null;
  variantId: Id | null;
  responsibleUserId: Id | null;
  notes?: Note[];
  /** nur lesend */
  state: WebscanState;
  finishedAt: string | null;
  /** Kontakt, ohne ihn der damalige Name */
  customer: string;
  /** „Nummer · Name · Variante“ */
  article: string;
}
export type WebscanInput = Pick<Webscan, 'contactId' | 'targetServerId' | 'targets' | 'domains' | 'articleId' | 'variantId' | 'responsibleUserId' | 'notes'>;

/** Wem gehört die Adresse? Wird vor dem Scan gezeigt. */
export interface WebscanTarget {
  ip: string;
  hostname: string;
  owner: string;
  country: string;
}

/** Laufender Stand, getrennt vom Datensatz */
export interface WebscanStatus {
  state: WebscanState;
  /** aktueller Schritt, solange der Scan läuft */
  step: string;
  error: string;
  /** Name des Scanners zur Zeit des Scans; '' = noch nicht gescannt */
  scanner: string;
  /** Adressen des gespeicherten Stands; null = noch nicht geprüft */
  checked: WebscanTarget[] | null;
  /** Für einen Kunden startet der Scan erst mit unterschriebenem Einverständnis; die eigene Firma braucht keines */
  consentNeeded: boolean;
  /** gültig unterschrieben oder noch offen, genau für diese Adressen und Domains */
  consent: WebscanConsent | null;
  /** Bericht und Rohdaten (JSON, CSV) in Dateien → „WebScans“; null, wenn gelöscht oder nicht erstellt */
  report: { id: Id; name: string } | null;
  data: { id: Id; name: string } | null;
  receipt: { id: Id; number: string } | null;
  ports: number;
  findings: number;
  urgent: number;
  /** offene Ports antworteten während des Scans nicht mehr: die Firewall hat den Scanner vermutlich gesperrt */
  blocked: boolean;
  /** neueste zuerst */
  log: { id: Id; at: string; text: string }[];
}

/** Der eine Server, über den alle WebScans laufen */
export interface WebscanScanner {
  id: string;
  name: string;
  ipAddress: string;
  /** CMX One hat geprüften Zugang; sonst muss er neu verbunden werden */
  ready: boolean;
}

export interface WebscanSetup {
  /** null = noch keiner verbunden: Dann startet kein Scan */
  scanner: WebscanScanner | null;
  /** öffentlicher Schlüssel von CMX One für Server ohne Kennwort-Anmeldung; '' = Termix ist nicht eingerichtet */
  publicKey: string;
}

/** Scanner verbinden (er ersetzt den bisherigen): CMX meldet sich einmal an und richtet seinen Zugang selbst ein */
export interface WebscanScannerInput {
  name: string;
  ipAddress: string;
  /** Benutzer der Erstanmeldung (meist root) */
  username: string;
  /** nur für die Erstanmeldung, nie gespeichert; '' = Anmeldung mit dem Schlüssel von CMX One, der beim Anbieter hinterlegt ist */
  password: string;
  /** bestätigter Host-Schlüssel (SHA256:…) aus der ersten Antwort */
  fingerprint?: string;
}
export type WebscanScannerResult = { state: 'confirm'; fingerprint: string } | { state: 'ready'; serverId: string };

export const WEBSCAN_MAX_ENTRIES = 10;

/** Eingabe mit Komma, Leerzeichen oder Zeilenumbruch getrennt → Liste ohne Doppelte */
export const webscanEntries = (text: string): string[] => [...new Set(text.split(/[\s,;]+/).filter(Boolean))];

export const webscanResultSmsText = (url: string, until: string) => `Dein Sicherheits-Scan ist fertig: ${url} Der Bericht ist bis ${until} abrufbar.`;
export const webscanResultMail = (url: string, until: string, from: string) => ({
  subject: 'Ergebnis des Sicherheits-Scans',
  text: `Guten Tag\n\nDein Sicherheits-Scan ist fertig. Hier ist der Bericht:\n${url}\n\nDer Link gilt bis ${until}. Bitte speichere das PDF vorher bei dir.\n\nFreundliche Grüsse\n${from}`,
});
