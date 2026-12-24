/**
 * Kundenbericht pro Kontakt (Reiny 20.12.2026): am Kontakt aktivierbar; dort wählt man die Abschnitte. Der Lauf am 25.
 * erstellt nur für aktivierte Kontakte einen Bericht.
 */
export const CONTACT_REPORT_SECTIONS = ['websites', 'servers', 'tickets', 'hours', 'devices', 'mailscan'] as const;
export type ContactReportSection = (typeof CONTACT_REPORT_SECTIONS)[number];
export const CONTACT_REPORT_SECTION_TEXT: Record<ContactReportSection, string> = {
  websites: 'Websites und Anwendungen',
  servers: 'Server',
  tickets: 'Tickets',
  hours: 'Geleistete Stunden',
  devices: 'Geräte im Einsatz',
  mailscan: 'MailScan (Spam und Phishing)',
};

export interface ContactReportSettings {
  /** monatlich am 25. erstellen und senden */
  enabled: boolean;
  sections: ContactReportSection[];
  /** Standard-E-Mail des Kontakts (Empfänger); null = nur Ablage in Dateien */
  email: string | null;
}
