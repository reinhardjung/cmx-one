import type { Id } from './common';

/**
 * Einverständnis des Kunden vor einem Scan (28.12.2026, Reiny): Link öffnen, Name, Unterschrift mit Finger oder Maus,
 * bestätigen. NetScan: danach erscheint auf derselben Seite die Anleitung. WebScan: danach lässt sich der Scan starten.
 */
export type ConsentScope = 'once' | 'always';
export interface ScanConsent {
  id: Id | null;
  /** der Kunde wählt: nur dieser Scan oder auch künftige, bis er widerruft */
  scope: ConsentScope | null;
  /** '' = noch nicht unterschrieben */
  signer: string;
  signedAt: string | null;
  /** Nachweis als PDF; entsteht kurz nach der Unterschrift */
  file: { id: Id; name: string } | null;
}
/** Netzscan: Die eigene Firma braucht keines */
export interface NetscanConsent extends ScanConsent {
  required: boolean;
}
export interface WebscanConsent extends ScanConsent {
  id: Id;
  /** gilt schon und wurde schon einmal benutzt: Vor dem nächsten Scan wird der Kunde an diese Adresse informiert; '' = keine E-Mail */
  notify: string | null;
  /** Link für den Kunden; null = unterschrieben oder abgelaufen */
  url: string | null;
  /** öffentliche IP, von der aus der Kunde den Link geöffnet hat, sofern sie nicht schon zum Auftrag gehört: nur ein Vorschlag */
  seenIp: string | null;
}

/** So lange kann der Kunde über den Link eines WebScans unterschreiben */
export const CONSENT_LINK_DAYS = 7;
/** So lange merkt sich CMX One, von welcher Adresse der Kunde den Link geöffnet hat */
export const CONSENT_IP_DAYS = 7;
/** So lange gilt «Nur für diesen Scan» beim WebScan, falls er nicht gleich startet oder unvollständig bleibt */
export const CONSENT_DAYS = 30;
export const SIGNATURE_WIDTH = 600;
export const SIGNATURE_HEIGHT = 200;
const SIGNATURE_MAX = 60_000;

/** Linien der Unterschrift als SVG-Pfad aus ganzen Zahlen. Nur so geprüft kommt sie in Seite und PDF. */
export const validSignature = (s: unknown): s is string => typeof s === 'string' && s.length <= SIGNATURE_MAX && /^(M\d{1,3} \d{1,3}(L\d{1,3} \d{1,3})*)+$/.test(s) && (s.match(/L/g)?.length ?? 0) >= 4;

/** Was der Kunde unterschreibt, ein Absatz je Zeile. `items` = Adressen und Domains (WebScan) */
export const consentText = (kind: 'net' | 'web', company: string, items: string[] = []): string[] => {
  const who = company || 'der Absender dieses Links';
  return kind === 'net'
    ? [
        `Ich bin einverstanden, dass ${who} das Netzwerk prüft, in dem ich den Scan starte.`,
        'Der Scan sucht die Geräte im Netzwerk und prüft sie mit Testanfragen auf bekannte Lücken. Er verändert nichts an ihnen. Alte Drucker oder Kameras können dabei hängen bleiben und brauchen dann einen Neustart.',
        'Ich darf das für dieses Netzwerk erlauben.',
      ]
    : [
        `Ich bin einverstanden, dass ${who} diese Adressen und Domains von aussen prüft:`,
        ...items.map((i) => `• ${i}`),
        'Der Scan sucht offene Ports und bekannte Unteradressen und stellt Testanfragen für bekannte Lücken. Er verändert nichts. Für die Unteradressen wird der Domainname bei öffentlichen Verzeichnissen abgefragt.',
        'Ich darf das für diese Adressen und Domains erlauben.',
      ];
};

/** Auswahl des Kunden, ohne Vorgabe; der gewählte Satz gehört zum Wortlaut */
export const CONSENT_SCOPE_TEXT: Record<'net' | 'web', Record<ConsentScope, string>> = {
  net: {
    once: 'Das gilt nur für diesen einen Scan.',
    always: 'Das gilt auch für künftige Scans desselben Netzwerks, bis ich es widerrufe. Dafür genügt jederzeit eine kurze Nachricht.',
  },
  web: {
    once: `Das gilt nur für diesen einen Scan, höchstens ${CONSENT_DAYS} Tage.`,
    always: 'Das gilt auch für künftige Scans derselben Adressen und Domains, bis ich es widerrufe. Dafür genügt jederzeit eine kurze Nachricht.',
  },
};
/** Hinweis an den Kunden, wenn ein Dauer-Einverständnis den nächsten WebScan deckt */
export const consentNoticeMail = (items: string[], signedOn: string, from: string) => ({
  subject: 'Info: Sicherheits-Scan startet',
  text: `Guten Tag\n\nWir prüfen jetzt wieder von aussen:\n${items.map((i) => `- ${i}`).join('\n')}\n\nDu hast dem am ${signedOn} auch für künftige Scans zugestimmt und musst nichts tun. Wenn du das nicht mehr möchtest, antworte einfach auf diese E-Mail.\n\nFreundliche Grüsse\n${from}`,
});

export const consentSmsText = (url: string) => `Bitte den Sicherheits-Scan mit einer Unterschrift bestätigen: ${url} Der Link gilt ${CONSENT_LINK_DAYS} Tage.`;
export const consentMail = (url: string, from: string) => ({
  subject: 'Bitte bestätigen: Sicherheits-Scan',
  text: `Guten Tag\n\nWir möchten deinen Internetanschluss und deine Domain von aussen prüfen. Dafür brauchen wir dein Einverständnis:\n${url}\n\nDie Seite zeigt, was geprüft wird. Du kannst dort mit dem Finger oder der Maus unterschreiben. Der Scan startet erst danach.\n\nDer Link gilt ${CONSENT_LINK_DAYS} Tage.\n\nFreundliche Grüsse\n${from}`,
});
