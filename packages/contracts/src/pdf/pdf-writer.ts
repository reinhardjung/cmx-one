/**
 * Minimaler PDF-1.4-Schreiber ohne Fremdbibliothek (keine zusätzlichen Frameworks, ARCHITECTURE.md).
 * Läuft unverändert im Browser (Frontend Edition) und auf dem Server (Node).
 *
 * Umfang bewusst klein: A4-Seiten, Standardschriften Helvetica/Helvetica-Bold mit WinAnsiEncoding
 * (deutsche/französische Sonderzeichen, €, typografische Anführungszeichen), Text, Linien, Rechtecke,
 * Textbreiten für Rechtsbündigkeit und Zeilenumbruch, JPEG-Bilder (Logo) und Links.
 * Ausgabe ist reines ASCII (Sonderzeichen oktal, Bilddaten hexadezimal).
 */

export type PdfFont = 'regular' | 'bold' | 'italic';
export type PdfColor = readonly [number, number, number];

export const A4 = { width: 595.28, height: 841.89 } as const;
export const mm = (v: number): number => (v * 72) / 25.4;

/** Zeichenbreiten (1/1000 em) der Standardschriften, ASCII 32–126 (Adobe AFM). */
const HELV = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667,
  611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const HELV_BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667,
  611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/** Unicode → WinAnsi-Byte für Zeichen ausserhalb ASCII, mit Breite als „wie Zeichen x“ oder fester Wert. */
const WIN_ANSI: Record<string, { code: number; like?: string; w?: [number, number] }> = {
  '€': { code: 0x80, w: [556, 556] },
  '‚': { code: 0x82, w: [222, 278] },
  '„': { code: 0x84, w: [333, 500] },
  '…': { code: 0x85, w: [1000, 1000] },
  '‘': { code: 0x91, w: [222, 278] },
  '’': { code: 0x92, w: [222, 278] },
  '“': { code: 0x93, w: [333, 500] },
  '”': { code: 0x94, w: [333, 500] },
  '•': { code: 0x95, w: [350, 350] },
  '–': { code: 0x96, w: [556, 556] },
  '—': { code: 0x97, w: [1000, 1000] },
  ' ': { code: 0xa0, like: ' ' },
  '«': { code: 0xab, w: [556, 556] },
  '»': { code: 0xbb, w: [556, 556] },
  '°': { code: 0xb0, w: [400, 400] },
  '·': { code: 0xb7, w: [278, 278] },
  '×': { code: 0xd7, w: [584, 584] },
  'ß': { code: 0xdf, w: [611, 611] },
};
for (const [ch, base] of Object.entries({ À: 'A', Á: 'A', Â: 'A', Ä: 'A', Ç: 'C', È: 'E', É: 'E', Ê: 'E', Ë: 'E', Î: 'I', Ï: 'I', Ô: 'O', Ö: 'O', Ù: 'U', Û: 'U', Ü: 'U', à: 'a', á: 'a', â: 'a', ä: 'a', ç: 'c', è: 'e', é: 'e', ê: 'e', ë: 'e', î: 'i', ï: 'i', ô: 'o', ö: 'o', ù: 'u', û: 'u', ü: 'u', ñ: 'n', Ñ: 'N' })) {
  WIN_ANSI[ch] = { code: ch.charCodeAt(0), like: base };
}

function charWidth(ch: string, font: PdfFont): number {
  const table = font === 'bold' ? HELV_BOLD : HELV;
  const c = ch.charCodeAt(0);
  if (c >= 32 && c <= 126) return table[c - 32]!;
  const m = WIN_ANSI[ch];
  if (m?.w) return m.w[font === 'bold' ? 1 : 0];
  if (m?.like) return charWidth(m.like, font);
  return table['?'.charCodeAt(0) - 32]!;
}

/** Textbreite in pt. */
export function textWidth(text: string, size: number, font: PdfFont = 'regular'): number {
  let w = 0;
  for (const ch of text) w += charWidth(ch, font);
  return (w * size) / 1000;
}

