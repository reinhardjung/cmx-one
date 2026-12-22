/**
 * Verträge und Abos (20.12.2026, Reiny): je Kontakt ein Vertrag über einen oder mehrere Abo-Artikel (z. B. Attika,
 * Concierge, Chalet), jeder mit Menge und Preis pro Monat; Laufzeit, Kündigung, Zahlung und Jahresrabatt gelten für
 * den ganzen Vertrag, je Periode entsteht eine Rechnung mit allen Positionen (22.12.2026). Zahlung monatlich oder jährlich im Voraus; jährlich mit Jahresrabatt in geschenkten Monaten (Standard:
 * 12 für 11). Kündigung: monatlich auf Ende der laufenden Periode, jährlich mit Frist (Standard 3 Monate) auf Ende
 * des Vertragsjahres. Der Rechnungslauf erstellt fällige Rechnungen als Entwurf (Belege) und rückt das Datum der
 * nächsten Rechnung um eine Periode vor. Reine Funktionen – gemeinsam für Server und Mock.
 */
import type { Id, IsoDate, RecordMeta } from './common';
import type { Note } from './domain';
import { addDays } from './dashboards';
import type { ArticleBilling, ReceiptPosition } from './domain';
import { DEFAULT_VAT_PERCENT, positionTotal, round2 } from './rules';

export type AgreementInterval = 'month' | 'year';
export type AgreementState = 'active' | 'cancelled' | 'ended';

/** Artikel eines Vertrags */
export interface AgreementPosition {
  id: Id;
  /** Text auf der Rechnung; beim Wählen eines Artikels dessen Titel, leer = Bezeichnung des Vertrags */
  title: string;
  /** Abo-Artikel (Abrechnung „Abo“) */
  articleId: Id | null;
  quantity: number;
  /** Preis je Einheit und Monat (ohne MWST) */
  monthlyPrice: number;
  /** MWST-Satz in %, null = Satz des Artikels bzw. Standard */
  vatPercent: number | null;
}

export interface Agreement extends RecordMeta {
  /** Automatisch vergeben, Format VT-JJ-NNNN (z. B. VT-26-0001) */
  number: string;
  title: string;
  contactId: Id | null;
  positions: AgreementPosition[];
  interval: AgreementInterval;
  /** Jahresrabatt: geschenkte Monate bei jährlicher Zahlung (0–6), z. B. Websites und Concierge 12 für 11 */
  freeMonths: number;
  /** Jahresrabatt in % bei jährlicher Zahlung (0–50), Standard 10 % für alle anderen Dienste (Reiny 20.12.2026) */
  discountPercent: number;
  startDate: IsoDate;
  /** Kündigungsfrist in Monaten vor Ende der Periode (monatlich üblich 0, jährlich 3) */
  noticeMonths: number;
  /** Kündigung eingegangen am */
  cancelledOn: IsoDate | null;
  /** Letzter Tag der Leistung (bei Kündigung berechnet, änderbar) */
  endDate: IsoDate | null;
  /** Beginn der nächsten zu verrechnenden Periode; null = nichts mehr zu verrechnen */
  nextInvoiceDate: IsoDate | null;
  /** Rechnungslauf erstellt fällige Rechnungen automatisch (als Entwurf) */
  autoInvoice: boolean;
  /** Rechnungen des Rechnungslaufs gleich per E-Mail versenden statt als Entwurf (Reiny 20.12.2026: pro Vertrag wählbar) */
  autoSend: boolean;
  /** Zahlungsfrist in Tagen */
  paymentDays: number;
  /** Kachel „Interne Notizen“ (Regel 106); nur fürs Team, nie für Kunden */
  notes?: Note[];
  responsibleUserId: Id | null;
  /** berechnet (nur lesend): aktiv, gekündigt, beendet */
  state?: AgreementState;
  /** berechnet: Betrag je Periode ohne MWST */
  periodAmount?: number;
}
export type AgreementInput = Omit<Agreement, keyof RecordMeta | 'number' | 'state' | 'periodAmount'>;

