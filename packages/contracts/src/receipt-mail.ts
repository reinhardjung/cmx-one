/**
 * E-Mail zu einem Beleg (28.12.2026, Reiny, Regel 151): Vorlage je Belegtyp, darunter eine Kachel mit den wichtigsten
 * Angaben und die HTML-Signatur. Der Aufbau ist eine Tabelle mit festen Farben, weil Outlook unter Windows HTML mit Word
 * anzeigt. Die Mail hat keine Hintergrundfarbe; das Beleg-PDF hängt immer an, darum gibt es keinen Knopf dafür.
 */
import type { FieldError } from './common';
import type { BankAccount, Contact, ReceiptInput, ReceiptMailSettings, ReceiptMailTemplate, ReceiptType } from './domain';
import { billingChannels, receiptEmails } from './domain';
import { CARD_COLOR, inkOn, telNumber } from './business-card';
import { escapeHtml, isLightHtml, lightToHtml, lightToPlain, linkUrls } from './light-text';
import { groupIban } from './pdf/payment';
import { formatSwissPhone, RECEIPT_TYPE_LABEL, repeatsReceiptNumber, websiteUri, type buildReceiptPdf } from './pdf/receipt-build';
import { companyNameWithLegalForm, formatPostalAddress, isFreeInvoice, pickBillingAddress, receiptTotals, swissNumber } from './rules';
import { safeLink } from './rich-text';

/* ------------------------------------------------------------------------------- Vorlagen */
const SUBJECT = '{Belegart} {Nummer} {Betreff}';
const text = (what: string) => `Guten Tag\n\nIm Anhang findest Du ${what} {Nummer}.`;
export const DEFAULT_RECEIPT_MAIL: ReceiptMailSettings = {
  signature: '',
  types: {
    quote: { subject: SUBJECT, body: text('unsere Offerte') },
    order_confirmation: { subject: SUBJECT, body: text('unsere Auftragsbestätigung') },
    delivery_note: { subject: SUBJECT, body: text('unseren Lieferschein') },
    invoice: { subject: SUBJECT, body: text('unsere Rechnung') },
    credit_note: { subject: SUBJECT, body: text('unsere Gutschrift') },
    receipt: { subject: SUBJECT, body: text('unsere Quittung') },
  },
};
export const RECEIPT_MAIL_PLACEHOLDERS = ['{Belegart}', '{Nummer}', '{Betreff}'] as const;
export const SIGNATURE_MAX = 50_000;

/** Vorlage eines Belegtyps; leere Felder fallen auf den Standard zurück */
export function receiptMailTemplate(s: Partial<ReceiptMailSettings> | null | undefined, type: ReceiptType): ReceiptMailTemplate {
  const own = s?.types?.[type];
  const std = DEFAULT_RECEIPT_MAIL.types[type] ?? DEFAULT_RECEIPT_MAIL.types.invoice;
  return { subject: own?.subject.trim() || std.subject, body: own && lightToPlain(own.body).trim() ? own.body : std.body };
}

/** Prüfung beim Speichern der Einstellungen (Server und Mock) */
export function receiptMailIssues(s: { types?: unknown; signature?: unknown }): FieldError[] {
  const e: FieldError[] = [];
  if (s.signature !== undefined && (typeof s.signature !== 'string' || s.signature.length > SIGNATURE_MAX)) e.push({ field: 'receiptMail.signature', message: `Signatur zu lang (höchstens ${SIGNATURE_MAX} Zeichen).` });
  if (s.types !== undefined) {
    if (!s.types || typeof s.types !== 'object') return [...e, { field: 'receiptMail.types', message: 'Ungültige E-Mail-Vorlage.' }];
    for (const [type, t] of Object.entries(s.types as Record<string, Partial<ReceiptMailTemplate> | null>)) {
      if (!(type in DEFAULT_RECEIPT_MAIL.types)) e.push({ field: `receiptMail.types.${type}`, message: 'Unbekannter Belegtyp.' });
      else if (typeof t?.subject !== 'string' || t.subject.length > 300 || /[\r\n]/.test(t.subject)) e.push({ field: `receiptMail.types.${type}.subject`, message: 'Betreff einzeilig, höchstens 300 Zeichen.' });
      else if (typeof t.body !== 'string' || t.body.length > 15_000) e.push({ field: `receiptMail.types.${type}.body`, message: 'Text zu lang.' });
    }
  }
  return e;
}

