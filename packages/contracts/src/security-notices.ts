import type { IsoDate, IsoDateTime } from './common';

/** Aktuelle Warnungen des BACS (24.12.2026, Regel 126): nur Titel, Datum und Link, nie Texte oder Bilder */
export type SecurityNoticeKind = 'warning' | 'weekly';
export const SECURITY_NOTICE_KIND_TEXT: Record<SecurityNoticeKind, string> = { warning: 'Warnung', weekly: 'Wochenrückblick' };
/** Listen auf der Website des BACS (es gibt weder RSS noch API) */
export const SECURITY_NOTICE_PAGES: Record<SecurityNoticeKind, string> = {
  warning: 'https://www.bacs.admin.ch/de/aktuelle-vorfaelle',
  weekly: 'https://www.bacs.admin.ch/de/wochenrueckblicke',
};

export interface SecurityNotice {
  url: string;
  kind: SecurityNoticeKind;
  title: string;
  publishedOn: IsoDate;
}
export interface SecurityNotices {
  /** neueste zuerst, höchstens 6 */
  items: SecurityNotice[];
  /** zuletzt gelungener Abruf; null = noch keiner */
  updatedAt: IsoDateTime | null;
}