/** Zeilenumbruch an Wortgrenzen (überlange Wörter werden hart getrennt); Absätze bleiben erhalten. */
export function wrapText(text: string, maxWidth: number, size: number, font: PdfFont = 'regular'): string[] {
  const out: string[] = [];
  for (const para of text.replace(/\r/g, '').split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const cand = line ? `${line} ${word}` : word;
      if (textWidth(cand, size, font) <= maxWidth) {
        line = cand;
        continue;
      }
      if (line) out.push(line);
      line = '';
      let rest = word;
      while (textWidth(rest, size, font) > maxWidth) {
        let n = rest.length;
        while (n > 1 && textWidth(rest.slice(0, n), size, font) > maxWidth) n--;
        out.push(rest.slice(0, n));
        rest = rest.slice(n);
      }
      line = rest;
    }
    out.push(line);
  }
  return out;
}

/** PDF-Stringliteral: ASCII direkt, WinAnsi-Zeichen oktal, unbekannte Zeichen als „?“. */
function pdfString(text: string): string {
  let s = '(';
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    if (ch === '\\' || ch === '(' || ch === ')') s += `\\${ch}`;
    else if (c >= 32 && c <= 126) s += ch;
    else if (WIN_ANSI[ch]) s += `\\${WIN_ANSI[ch]!.code.toString(8).padStart(3, '0')}`;
    else s += '?';
  }
  return `${s})`;
}

const n2 = (v: number) => (Math.round(v * 100) / 100).toString();
const rgb = (c: PdfColor) => `${n2(c[0])} ${n2(c[1])} ${n2(c[2])}`;

export const BLACK: PdfColor = [0, 0, 0];
export const WHITE: PdfColor = [1, 1, 1];
export const GRAY: PdfColor = [0.4, 0.42, 0.45];
export const LIGHT: PdfColor = [0.82, 0.84, 0.87];

/** JPEG-Bild (Baseline oder progressiv), Breite/Höhe in Pixeln; RGB oder Graustufen. */
export interface PdfImage {
  /** JPEG-Daten bzw. bei `flate` zlib-komprimierte Rohpixel (8 Bit, RGB oder Grau) */
  jpeg: Uint8Array;
  width: number;
  height: number;
  gray?: boolean;
  /** Rohpixel mit FlateDecode statt JPEG (Server: PNG-Logos ohne Bildbibliothek, 20.12.2026) */
  flate?: boolean;
}

/** Eine Seite; y wird von oben gemessen (wie im Layout gedacht) und intern umgerechnet. */
export class PdfPage {
  readonly ops: string[] = [];
  text(x: number, yTop: number, text: string, opts: { size?: number; font?: PdfFont; color?: PdfColor; align?: 'left' | 'right' } = {}) {
    if (!text) return;
    const size = opts.size ?? 10;
    const font = opts.font ?? 'regular';
    const w = opts.align === 'right' ? textWidth(text, size, font) : 0;
    this.ops.push(`BT /${font === 'bold' ? 'F2' : font === 'italic' ? 'F3' : 'F1'} ${n2(size)} Tf ${rgb(opts.color ?? BLACK)} rg ${n2(x - w)} ${n2(A4.height - yTop)} Td ${pdfString(text)} Tj ET`);
  }
  line(x1: number, y1Top: number, x2: number, y2Top: number, opts: { width?: number; color?: PdfColor; dash?: [number, number] } = {}) {
    const dash = opts.dash ? `[${n2(opts.dash[0])} ${n2(opts.dash[1])}] 0 d ` : '';
    this.ops.push(`${dash}${n2(opts.width ?? 0.5)} w ${rgb(opts.color ?? BLACK)} RG ${n2(x1)} ${n2(A4.height - y1Top)} m ${n2(x2)} ${n2(A4.height - y2Top)} l S${opts.dash ? ' [] 0 d' : ''}`);
  }
  /** QR-Matrix als gefüllte Flächen (waagrechte Läufe zusammengefasst). */
  qr(matrix: boolean[][], x: number, yTop: number, sizePt: number) {
    const n = matrix.length;
    const cell = sizePt / n;
    const parts: string[] = ['0 0 0 rg'];
    matrix.forEach((row, ry) => {
      for (let cx = 0; cx < n; ) {
        if (!row[cx]) {
          cx++;
          continue;
        }
        let end = cx;
        while (end < n && row[end]) end++;
        parts.push(`${n2(x + cx * cell)} ${n2(A4.height - yTop - (ry + 1) * cell)} ${n2((end - cx) * cell + 0.01)} ${n2(cell + 0.01)} re`);
        cx = end;
      }
    });
    parts.push('f');
    this.ops.push(parts.join(' '));
  }
  readonly images: PdfImage[] = [];
  readonly links: { x: number; yTop: number; w: number; h: number; uri: string }[] = [];
  /** Bild (JPEG) in die Fläche x/yTop/w/h zeichnen. */
  image(img: PdfImage, x: number, yTop: number, w: number, h: number) {
    if (!this.images.includes(img)) this.images.push(img);
    this.ops.push(`q ${n2(w)} 0 0 ${n2(h)} ${n2(x)} ${n2(A4.height - yTop - h)} cm /Im${this.images.indexOf(img) + 1} Do Q`);
  }
  /** Anklickbarer Bereich (Website, Telefon). Nur http(s)/tel/mailto. */
  link(x: number, yTop: number, w: number, h: number, uri: string) {
    if (/^(https?:\/\/|tel:|mailto:)[\x21-\x7e]+$/.test(uri)) this.links.push({ x, yTop, w, h, uri });
  }
  rect(x: number, yTop: number, w: number, h: number, opts: { fill?: PdfColor; stroke?: PdfColor } = {}) {
    const y = A4.height - yTop - h;
    if (opts.fill) this.ops.push(`${rgb(opts.fill)} rg ${n2(x)} ${n2(y)} ${n2(w)} ${n2(h)} re f`);
    if (opts.stroke) this.ops.push(`0.5 w ${rgb(opts.stroke)} RG ${n2(x)} ${n2(y)} ${n2(w)} ${n2(h)} re S`);
  }
}

