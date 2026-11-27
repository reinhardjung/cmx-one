import type { PaymentPart } from './payment';
import { A4, BLACK, GRAY, LIGHT, mm, PdfDocument, WHITE, wrapText, type PdfPage } from './pdf-writer';
import { qrMatrix } from './qr';

/**
 * Beleg als echtes PDF (G03, erster Schritt ohne QR-Rechnung). Eingabe ist bereits aufgelöst
 * (Namen, Beschriftungen, formatierte Daten), damit Frontend Edition und Server dasselbe Layout nutzen.
 */
export interface ReceiptPdfRow {
  kind: 'section' | 'item' | 'text';
  pos: number;
  label: string;
  /** Zusatzzeilen grau (z. B. Hostname, Notiz) */
  sub: string[];
  quantity: string;
  unitPrice: string;
  total: string;
}

export interface ReceiptPdfData {
  typeLabel: string;
  number: string;
  receiptDate: string;
  dueDate: string | null;
  issuer: { name: string; lines: string[]; vatNumber: string | null } | null;
  recipientLines: string[];
  subject: string;
  introText: string;
  rows: ReceiptPdfRow[];
  net: string;
  vatLines: { label: string; amount: string }[];
  totalLabel: string;
  total: string;
  paymentTerms: string;
  bankLine: string | null;
  /** Zahlungs-QR (Swiss QR-Rechnung oder EPC-QR), sonst null */
  payment?: PaymentPart | null;
}

const L = mm(20);
const R = A4.width - mm(20);
const BOTTOM = A4.height - mm(22);
const COL = { pos: L, label: L + mm(12), qty: L + mm(118), price: L + mm(143), total: R };
const LABEL_W = mm(88);

