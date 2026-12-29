import type { LetterProfile } from '../domain';
import type { PaymentPart } from './payment';
import { A4, BLACK, GRAY, mm, PdfDocument, textWidth, WHITE, wrapText, type PdfColor, type PdfFont, type PdfImage, type PdfPage } from './pdf-writer';
import { isLightHtml, lightLines, lightToHtml, linkUrls } from '../light-text';
import { qrMatrix } from './qr';

/**
 * Beleg-PDF nach der Originalvorlage von CMX Business (G40; Quelle `vorlage_mit_QR.php`, Briefprofile aus
 * `vorlage_pdf.php`, Folgeseiten/C4-Regel aus `Pdf.php`). Masse aus der Dompdf-Vorlage (96 dpi → 1 px = 0,75 pt):
 *  - Ränder 30 px, unten 90 px, Folgeseiten oben 100 px mit Belegtitel als Kopfzeile; keine Seitenzahlen
 *  - Briefkopf dreiteilig 29 % / 42 % / 29 %: Absender · Logo (max. 56 × 31,5 mm) · Telefon/E-Mail/Website
 *  - Brieffenster DL/C5 (links 20 mm bzw. rechts 105 mm, oben 45 mm, 85 mm breit), C4 (100 mm / 55 mm / 90 mm),
 *    Rücksendezeile, Datumsblock 40 mm auf der Gegenseite, Falzmarke; über 5 Seiten automatisch C4
 *  - Positionsnummer nur bei mehreren Positionen; SKU-, Einheiten- und Rabattspalte nur bei Werten;
 *    Zebrastreifen je Abschnitt neu; Lieferschein ohne Preise und Summen
 *  - ab 6 Positionen bleiben letzte Position, Summen, Zahlungen und Fusstexte zusammen
 * Eingabe ist bereits aufgelöst (Namen, Beschriftungen, formatierte Zahlen), damit Frontend und Server dasselbe Layout nutzen.
 */
export interface ReceiptPdfRow {
  kind: 'section' | 'item';
  /** Positionsnummer (Preispositionen); null bei Textzeilen */
  pos: number | null;
  sku: string;
  label: string;
  /** Belegtext, Variantenangaben, öffentliche Notiz (normale Schrift unter der Bezeichnung) */
  details: string[];
  quantity: string;
  unit: string;
  unitPrice: string;
  /** Rabatt als Geldabzug, leer ohne Rabatt */
  discount: string;
  total: string;
}

export interface ReceiptPdfLogo extends PdfImage {
  widthMm: number;
  heightMm: number;
}

export interface ReceiptPdfData {
  /** Belegart und Nummer, z. B. „Rechnung RE-2026-0003“ (Titel, Kopfzeile der Folgeseiten) */
  title: string;
  profile: LetterProfile;
  letterhead: { lines: string[]; contact: { text: string; uri?: string }[]; logo: ReceiptPdfLogo | null; logoUri?: string | null };
  /** Rücksendezeile über der Empfängeradresse („Firma • Strasse • CH 8049 Zürich“) */
  senderLine: string;
  recipientLines: string[];
  /** Datumsblock: Datum, Fällig bis / Gültig bis, Leistung für */
  meta: { label: string; value: string }[];
  /** Eingangsbeleg: Hinweis „Buchungsbeleg (Org. im Anhang)“ */
  bookingNote?: boolean;
  subject: string;
  introText: string;
  currency: string;
  /** false beim Lieferschein: keine Preise, Rabatte, Summen */
  prices: boolean;
  rows: ReceiptPdfRow[];
  totals: { subtotal: string | null; vat: string[]; total: string } | null;
  payments: { rows: { date: string; amount: string }[]; sum: string; open: string } | null;
  /** Bankverbindung als Text, wenn kein Zahlungs-QR gedruckt wird */
  bankLines: string[] | null;
  notes: { mwst: string; paymentTerms: string; footer: string; terms: string };
  /** Zahlungs-QR (Swiss QR-Rechnung oder EPC-QR), sonst null */
  payment?: PaymentPart | null;
  /** Payrexx: QR-Code und Knopf „Online bezahlen“ unter dem Datumsblock, sonst null */
  onlinePayment?: { url: string } | null;
}

