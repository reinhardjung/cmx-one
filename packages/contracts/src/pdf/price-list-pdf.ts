import type { Contact, ReceiptPrintSettings } from '../domain';
import { priceListGroups, type PriceList, type PriceListArticle } from '../price-list';
import { swissNumber } from '../rules';
import { A4, mm, PdfDocument, textWidth, wrapText, type PdfColor } from './pdf-writer';
import { contactColumn, letterheadLines, websiteUri } from './receipt-build';
import { baseline as base, drawLetterhead, type ReceiptPdfLogo } from './receipt-pdf';

/** Preisliste für Kunden (Regel 168) im Aussehen der Belege: gleicher Briefkopf, gleiche Schrift und Linien, Artikel nach Kategorie. */
export interface PriceListPdfContext {
  /** „Unsere Firma / Belegaussteller“ */
  issuer: Contact | null;
  logo: ReceiptPdfLogo | null;
  lookupLabel: (id: string | null | undefined) => string;
  /** formatiertes Datum */
  date: string;
  print: ReceiptPrintSettings | undefined;
}

const X0 = 22.5;
const X1 = A4.width - 22.5;
const CW = X1 - X0;
const TOPN = 75;
const BOTTOM = A4.height - 67.5;
const LH = 10.8;
const LINE: PdfColor = [0.82, 0.82, 0.82];
const SOFT: PdfColor = [0.35, 0.35, 0.35];
const DESCRIPTION_MAX = 220;

const short = (s: string) => (s.length <= DESCRIPTION_MAX ? s : `${s.slice(0, DESCRIPTION_MAX).replace(/\s+\S*$/, '')} …`);

/** Ob und wie viel MWST dazukommt; Verkaufspreise in CMX One sind immer ohne MWST */
export function priceListNote(l: PriceList): string {
  const currencies = [...new Set(l.articles.map((a) => a.currency))];
  const rates = [...new Set(l.articles.map((a) => a.vatPercent))];
  const all = currencies.length === 1 ? `Alle Preise in ${currencies[0]}` : 'Alle Preise';
  return rates.length === 1 && rates[0]! > 0 ? `${all}, zuzüglich ${swissNumber(rates[0]!, 0)} % MWST.` : `${all}${currencies.length === 1 ? ',' : ''} ohne MWST.`;
}

