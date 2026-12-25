/**
 * Belegeingang (25.12.2026, Reiny, Regel 133): PDF-Belege aus Postfächern lesen und in den Dateien ablegen.
 * Reine Funktionen ohne Abhängigkeiten: Schweizer QR-Rechnung, Belegtyp, Beträge und Daten aus dem Text, Ordner und Jahr.
 * Gelesen wird nur, was eindeutig dasteht. Was fehlt, bleibt leer und macht den Beleg unsicher («Noch zu prüfen»).
 */
import type { FieldError, Id, IsoDate, IsoDateTime } from './common';
import type { Receipt, ReceiptType } from './domain';
import { isEmail } from './mail';

/* ------------------------------------------------------------------------------- Postfächer */
export interface ReceiptInbox {
  id: Id;
  version: number;
  label: string;
  enabled: boolean;
  imapHost: string;
  imapPort: number;
  imapTls: 'imaps' | 'starttls';
  imapFolder: string;
  username: string;
  passwordConfigured: boolean;
  /** Die neuen Belege gehören dieser Person, sie wird auch benachrichtigt */
  responsibleUserId: Id | null;
  lastPollAt: IsoDateTime | null;
  lastError: string;
}
export type ReceiptInboxInput = Omit<ReceiptInbox, 'id' | 'version' | 'passwordConfigured' | 'lastPollAt' | 'lastError'> & { password?: string; expectedVersion: number };

export function receiptInboxIssues(v: ReceiptInboxInput): FieldError[] {
  const e: FieldError[] = [];
  if (!v.label.trim()) e.push({ field: 'label', message: 'Bezeichnung angeben.' });
  if (!v.username.trim()) e.push({ field: 'username', message: 'Benutzername des Postfachs angeben, meist die E-Mail-Adresse.' });
  if (!/^[a-z0-9.-]+$/i.test(v.imapHost)) e.push({ field: 'imapHost', message: 'Mailserver angeben, zum Beispiel imap.example.ch.' });
  if (!Number.isInteger(v.imapPort) || v.imapPort < 1 || v.imapPort > 65535) e.push({ field: 'imapPort', message: 'Port zwischen 1 und 65535.' });
  if (!['imaps', 'starttls'].includes(v.imapTls)) e.push({ field: 'imapTls', message: 'Verschlüsselung wählen.' });
  if (!v.imapFolder.trim()) e.push({ field: 'imapFolder', message: 'Ordner angeben.' });
  if (!v.responsibleUserId) e.push({ field: 'responsibleUserId', message: 'Zuständige Person wählen.' });
  return e;
}

/** Hinweis am Beleg; `warn` = vor dem Bestätigen prüfen */
export interface ReceiptHint {
  tone: 'info' | 'warn';
  text: string;
}
/** Woher ein Beleg kommt und womit die Zahlung später erkannt wird (nur lesend, vom Server) */
export interface ReceiptIntake {
  receivedAt: IsoDateTime;
  sender: string;
  /** Name laut Beleg, auch wenn kein Kontakt dazu gefunden wurde */
  supplier: string;
  /** Nummer des Lieferanten; `number` bleibt die eigene Belegnummer */
  externalNumber: string;
  iban: string;
  reference: string;
  hints: ReceiptHint[];
}

/** Entwurf aus dem Postfach: noch nicht bestätigt, zählt darum nirgends (Budget, Dashboards, Bankabgleich) */
export const isUnconfirmedIntake = (r: Pick<Receipt, 'status' | 'intake'>) => !!r.intake && r.status === 'draft';

/* ------------------------------------------------------------------------------- Ordner und Jahr */
/** Ordner für alles, was nicht sicher erkannt wurde (Bereich Business) */
export const REVIEW_FOLDER = 'Noch zu prüfen';
export const RECEIPT_FOLDER_TEXT: Record<ReceiptType, string> = {
  invoice: 'Rechnungen',
  credit_note: 'Gutschriften',
  receipt: 'Quittungen',
  quote: 'Offerten',
  order_confirmation: 'Auftragsbestätigungen',
  delivery_note: 'Lieferscheine',
};
type YearSource = Pick<Receipt, 'receiptDate'> & Partial<Pick<Receipt, 'servicePeriod' | 'serviceFrom' | 'serviceTo' | 'filingYear'>>;
/**
 * Jahr der Ablage: das von Hand gewählte, sonst das Rechnungsdatum. Endet der Leistungszeitraum schon in einem früheren
 * Jahr, gilt jenes (Rechnung vom Januar 2027 für Dezember 2026 → 2026). Nie der Tag, an dem die E-Mail kommt.
 */
