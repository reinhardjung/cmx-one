/**
 * Mail-Dashboard (Entscheid 15.12.2026): „Mail“ öffnet zuerst eine Übersicht des eigenen Postfachs in CMX
 * (ungelesen, heute, VIP-Absender je eigene Kachel, neueste E-Mails, unbeantwortet, markiert, häufigste Absender),
 * das Webmail nur noch auf Knopfdruck. Gelesen wird über IMAP, nur lesend – CMX setzt keine Flags.
 *
 * Signale: je Ereignis (neue E-Mail, VIP-E-Mail, Ticket, Systemticket) ein Ton in drei Stufen und ein Hinweisfenster
 * mit „Öffnen“ und „Ausblenden“, einstellbar je Benutzer.
 */
import type { Id, IsoDateTime } from './common';

export interface MailSummary {
  uid: number;
  folder: 'inbox' | 'sent';
  fromName: string;
  fromAddress: string;
  /** erste Empfängeradresse (für gesendete E-Mails) */
  toAddress: string;
  subject: string;
  date: IsoDateTime | null;
  seen: boolean;
  answered: boolean;
  flagged: boolean;
  /** Kontakt in CMX mit dieser Adresse (Absender bzw. bei gesendeten der Empfänger) */
  contactId: Id | null;
  contactName: string | null;
}

export interface VipMail {
  address: string;
  /** Anzeigename der Kachel; leer = Adresse */
  label: string;
}

export interface VipStatus extends VipMail {
  unread: number;
  /** E-Mails dieses Absenders im Posteingang */
  total: number;
  last: IsoDateTime | null;
  /** neueste zuerst, höchstens 6 */
  items: MailSummary[];
}

export interface MailSender {
  address: string;
  name: string;
  count: number;
  contactId: Id | null;
  contactName: string | null;
}

export interface MailOverview {
  configured: boolean;
  /** Anmeldename des Postfachs (meist die Adresse) */
  address: string;
  webmailUrl: string;
  checkedAt: IsoDateTime | null;
  error: string | null;
  unread: number;
  /** im Posteingang heute bzw. in den letzten 7 Tagen eingegangen */
  today: number;
  week: number;
  /** heute gesendet; null = kein Gesendet-Ordner */
  sentToday: number | null;
  flagged: number;
  /** gelesen, aber nicht beantwortet (letzte 7 Tage, ohne Newsletter-Erkennung) */
  unanswered: number;
  /** im Spam-Ordner, letzte 7 Tage; null = kein Spam-Ordner */
  junkWeek: number | null;
  /** E-Mails je Tag, älteste zuerst (7 Tage inkl. heute) */
  perDay: { date: string; count: number }[];
  /** je höchstens 6, neueste zuerst */
  recent: MailSummary[];
  unreadItems: MailSummary[];
  flaggedItems: MailSummary[];
  unansweredItems: MailSummary[];
  sentItems: MailSummary[];
  /** häufigste Absender der letzten 7 Tage, höchstens 6 */
  topSenders: MailSender[];
  vip: VipStatus[];
}

/** E-Mail-Verlauf mit einer Adresse (Kontakt): ein- und ausgehend, neueste zuerst */
export interface MailHistory {
  configured: boolean;
  address: string;
  error: string | null;
  lastIn: IsoDateTime | null;
  lastOut: IsoDateTime | null;
  /** höchstens 20 */
  items: MailSummary[];
}

export const MAIL_TILE_ITEMS = 6;
export const MAX_VIP_MAILS = 30;
export const MAIL_HISTORY_ITEMS = 20;

const ADDR_RE = /^[^\s@"<>(),;:\\[\]]{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,63}$/i;
/** VIP-Absender prüfen (Adresse, Bezeichnung). Liefert Fehlermeldung oder null. */
export function vipMailIssue(v: { address: unknown; label: unknown }): string | null {
  if (typeof v.address !== 'string' || !ADDR_RE.test(v.address.trim())) return 'Gültige E-Mail-Adresse angeben.';
  if (typeof v.label !== 'string' || v.label.length > 80) return 'Bezeichnung höchstens 80 Zeichen.';
  return null;
}
export const normalizeVip = (v: VipMail): VipMail => ({ address: v.address.trim().toLowerCase(), label: v.label.trim() });

/* ------------------------------------------------------------------------------- Signale */
export type NotifyEvent = 'mail.normal' | 'mail.vip' | 'ticket.user' | 'ticket.system' | 'ticket.sla';
export type NotifyLevel = 'off' | 'low' | 'medium' | 'high';
export interface NotifyRule {
  sound: NotifyLevel;
  /** Hinweisfenster mit „Öffnen“ / „Ausblenden“ (im Hintergrund zusätzlich als Desktop-Mitteilung) */
  popup: boolean;
}
export const NOTIFY_EVENTS: { key: NotifyEvent; label: string; hint: string }[] = [
  { key: 'mail.normal', label: 'Neue E-Mail', hint: 'Jede neue E-Mail im Posteingang' },
  { key: 'mail.vip', label: 'E-Mail von VIP', hint: 'Absender aus der VIP-Liste im Mail-Dashboard' },
  { key: 'ticket.user', label: 'Neues Ticket', hint: 'Ticket von Kunden (E-Mail) oder Benutzern' },
  { key: 'ticket.system', label: 'Systemticket', hint: 'Ticket aus einem Systemalarm (Monitoring)' },
  { key: 'ticket.sla', label: 'SLA-Frist', hint: 'Frist eines Tickets zu 75 % verbraucht oder überschritten' },
];
export const NOTIFY_LEVEL_TEXT: Record<NotifyLevel, string> = { off: 'Kein Ton', low: 'Leicht', medium: 'Mittel', high: 'Hoch' };
export const NOTIFY_LEVELS: readonly NotifyLevel[] = ['off', 'low', 'medium', 'high'];
export const DEFAULT_NOTIFY: Record<NotifyEvent, NotifyRule> = {
  'mail.normal': { sound: 'off', popup: false },
  'mail.vip': { sound: 'medium', popup: true },
  'ticket.user': { sound: 'medium', popup: true },
  'ticket.system': { sound: 'high', popup: true },
  'ticket.sla': { sound: 'medium', popup: true },
};
export const isNotifyEvent = (s: string): s is NotifyEvent => NOTIFY_EVENTS.some((e) => e.key === s);
export const notifyRules = (saved: Partial<Record<NotifyEvent, NotifyRule>> | undefined): Record<NotifyEvent, NotifyRule> => ({ ...DEFAULT_NOTIFY, ...(saved ?? {}) });

/** SLA-Warnung für die Signale (seit dem letzten Abruf): 75 % der Frist verbraucht oder überschritten */
export interface SlaSignal {
  id: Id;
  ticketId: Id;
  title: string;
  body: string;
  createdAt: IsoDateTime;
}

/** Neues Ticket für die Signale (seit dem letzten Abruf) */
export interface TicketSignal {
  id: Id;
  number: string;
  subject: string;
  system: boolean;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  createdAt: IsoDateTime;
}