export class PdfDocument {
  readonly pages: PdfPage[] = [];
  constructor(private readonly meta: { title?: string; author?: string } = {}) {}
  addPage(): PdfPage {
    const p = new PdfPage();
    this.pages.push(p);
    return p;
  }

  /** Serialisiert das Dokument (ASCII, korrekte xref-Offsets). */
  toBytes(): Uint8Array {
    const objs: string[] = [];
    const add = (body: string) => (objs.push(body), objs.length);
    const catalog = add('');
    const pagesObj = add('');
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const f3 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>');
    const imageObjs = new Map<PdfImage, number>();
    const imageObj = (img: PdfImage) => {
      let id = imageObjs.get(img);
      if (!id) {
        let hex = '';
        for (const b of img.jpeg) hex += b.toString(16).padStart(2, '0');
        hex += '>';
        const body = hex.replace(/(.{128})/g, '$1\n');
        id = add(`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /${img.gray ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 /Filter [/ASCIIHexDecode /${img.flate ? 'FlateDecode' : 'DCTDecode'}] /Length ${body.length} >>\nstream\n${body}\nendstream`);
        imageObjs.set(img, id);
      }
      return id;
    };
    const kids: number[] = [];
    for (const p of this.pages.length ? this.pages : [new PdfPage()]) {
      const stream = p.ops.join('\n');
      const content = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
      const xo = p.images.length ? ` /XObject << ${p.images.map((img, i) => `/Im${i + 1} ${imageObj(img)} 0 R`).join(' ')} >>` : '';
      const annots = p.links.map((l) => add(`<< /Type /Annot /Subtype /Link /Rect [${n2(l.x)} ${n2(A4.height - l.yTop - l.h)} ${n2(l.x + l.w)} ${n2(A4.height - l.yTop)}] /Border [0 0 0] /A << /S /URI /URI ${pdfString(l.uri)} >> >>`));
      const an = annots.length ? ` /Annots [${annots.map((a) => `${a} 0 R`).join(' ')}]` : '';
      kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${A4.width} ${A4.height}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R /F3 ${f3} 0 R >>${xo} >> /Contents ${content} 0 R${an} >>`));
    }
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
    objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
    const info = add(`<< /Producer (CMX One) ${this.meta.title ? `/Title ${pdfString(this.meta.title)} ` : ''}${this.meta.author ? `/Author ${pdfString(this.meta.author)} ` : ''}>>`);

    let out = '%PDF-1.4\n';
    const offsets: number[] = [];
    objs.forEach((body, i) => {
      offsets.push(out.length);
      out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i);
    return bytes;
  }
}
