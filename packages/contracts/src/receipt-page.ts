/**
 * Rechnung online ansehen (28.12.2026, Reiny, Regel 151): dauerhafte Adresse /beleg/<UUID> je Rechnung, fertiges HTML ohne
 * JavaScript. Gezählt wird erst der Klick auf „Rechnung anzeigen“, weil Mailprogramme und Virenscanner Links selbst öffnen;
 * gespeichert werden nur Datum und Uhrzeit.
 */
import { publicPage } from './article-page';
import { escapeHtml } from './light-text';

export const RECEIPT_PAGE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const receiptPageUrl = (origin: string, token: string) => `${origin.replace(/\/$/, '')}/beleg/${token}`;

export interface ReceiptPageView {
  company: string;
  logo: boolean;
  title: string;
  subject: string;
  rows: { label: string; value: string }[];
  payUrl: string | null;
}
/** Link und Aufrufe einer Rechnung für den Beleg-Editor */
export interface ReceiptOnline {
  url: string;
  /** Zeitpunkte der Aufrufe, neuste zuerst (höchstens 50) */
  views: string[];
}

const attr = (s: string) => escapeHtml(s).replace(/"/g, '&quot;');
export function receiptPageHtml(v: ReceiptPageView, base: string): string {
  const band = `<div class="band">${v.logo ? `<span class="logo"><img src="${attr(base)}/logo" alt="${attr(v.company || 'Logo')}"></span>` : escapeHtml(v.company)}</div>`;
  const facts = v.rows.length ? `<section class="dev"><dl>${v.rows.map((r) => `<dt>${escapeHtml(r.label)}</dt><dd>${escapeHtml(r.value)}</dd>`).join('')}</dl></section>` : '';
  const second = 'background:transparent;color:inherit;margin-top:0';
  return publicPage(
    [v.title, v.company].filter(Boolean).join(' · '),
    `${band}<div class="body"><h1>${escapeHtml(v.title)}</h1>${v.subject ? `<p class="sub">${escapeHtml(v.subject)}</p>` : ''}${facts}<form method="post" action="${attr(base)}/anzeigen"><button class="btn" type="submit">Rechnung anzeigen</button></form>${v.payUrl ? `<a class="btn" style="${second}" href="${attr(v.payUrl)}" rel="noopener noreferrer">Online bezahlen</a>` : ''}</div>`,
  );
}
export const receiptPageGoneHtml = () => publicPage('Rechnung', '<div class="gone"><h1>Diese Rechnung gibt es nicht</h1><p class="sub">Der Link ist nicht gültig. Bitte melde dich bei uns, falls du die Rechnung brauchst.</p></div>');
