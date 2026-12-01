/**
 * Altversion „E-Mail-Eingänge“ (CMX Projects, 5.7): Support-Postfächer erzeugen Tickets, Kundenantworten werden
 * eindeutig über Message-ID/In-Reply-To/References (oder die Ticketnummer im Betreff plus freigegebenen Absender)
 * dem Ticket zugeordnet; alles Unklare landet nachvollziehbar in der Quarantäne. Öffentliche Antworten gehen per
 * SMTP desselben Postfachs an freigegebene Empfänger. Keine Berechtigung allein aufgrund einer Absenderadresse.
 */
import type { FieldError, Id, IsoDateTime } from './common';
import { HOST_RE, isEmail, type SmtpTls } from './mail';

export type ImapTls = 'imaps' | 'starttls';
export type SenderPolicy = 'any' | 'allowlist';

export interface TicketInbox {
  id: Id;
  version: number;
  label: string;
  /** Adresse des Postfachs (Empfänger der Kundennachrichten, Absender der Antworten) */
  address: string;
  enabled: boolean;
  imapHost: string;
  imapPort: number;
  imapTls: ImapTls;
  imapFolder: string;
  smtpHost: string;
  smtpPort: number;
  smtpTls: SmtpTls;
  /** Anmeldung für IMAP und SMTP */
  username: string;
  /** Passwort wird nie zurückgegeben */
  passwordConfigured: boolean;
  fromName: string;
  senderPolicy: SenderPolicy;
  allowedSenders: string[];
  /** Zuständig für neue Tickets (Altversion: Zuständigkeit legt die Administration fest, nie die Absenderadresse) */
  responsibleUserId: Id | null;
  /** Projektgruppen erhalten „Bearbeiten“ auf neue Tickets */
  responsibleGroupIds: Id[];
  autoAck: boolean;
  lastPollAt: IsoDateTime | null;
  lastError: string;
}

export interface TicketInboxInput {
  label: string;
  address: string;
  enabled: boolean;
  imapHost: string;
  imapPort: number;
  imapTls: ImapTls;
  imapFolder: string;
  smtpHost: string;
  smtpPort: number;
  smtpTls: SmtpTls;
  username: string;
  /** neues Passwort; leer/fehlend = bisheriges bleibt */
  password?: string;
  fromName: string;
  senderPolicy: SenderPolicy;
  allowedSenders: string[];
  responsibleUserId: Id | null;
  responsibleGroupIds: Id[];
  autoAck: boolean;
  /** 0 = neu */
  expectedVersion: number;
}

export type InboundState = 'processed' | 'quarantined' | 'discarded';
export const INBOUND_STATE_TEXT: Record<InboundState, string> = { processed: 'Verarbeitet', quarantined: 'Zurückgestellt', discarded: 'Verworfen' };

/** Eingangsprotokoll (nachvollziehbare Protokollierung jeder abgerufenen Nachricht) */
export interface InboundMail {
  id: Id;
  inboxId: Id;
  inboxLabel: string;
  receivedAt: IsoDateTime;
  sender: string;
  subject: string;
  state: InboundState;
  /** Grund der Zurückstellung bzw. Ergebnis */
  reason: string;
  ticketId: Id | null;
  ticketNumber: string | null;
  /** Original liegt vor (erneut verarbeiten / als Ticket übernehmen möglich) */
  retryable: boolean;
}

export type InboundAction = 'retry' | 'create' | 'discard';

export type TicketMailState = 'pending' | 'leased' | 'sending' | 'accepted' | 'failed' | 'unknown';
export const TICKET_MAIL_STATE_TEXT: Record<TicketMailState, string> = {
  pending: 'Wartet auf Versand',
  leased: 'Wird vorbereitet',
  sending: 'Übergabe an SMTP läuft',
  accepted: 'Per E-Mail versandt',
  failed: 'E-Mail fehlgeschlagen',
  unknown: 'E-Mail unklar – kein automatischer Neuversand',
};

export interface TicketMailMessage {
  id: Id;
  inboxId: Id;
  kind: 'reply' | 'ack';
  commentId: Id | null;
  recipient: string;
  subject: string;
  state: TicketMailState;
  lastError: string;
  createdAt: IsoDateTime;
  acceptedAt: IsoDateTime | null;
}