const PX = 0.75;
const X0 = 30 * PX;
const X1 = A4.width - 30 * PX;
const CW = X1 - X0;
const TOP1 = 30 * PX;
const TOPN = 100 * PX;
const BOTTOM = A4.height - 90 * PX;
/** Zahlteil (105 mm) bzw. EPC-Block am Ende der letzten Seite freihalten */
const QR_LIMIT = A4.height - mm(105) - mm(4);
const ROW_LINE: PdfColor = [0.467, 0.467, 0.467];
const SECTION_LINE: PdfColor = [0.6, 0.6, 0.6];
const ZEBRA: PdfColor = [0.953, 0.953, 0.953];
const RED: PdfColor = [0.8, 0, 0];
const MUTED: PdfColor = [0.1, 0.1, 0.1];

/** Grundlinie einer Zeile mit Zeilenhöhe lh·size ab Oberkante top (Helvetica, Versalhöhe ≈ 0,72 em). */
export const baseline = (top: number, size: number, lh = 1.2) => top + (size * lh - size) / 2 + size * 0.78;
const base = baseline;

export function profileGeometry(profile: LetterProfile) {
  const c4 = profile.startsWith('c4');
  const right = profile.endsWith('_right');
  return { right, c4, rx: right ? (c4 ? 100 : 105) : 20, ry: c4 ? 55 : 45, rw: c4 ? 90 : 85, hh: c4 ? 110 : 98, metaTop: 38 };
}

export function renderReceiptPdf(d: ReceiptPdfData): Uint8Array {
  let doc = layout(d, d.profile);
  // Originalregel: über fünf Seiten wechselt das Briefprofil zu C4 auf derselben Fensterseite
  if (doc.pages.length > 5 && !d.profile.startsWith('c4')) doc = layout(d, d.profile.endsWith('_right') ? 'c4_right' : 'c4_left');
  return doc.toBytes();
}

/** Eine gedruckte Zeile: Teile mit eigener Schrift, x = Versatz vom linken Rand */
interface PdfLine {
  parts: { x: number; text: string; font: PdfFont; uri?: string }[];
}
const plainLine = (text: string, font: PdfFont = 'regular'): PdfLine => ({ parts: [{ x: 0, text, font }] });

/**
 * Text aus dem einfachen Editor (Regel 102) umbrechen: fett, kursiv, Listen, Links; reiner Text wie bisher.
 * `marks`: im reinen Text gelten Zeilen in **Sternchen** als fett (Fusstexte).
 */
function textLines(text: string, width: number, size: number, marks = false): PdfLine[] {
  // Adressen im Text sind anklickbar, auch ohne Formatierung (Regel 151)
  const linked = !marks && /https?:\/\//i.test(text);
  if (!isLightHtml(text) && !linked)
    return text
      .replace(/\r/g, '')
      .split('\n')
      .flatMap((raw) => {
        const m = marks ? /^\s*\*\*(.*)\*\*\s*$/.exec(raw) : null;
        const font: PdfFont = m ? 'bold' : 'regular';
        return wrapText(m ? m[1]! : raw, width, size, font).map((l) => plainLine(l, font));
      });
  const out: PdfLine[] = [];
  for (const l of lightLines(linked ? linkUrls(lightToHtml(text)) : text)) {
    const left = l.indent * size * 1.2;
    let cur: PdfLine = { parts: l.marker ? [{ x: left - textWidth(`${l.marker} `, size), text: l.marker, font: 'regular' }] : [] };
    let x = left;
    let gap = 0;
    const next = () => {
      out.push(cur);
      cur = { parts: [] };
      x = left;
      gap = 0;
    };
    const put = (word: string, font: PdfFont, uri?: string) => {
      const last = cur.parts.at(-1);
      // Wörter gleicher Schrift zusammenhalten (ein Textstück, sauber kopierbar)
      if (gap && last && last.font === font && last.uri === uri && last.x >= left) last.text += ` ${word}`;
      else cur.parts.push({ x: x + gap, text: word, font, ...(uri ? { uri } : {}) });
      x += gap + textWidth(word, size, font);
      gap = 0;
    };
    // Wörter können aus mehreren Schriften bestehen („<b>Fett</b>er“): Teile ohne Leerraum dazwischen bleiben zusammen
    let word: { text: string; font: PdfFont; uri?: string }[] = [];
    const flush = () => {
      if (!word.length) return;
      const w = word.reduce((n, p) => n + textWidth(p.text, size, p.font), 0);
      if (x > left && x + gap + w > width) next();
      for (const p of word) {
        let rest = p.text;
        while (rest && x + gap + textWidth(rest, size, p.font) > width) {
          let n = rest.length;
          while (n > 1 && x + gap + textWidth(rest.slice(0, n), size, p.font) > width) n--;
          put(rest.slice(0, n), p.font, p.uri);
          rest = rest.slice(n);
          if (rest) next();
        }
        if (rest) put(rest, p.font, p.uri);
      }
      word = [];
    };
    for (const r of l.runs) {
      const font: PdfFont = r.bold ? 'bold' : r.italic ? 'italic' : 'regular';
      for (const t of r.text.split(/(\s+)/)) {
        if (!t) continue;
        if (/^\s/.test(t)) {
          flush();
          if (x > left) gap = textWidth(' ', size, font);
        } else word.push({ text: t, font, ...(r.href ? { uri: r.href } : {}) });
      }
    }
    flush();
    out.push(cur);
  }
  return out;
}
function drawLine(page: PdfPage, x: number, top: number, l: PdfLine, size: number): void {
  for (const p of l.parts) {
    page.text(x + p.x, base(top, size), p.text, { size, font: p.font });
    if (p.uri) page.link(x + p.x, top, textWidth(p.text, size, p.font), size * 1.2, p.uri);
  }
}

