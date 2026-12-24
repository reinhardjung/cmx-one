/**
 * Kleiner PDF-Erzeuger ohne Fremdbibliothek: A4-Seiten, Text in Helvetica/Helvetica-Bold (Standardschriften, WinAnsi),
 * Linien und Rechtecke. Genug für Systemdokumente wie „Alarmregeln CMX One“. Zeichen ausserhalb von WinAnsi → „?“.
 */
import { HELVETICA, HELVETICA_BOLD } from './helvetica-widths';

export type Rgb = [number, number, number];
export interface TextOpts {
  size?: number;
  bold?: boolean;
  color?: Rgb;
}

/** → wird als » gesetzt (kein Pfeil in WinAnsi) */
const ALIAS: Record<number, number> = { 0x2192: 0xbb };
const SPECIAL: Record<number, number> = { 0x20ac: 0x80, 0x201e: 0x84, 0x2026: 0x85, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97 };

/** Unicode → WinAnsi-Bytes als PDF-Literal (mit Escapes) */
function pdfString(s: string): string {
  let out = '';
  for (const ch of s.normalize('NFC')) {
    const cp = ALIAS[ch.codePointAt(0)!] ?? ch.codePointAt(0)!;
    const b = SPECIAL[cp] ?? (cp >= 0x20 && cp <= 0x7e ? cp : cp >= 0xa0 && cp <= 0xff ? cp : 0x3f);
    if (b === 0x28 || b === 0x29 || b === 0x5c) out += '\\' + String.fromCharCode(b);
    else if (b < 0x20 || b > 0x7e) out += '\\' + b.toString(8).padStart(3, '0');
    else out += String.fromCharCode(b);
  }
  return `(${out})`;
}

export function textWidth(s: string, size: number, bold = false): number {
  const t = bold ? HELVETICA_BOLD : HELVETICA;
  let w = 0;
  for (const ch of s.normalize('NFC')) w += t[ALIAS[ch.codePointAt(0)!] ?? ch.codePointAt(0)!] ?? 556;
  return (w * size) / 1000;
}

/** Zeilenumbruch an Leerzeichen; überlange Wörter werden hart getrennt */
export function wrap(s: string, width: number, size: number, bold = false): string[] {
  const lines: string[] = [];
  for (const para of s.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (textWidth(next, size, bold) <= width) {
        line = next;
        continue;
      }
      if (line) lines.push(line);
      let w = word;
      while (textWidth(w, size, bold) > width && w.length > 1) {
        let i = w.length - 1;
        while (i > 1 && textWidth(w.slice(0, i), size, bold) > width) i--;
        lines.push(w.slice(0, i));
        w = w.slice(i);
      }
      line = w;
    }
    lines.push(line);
  }
  return lines;
}

const f = (n: number) => (Math.round(n * 100) / 100).toString();
const rgb = (c: Rgb, op: 'rg' | 'RG') => `${f(c[0])} ${f(c[1])} ${f(c[2])} ${op}`;

export class PdfDoc {
  readonly width = 595.28;
  readonly height = 841.89;
  private pages: string[][] = [];
  private links: string[][] = [];
  private title: string;

  constructor(title: string) {
    this.title = title;
  }

  get pageCount() {
    return this.pages.length;
  }

  addPage(): void {
    this.pages.push([]);
    this.links.push([]);
  }

  private get ops() {
    if (!this.pages.length) this.addPage();
    return this.pages[this.pages.length - 1]!;
  }

  /** Text; y = Grundlinie von oben gemessen */
  text(x: number, yTop: number, s: string, o: TextOpts = {}, page?: number): void {
    const size = o.size ?? 10;
    const ops = page === undefined ? this.ops : this.pages[page]!;
    ops.push(`BT /${o.bold ? 'F2' : 'F1'} ${f(size)} Tf ${rgb(o.color ?? [0.1, 0.12, 0.16], 'rg')} ${f(x)} ${f(this.height - yTop)} Td ${pdfString(s)} Tj ET`);
  }

  rect(x: number, yTop: number, w: number, h: number, fill: Rgb): void {
    this.ops.push(`${rgb(fill, 'rg')} ${f(x)} ${f(this.height - yTop - h)} ${f(w)} ${f(h)} re f`);
  }

  line(x1: number, y1Top: number, x2: number, y2Top: number, color: Rgb, width = 0.5): void {
    this.ops.push(`${rgb(color, 'RG')} ${f(width)} w ${f(x1)} ${f(this.height - y1Top)} m ${f(x2)} ${f(this.height - y2Top)} l S`);
  }

  /** Anklickbare Fläche mit Webadresse; yTop = Oberkante */
  link(x: number, yTop: number, w: number, h: number, url: string): void {
    this.ops;
    const y = this.height - yTop - h;
    this.links[this.links.length - 1]!.push(`<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${f(x)} ${f(y)} ${f(x + w)} ${f(y + h)}] /A << /S /URI /URI ${pdfString(url)} >> >>`);
  }

  build(created: Date): Buffer {
    const objs: string[] = [];
    const add = (s: string) => objs.push(s) && objs.length;
    const catalog = add('');
    const pagesObj = add('');
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids: number[] = [];
    for (const [i, ops] of this.pages.entries()) {
      const content = ops.join('\n');
      const c = add(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${f(this.width)} ${f(this.height)}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${c} 0 R${this.links[i]!.length ? ` /Annots [${this.links[i]!.join(' ')}]` : ''} >>`));
    }
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
    objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
    const d = created.toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const info = add(`<< /Title ${pdfString(this.title)} /Producer (CMX One) /CreationDate (D:${d}Z) >>`);
    let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
    const offsets: number[] = [];
    objs.forEach((o, i) => {
      offsets.push(Buffer.byteLength(out, 'latin1'));
      out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    });
    const xref = Buffer.byteLength(out, 'latin1');
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(out, 'latin1');
  }
}