export function filingYear(r: YearSource): number {
  if (r.filingYear) return r.filingYear;
  const year = Number(r.receiptDate.slice(0, 4));
  const end = r.serviceTo || r.servicePeriod || r.serviceFrom;
  const service = end ? Number(end.slice(0, 4)) : year;
  return service < year ? service : year;
}
/** Ordner unter Business: Jahr, Kunden oder Lieferanten, Belegtyp */
export const receiptFolderPath = (r: YearSource & Pick<Receipt, 'area' | 'origin' | 'type'>): [string, string, string] => [
  String(filingYear(r)),
  r.area === 'purchase' || r.origin === 'received' ? 'Lieferanten' : 'Kunden',
  RECEIPT_FOLDER_TEXT[r.type],
];

/* ------------------------------------------------------------------------------- Schweizer QR-Rechnung */
export interface SwissQrBill {
  iban: string;
  creditor: string;
  /** Strasse, Ort und Land des Empfängers, eine Zeile je Eintrag */
  creditorAddress: string[];
  amount: number | null;
  currency: string;
  /** QR- oder Creditor-Referenz ohne Leerzeichen, sonst leer */
  reference: string;
  message: string;
  billInfo: string;
}
export const cleanIban = (s: string) => s.replace(/\s+/g, '').toUpperCase();
/** Prüfziffer nach ISO 13616 */
export function validIban(s: string): boolean {
  const iban = cleanIban(s);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  let rest = 0;
  for (const c of iban.slice(4) + iban.slice(0, 4)) for (const d of c >= 'A' ? String(c.charCodeAt(0) - 55) : c) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}
/** Inhalt des QR-Codes nach Swiss Payment Standards; null = kein Zahlungs-QR */
export function parseSwissQr(payload: string): SwissQrBill | null {
  const l = payload.split(/\r\n|\n|\r/).map((x) => x.trim());
  if (l[0] !== 'SPC' || !/^02\d\d$/.test(l[1] ?? '') || !validIban(l[3] ?? '')) return null;
  const structured = l[4] === 'S';
  const street = structured ? [l[6], l[7]].filter(Boolean).join(' ') : (l[6] ?? '');
  const place = structured ? [l[8], l[9]].filter(Boolean).join(' ') : (l[7] ?? '');
  const amount = l[18] ? Number(l[18]) : NaN;
  return {
    iban: cleanIban(l[3]!),
    creditor: l[5] ?? '',
    creditorAddress: [street, place, l[10] && l[10] !== 'CH' ? l[10] : ''].filter(Boolean) as string[],
    amount: Number.isFinite(amount) && amount > 0 ? amount : null,
    currency: l[19] ?? '',
    reference: ['QRR', 'SCOR'].includes(l[27] ?? '') ? (l[28] ?? '').replace(/\s+/g, '') : '',
    message: l[29] ?? '',
    billInfo: l[31] ?? '',
  };
}