/** Briefkopf: Absender, Logo, Kontakt; liefert die Unterkante */
export function drawLetterhead(page: PdfPage, l: ReceiptPdfData['letterhead']): number {
  const colW = CW * 0.29;
  let ly = TOP1;
  for (const t of l.lines.flatMap((x) => wrapText(x, colW, 9))) {
    page.text(X0, base(ly, 9), t, { size: 9 });
    ly += 10.8;
  }
  let ry = TOP1;
  for (const c of l.contact) {
    page.text(X1, base(ry, 9), c.text, { size: 9, align: 'right' });
    if (c.uri) page.link(X1 - textWidth(c.text, 9), ry, textWidth(c.text, 9), 10.8, c.uri);
    ry += 10.8;
  }
  const { logo } = l;
  if (logo) {
    const w = mm(logo.widthMm);
    const h = mm(logo.heightMm);
    const lx = X0 + CW / 2 - w / 2;
    const ly0 = Math.max(mm(1), TOP1 - mm(6.35));
    page.image(logo, lx, ly0, w, h);
    if (l.logoUri) page.link(lx, ly0, w, h, l.logoUri);
    return Math.max(ly, ry, ly0 + h);
  }
  return Math.max(ly, ry);
}

function layout(d: ReceiptPdfData, profile: LetterProfile): PdfDocument {
  const doc = new PdfDocument({ title: d.title, author: d.letterhead.lines[0] });
  const g = profileGeometry(profile);
  let page = doc.addPage();

  drawLetterhead(page, d.letterhead); // nur Seite 1

  // Datumsblock (40 mm, breiter nur wenn nötig) auf der dem Fenster gegenüberliegenden Seite
  let metaBottom = TOP1 + mm(g.metaTop);
  if (d.meta.length) {
    const lw = Math.max(...d.meta.map((m) => textWidth(m.label, 9)));
    const vw = Math.max(...d.meta.map((m) => textWidth(m.value, 9)));
    const bw = Math.max(mm(40), lw + vw + mm(3));
    const mx = g.right ? X0 : X1 - bw;
    let my = TOP1 + mm(g.metaTop);
    for (const m of d.meta) {
      page.text(mx, base(my, 9, 1.1), m.label, { size: 9 });
      page.text(mx + bw, base(my, 9, 1.1), m.value, { size: 9, align: 'right' });
      my += 9.9;
    }
    metaBottom = my;
  }
  if (d.onlinePayment) drawOnlinePayment(page, d.onlinePayment.url, g.right ? X0 : X1 - mm(40), metaBottom + mm(3), TOP1 + mm(g.hh + 2) - 51);

  // Brieffenster: Rücksendezeile (7,5 pt, bei Überlänge verkleinert) und Empfänger fett
  const wx = X0 + mm(g.rx - 13.23 + 8);
  const ww = mm(g.rw);
  let wy = TOP1 + mm(g.ry);
  if (d.senderLine) {
    let sz = 7.5;
    while (sz > 5 && textWidth(d.senderLine, sz) > ww) sz -= 0.25;
    page.text(wx, base(wy, sz), d.senderLine, { size: sz });
    wy += 9 + mm(1.5);
  }
  for (const l of d.recipientLines.flatMap((x) => wrapText(x, ww, 10.5, 'bold'))) {
    page.text(wx, base(wy, 10.5, 1.3), l, { size: 10.5, font: 'bold' });
    wy += 13.65;
  }

  /* ------------------------------------------------------------ Belegtitel, Betreff */
  const contentTop = TOP1 + mm(g.hh + 2) - 51;
  page.line(X0, contentTop + 16.5, X0 + mm(3), contentTop + 16.5, { width: 0.75, color: SECTION_LINE });
  let y = contentTop;
  page.text(X1, base(y, 15), d.title, { size: 15, font: 'bold', align: 'right' });
  y += 18 + 15 * 0.67;
  if (d.bookingNote) {
    y -= 1.5;
    page.text(X1, base(y, 8.25), 'Buchungsbeleg (Org. im Anhang)', { size: 8.25, color: RED, align: 'right' });
    y += 9.9;
  }
  if (d.subject.trim()) {
    y += 4.5;
    for (const l of wrapText(d.subject, CW, 9.75, 'bold')) {
      page.text(X0, base(y, 9.75), l, { size: 9.75, font: 'bold' });
      y += 11.7;
    }
  }
  if (d.introText.trim()) {
    y += 1.5;
    for (const l of textLines(d.introText, CW, 9)) {
      drawLine(page, X0, y, l, 9);
      y += 10.8;
    }
  }
  if ((d.subject.trim() || d.introText.trim()) && d.rows.length) y += mm(4.5);

  const newPage = () => {
    page = doc.addPage();
    y = TOPN;
  };
  const ensure = (h: number) => {
    if (y + h > BOTTOM) {
      newPage();
      return true;
    }
    return false;
  };

  /* ------------------------------------------------------------ Positionstabelle */
  const items = d.rows.filter((r) => r.kind === 'item');
  const showPos = items.filter((r) => r.pos != null).length > 1;
  const showSku = items.some((r) => r.sku.trim());
  const showUnit = items.some((r) => r.unit.trim());
  const showDiscount = d.prices && items.some((r) => r.discount.trim());
  type Col = { key: keyof ReceiptPdfRow | 'pos'; head: string; align: 'left' | 'right'; w: number };
  const fit = (head: string, values: string[]) => Math.max(textWidth(head, 9, 'bold'), ...values.map((v) => textWidth(v, 9))) + 12;
  const cols: Col[] = [];
  if (showPos) cols.push({ key: 'pos', head: 'Pos.', align: 'left', w: fit('Pos.', items.map((r) => (r.pos == null ? '' : String(r.pos)))) });
  if (showSku) cols.push({ key: 'sku', head: 'SKU', align: 'left', w: Math.max(66 * PX, fit('SKU', items.map((r) => r.sku))) });
  cols.push({ key: 'label', head: 'Artikel', align: 'left', w: 0 });
  cols.push({ key: 'quantity', head: 'Menge', align: 'right', w: fit('Menge', items.map((r) => r.quantity)) });
  if (showUnit) cols.push({ key: 'unit', head: 'Einheit', align: 'left', w: fit('Einheit', items.map((r) => r.unit)) });
  if (d.prices) cols.push({ key: 'unitPrice', head: 'Einzelpreis', align: 'right', w: fit('Einzelpreis', items.map((r) => r.unitPrice)) });
  if (showDiscount) cols.push({ key: 'discount', head: 'Rabatt', align: 'right', w: fit('Rabatt', items.map((r) => r.discount)) });
  if (d.prices) cols.push({ key: 'total', head: `Summe ${d.currency}`.trim(), align: 'right', w: fit(`Summe ${d.currency}`, items.map((r) => r.total)) });
  const art = cols.find((c) => c.key === 'label')!;
  art.w = Math.max(mm(40), CW - cols.reduce((s, c) => s + c.w, 0));
  const colX = (c: Col) => X0 + cols.slice(0, cols.indexOf(c)).reduce((s, x) => s + x.w, 0);
  const cellX = (c: Col) => (c.align === 'right' ? colX(c) + c.w - 6 : colX(c) + 6);
  const textW = art.w - 12;

  const HEAD_H = 4.5 * 2 + 10.8;
  const drawHead = () => {
    for (const c of cols) page.text(cellX(c), base(y + 4.5, 9), c.head, { size: 9, font: 'bold', align: c.align });
    y += HEAD_H;
    page.line(X0, y, X1, y, { width: 0.75 });
  };
  const sectionLines = (r: ReceiptPdfRow) => ({ title: wrapText(r.label, CW - 12, 9, 'bold'), text: r.details.flatMap((t) => textLines(t, CW - 12, 9)) });
  const rowHeight = (r: ReceiptPdfRow) => {
    if (r.kind === 'section') {
      const s = sectionLines(r);
      return 4.5 + 10.8 + s.title.length * 10.8 + (s.text.length ? 3 + s.text.length * 10.8 : 0) + 4.5;
    }
    const name = wrapText(r.label, textW, 9, 'bold').length;
    const det = r.details.flatMap((t) => textLines(t, textW, 9)).length;
    return 4.5 + name * 10.8 + (det ? mm(1.2) + det * 10.8 : 0) + 4.5;
  };
  let zebra = 0;
  const drawRow = (r: ReceiptPdfRow) => {
    const h = rowHeight(r);
    if (ensure(h)) drawHead();
    if (r.kind === 'section') {
      zebra = 0;
      const s = sectionLines(r);
      page.line(X0, y, X1, y, { width: 0.75, color: SECTION_LINE });
      let ty = y + 4.5 + 10.8;
      for (const l of s.title) {
        page.text(X0 + 6, base(ty, 9), l, { size: 9, font: 'bold' });
        ty += 10.8;
      }
      if (s.text.length) ty += 3;
      for (const l of s.text) {
        drawLine(page, X0 + 6, ty, l, 9);
        ty += 10.8;
      }
      y += h;
      page.line(X0, y, X1, y, { width: 0.75, color: SECTION_LINE });
      return;
    }
    zebra++;
    if (zebra % 2 === 0) page.rect(X0, y, CW, h, { fill: ZEBRA });
    const top = y + 4.5;
    for (const c of cols) {
      if (c.key === 'label') continue;
      const v = c.key === 'pos' ? (r.pos == null ? '' : String(r.pos)) : String(r[c.key] ?? '');
      page.text(cellX(c), base(top, 9), v, { size: 9, align: c.align });
    }
    let ty = top;
    for (const l of wrapText(r.label, textW, 9, 'bold')) {
      page.text(colX(art) + 6, base(ty, 9), l, { size: 9, font: 'bold' });
      ty += 10.8;
    }
    const det = r.details.flatMap((t) => textLines(t, textW, 9));
    if (det.length) ty += mm(1.2);
    for (const l of det) {
      drawLine(page, colX(art) + 6, ty, l, 9);
      ty += 10.8;
    }
    y += h;
    page.line(X0, y, X1, y, { width: 0.75, color: ROW_LINE });
  };

  /* ------------------------------------------------------------ Abschluss: Summen, Zahlungen, Texte */
  const totalLines = d.prices && d.totals ? [...(d.totals.subtotal ? [{ t: `Zwischensumme ${d.totals.subtotal}`, bold: false }] : []), ...d.totals.vat.map((t) => ({ t, bold: false })), { t: `Total ${d.totals.total}`, bold: true }] : [];
  const totalsH = totalLines.length ? 12 + (totalLines.length - 1) * 12.9 + 17.4 : 0;
  const pay = d.prices ? d.payments : null;
  const paymentsH = pay ? 12 + 10.8 + 3 + pay.rows.length * 12.3 + 10.8 + 6 + 10.8 : 0;
  const bank = d.bankLines?.length ? d.bankLines : null;
  const bankH = bank ? 9 + bank.length * 10.8 : 0;
  const n = d.notes;
  const notesW = CW;
  const mwstL = n.mwst.trim() ? textLines(n.mwst, notesW, 8.25) : [];
  const termsPayL = d.prices && n.paymentTerms.trim() ? textLines(n.paymentTerms, notesW, 8.25) : [];
  const footerL = n.footer.trim() ? textLines(n.footer, notesW, 8.25, true) : [];
  const agbL = n.terms.trim() ? textLines(n.terms, notesW, 8.25, true) : [];
  const hasNotes = mwstL.length + termsPayL.length + footerL.length + agbL.length > 0;
  const LH8 = 9.9;
  const notesH = hasNotes ? 15 + mwstL.length * LH8 + (termsPayL.length ? 9 + termsPayL.length * LH8 : 0) + (footerL.length ? 15 + footerL.length * LH8 : 0) + (agbL.length ? 6 + agbL.length * LH8 : 0) : 0;

  const drawTotals = () => {
    if (!totalLines.length) return;
    y += 12;
    totalLines.forEach((l, i) => {
      const last = i === totalLines.length - 1;
      if (last) y += 4.5;
      page.text(X1 - 6, base(y + 1.5, 9, 1.1), l.t, { size: 9, font: l.bold ? 'bold' : 'regular', align: 'right' });
      y += 12.9;
    });
  };
  const drawPayments = () => {
    if (!pay) return;
    y += 12;
    page.text(X1, base(y, 9), 'Bereits erhaltene Zahlungen', { size: 9, font: 'italic', align: 'right' });
    y += 10.8 + 3;
    const aw = Math.max(...pay.rows.map((r) => textWidth(r.amount, 9)), 0);
    for (const r of pay.rows) {
      page.text(X1 - aw - 9, base(y, 9), r.date, { size: 9, align: 'right' });
      page.text(X1, base(y, 9), r.amount, { size: 9, align: 'right' });
      y += 12.3;
    }
    page.text(X1, base(y, 9), `- ${pay.sum}`, { size: 9, align: 'right' });
    y += 10.8 + 6;
    page.text(X1, base(y, 9), `Offener Betrag: ${pay.open}`, { size: 9, font: 'bold', align: 'right' });
    y += 10.8;
  };
  const drawBank = () => {
    if (!bank) return;
    y += 9;
    for (const l of bank) {
      page.text(X0, base(y, 9), l, { size: 9 });
      y += 10.8;
    }
  };
  const drawNotes = () => {
    if (!hasNotes) return;
    ensure(notesH);
    y += 15;
    const put = (lines: PdfLine[]) => {
      for (const l of lines) {
        drawLine(page, X0, y, l, 8.25);
        y += LH8;
      }
    };
    put(mwstL);
    if (termsPayL.length) {
      y += 9;
      put(termsPayL);
    }
    if (footerL.length) {
      y += 15;
      put(footerL);
    }
    if (agbL.length) {
      y += 6;
      put(agbL);
    }
  };

  if (d.rows.length) {
    y += 12;
    if (ensure(HEAD_H + 30)) {
      /* Kopf auf neuer Seite */
    }
    drawHead();
    // Abschlussgruppe ab 6 Positionen: letzte Position (inkl. direkt davor stehender Abschnitte) mit Summen und Texten
    const lastItem = d.rows.map((r) => r.kind).lastIndexOf('item');
    let closingStart = lastItem;
    while (closingStart > 0 && d.rows[closingStart - 1]!.kind === 'section') closingStart--;
    const useClosing = d.prices && !!d.totals && hasNotes && items.length >= 6 && closingStart >= 0;
    d.rows.forEach((r, i) => {
      if (useClosing && i === closingStart) {
        const groupH = d.rows.slice(closingStart).reduce((s, x) => s + rowHeight(x), 0) + totalsH + paymentsH + bankH + notesH;
        if (y + groupH > BOTTOM && groupH <= BOTTOM - TOPN - HEAD_H) {
          newPage();
          drawHead();
        }
      }
      drawRow(r);
    });
  }
  if (totalsH && y + totalsH > BOTTOM) newPage();
  drawTotals();
  if (paymentsH && y + paymentsH > BOTTOM) newPage();
  drawPayments();
  if (bankH && y + bankH > BOTTOM) newPage();
  drawBank();
  drawNotes();

  /* ------------------------------------------------------------ Zahlteil am Ende der letzten Seite */
  if (d.payment) {
    if (y > QR_LIMIT) newPage();
    if (d.payment.kind === 'swiss') drawSwissQrBill(page, d.payment);
    else drawEpcBlock(page, d.payment);
  }

  // Folgeseiten: Belegtitel als Kopfzeile (Original: 50 pt / 55 pt, fett 11 pt)
  doc.pages.forEach((p, i) => {
    if (i > 0) p.text(50, 55 + 11 * 0.8, d.title, { size: 11, font: 'bold', color: MUTED });
  });
  return doc;
}

