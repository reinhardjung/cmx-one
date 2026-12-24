/**
 * Kundenbericht pro Kontakt (Reiny 20.12.2026): am Kontakt aktivierbar; dort wählt man die Abschnitte. Der Lauf am 25.
 * erstellt nur für aktivierte Kontakte einen Bericht.
 */
export const CONTACT_REPORT_SECTIONS = ['websites', 'servers', 'tickets', 'hours', 'devices', 'mailscan', 'warnings'] as const;
export type ContactReportSection = (typeof CONTACT_REPORT_SECTIONS)[number];
/** ohne eigene Einstellung gewählt; „Aktuelle Warnungen“ schaltet man je Kunde selbst ein (Regel 126) */
export const CONTACT_REPORT_DEFAULT_SECTIONS: readonly ContactReportSection[] = CONTACT_REPORT_SECTIONS.filter((x) => x !== 'warnings');
export const CONTACT_REPORT_SECTION_TEXT: Record<ContactReportSection, string> = {
  websites: 'Websites und Anwendungen',
  servers: 'Server',
  tickets: 'Tickets',
  hours: 'Geleistete Stunden',
  devices: 'Geräte im Einsatz',
  mailscan: 'MailScan (Spam und Phishing)',
  warnings: 'Aktuelle Warnungen (BACS)',
};

export interface ContactReportSettings {
  /** monatlich am 25. erstellen und senden */
  enabled: boolean;
  sections: ContactReportSection[];
  /** Standard-E-Mail des Kontakts (Empfänger); null = nur Ablage in Dateien */
  email: string | null;
}
