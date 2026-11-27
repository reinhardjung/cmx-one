import { A4, GRAY, LIGHT, mm, PdfDocument, wrapText, type PdfPage } from './pdf-writer';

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

  // Fusszeile mit Seitenzahlen
  const total = doc.pages.length;
  doc.pages.forEach((p, i) => {
    const t = `Seite ${i + 1} von ${total}`;
    p.text(R, A4.height - mm(12), t, { size: 8, color: GRAY, align: 'right' });
    if (d.number) p.text(L, A4.height - mm(12), `${d.typeLabel} ${d.number}`, { size: 8, color: GRAY });
  });
  return doc.toBytes();
}