const PAY_BLUE: PdfColor = [0.094, 0.345, 0.659];
const PAY_BORDER: PdfColor = [0.075, 0.278, 0.506];
const PAY_NOTE: PdfColor = [0.294, 0.333, 0.388];

/**
 * Payrexx unter dem Datumsblock (Reiny 28.12.2026, Regel 151), 40 mm breit: QR-Code über dem Knopf „Online bezahlen“,
 * darunter dünn „Kreditkarte, TWINT etc.“. Der QR-Code nutzt die Höhe bis zum Belegtitel (`bottom`); das weisse Papier
 * rundherum ist seine Ruhezone. QR-Code und Knopf sind anklickbar.
 */
function drawOnlinePayment(p: PdfPage, url: string, x: number, top: number, bottom: number) {
  const label = 'Online bezahlen';
  const note = 'Kreditkarte, TWINT etc.';
  const w = mm(40);
  const bw = textWidth(label, 7.5, 'bold') + mm(8);
  const bh = 7.5 * 1.25 + mm(2.8);
  const gap = mm(1.8);
  const noteH = mm(0.8) + 6 * 1.25;
  const size = Math.max(mm(16), Math.min(mm(21), bottom - top - gap - bh - noteH - mm(0.5)));
  const matrix = qrMatrix(url);
  const qx = x + (w - size) / 2;
  p.qr(matrix, qx, top, size);
  p.link(qx, top, size, size, url);
  const bx = x + (w - bw) / 2;
  const by = top + size + gap;
  p.rect(bx, by, bw, bh, { fill: PAY_BLUE, stroke: PAY_BORDER });
  p.text(bx + mm(4), base(by + mm(1.4), 7.5, 1.25), label, { size: 7.5, font: 'bold', color: WHITE });
  p.link(bx, by, bw, bh, url);
  p.text(x + (w - textWidth(note, 6)) / 2, base(by + bh + mm(0.8), 6, 1.25), note, { size: 6, color: PAY_NOTE });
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

/**
 * EPC-QR (SEPA-Überweisung) am Ende der letzten Seite wie im Original (`SepaQr::draw`):
 * Überschrift 100 mm über dem Seitenende, QR 46 mm mit 4 Modulen Ruhezone, Angaben rechts daneben ab 72 mm.
 */
function drawEpcBlock(p: PdfPage, b: PaymentPart) {
  const top = A4.height - mm(100);
  p.text(mm(15), top + 9, 'SEPA-Überweisung (EUR)', { size: 11, font: 'bold' });
  const matrix = qrMatrix(b.payload);
  const size = mm(46);
  const module = size / (matrix.length + 8);
  const y = top + mm(10);
  p.rect(mm(15), y, size, size, { fill: WHITE });
  p.qr(matrix, mm(15) + 4 * module, y + 4 * module, matrix.length * module);
  let ly = y + 7;
  for (const line of [b.creditorLines[0] ?? '', b.iban, b.bic ?? '', `${b.currency} ${b.amount}`, ...(b.reference ? [`Referenz ${b.reference}`] : []), b.message]) {
    for (const part of line ? wrapText(line, mm(120), 9) : []) {
      p.text(mm(72), ly, part, { size: 9 });
      ly += mm(5);
    }
  }
}