/** Verrechnete Periode eines Vertrags */
export interface AgreementInvoice {
  receiptId: Id;
  number: string;
  from: IsoDate;
  to: IsoDate;
  status: string;
}

export const AGREEMENT_INTERVAL_TEXT: Record<AgreementInterval, string> = { month: 'monatlich', year: 'jährlich' };
export const AGREEMENT_STATE_TEXT: Record<AgreementState, string> = { active: 'aktiv', cancelled: 'gekündigt', ended: 'beendet' };

export const emptyAgreementPosition = (id: Id): AgreementPosition => ({ id, title: '', articleId: null, quantity: 1, monthlyPrice: 0, vatPercent: null });

export const emptyAgreement = (today: IsoDate, positionId: Id = 'new'): AgreementInput => ({
  title: '',
  contactId: null,
  positions: [emptyAgreementPosition(positionId)],
  interval: 'month',
  freeMonths: 0,
  discountPercent: 10,
  startDate: today,
  noticeMonths: 0,
  cancelledOn: null,
  endDate: null,
  nextInvoiceDate: firstBilledDate(today, 'month'),
  autoInvoice: true,
  autoSend: false,
  paymentDays: 30,
  notes: [],
  responsibleUserId: null,
});

/* ------------------------------------------------------------------------------------- Datum */

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
export const isIsoDate = (s: unknown): s is IsoDate => typeof s === 'string' && ISO_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

const parts = (d: IsoDate) => d.split('-').map(Number) as [number, number, number];
const fmt = (y: number, m: number, day: number) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Monate addieren; der Tag bleibt, wird aber auf das Monatsende gekürzt (31.1. + 1 Monat = 28./29.2.). */
export function addMonths(d: IsoDate, months: number): IsoDate {
  const [y, m, day] = parts(d);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return fmt(ny, nm, Math.min(day, daysIn(ny, nm)));
}


export const periodMonths = (interval: AgreementInterval) => (interval === 'year' ? 12 : 1);

const firstOfNextMonth = (d: IsoDate): IsoDate => { const [y, m] = parts(d); return m === 12 ? fmt(y + 1, 1, 1) : fmt(y, m + 1, 1); };

/**
 * Erste verrechnete Periode (Reiny 20.12.2026): Monatsabos laufen in Kalendermonaten; ein angebrochener erster Monat
 * ist kostenlos, verrechnet wird ab dem nächsten 1. Jahresabos beginnen am Vertragsbeginn.
 */
export function firstBilledDate(startDate: IsoDate, interval: AgreementInterval): IsoDate {
  if (interval === 'year' || !isIsoDate(startDate)) return startDate;
  return parts(startDate)[2] === 1 ? startDate : firstOfNextMonth(startDate);
}

/** Beginn der Periode nach der an `from` beginnenden: monatlich der nächste 1., jährlich ein Jahr später. */
export const nextPeriodStart = (interval: AgreementInterval, from: IsoDate): IsoDate => (interval === 'month' ? firstOfNextMonth(from) : addMonths(from, 12));

/** Periode, die an `from` beginnt: [from, Ende] (Ende = Tag vor dem Beginn der nächsten Periode). */
export function periodOf(a: Pick<Agreement, 'interval' | 'endDate'>, from: IsoDate): { from: IsoDate; to: IsoDate } {
  const to = addDays(nextPeriodStart(a.interval, from), -1);
  return { from, to: a.endDate && a.endDate < to ? a.endDate : to };
}

/** Tag der Rechnungsstellung (Reiny 20.12.2026): am 20. des Monats vor Periodenbeginn, damit bis zum 1. bezahlt ist. */
export function agreementInvoiceDate(periodFrom: IsoDate): IsoDate {
  const [y, m] = parts(periodFrom);
  return m === 1 ? fmt(y - 1, 12, 20) : fmt(y, m - 1, 20);
}

