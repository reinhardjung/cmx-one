/**
 * 8.5 SMS wie Altversion (portal/smsly.py, sms_app.py): Versand über das eigene SMSly-Konto der Installation
 * (veröffentlichte API https://app.smsly.ch/openapi.yaml), Postausgang, kein automatischer Neuversand.
 * Eine Annahme durch SMSly ist kein Zustellnachweis.
 */
import type { FieldError, Id, IsoDateTime } from './common';

export interface SmsSettings {
  /** freigegebener SMSly-Absender (3–11 Zeichen) */
  sender: string;
  /** API-Schlüssel wird nie zurückgegeben */
  apiKeyConfigured: boolean;
  /** Schlüssel und Absender vorhanden */
  configured: boolean;
  /** 0 = noch nie gespeichert */
  version: number;
}

export interface SmsSettingsInput {
  sender: string;
  /** neuer Schlüssel; leer/fehlend = bisheriger bleibt */
  apiKey?: string;
  clearApiKey?: boolean;
  expectedVersion: number;
}

export type SmsState = 'sending' | 'accepted' | 'failed' | 'unknown';
export const SMS_STATE_TEXT: Record<SmsState, string> = {
  sending: 'Wird übertragen',
  accepted: 'Vom Anbieter angenommen',
  failed: 'Abgewiesen',
  unknown: 'Status unklar – kein automatischer Neuversand',
};

export type SmsPurpose = 'manual' | 'alarm' | 'test';

export interface SmsMessage {
  id: Id;
  createdAt: IsoDateTime;
  recipient: string;
  message: string;
  state: SmsState;
  purpose: SmsPurpose;
  providerId: string | null;
  error: string | null;
  contactId: Id | null;
  userName: string;
}

export interface SmsSendInput {
  /** pro Versanddialog einmalig: wiederholtes Absenden löst keine zweite SMS aus */
  idempotencyKey: string;
  recipient: string;
  message: string;
  contactId?: Id | null;
}

export const SMS_MAX_LENGTH = 1530;
export const SMS_NUMBER_RE = /^\+[1-9][0-9]{6,14}$/;
export const SMS_NUMBER_ERROR = 'Mobiltelefonnummer im internationalen Format eingeben, z. B. +41791234567.';
export const SMSLY_SENDER_ERROR = 'Der freigegebene SMSly-Absender muss 3–11 Zeichen lang sein.';

/** Telefonnummer in das internationale Format bringen (Schweiz: 07x … → +417x …); ungültig → null */
export function smsNumber(raw: string): string | null {
  let s = raw.replace(/\(0\)/g, '').replace(/[\s().\-/]/g, '');
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  else if (/^0[1-9]/.test(s)) s = `+41${s.slice(1)}`;
  return SMS_NUMBER_RE.test(s) ? s : null;
}

const GSM = /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./0-9:;<=>?¡A-ZÄÖÑÜ§¿a-zäöñüà^{}\\[~\]|€]*$/;
/** Anzahl SMS-Teile (GSM-7: 160/153 Zeichen, sonst Unicode: 70/67) */
export function smsSegments(text: string): { parts: number; unicode: boolean } {
  const unicode = !GSM.test(text);
  const len = unicode ? [...text].length : [...text].reduce((n, c) => n + ('^{}\\[~]|€'.includes(c) ? 2 : 1), 0);
  const single = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;
  return { parts: len === 0 ? 0 : len <= single ? 1 : Math.ceil(len / multi), unicode };
}

export function smsSettingsIssues(i: Pick<SmsSettingsInput, 'sender' | 'apiKey'>): FieldError[] {
  const e: FieldError[] = [];
  const sender = i.sender.trim();
  if (sender && (sender.length < 3 || sender.length > 11 || /[\u0000-\u001f]/.test(sender))) e.push({ field: 'sender', message: SMSLY_SENDER_ERROR });
  const key = (i.apiKey ?? '').trim();
  if (key && (key.length < 16 || key.length > 4096 || /[^\x21-\x7e]/.test(key))) e.push({ field: 'apiKey', message: 'Ungültiger SMSly-API-Schlüssel.' });
  return e;
}

export function smsSendIssues(i: SmsSendInput): FieldError[] {
  const e: FieldError[] = [];
  if (!SMS_NUMBER_RE.test(i.recipient)) e.push({ field: 'recipient', message: SMS_NUMBER_ERROR });
  if (!i.message.trim() || i.message.length > SMS_MAX_LENGTH) e.push({ field: 'message', message: `Nachricht mit 1–${SMS_MAX_LENGTH} Zeichen eingeben.` });
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(i.idempotencyKey)) e.push({ field: 'idempotencyKey', message: 'Ungültige Versandkennung.' });
  return e;
}