export function renderPriceListPdf(l: PriceList, ctx: PriceListPdfContext): Uint8Array {
  const lines = ctx.issuer ? letterheadLines(ctx.issuer, ctx.lookupLabel) : [];
  const doc = new PdfDocument({ title: 'Preisliste', author: lines[0] });
  let page = doc.addPage();
  const headBottom = drawLetterhead(page, { lines, contact: contactColumn(ctx.issuer), logo: ctx.logo, logoUri: ctx.issuer ? websiteUri(ctx.issuer.website) : null });

  let y = Math.max(headBottom + mm(12), mm(48));
  page.text(X0, base(y, 15), 'Preisliste', { size: 15, font: 'bold' });
  page.text(X1, base(y + 6, 9), ctx.date, { size: 9, align: 'right' });
  y += 18 + mm(5);

  const oneCurrency = new Set(l.articles.map((a) => a.currency)).size === 1 ? l.articles[0]!.currency : '';
  const priceText = (a: PriceListArticle, n: number) => `${oneCurrency ? '' : `${a.currency} `}${swissNumber(n)}`;
  const rows = l.articles.flatMap((a) => a.rows.map((r) => ({ ...r, text: priceText(a, r.price) })));
  const HEAD = { number: 'Artikel-Nr.', unit: 'Einheit', price: `Preis ${oneCurrency}`.trim() };
  const fit = (head: string, values: string[], max: number) => Math.min(max, Math.max(textWidth(head, 9, 'bold'), ...values.map((v) => textWidth(v, 9)))) + 12;
  const numberW = fit(HEAD.number, rows.map((r) => r.number), mm(38));
  const unitW = fit(HEAD.unit, rows.map((r) => r.unit), mm(34));
  const priceW = fit(HEAD.price, rows.map((r) => r.text), mm(45));
  const labelX = X0 + numberW;
  const labelW = CW - numberW - unitW - priceW - 12;
  const unitX = X1 - priceW - unitW;

  const drawHead = () => {
    page.text(X0 + 6, base(y + 4.5, 9), HEAD.number, { size: 9, font: 'bold' });
    page.text(labelX + 6, base(y + 4.5, 9), 'Artikel', { size: 9, font: 'bold' });
    page.text(unitX + 6, base(y + 4.5, 9), HEAD.unit, { size: 9, font: 'bold' });
    page.text(X1 - 6, base(y + 4.5, 9), HEAD.price, { size: 9, font: 'bold', align: 'right' });
    y += 9 + LH;
    page.line(X0, y, X1, y, { width: 0.75 });
  };
  /** true = neue Seite begonnen */
  const ensure = (h: number) => {
    if (y + h <= BOTTOM) return false;
    page = doc.addPage();
    y = TOPN;
    drawHead();
    return true;
  };

  /** Preiszeile; indent: Variante unter ihrem Artikel */
  const line = (r: (typeof rows)[number], label: string[], bold: boolean, indent: number) => {
    const number = wrapText(r.number, numberW - 12, 9);
    const unit = wrapText(r.unit, unitW - 12, 9);
    const put = (x: number, t: string[], font: 'bold' | 'regular' = 'regular') => t.forEach((s, i) => page.text(x, base(y + i * LH, 9), s, { size: 9, font }));
    put(X0 + 6, number);
    put(labelX + 6 + indent, label, bold ? 'bold' : 'regular');
    put(unitX + 6, unit);
    page.text(X1 - 6, base(y, 9), r.text, { size: 9, align: 'right' });
    y += Math.max(number.length, unit.length, label.length) * LH;
  };
  const lineHeight = (r: (typeof rows)[number], label: string[]) => Math.max(wrapText(r.number, numberW - 12, 9).length, wrapText(r.unit, unitW - 12, 9).length, label.length) * LH;

  const drawArticle = (a: PriceListArticle, category: string) => {
    const single = a.rows.length === 1;
    const title = wrapText(a.fullTitle, labelW, 9, 'bold');
    const text = a.description ? wrapText(short(a.description), labelW, 8.25) : [];
    const prices = a.rows.map((r) => ({ ...r, text: priceText(a, r.price) }));
    const names = prices.map((r) => wrapText(r.name || r.number, labelW - 9, 9));
    const textH = text.length ? 1.5 + text.length * 9.9 : 0;
    const topH = 5 + (single ? lineHeight(prices[0]!, title) : title.length * LH) + textH;
    // Kategorie, Artikel und seine erste Variante bleiben zusammen
    const catH = category ? 12 + 13 + 5 : 0;
    ensure(catH + topH + (single ? 5 : 3 + lineHeight(prices[0]!, names[0]!) + 5));
    if (category) {
      y += 12;
      page.text(X0 + 6, base(y, 10.5), category, { size: 10.5, font: 'bold' });
      y += 13 + 5;
      page.line(X0, y, X1, y, { width: 0.75, color: [0.6, 0.6, 0.6] });
    }
    y += 5;
    if (single) line(prices[0]!, title, true, 0);
    else
      for (const t of title) {
        page.text(labelX + 6, base(y, 9), t, { size: 9, font: 'bold' });
        y += LH;
      }
    if (text.length) y += 1.5;
    for (const t of text) {
      page.text(labelX + 6, base(y, 8.25), t, { size: 8.25, color: SOFT });
      y += 9.9;
    }
    if (!single)
      prices.forEach((r, i) => {
        if (ensure(3 + lineHeight(r, names[i]!) + 5)) {
          y += 5;
          page.text(labelX + 6, base(y, 9), title[0]!, { size: 9, font: 'bold' });
          y += LH;
        }
        y += 3;
        line(r, names[i]!, false, 9);
      });
    y += 5;
    page.line(X0, y, X1, y, { width: 0.5, color: LINE });
  };

  drawHead();
  const groups = priceListGroups(l);
  for (const g of groups) g.articles.forEach((a, i) => drawArticle(a, i ? '' : g.category || (groups.length > 1 ? 'Weitere Artikel' : '')));

  const vat = ctx.issuer?.vatNumber.trim();
  const taxable = l.articles.some((a) => a.vatPercent > 0);
  const notes = [priceListNote(l), taxable ? (vat ? `MWST-Nr: ${vat}` : '') : (ctx.print?.exemptNote ?? '')].filter(Boolean).flatMap((t) => wrapText(t, CW, 8.25));
  if (y + 15 + notes.length * 9.9 > BOTTOM) {
    page = doc.addPage();
    y = TOPN;
  }
  y += 15;
  for (const t of notes) {
    page.text(X0, base(y, 8.25), t, { size: 8.25 });
    y += 9.9;
  }
  // Folgeseiten wie bei den Belegen: Titel als Kopfzeile
  doc.pages.forEach((p, i) => i > 0 && p.text(50, 63.8, `Preisliste ${ctx.date}`, { size: 11, font: 'bold', color: [0.1, 0.1, 0.1] }));
  return doc.toBytes();
}