/** Fälligkeit: am Periodenbeginn; wird die Rechnung erst nach dem 20. des Vormonats erstellt, gilt die Zahlungsfrist. */
export function agreementDueDate(periodFrom: IsoDate, receiptDate: IsoDate, paymentDays: number): IsoDate {
  return receiptDate <= agreementInvoiceDate(periodFrom) ? periodFrom : addDays(receiptDate, paymentDays);
}

/* ------------------------------------------------------------------------------------- Beträge */

/** Verrechnete Monate je Periode: monatlich 1, jährlich 12 minus geschenkte Monate. */
export const billedMonths = (a: Pick<Agreement, 'interval' | 'freeMonths'>) => (a.interval === 'year' ? 12 - Math.max(0, Math.min(6, a.freeMonths)) : 1);

/** Rabatt in % auf die Rechnung (nur jährlich) */
export const agreementDiscount = (a: Pick<Agreement, 'interval' | 'discountPercent'>) => (a.interval === 'year' ? Math.max(0, Math.min(50, a.discountPercent ?? 0)) : 0);

type AgreementAmounts = Pick<Agreement, 'interval' | 'freeMonths' | 'discountPercent'>;
/** Betrag, Menge und Rabatt einer Position je Periode – so stehen sie auch auf der Rechnung */
const billedLine = (a: AgreementAmounts, p: AgreementPosition) => ({ quantity: p.quantity, unitPrice: round2(p.monthlyPrice * billedMonths(a)), discountPercent: agreementDiscount(a) || null });

/** Betrag einer Position je Periode ohne MWST */
export const agreementPositionAmount = (a: AgreementAmounts, p: AgreementPosition): number => positionTotal({ kind: 'article', ...billedLine(a, p) } as ReceiptPosition);

/** Betrag je Periode ohne MWST: Summe der gerundeten Positionen, gleich wie auf der Rechnung */
export const agreementPeriodAmount = (a: AgreementAmounts & Pick<Agreement, 'positions'>): number => round2(a.positions.reduce((s, p) => s + agreementPositionAmount(a, p), 0));

/** Im Vertrag wählbar sind nur Artikel mit Abrechnung „Abo“ (Reiny 22.12.2026); Einmaliges gehört auf einen Beleg. */
export const isAgreementArticle = (a: { billing: ArticleBilling }): boolean => a.billing === 'subscription';

/** Text der Rechnungsposition, z. B. „Attika · Jahresabo 2027 (12 Monate, 1 Monat geschenkt)“ */
export function agreementPositionText(a: Pick<Agreement, 'title' | 'interval' | 'freeMonths'> & { discountPercent?: number }, period: { from: IsoDate; to: IsoDate }): string {
  const d = (x: IsoDate) => { const [y, m, day] = parts(x); return `${day}.${m}.${y}`; };
  if (a.interval === 'month') return `${a.title} · ${d(period.from)}–${d(period.to)}`;
  const free = billedMonths(a) < 12 ? `, ${12 - billedMonths(a)} ${12 - billedMonths(a) === 1 ? 'Monat' : 'Monate'} geschenkt` : '';
  const pct = a.discountPercent ? `, ${a.discountPercent} % Rabatt` : '';
  return `${a.title} · Jahresabo ${d(period.from)}–${d(period.to)} (12 Monate${free}${pct})`;
}

/** Positionen der Rechnung für eine Periode; `articleVat` liefert den MWST-Satz des Artikels (null = Standard). */
export function agreementReceiptPositions(
  a: AgreementAmounts & Pick<Agreement, 'number' | 'title' | 'positions'>,
  period: { from: IsoDate; to: IsoDate },
  articleVat: (articleId: Id) => number | null,
  newId: () => Id = () => '',
): ReceiptPosition[] {
  return a.positions.map((p) => ({
    id: newId(),
    kind: 'article',
    title: agreementPositionText({ ...a, title: p.title.trim() || a.title }, period).slice(0, 300),
    articleId: p.articleId,
    variantId: null,
    serverId: null,
    ...billedLine(a, p),
    vatPercent: p.vatPercent ?? (p.articleId ? articleVat(p.articleId) : null) ?? DEFAULT_VAT_PERCENT,
    note: `Vertrag ${a.number}${a.interval === 'year' ? ` · ${billedMonths(a)} von 12 Monaten verrechnet` : ''}`,
  }));
}