const iso = (y: number, m: number, d: number): IsoDate | null => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 1990 && y <= 2099 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
};
const addDays = (d: IsoDate, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

interface BillInfo {
  number?: string;
  date?: IsoDate;
  serviceFrom?: IsoDate;
  serviceTo?: IsoDate;
  uid?: string;
  vatRates?: number[];
  termDays?: number;
}
/** Rechnungsinformationen nach Swico (S1) im QR-Code */
export function parseSwicoBillInfo(info: string): BillInfo {
  if (!info.startsWith('//S1/')) return {};
  // Schrägstrich im Wert steht als «\/»
  const parts = info.slice(5).split(/(?<!\\)\//).map((x) => x.replace(/\\([\\/])/g, '$1'));
  const out: BillInfo = {};
  const day = (s: string) => (/^\d{6}$/.test(s) ? (iso(2000 + Number(s.slice(0, 2)), Number(s.slice(2, 4)), Number(s.slice(4, 6))) ?? undefined) : undefined);
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const v = parts[i + 1]!;
    if (parts[i] === '10') out.number = v;
    if (parts[i] === '11') out.date = day(v);
    if (parts[i] === '30' && /^\d{9}$/.test(v)) out.uid = uidText(v);
    if (parts[i] === '31') [out.serviceFrom, out.serviceTo] = v.length === 12 ? [day(v.slice(0, 6)), day(v.slice(6))] : [day(v), day(v)];
    if (parts[i] === '32') out.vatRates = v.split(';').map((x) => Number(x.split(':')[0])).filter((n) => Number.isFinite(n) && n > 0);
    if (parts[i] === '40') {
      const net = v.split(';').map((x) => x.split(':').map(Number)).find((x) => x.length === 2 && x[0] === 0);
      if (net && Number.isInteger(net[1])) out.termDays = net[1];
    }
  }
  return out;
}
const uidText = (digits: string) => `CHE-${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}`;

/* ------------------------------------------------------------------------------- Beleg aus dem Text lesen */
export interface ReceiptReading {
  type: ReceiptType | null;
  /** Mahnung oder Zahlungserinnerung: keine neue Rechnung */
  reminder: boolean;
  number: string;
  date: IsoDate | null;
  dueDate: IsoDate | null;
  gross: number | null;
  currency: string;
  /** Nur gesetzt, wenn ein einziger Satz vorkommt und der Steuerbetrag im Beleg steht */
  vatPercent: number | null;
  serviceFrom: IsoDate | null;
  serviceTo: IsoDate | null;
  /** Alle UID-Nummern im Beleg, die eigene kann darunter sein */
  uids: string[];
  ibans: string[];
  reference: string;
  supplier: string;
  supplierAddress: string[];
  /** Belegtyp klar und, wo es um Geld geht, Betrag, Währung und Datum vorhanden */
  sure: boolean;
}

const MONTHS = ['jan|gen', 'feb|fév|fev', 'mär|mar|mrz', 'apr|avr', 'mai|may|mag', 'jun|juin|giu', 'jul|juil|lug', 'aug|aoû|aou|ago', 'sep|set', 'okt|oct|ott', 'nov', 'dez|dec|déc|dic'];
const MONTH_WORD = '(jan|gen|feb|fév|fev|mär|mar|mrz|apr|avr|mai|may|mag|jun|juin|giu|jul|juil|lug|aug|aoû|aou|ago|sep|set|okt|oct|ott|nov|dez|dec|déc|dic)[a-zäéû]*';
const monthNo = (w: string) => MONTHS.findIndex((m) => new RegExp(`^(${m})`, 'i').test(w)) + 1;
const DATE = `\\d{4}-\\d{2}-\\d{2}|\\d{1,2}\\.\\s?\\d{1,2}\\.\\s?(?:\\d{4}|\\d{2})(?!\\d)|\\d{1,2}/\\d{1,2}/\\d{4}|\\d{1,2}(?:\\.|er|st|nd|rd|th)?\\s+(?:de\\s+)?${MONTH_WORD}\\.?,?\\s+\\d{4}|${MONTH_WORD}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}`;

/** Ein Datum in den üblichen Schreibweisen (de, en, fr, it) */
export function readDate(s: string): IsoDate | null {
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.trim());
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[./]\s?(\d{1,2})[./]\s?(\d{4}|\d{2})$/.exec(s.trim());
  if (m) {
    const y = m[3]!.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    // 12/24/2026 kann nur amerikanisch gemeint sein
    return iso(y, Number(m[2]), Number(m[1])) ?? (s.includes('/') ? iso(y, Number(m[1]), Number(m[2])) : null);
  }
  m = new RegExp(`^(\\d{1,2})\\D*?\\s+(?:de\\s+)?${MONTH_WORD}\\D*(\\d{4})$`, 'i').exec(s.trim());
  if (m) return iso(Number(m[3]), monthNo(m[2]!), Number(m[1]));
  m = new RegExp(`^${MONTH_WORD}\\D*(\\d{1,2})\\D+(\\d{4})$`, 'i').exec(s.trim());
  return m ? iso(Number(m[3]), monthNo(m[1]!), Number(m[2])) : null;
}