/** E-Mail-Konversation eines Tickets */
export interface TicketConversation {
  /** aktive Eingänge, über die geantwortet werden kann */
  inboxes: { id: Id; label: string; address: string }[];
  /** freigegebene Empfänger je Eingang (Absender der Kundennachrichten bzw. ausdrücklich hinzugefügt) */
  contacts: { inboxId: Id; address: string }[];
  /** Vorschläge aus dem verknüpften Kontakt (neue Konversation verlangt „Verwalten“) */
  suggestions: string[];
  messages: TicketMailMessage[];
  /** eigene Zugriffsstufe erlaubt neue Empfänger */
  canStart: boolean;
}

export interface TicketReplyCommand {
  commentId: Id;
  inboxId: Id;
  recipient: string;
}

/** Markierung über der Antwort; Kundentext oberhalb wird übernommen, das Zitat darunter verworfen. */
export const REPLY_MARKER = '##- Bitte oberhalb dieser Zeile antworten -##';
export const TICKET_NUMBER_RE = /\[(T-\d{6,})\]/;
export const ticketSubject = (number: string | null | undefined, subject: string) => `[${number || 'Ticket'}] ${subject}`.slice(0, 255);

const FOLDER_RE = /^[\x20-\x7e]{1,200}$/;

export function inboxIssues(s: TicketInboxInput): FieldError[] {
  const e: FieldError[] = [];
  if (!s.label?.trim() || s.label.length > 255) e.push({ field: 'label', message: 'Bezeichnung ist erforderlich.' });
  if (!isEmail(s.address?.trim() ?? '')) e.push({ field: 'address', message: 'Gültige E-Mail-Adresse des Postfachs angeben.' });
  if (!HOST_RE.test(s.imapHost ?? '')) e.push({ field: 'imapHost', message: 'IMAP-Server angeben.' });
  if (!Number.isInteger(s.imapPort) || s.imapPort < 1 || s.imapPort > 65535) e.push({ field: 'imapPort', message: 'Port 1–65535.' });
  if (s.imapTls !== 'imaps' && s.imapTls !== 'starttls') e.push({ field: 'imapTls', message: 'IMAPS oder STARTTLS wählen.' });
  if (!FOLDER_RE.test(s.imapFolder ?? '') || /["\\]/.test(s.imapFolder)) e.push({ field: 'imapFolder', message: 'Ordnername (ASCII, ohne Anführungszeichen).' });
  if (!HOST_RE.test(s.smtpHost ?? '')) e.push({ field: 'smtpHost', message: 'SMTP-Server angeben.' });
  if (!Number.isInteger(s.smtpPort) || s.smtpPort < 1 || s.smtpPort > 65535) e.push({ field: 'smtpPort', message: 'Port 1–65535.' });
  if (s.smtpTls !== 'starttls' && s.smtpTls !== 'smtps') e.push({ field: 'smtpTls', message: 'STARTTLS oder SMTPS wählen.' });
  if (!s.username || /[\r\n]/.test(s.username) || s.username.length > 255) e.push({ field: 'username', message: 'Benutzername angeben.' });
  if (s.password !== undefined && (s.password.length > 1000 || /[\r\n\0]/.test(s.password))) e.push({ field: 'password', message: 'Ungültiges Passwort.' });
  if (/[\r\n]/.test(s.fromName ?? '') || (s.fromName ?? '').length > 255) e.push({ field: 'fromName', message: 'Ungültiger Absendername.' });
  if (s.senderPolicy !== 'any' && s.senderPolicy !== 'allowlist') e.push({ field: 'senderPolicy', message: 'Absenderregel wählen.' });
  if (!Array.isArray(s.allowedSenders) || s.allowedSenders.length > 500 || s.allowedSenders.some((a) => !isEmail(a) && !/^@[a-z0-9.-]+\.[a-z]{2,}$/i.test(a)))
    e.push({ field: 'allowedSenders', message: 'Zugelassene Absender: E-Mail-Adressen oder @domain.' });
  else if (s.senderPolicy === 'allowlist' && !s.allowedSenders.length) e.push({ field: 'allowedSenders', message: 'Mindestens einen zugelassenen Absender angeben.' });
  if (!s.responsibleUserId && !s.responsibleGroupIds?.length) e.push({ field: 'responsibleUserId', message: 'Mindestens eine Zuständigkeit angeben.' });
  return e;
}

/** Absender gegen Liste (Adresse oder @domain) prüfen */
export function senderAllowed(sender: string, list: string[]): boolean {
  const s = sender.toLowerCase();
  return list.some((a) => (a.startsWith('@') ? s.endsWith(a.toLowerCase()) : s === a.toLowerCase()));
}