/* ------------------------------------------------------------------------------------- Kündigung */

/**
 * Frühestes Vertragsende bei Kündigung am `cancelledOn`: Ende der ersten Periode (ab Vertragsbeginn gerechnet), deren
 * Ende mindestens `noticeMonths` Monate nach der Kündigung liegt. Monatlich ohne Frist = Ende der laufenden Periode.
 */
export function earliestEnd(a: Pick<Agreement, 'interval' | 'startDate' | 'noticeMonths'>, cancelledOn: IsoDate): IsoDate {
  const step = periodMonths(a.interval);
  let k = 1;
  // Periodenende direkt berechnen statt zu zählen (lange Verträge)
  if (cancelledOn > a.startDate) {
    const [sy, sm] = parts(a.startDate);
    const [cy, cm] = parts(cancelledOn);
    k = Math.max(1, Math.floor(((cy - sy) * 12 + (cm - sm)) / step) - 1);
  }
  for (;; k++) {
    const end = addDays(addMonths(a.startDate, k * step), -1);
    if (addMonths(cancelledOn, a.noticeMonths) <= end) return end;
  }
}

/** Nächster Kündigungstermin ab heute: bis wann gekündigt werden muss und auf welches Ende. */
export function nextNoticeDeadline(a: Pick<Agreement, 'interval' | 'startDate' | 'noticeMonths'>, today: IsoDate): { deadline: IsoDate; end: IsoDate } {
  const end = earliestEnd(a, today);
  return { deadline: addMonths(end, -a.noticeMonths), end };
}

export function agreementState(a: Pick<Agreement, 'endDate' | 'cancelledOn'>, today: IsoDate): AgreementState {
  if (a.endDate && a.endDate < today) return 'ended';
  if (a.endDate || a.cancelledOn) return 'cancelled';
  return 'active';
}

/* ------------------------------------------------------------------------------------- Prüfung */

export type AgreementIssue = { field: string; message: string };