export function renderReceiptPdf(d: ReceiptPdfData): Uint8Array {
  const doc = new PdfDocument({ title: `${d.typeLabel} ${d.number}`.trim(), author: d.issuer?.name });
  let page = doc.addPage();
  let y = mm(20);

  // Kopf: Aussteller links, Belegart/Nummer/Daten rechts
  const iss = d.issuer;
  page.text(L, y + 10, iss?.name ?? '— Aussteller fehlt —', { size: 11, font: 'bold' });
  let yl = y + 24;
  for (const l of [...(iss?.lines ?? []), ...(iss?.vatNumber ? [iss.vatNumber] : [])]) {
    page.text(L, yl, l, { size: 9 });
    yl += 12;
  }
  page.text(R, y + 14, d.typeLabel, { size: 16, font: 'bold', align: 'right' });
  let yr = y + 30;
  for (const l of [`Nr. ${d.number || '(wird beim Speichern vergeben)'}`, `Datum: ${d.receiptDate}`, ...(d.dueDate ? [`Fällig: ${d.dueDate}`] : [])]) {
    page.text(R, yr, l, { size: 9, align: 'right' });
    yr += 12;
  }

  // Empfänger (Fensterposition, linksbündig)
  y = Math.max(mm(55), yl + 12);
  for (const l of d.recipientLines) {
    page.text(L, y, l, { size: 10 });
    y += 13;
  }
  y = Math.max(y + mm(12), mm(95));

  // Betreff und Einleitung
  for (const l of wrapText(d.subject, R - L, 12, 'bold')) {
    page.text(L, y, l, { size: 12, font: 'bold' });
    y += 15;
  }
  if (d.introText.trim()) {
    y += 2;
    for (const l of wrapText(d.introText, R - L, 9.5)) {
      page.text(L, y, l, { size: 9.5 });
      y += 12;
    }
  }
  y += 10;

  const tableHead = (p: PdfPage, top: number) => {
    p.text(COL.pos, top, 'Pos.', { size: 9, font: 'bold' });
    p.text(COL.label, top, 'Bezeichnung', { size: 9, font: 'bold' });
    p.text(COL.qty, top, 'Menge', { size: 9, font: 'bold', align: 'right' });
    p.text(COL.price, top, 'Preis', { size: 9, font: 'bold', align: 'right' });
    p.text(COL.total, top, 'Total', { size: 9, font: 'bold', align: 'right' });
    p.line(L, top + 5, R, top + 5, { width: 0.8 });
    return top + 18;
  };
  const newPage = () => {
    page = doc.addPage();
    return tableHead(page, mm(20));
  };
  y = tableHead(page, y);

  for (const r of d.rows) {
    if (r.kind === 'section') {
      if (y + 30 > BOTTOM) y = newPage();
      y += 4;
      page.text(COL.pos, y, `${r.pos} ${r.label}`.trim(), { size: 9.5, font: 'bold' });
      y += 15;
      continue;
    }
    const label = wrapText(r.label, LABEL_W, 9.5);
    const sub = r.sub.flatMap((s) => wrapText(s, LABEL_W, 8.5));
    const h = label.length * 12 + sub.length * 11 + 6;
    if (y + h > BOTTOM) y = newPage();
    page.text(COL.pos, y, String(r.pos), { size: 9.5 });
    label.forEach((l, i) => page.text(COL.label, y + i * 12, l, { size: 9.5 }));
    sub.forEach((l, i) => page.text(COL.label, y + label.length * 12 + i * 11, l, { size: 8.5, color: GRAY }));
    page.text(COL.qty, y, r.quantity, { size: 9.5, align: 'right' });
    page.text(COL.price, y, r.unitPrice, { size: 9.5, align: 'right' });
    page.text(COL.total, y, r.total, { size: 9.5, align: 'right' });
    y += h;
    page.line(L, y - 8, R, y - 8, { width: 0.4, color: LIGHT });
  }

  // Summen rechts
  const sumRows = 2 + d.vatLines.length;
  if (y + sumRows * 14 + 20 > BOTTOM) {
    page = doc.addPage();
    y = mm(20);
  }
  y += 8;
  const sx = R - mm(75);
  page.text(sx, y, 'Zwischensumme', { size: 9.5 });
  page.text(R, y, d.net, { size: 9.5, align: 'right' });
  y += 14;
  for (const v of d.vatLines) {
    page.text(sx, y, v.label, { size: 9.5 });
    page.text(R, y, v.amount, { size: 9.5, align: 'right' });
    y += 14;
  }
  page.line(sx, y - 9, R, y - 9, { width: 0.8 });
  page.text(sx, y + 2, d.totalLabel, { size: 10.5, font: 'bold' });
  page.text(R, y + 2, d.total, { size: 10.5, font: 'bold', align: 'right' });
  y += 28;

  // Zahlungsbedingungen und Bankverbindung
  for (const block of [d.paymentTerms, d.bankLine ?? ''].filter((b) => b.trim())) {
    const lines = wrapText(block, R - L, 9.5);
    if (y + lines.length * 12 > BOTTOM) {
      page = doc.addPage();
      y = mm(20);
    }
    for (const l of lines) {
      page.text(L, y, l, { size: 9.5 });
      y += 12;
    }
    y += 6;
  }

  if (d.payment?.kind === 'swiss') {
    // Zahlteil braucht die unteren 105 mm einer Seite für sich
    if (y > A4.height - mm(105) - mm(8)) page = doc.addPage();
    drawSwissQrBill(page, d.payment);
  } else if (d.payment?.kind === 'epc') {
    if (y + mm(40) > BOTTOM) {
      page = doc.addPage();
      y = mm(20);
    }
    drawEpcBlock(page, d.payment, y + 4);
  }

  // Fusszeile mit Seitenzahlen
  const total = doc.pages.length;
  doc.pages.forEach((p, i) => {
    if (d.payment?.kind === 'swiss' && i === total - 1) return; // Zahlteil-Seite: Fusszeile würde den Zahlteil stören
    const t = `Seite ${i + 1} von ${total}`;
    p.text(R, A4.height - mm(12), t, { size: 8, color: GRAY, align: 'right' });
    if (d.number) p.text(L, A4.height - mm(12), `${d.typeLabel} ${d.number}`, { size: 8, color: GRAY });
  });
  return doc.toBytes();
}

/** Schweizerkreuz (7 × 7 mm) mittig auf dem QR-Code. */
function swissCross(p: PdfPage, cx: number, cyTop: number) {
  const s = mm(7);
  p.rect(cx - s / 2 - mm(0.5), cyTop - s / 2 - mm(0.5), s + mm(1), s + mm(1), { fill: WHITE });
  p.rect(cx - s / 2, cyTop - s / 2, s, s, { fill: BLACK });
  const arm = s * 0.6;
  const bar = s * 0.19;
  p.rect(cx - bar / 2, cyTop - arm / 2, bar, arm, { fill: WHITE });
  p.rect(cx - arm / 2, cyTop - bar / 2, arm, bar, { fill: WHITE });
}

/** Ecken-Markierung für leere Felder (Zahlbar durch / Betrag). */
function cornerBox(p: PdfPage, x: number, yTop: number, w: number, h: number) {
  const c = mm(3);
  const o = { width: 0.75 };
  p.line(x, yTop, x + c, yTop, o);
  p.line(x, yTop, x, yTop + c, o);
  p.line(x + w - c, yTop, x + w, yTop, o);
  p.line(x + w, yTop, x + w, yTop + c, o);
  p.line(x, yTop + h - c, x, yTop + h, o);
  p.line(x, yTop + h, x + c, yTop + h, o);
  p.line(x + w, yTop + h - c, x + w, yTop + h, o);
  p.line(x + w - c, yTop + h, x + w, yTop + h, o);
}