type Named = Pick<ReceiptInput, 'type' | 'number' | 'subject'>;
/** Platzhalter einsetzen; der Betreff des Belegs entfällt, wenn er nur die Nummer wiederholt */
export function fillReceiptMail(t: ReceiptMailTemplate, r: Named): ReceiptMailTemplate {
  const values: Record<string, string> = { belegart: RECEIPT_TYPE_LABEL[r.type] ?? 'Beleg', nummer: r.number, betreff: repeatsReceiptNumber(r) ? '' : r.subject.trim() };
  const fill = (s: string, esc: (v: string) => string) => s.replace(/\{(Belegart|Nummer|Betreff)\}/gi, (_, k: string) => esc(values[k.toLowerCase()]!));
  return { subject: fill(t.subject, (v) => v).replace(/\s+/g, ' ').trim().slice(0, 500), body: fill(t.body, isLightHtml(t.body) ? escapeHtml : (v) => v) };
}

/* ------------------------------------------------------------------------------- Angaben in der Kachel */
export interface ReceiptMailData {
  type: ReceiptType;
  title: string;
  subject: string;
  rows: { label: string; value: string; strong?: boolean }[];
  /** „Online bezahlen“ (Payrexx), sonst null */
  payUrl: string | null;
  /** Seite „online ansehen“ bei Rechnungen und Offerten, sonst null */
  viewUrl: string | null;
}

export function receiptMailData(r: ReceiptInput, built: Pick<ReturnType<typeof buildReceiptPdf>, 'data'>, o: { banks: BankAccount[]; date: (v: string | null | undefined) => string; viewUrl?: string | null }): ReceiptMailData {
  const t = receiptTotals(r);
  const money = (n: number) => `${r.currency} ${swissNumber(n)}`;
  const rows: ReceiptMailData['rows'] = [];
  const add = (label: string, value: string | null | undefined, strong = false) => value?.trim() && rows.push({ label, value: value.trim(), ...(strong ? { strong } : {}) });
  if (r.type !== 'delivery_note') add('Betrag', money(t.gross), true);
  const invoice = r.type === 'invoice' && r.area === 'sales';
  const due = invoice && r.paymentStatus !== 'paid' && r.status !== 'cancelled' && t.open > 0 && !isFreeInvoice(r);
  if (due) {
    if (t.paid > 0) add('Noch offen', money(t.open), true);
    add('Zahlbar bis', o.date(r.dueDate), true);
    const bank = o.banks.find((b) => b.id === r.bankAccountId);
    const part = built.data.payment;
    if (bank) {
      add('IBAN', groupIban(bank.iban));
      add('Kontoinhaber', bank.holder || part?.creditorLines[0]);
      add('Bank', [bank.bankName, bank.bic].filter(Boolean).join(', '));
      if (part?.referenceType !== 'NON') add('Referenz', part?.reference);
    }
  } else if (!invoice) add('Datum', o.date(r.receiptDate));
  if (r.type === 'quote') add('Gültig bis', o.date(r.validUntil));
  return { type: r.type, title: built.data.title, subject: built.data.subject, rows, payUrl: built.data.onlinePayment?.url ?? null, viewUrl: o.viewUrl ?? null };
}