export function agreementIssues(a: AgreementInput): AgreementIssue[] {
  const e: AgreementIssue[] = [];
  if (!a.title.trim()) e.push({ field: 'title', message: 'Bezeichnung ist erforderlich.' });
  if (!a.contactId) e.push({ field: 'contactId', message: 'Für einen Vertrag einen Kunden wählen.' });
  if (!a.positions.length) e.push({ field: 'positions', message: 'Mindestens ein Artikel ist erforderlich.' });
  a.positions.forEach((p, i) => {
    if (!p.articleId && !p.title.trim()) e.push({ field: `positions.${i}.articleId`, message: 'Artikel wählen.' });
    if (!(p.quantity > 0)) e.push({ field: `positions.${i}.quantity`, message: 'Menge muss grösser als 0 sein.' });
    if (!(p.monthlyPrice >= 0)) e.push({ field: `positions.${i}.monthlyPrice`, message: 'Preis darf nicht negativ sein.' });
    if (p.vatPercent !== null && !(p.vatPercent >= 0 && p.vatPercent <= 100)) e.push({ field: `positions.${i}.vatPercent`, message: 'MWST-Satz zwischen 0 und 100 %.' });
  });
  if (a.interval !== 'month' && a.interval !== 'year') e.push({ field: 'interval', message: 'Zahlung monatlich oder jährlich wählen.' });
  if (!Number.isInteger(a.freeMonths) || a.freeMonths < 0 || a.freeMonths > 6) e.push({ field: 'freeMonths', message: 'Geschenkte Monate: 0 bis 6.' });
  if (!(a.discountPercent >= 0 && a.discountPercent <= 50)) e.push({ field: 'discountPercent', message: 'Jahresrabatt: 0 bis 50 %.' });
  if (a.interval === 'year' && a.freeMonths > 0 && a.discountPercent > 0) e.push({ field: 'discountPercent', message: 'Entweder geschenkte Monate oder Rabatt in %, nicht beides.' });
  if (!Number.isInteger(a.noticeMonths) || a.noticeMonths < 0 || a.noticeMonths > 12) e.push({ field: 'noticeMonths', message: 'Kündigungsfrist: 0 bis 12 Monate.' });
  if (!Number.isInteger(a.paymentDays) || a.paymentDays < 0 || a.paymentDays > 365) e.push({ field: 'paymentDays', message: 'Zahlungsfrist: 0 bis 365 Tage.' });
  if (!isIsoDate(a.startDate)) e.push({ field: 'startDate', message: 'Vertragsbeginn ist erforderlich.' });
  for (const f of ['cancelledOn', 'endDate', 'nextInvoiceDate'] as const) if (a[f] !== null && !isIsoDate(a[f])) e.push({ field: f, message: 'Ungültiges Datum.' });
  if (isIsoDate(a.startDate) && a.endDate && a.endDate < a.startDate) e.push({ field: 'endDate', message: 'Vertragsende liegt vor dem Beginn.' });
  if (isIsoDate(a.startDate) && a.nextInvoiceDate && a.nextInvoiceDate < a.startDate) e.push({ field: 'nextInvoiceDate', message: 'Nächste Rechnung liegt vor dem Vertragsbeginn.' });
  return e;
}

/**
 * Neu gewählte Artikel müssen Abos sein. Was schon im Vertrag stand (`before`), bleibt – auch wenn der Artikel kein Abo
 * ist oder inzwischen anders abgerechnet wird.
 */
export function agreementArticleIssues(positions: AgreementPosition[], before: AgreementPosition[], billingOf: (articleId: Id) => ArticleBilling | undefined): AgreementIssue[] {
  const known = new Set(before.map((p) => p.articleId));
  return positions.flatMap((p, i) => {
    const billing = p.articleId && !known.has(p.articleId) ? billingOf(p.articleId) : undefined;
    return billing && !isAgreementArticle({ billing }) ? [{ field: `positions.${i}.articleId`, message: 'Nur Artikel mit Abrechnung „Abo“. Einmaliges gehört auf einen Beleg.' }] : [];
  });
}

/**
 * Fällige Perioden (Rechnungstag bis einschliesslich `today`, siehe agreementInvoiceDate) (höchstens `max`, z. B. nach längerem Stillstand): je Periode Beginn
 * und Ende sowie das danach geltende Datum der nächsten Rechnung (null = Vertrag zu Ende verrechnet).
 */
export function duePeriods(a: Pick<Agreement, 'interval' | 'endDate' | 'nextInvoiceDate' | 'autoInvoice'>, today: IsoDate, max = 12): { from: IsoDate; to: IsoDate; next: IsoDate | null }[] {
  const out: { from: IsoDate; to: IsoDate; next: IsoDate | null }[] = [];
  let cur = a.nextInvoiceDate;
  while (cur && agreementInvoiceDate(cur) <= today && out.length < max) {
    if (a.endDate && cur > a.endDate) break;
    const p = periodOf(a, cur);
    const n = nextPeriodStart(a.interval, cur);
    const next = a.endDate && n > a.endDate ? null : n;
    out.push({ ...p, next });
    cur = next;
  }
  return out;
}

/** Nummer VT-JJ-NNNN */
export const formatAgreementNumber = (n: number, year: number) => `VT-${String(year % 100).padStart(2, '0')}-${String(n).padStart(4, '0')}`;
