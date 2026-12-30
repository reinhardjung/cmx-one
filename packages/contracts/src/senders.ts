/**
 * E-Mail-Absender (27.12.2026, Reiny, Regel 146): Konten, von denen CMX One selbst verschickt, und welches wofür gilt.
 * Der persönliche Versand (Belege, Einladungen) und der Versand der Websites haben ihre eigenen Zugänge.
 */
import type { FieldError, Id } from './common';
import { HOST_RE, isEmail, type SmtpTls } from './mail';

export interface SenderAccount {
  id: Id;
  version: number;
  label: string;
  fromAddress: string;
  fromName: string;
  smtpHost: string;
  smtpPort: number;
  smtpTls: SmtpTls;
  smtpUser: string;
  /** Das Passwort wird nie zurückgegeben */
  passwordConfigured: boolean;
  /** Zuständige Person (Regel 176) */
  responsibleUserId?: Id | null;
}
export type SenderAccountInput = Omit<SenderAccount, 'id' | 'version' | 'passwordConfigured'> & { password?: string; expectedVersion: number };

/** Wofür sich ein eigenes Konto wählen lässt; ohne Wahl gilt der Standard, ausser beim Newsletter */
export interface SenderChoice {
  /** null = persönliches Postfach der Administration (`SenderOverview.personal`) */
  standard: Id | null;
  reports: Id | null;
  alarms: Id | null;
  /** null = Postfach der Person, die im Online-Shop als Absender gewählt ist, sonst der Standard */
  shop: Id | null;
  /** null = kein Konto von hier: aus, oder die bestehende Einrichtung von Amazon SES */
  newsletter: Id | null;
}
export type SenderChoiceInput = SenderChoice & { expectedVersion: number };

/** Versand des Newsletters laut Listmonk; `unknown` = Listmonk antwortet nicht, `none` = Dienst nicht eingerichtet */
export interface NewsletterSending {
  state: 'none' | 'unknown' | 'off' | 'on';
  from: string;
  /** Amazon SES wurde schon früher auf dem Server eingerichtet; gilt, solange kein Konto gewählt ist */
  existing: boolean;
}

export interface SenderOverview {
  accounts: SenderAccount[];
  /** Persönliches Postfach der Administration: der Standard, solange kein anderer gewählt ist */
  personal: { name: string; address: string } | null;
  choice: SenderChoice;
  version: number;
  /** Von welcher Adresse es heute ausgeht; null = kein Postfach */
  from: Record<'standard' | 'reports' | 'alarms' | 'shop', string | null>;
  newsletter: NewsletterSending;
}

/** SMTP-Zugang von Amazon SES. Der Newsletter geht nur darüber (20.12.2026), nie über den eigenen Mailserver. */
const SES_HOST_RE = /^email-smtp(-fips)?\.[a-z0-9-]+\.amazonaws\.com$/i;
export const isSesHost = (host: string) => SES_HOST_RE.test(host.trim());
export const NEWSLETTER_NEEDS_SES = 'Der Newsletter geht nur über Amazon SES, nie über den eigenen Mailserver. Dieses Konto ist kein Konto bei Amazon SES.';

export function senderAccountIssues(v: SenderAccountInput): FieldError[] {
  const e: FieldError[] = [];
  const line = (s: string) => /[\r\n]/.test(s) || s.length > 255;
  if (!v.label.trim() || line(v.label)) e.push({ field: 'label', message: 'Bezeichnung angeben.' });
  if (!isEmail(v.fromAddress)) e.push({ field: 'fromAddress', message: 'Gültige E-Mail-Adresse angeben.' });
  if (line(v.fromName)) e.push({ field: 'fromName', message: 'Ungültiger Absendername.' });
  if (!HOST_RE.test(v.smtpHost)) e.push({ field: 'smtpHost', message: 'Server angeben, zum Beispiel mail.example.ch.' });
  if (!Number.isInteger(v.smtpPort) || v.smtpPort < 1 || v.smtpPort > 65535) e.push({ field: 'smtpPort', message: 'Port zwischen 1 und 65535.' });
  if (v.smtpTls !== 'starttls' && v.smtpTls !== 'smtps') e.push({ field: 'smtpTls', message: 'Verschlüsselung wählen.' });
  if (line(v.smtpUser)) e.push({ field: 'smtpUser', message: 'Ungültiger Benutzername.' });
  if (v.password !== undefined && (v.password.length > 1000 || /[\r\n]/.test(v.password))) e.push({ field: 'password', message: 'Ungültiges Passwort.' });
  return e;
}