/**
 * Zahlteil mit Empfangsschein nach Swiss Payment Standards (A6 quer, 210 × 105 mm am Seitenende).
 * Schrift Helvetica: Titel 11 pt fett, Überschriften 6 pt (Empfangsschein) bzw. 8 pt (Zahlteil) fett,
 * Werte 8 pt bzw. 10 pt.
 */
function drawSwissQrBill(p: PdfPage, b: PaymentPart) {
  const top = A4.height - mm(105);
  const X = (v: number) => mm(v);
  const Y = (v: number) => top + mm(v);
  p.line(0, top, A4.width, top, { width: 0.5, dash: [3, 2] });
  p.line(X(62), top, X(62), A4.height, { width: 0.5, dash: [3, 2] });
  p.text(A4.width / 2 - 40, top - 3, 'Vor der Einzahlung abzutrennen', { size: 7, color: GRAY });

  // Empfangsschein
  p.text(X(5), Y(9), 'Empfangsschein', { size: 11, font: 'bold' });
  let y = Y(15);
  const head = (t: string, size: number, x: number) => {
    p.text(x, y, t, { size, font: 'bold' });
    y += size + 3;
  };
  const vals = (lines: string[], size: number, x: number) => {
    for (const l of lines) {
      p.text(x, y, l, { size });
      y += size + 1.5;
    }
    y += size * 0.6;
  };
  head('Konto / Zahlbar an', 6, X(5));
  vals([b.iban, ...b.creditorLines], 8, X(5));
  if (b.reference) {
    head('Referenz', 6, X(5));
    vals([b.reference], 8, X(5));
  }
  if (b.debtorLines) {
    head('Zahlbar durch', 6, X(5));
    vals(b.debtorLines, 8, X(5));
  } else {
    head('Zahlbar durch (Name/Adresse)', 6, X(5));
    cornerBox(p, X(5), y - 4, X(52), X(20));
  }
  p.text(X(5), Y(70), 'Währung', { size: 6, font: 'bold' });
  p.text(X(17), Y(70), 'Betrag', { size: 6, font: 'bold' });
  p.text(X(5), Y(74.5), b.currency, { size: 8 });
  p.text(X(17), Y(74.5), b.amount, { size: 8 });
  p.text(X(57), Y(86), 'Annahmestelle', { size: 6, font: 'bold', align: 'right' });

  // Zahlteil
  p.text(X(67), Y(9), 'Zahlteil', { size: 11, font: 'bold' });
  const qrSize = X(46);
  p.qr(qrMatrix(b.payload), X(67), Y(17), qrSize);
  swissCross(p, X(67) + qrSize / 2, Y(17) + qrSize / 2);
  p.text(X(67), Y(70), 'Währung', { size: 8, font: 'bold' });
  p.text(X(80), Y(70), 'Betrag', { size: 8, font: 'bold' });
  p.text(X(67), Y(75), b.currency, { size: 10 });
  p.text(X(80), Y(75), b.amount, { size: 10 });

  y = Y(8);
  head('Konto / Zahlbar an', 8, X(118));
  vals([b.iban, ...b.creditorLines], 10, X(118));
  if (b.reference) {
    head('Referenz', 8, X(118));
    vals([b.reference], 10, X(118));
  }
  if (b.message) {
    head('Zusätzliche Informationen', 8, X(118));
    vals(wrapText(b.message, X(87), 10), 10, X(118));
  }
  if (b.debtorLines) {
    head('Zahlbar durch', 8, X(118));
    vals(b.debtorLines, 10, X(118));
  } else {
    head('Zahlbar durch (Name/Adresse)', 8, X(118));
    cornerBox(p, X(118), y - 5, X(65), X(25));
  }
}

/** EPC-QR (GiroCode) für EUR-Zahlungen auf normale IBAN. */
function drawEpcBlock(p: PdfPage, b: PaymentPart, yTop: number) {
  const size = mm(30);
  p.qr(qrMatrix(b.payload), L, yTop, size);
  const x = L + size + mm(6);
  let y = yTop + 10;
  p.text(x, y, 'Mit Banking-App bezahlen (EPC-QR / GiroCode)', { size: 9.5, font: 'bold' });
  y += 14;
  for (const l of [`Empfänger: ${b.creditorLines[0] ?? ''}`, `IBAN: ${b.iban}`, `Betrag: ${b.currency} ${b.amount}`, ...(b.reference ? [`Referenz: ${b.reference}`] : [])]) {
    p.text(x, y, l, { size: 9 });
    y += 12;
  }
}