/* ------------------------------------------------------------------------------- Signatur */
const TAGS = new Set(['a', 'b', 'strong', 'i', 'em', 'u', 's', 'br', 'hr', 'p', 'div', 'span', 'font', 'small', 'sup', 'sub', 'center', 'table', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th', 'img', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'blockquote']);
const VOID_TAGS = new Set(['br', 'hr', 'img']);
/** samt Inhalt entfernt */
const DROP_TAGS = /<(script|style|head|title|iframe|object|embed|svg|math|template|form|select|textarea|noscript|video|audio|xml)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;
const NUMBER_ATTRS = new Set(['width', 'height', 'border', 'cellpadding', 'cellspacing', 'colspan', 'rowspan', 'size']);
const WORD_ATTRS = new Set(['align', 'valign', 'color', 'bgcolor', 'face', 'alt', 'title', 'role', 'lang', 'dir']);
const CSS_PROPS = /^(?:color|background-color|font(?:-family|-size|-weight|-style)?|line-height|letter-spacing|text-(?:align|decoration|transform)|vertical-align|white-space|width|height|max-width|min-width|max-height|display|border(?:-[a-z-]+)?|padding(?:-[a-z]+)?|margin(?:-[a-z]+)?|mso-[a-z-]+)$/;
const attrEsc = (s: string) => s.replace(/&(?!(?:#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});)/gi, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attrDecode = (s: string) =>
  s.replace(/&#(x[0-9a-f]{1,6}|\d{1,7});?/gi, (all, n: string) => {
    const c = /^x/i.test(n) ? parseInt(n.slice(1), 16) : Number(n);
    return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : all;
  }).replace(/&quot;/gi, '"').replace(/&apos;/gi, "'").replace(/&(?:colon|tab|newline);/gi, '').replace(/&amp;/gi, '&');

function cleanStyle(css: string): string {
  return css
    .split(';')
    .map((d) => {
      const i = d.indexOf(':');
      const k = d.slice(0, i).trim().toLowerCase();
      const v = d.slice(i + 1).trim();
      return i > 0 && CSS_PROPS.test(k) && v && !/[\\<>{}@]|url\s*\(|expression|javascript|\/\*/i.test(v) ? `${k}:${v}` : '';
    })
    .filter(Boolean)
    .join(';');
}

/** HTML-Signatur auf das beschränken, was Mailprogramme zeigen: Tabellen, Text, Links, Bilder mit https-Adresse. */
export function sanitizeMailHtml(input: string | null | undefined): string {
  if (!input?.trim()) return '';
  if (!/<[a-z!/]/i.test(input)) return lightToHtml(input.trim()).replace(/<p>/g, '<div>').replace(/<\/p>/g, '</div>');
  const src = input.slice(0, SIGNATURE_MAX).replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(DROP_TAGS, '');
  let out = '';
  const stack: string[] = [];
  for (const m of src.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)|</g)) {
    const [, close, raw, attrs = '', txt] = m;
    if (!raw) {
      out += attrEsc(txt ?? '<').replace(/&quot;/g, '"');
      continue;
    }
    const tag = raw.toLowerCase();
    if (!TAGS.has(tag)) continue;
    if (close) {
      const i = stack.lastIndexOf(tag);
      if (i >= 0) while (stack.length > i) out += `</${stack.pop()}>`;
      continue;
    }
    let kept = '';
    let src0 = '';
    for (const a of attrs.matchAll(/([a-zA-Z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
      const k = a[1]!.toLowerCase();
      const v = attrDecode(a[2] ?? a[3] ?? a[4] ?? '').trim();
      if (k === 'style') {
        const css = cleanStyle(v);
        if (css) kept += ` style="${attrEsc(css)}"`;
      } else if (k === 'href' && tag === 'a') {
        if (safeLink(v) || /^(?:mailto|tel):[^\s<>"'\\]+$/i.test(v)) kept += ` href="${attrEsc(v)}"`;
      } else if (k === 'src' && tag === 'img') {
        if (safeLink(v) && /^https:/i.test(v)) src0 = v;
      } else if (NUMBER_ATTRS.has(k) ? /^\d{1,4}%?$/.test(v) : WORD_ATTRS.has(k) && v.length <= 200) kept += ` ${k}="${attrEsc(v)}"`;
    }
    if (tag === 'img') {
      if (src0) out += `<img src="${attrEsc(src0)}"${kept}>`;
      continue;
    }
    out += `<${tag}${kept}>`;
    if (!VOID_TAGS.has(tag) && stack.length < 100) stack.push(tag);
  }
  while (stack.length) out += `</${stack.pop()}>`;
  return out.trim();
}

/** Lesbarer Textteil der Signatur */
const mailHtmlToText = (html: string) =>
  lightToPlain(
    `<p>${html
      .replace(/<br>/g, '\n')
      .replace(/<\/(?:p|div|tr|li|h\d|table)>/g, '\n')
      .replace(/<\/t[dh]>/g, ' ')
      .replace(/<[^>]*>/g, '')}</p>`,
  )
    .split('\n')
    .map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const FONT = 'font-family:Arial,Helvetica,sans-serif';
/** Signatur aus der eigenen Firma, solange keine eigene hinterlegt ist */
export function defaultMailSignature(c: Contact | null | undefined, lookupLabel: (id: string | null | undefined) => string): string {
  if (!c) return '';
  const name = companyNameWithLegalForm(c.companyName || c.displayName, lookupLabel(c.legalFormId));
  const [, ...address] = formatPostalAddress([name], pickBillingAddress(c.addresses));
  const phone = billingChannels(c).find((x) => x.type === 'phone' || x.type === 'mobile')?.value.trim();
  const email = receiptEmails(c)[0];
  const web = websiteUri(c.website);
  const a = (href: string, t: string) => `<a href="${attrEsc(href)}" style="color:${CARD_COLOR};text-decoration:none">${escapeHtml(t)}</a>`;
  const reach = [phone && a(`tel:${telNumber(phone)}`, formatSwissPhone(phone)), email && a(`mailto:${email}`, email), web && a(web, web.replace(/^https?:\/\//i, '').replace(/\/$/, ''))].filter(Boolean);
  return sanitizeMailHtml(
    `<table cellpadding="0" cellspacing="0" border="0"><tr><td style="${FONT};font-size:13px;line-height:19px;color:#5b6573">Freundliche Grüsse<br><br><strong style="color:#15191f">${escapeHtml(name)}</strong>${address.length ? `<br>${escapeHtml(address.join(', '))}` : ''}${reach.length ? `<br>${reach.join(' &nbsp;·&nbsp; ')}` : ''}</td></tr></table>`,
  );
}

/* ------------------------------------------------------------------------------- Aufbau */
const LINE = '#e4e8ee';
const SUB = '#5b6573';
const TEXT = '#15191f';

const viewText = (d: ReceiptMailData) => `${RECEIPT_TYPE_LABEL[d.type]} online ansehen`;

/** Kachel im Stil von CMX One; Breite für Outlook über das width-Attribut, sonst flexibel fürs Telefon */
function tile(d: ReceiptMailData): string {
  const cell = (pad: string, inner: string, extra = '') => `<tr><td colspan="2" style="padding:${pad};${FONT};${extra}">${inner}</td></tr>`;
  const row = (x: ReceiptMailData['rows'][number], i: number) => {
    const border = i ? `border-top:1px solid ${LINE};` : '';
    return `<tr><td valign="top" style="padding:9px 12px 9px 20px;${border}${FONT};font-size:14px;line-height:20px;color:${SUB};white-space:nowrap">${escapeHtml(x.label)}</td><td valign="top" align="right" style="padding:9px 20px 9px 0;${border}${FONT};font-size:14px;line-height:20px;color:${TEXT};${x.strong ? 'font-weight:bold;' : ''}text-align:right">${escapeHtml(x.value)}</td></tr>`;
  };
  const ink = inkOn(CARD_COLOR);
  const button = d.payUrl
    ? cell(
        '14px 20px 4px',
        `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%"><tr><td align="center" bgcolor="${CARD_COLOR}" style="border-radius:10px;background-color:${CARD_COLOR};padding:12px 20px;${FONT};font-size:15px;line-height:20px"><a href="${attrEsc(d.payUrl)}" style="color:${ink};font-weight:bold;text-decoration:none;display:block">Online bezahlen</a></td></tr><tr><td align="center" style="padding:6px 0 0;${FONT};font-size:12px;line-height:16px;color:${SUB}">Kreditkarte, TWINT etc.</td></tr></table>`,
      )
    : '';
  const view = d.viewUrl ? cell('10px 20px 0', `<a href="${attrEsc(d.viewUrl)}" style="color:${CARD_COLOR};text-decoration:underline">${viewText(d)}</a>`, 'font-size:13px;line-height:18px;text-align:center') : '';
  const open = '<!--[if mso]><table role="presentation" width="460" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->';
  const end = '<!--[if mso]></td></tr></table><![endif]-->';
  return `${open}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="width:100%;max-width:460px;background-color:#ffffff;border:1px solid ${LINE};border-radius:16px;border-collapse:separate">${cell('16px 20px 8px', `<span style="font-size:17px;line-height:23px;font-weight:bold;color:${TEXT}">${escapeHtml(d.title)}</span>${d.subject ? `<br><span style="font-size:14px;line-height:20px;color:${SUB}">${escapeHtml(d.subject)}</span>` : ''}`)}${d.rows.map(row).join('')}${button}${view}<tr><td colspan="2" style="padding:0 0 14px;font-size:1px;line-height:1px">&nbsp;</td></tr></table>${end}`;
}

/** Fertige E-Mail: Text der Vorlage, Kachel, Signatur; dazu derselbe Inhalt als reiner Text */
export function receiptMail(body: string, d: ReceiptMailData, signature: string): { html: string; text: string } {
  const intro = linkUrls(lightToHtml(body))
    .replace(/ data-auto/g, '')
    .replace(/<p>/g, '<p style="margin:0">')
    .replace(/<blockquote>/g, `<blockquote style="margin:0;border-left:3px solid ${LINE};padding-left:10px;color:${SUB}">`)
    .replace(/<(ul|ol)>/g, '<$1 style="margin:0;padding-left:22px">')
    .replace(/<pre>/g, '<pre style="margin:0;white-space:pre-wrap">');
  const part = (inner: string, pad: string) => `<tr><td style="padding:${pad};${FONT};font-size:15px;line-height:22px;color:${TEXT}">${inner}</td></tr>`;
  const html = `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(d.title)}</title></head><body style="margin:0;padding:0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${part(intro, '8px 8px 0')}${part(tile(d), '20px 8px 0')}${signature ? `<tr><td style="padding:20px 8px 8px">${signature}</td></tr>` : ''}</table></body></html>`;
  const plain = [
    lightToPlain(body).trim(),
    [d.title, d.subject, ...d.rows.map((x) => `${x.label}: ${x.value}`)].filter(Boolean).join('\n'),
    d.payUrl ? `Online bezahlen: ${d.payUrl}` : '',
    d.viewUrl ? `${viewText(d)}: ${d.viewUrl}` : '',
    mailHtmlToText(signature),
  ];
  return { html, text: plain.filter(Boolean).join('\n\n') };
}