/** 1'234.50, 1.234,50, 1 234.50, 1,234.50 */
export function readAmount(s: string): number | null {
  const t = s.replace(/[’'`´\s\u00a0]/g, '');
  const m = /^(\d{1,3}(?:[.,]\d{3})+|\d+)(?:([.,])(\d{2}|-|–))?$/.exec(t);
  if (!m) return null;
  const n = Number(`${m[1]!.replace(/[.,]/g, '')}.${/^\d/.test(m[3] ?? '') ? m[3] : '00'}`);
  return Number.isFinite(n) ? n : null;
}
const AMOUNT = "\\d{1,3}(?:[’'`´.,\\u00a0 ]\\d{3})*[.,](?:\\d{2}(?!\\d)|-|–)|\\d+[.,]\\d{2}(?!\\d)";
const CURRENCY = '(CHF|EUR|USD|GBP|Fr\\.|SFr\\.|€|\\$|£)';
const currencyCode = (s: string) => ({ 'FR.': 'CHF', 'SFR.': 'CHF', '€': 'EUR', $: 'USD', '£': 'GBP' })[s.toUpperCase()] ?? s.toUpperCase();

/** Bezeichnungen je Belegtyp in Deutsch, Englisch, Französisch und Italienisch */
const NOUN: Record<ReceiptType, string> = {
  credit_note: "gutschrift|stornorechnung|rechnungskorrektur|credit note|credit memo|note de crédit|avoir|nota di credito",
  order_confirmation: "auftragsbestätigung|bestellbestätigung|bestätigung (?:ihrer|der) bestellung|order confirmation|confirmation de commande|conferma d['’]ordine",
  delivery_note: 'lieferschein|delivery note|packing slip|bulletin de livraison|bon de livraison|bolla di consegna|documento di trasporto',
  quote: 'angebot|offerte|kostenvoranschlag|quotation|quote|estimate|proposal|devis|offre|offerta|preventivo',
  invoice: '(?!storno|gutschrift)(?:[a-zäöü]+-?)??(?<!ab)rechnung|tax invoice|invoice|facture|fattura|faktura',
  receipt: 'quittung|kassenbon|kassenbeleg|kaufbeleg|zahlungsbeleg|receipt|reçu|quittance|ricevuta|scontrino',
};
const REMINDER = "\\d?\\.?\\s?mahnung|zahlungserinnerung|payment reminder|reminder|rappel|sollecito(?: di pagamento)?";
const NO_WORD_BEFORE = '(?<![\\p{L}\\d])';
const NO_WORD_AFTER = '(?![\\p{L}])';
const NR = '(?:s?-?\\s?(?:nummer|nr|no|n°|nº|number|num|numéro|numero|#|id))';

/** Empfangsschein und Zahlteil weglassen: dort steht «Receipt» oder «Quittung» auf jeder Rechnung */
function withoutPaymentPart(text: string): string {
  return text
    .split('\f')
    .map((page) => {
      const at = page.search(/^[^\S\n]*(?:Empfangsschein|Récépissé|Ricevuta|Receipt)[^\S\n]+(?:Zahlteil|Section paiement|Sezione pagamento|Payment part)/im);
      return at < 0 ? page : page.slice(0, at);
    })
    .join('\f');
}

/** Wert hinter einer Bezeichnung: auf derselben Zeile, sonst auf den zwei Zeilen darunter an derselben Stelle */
function labelled(lines: string[], label: string, value: string): string | null {
  const re = new RegExp(`${NO_WORD_BEFORE}(?:${label})${NO_WORD_AFTER}`, 'iu');
  const val = new RegExp(`(?<![\\w])(?:${value})`, 'iu');
  const same = new RegExp(`^[^\\p{L}\\d]*(?:${CURRENCY}\\s*)?(${value})`, 'iu');
  for (const [i, line] of lines.entries()) {
    const m = re.exec(line);
    if (!m) continue;
    const end = m.index + m[0].length;
    const hit = same.exec(line.slice(end));
    if (hit) return hit[2]!.trim();
    for (const below of lines.slice(i + 1, i + 3)) {
      const part = below.slice(Math.max(0, m.index - 3), end + 12);
      const v = part.trim() ? val.exec(part) : null;
      if (v && v.index < m[0].length + 6) return v[0].trim();
    }
  }
  return null;
}

function readType(lines: string[], extra: string, paymentQr: boolean): { type: ReceiptType | null; reminder: boolean } {
  const heading = (noun: string) => {
    const re = new RegExp(`^\\s*(?:ihre |unsere |votre |your )?(?:${noun})${NO_WORD_AFTER}`, 'iu');
    return lines.slice(0, 60).findIndex((l) => {
      const m = re.exec(l) ?? new RegExp(`\\s{3,}(?:${noun})${NO_WORD_AFTER}`, 'iu').exec(l);
      // ein Titel ist kurz; im Fliesstext («Rechnung an folgende Adresse …») zählt das Wort nicht
      return !!m && l.trim().split(/\s{3,}/).some((x) => x.length < 60 && new RegExp(`^(?:ihre |unsere |votre |your )?(?:${noun})${NO_WORD_AFTER}`, 'iu').test(x));
    });
  };
  const inExtra = (noun: string) => new RegExp(`${NO_WORD_BEFORE}(?:${noun})${NO_WORD_AFTER}`, 'iu').test(extra);
  const types = Object.keys(NOUN) as ReceiptType[];
  const at = new Map(types.map((t) => [t, heading(NOUN[t])]));
  const reminderAt = heading(REMINDER);
  const first = Math.min(...[...at.values()].filter((x) => x >= 0), Infinity);
  if (reminderAt >= 0 && reminderAt <= first) return { type: null, reminder: true };
  const score = new Map(
    types.map((t) => {
      const h = at.get(t)!;
      return [t, (h < 0 ? 0 : h === first ? 6 : 2) + (inExtra(NOUN[t]) ? 3 : 0) + (t === 'invoice' && paymentQr ? 3 : 0)];
    }),
  );
  const [a, b] = types.map((t) => [t, score.get(t)!] as const).sort((x, y) => y[1] - x[1]);
  return { type: a![1] >= 3 && a![1] - b![1] >= 2 ? a![0] : null, reminder: false };
}

const TOTAL = [
  'rechnungsbetrag|rechnungstotal|gesamtbetrag|totalbetrag|endbetrag|zahlbetrag|zu zahlen(?:der betrag)?|zu bezahlen|gutschriftsbetrag|total inkl\\.?[^\\d]{0,25}|gesamttotal|bruttobetrag|amount due|total due|amount paid|grand total|total ttc|montant total|montant dû|total à payer|importo totale|totale da pagare|totale fattura',
  'gesamtsumme|gesamt|summe|total|totale|betrag',
];
const NOT_TOTAL = /zwischen(?:total|summe)|sub-?\s?total|sous-total|subtotale|exkl|excl|ohne mwst|netto|total ht|hors taxe|imponibile|seite|page|übertrag/i;

function readGross(lines: string[]): { amount: number; currency: string } | null {
  for (const label of TOTAL) {
    const re = new RegExp(`${NO_WORD_BEFORE}(?:${label})${NO_WORD_AFTER}`, 'iu');
    let hit: { amount: number; currency: string } | null = null;
    let currency = '';
    for (const [i, line] of lines.entries()) {
      const m = re.exec(line);
      if (!m || NOT_TOTAL.test(line)) continue;
      const rest = line.slice(m.index);
      // mehrere Beträge auf der Zeile (Netto, MWST, Total): der letzte ist das Total
      let found = [...rest.matchAll(new RegExp(`(?<![\\d.,])(?:${AMOUNT})(?!\\s?%)`, 'g'))].map((x) => readAmount(x[0])).filter((x): x is number => !!x);
      const below = lines[i + 1] ?? '';
      if (!found.length && new RegExp(`^\\s*(?:${CURRENCY}\\s*)?(?:${AMOUNT})\\s*(?:${CURRENCY})?\\s*$`, 'i').test(below)) found = [readAmount(new RegExp(AMOUNT).exec(below)![0])!];
      if (!found.length) continue;
      const cur = new RegExp(CURRENCY, 'i').exec(rest) ?? new RegExp(CURRENCY, 'i').exec(line) ?? new RegExp(CURRENCY, 'i').exec(below);
      hit = { amount: found[found.length - 1]!, currency: cur ? currencyCode(cur[1]!) : currency };
      currency = hit.currency;
    }
    if (hit) return hit;
  }
  return null;
}

function readService(lines: string[]): [IsoDate, IsoDate] | null {
  const label = new RegExp(`${NO_WORD_BEFORE}(?:leistungszeitraum|leistungsperiode|leistungsdatum|lieferdatum|abrechnungszeitraum|abrechnungsperiode|rechnungsperiode|zeitraum|periode|billing period|service period|service date|période|periodo)${NO_WORD_AFTER}`, 'iu');
  for (const line of lines) {
    const m = label.exec(line);
    if (!m) continue;
    const rest = line.slice(m.index + m[0].length);
    const dates = [...rest.matchAll(new RegExp(`(?<!\\d)(?:${DATE})`, 'giu'))].map((x) => readDate(x[0])).filter((x): x is IsoDate => !!x);
    if (dates.length) return [dates[0]!, dates[1] ?? dates[0]!];
    // «01.12. – 31.12.2026»: das erste Datum trägt kein Jahr
    const short = /(\d{1,2})\.(\d{1,2})\.\s*(?:-|–|bis)\s*(\d{1,2}\.\d{1,2}\.(\d{4}))/.exec(rest);
    const q = /(?:q\s?([1-4])|([1-4])\.\s?quartal)\D{0,3}(\d{4})/i.exec(rest);
    const mon = new RegExp(`${MONTH_WORD}\\.?\\s+(\\d{4})`, 'i').exec(rest);
    const year = /^[^\d]{0,4}(20\d{2})\s*$/.exec(rest);
    const span = (y: number, a: number, b: number): [IsoDate, IsoDate] => [iso(y, a, 1)!, new Date(Date.UTC(y, b, 0)).toISOString().slice(0, 10)];
    if (short) {
      const from = iso(Number(short[4]), Number(short[2]), Number(short[1]));
      const to = readDate(short[3]!);
      if (from && to) return [from, to];
    }
    if (q) return span(Number(q[3]), Number(q[1] ?? q[2]) * 3 - 2, Number(q[1] ?? q[2]) * 3);
    if (mon) return span(Number(mon[2]), monthNo(mon[1]!), monthNo(mon[1]!));
    if (year) return span(Number(year[1]), 1, 12);
  }
  return null;
}

const DOC_TOKEN = '(?=[\\p{L}\\d./_-]*\\d)[\\p{L}\\d][\\p{L}\\d./_-]{1,39}';
const MONEY_TYPES: (ReceiptType | null)[] = ['invoice', 'credit_note', 'receipt'];

/**
 * Liest einen Beleg aus seinem Text (`pdftotext -layout` oder Texterkennung), dem Dateinamen, dem Betreff und dem QR-Code.
 * Angaben im QR-Code gehen dem Text vor.
 */
export function readReceipt(input: { text: string; fileName?: string; subject?: string; qr?: SwissQrBill | null }): ReceiptReading {
  const qr = input.qr ?? null;
  const info = parseSwicoBillInfo(qr?.billInfo ?? '');
  const lines = withoutPaymentPart(input.text).split(/[\n\f]/).map((l) => l.replace(/\t/g, '    ').trimEnd()).filter((l) => l.trim());
  const extra = `${(input.fileName ?? '').replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ')}\n${input.subject ?? ''}`;
  const { type, reminder } = readType(lines, extra, !!qr);

  const nouns = type ? NOUN[type] : NOUN.invoice;
  const token = (v: string | null) => (v && !readDate(v.replace(/[.,]$/, '')) ? v.replace(/[./_-]+$/, '') : '');
  const number =
    info.number ||
    token(labelled(lines, `(?:${nouns})\\s?${NR}\\.?`, DOC_TOKEN)) ||
    token(labelled(lines, `(?:document|beleg|dokument)${NR}\\.?`, DOC_TOKEN)) ||
    token(new RegExp(`^\\s*(?:${nouns})\\s+(${DOC_TOKEN})`, 'iu').exec(lines.find((l) => new RegExp(`^\\s*(?:${nouns})\\s+${DOC_TOKEN}`, 'iu').test(l)) ?? '')?.[1] ?? null);

  const dateValue = (label: string) => {
    const v = labelled(lines, label, DATE);
    return v ? readDate(v) : null;
  };
  const date =
    info.date ??
    dateValue(`(?:${nouns})s?-?\\s?datum|(?:invoice|quote|order|receipt|issue) date|date of issue|date paid|date (?:de|d['’]) ?(?:facture|facturation|émission)|data (?:fattura|emissione)|ausstellungsdatum|belegdatum|datum|date|data`) ??
    // Ort und Datum im Briefkopf («Zürich, 24. Dezember 2026»)
    readDate(new RegExp(`^\\s*[\\p{L}. -]{2,30},\\s+(?:den\\s+)?(${DATE})\\s*$`, 'iu').exec(lines.slice(0, 40).find((l) => new RegExp(`^\\s*[\\p{L}. -]{2,30},\\s+(?:den\\s+)?(?:${DATE})\\s*$`, 'iu').test(l)) ?? '')?.[1] ?? '');

  const days = new RegExp("(?:zahlbar|zahlungsfrist|zahlungsziel|zahlungsbedingungen?|konditionen|payment terms?|payable|conditions? de paiement|payable (?:à|dans))[^\\n]{0,30}?(\\d{1,3})\\s*(?:tage|days|jours|giorni)|(\\d{1,3})\\s*(?:tage|days|jours|giorni)\\s*(?:netto|rein netto|net)", 'i').exec(lines.join('\n'));
  const term = info.termDays ?? (days ? Number(days[1] ?? days[2]) : null);
  const dueDate = dateValue('fällig(?:keit|keitsdatum)?(?: am| per| bis)?|zahlbar (?:bis|per)(?: zum)?|zu (?:be)?zahlen bis(?: zum)?|due date|date due|due(?: on| by)?|payable by|échéance|date d[\'’]échéance|payable jusqu[\'’]au|scadenza') ?? (date && term !== null ? addDays(date, term) : null);

  const total = readGross(lines);
  const gross = qr?.amount ?? total?.amount ?? null;
  const currency = qr?.currency || total?.currency || (gross !== null ? (new RegExp(`(?<![\\p{L}])(CHF|EUR|USD|GBP)(?![\\p{L}])`, 'u').exec(lines.join('\n'))?.[1] ?? '') : '');

  const taxLines = lines.filter((l) => /mwst|mehrwertsteuer|ust\b|umsatzsteuer|\btva\b|\biva\b|\bvat\b/i.test(l));
  const rates = [...new Set([...(info.vatRates ?? []), ...taxLines.flatMap((l) => [...l.matchAll(/(\d{1,2}(?:[.,]\d{1,2})?)\s?%/g)].map((m) => Number(m[1]!.replace(',', '.'))))])].filter((x) => x > 0 && x < 30);
  const tax = rates.length === 1 && gross !== null ? (gross * rates[0]!) / (100 + rates[0]!) : null;
  const amounts = taxLines.flatMap((l) => [...l.matchAll(new RegExp(AMOUNT, 'g'))].map((m) => readAmount(m[0])));
  const vatPercent = tax !== null && amounts.some((a) => a !== null && Math.abs(a - tax) <= 0.06) ? rates[0]! : null;

  const service = info.serviceFrom ? ([info.serviceFrom, info.serviceTo ?? info.serviceFrom] as const) : readService(lines);
  const uids = [...new Set([...(info.uid ? [info.uid] : []), ...[...input.text.matchAll(/CHE[-\s]?(\d{3})[.\s]?(\d{3})[.\s]?(\d{3})/g)].map((m) => uidText(m[1]! + m[2]! + m[3]!))])];
  const ibans = [...new Set([...(qr ? [qr.iban] : []), ...[...input.text.matchAll(/\b[A-Z]{2}\d{2}(?:[ \u00a0]?[A-Z0-9]{4}){3,7}(?:[ \u00a0]?[A-Z0-9]{1,3})?\b/g)].map((m) => cleanIban(m[0])).filter(validIban)])];

  return {
    type,
    reminder,
    number: number.slice(0, 80),
    date,
    dueDate: dueDate && date && dueDate < date ? null : dueDate,
    gross,
    currency,
    vatPercent,
    serviceFrom: service?.[0] ?? null,
    serviceTo: service && service[1] >= service[0] ? service[1] : (service?.[0] ?? null),
    uids,
    ibans,
    reference: qr?.reference ?? '',
    supplier: qr?.creditor ?? '',
    supplierAddress: qr?.creditorAddress ?? [],
    sure: !!type && !!date && (!MONEY_TYPES.includes(type) || (gross !== null && !!currency)),
  };
}

/** Anbieter, bei denen die Domain nichts über den Absender sagt */
const FREEMAIL = /^(gmail|googlemail|gmx|bluewin|hotmail|outlook|live|yahoo|icloud|me|mac|sunrise|hispeed|web|aol|proton|protonmail|pm|swissonline)\.[a-z.]+$/i;
/** Domain für die Zuordnung eines Lieferanten, null bei Gratisanbietern */
export function senderDomain(address: string): string | null {
  const d = isEmail(address) ? address.split('@')[1]!.toLowerCase() : '';
  return d && !FREEMAIL.test(d) ? d : null;
}
