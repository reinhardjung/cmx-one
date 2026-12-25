/**
 * 6.4 Texterkennung wie Altversion (`TextExtractor.php`): begrenzt, nur lesend, ohne Shell. Werkzeuge mit festem Pfad
 * (Poppler: pdfinfo/pdftotext/pdftoppm, Tesseract) im App-Abbild; abgeleitete Dateien ersetzen nie das Original.
 * Fehlermeldungen der Werkzeuge und Dokumentinhalte erscheinen nie in Fehlertexten.
 */
import { htmlText, officeText, TEXT_LIMITS, TextExtractionError, textFormat, validText, type TextFormat } from '@cmx/contracts';
import { spawn } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import type { OcrConfig } from '../config';

export { TextExtractionError };

export class ToolMissingError extends Error {}

export interface ExtractResult {
  text: string;
  /** Texterkennung (OCR) wurde verwendet */
  ocr: boolean;
  /** nur PDF: Text je Seite */
  pages?: string[];
}

/* ------------------------------------------------------------------ Werkzeuge */
interface RunOpts {
  cwd: string;
  deadline: number;
  maxSeconds: number;
  maxOutput?: number;
}

/** Werkzeug ohne Shell starten: feste Argumente, minimale Umgebung, Zeit- und Ausgabegrenze */
export function runTool(cfg: OcrConfig, tool: 'pdfinfo' | 'pdftotext' | 'pdftoppm' | 'tesseract', args: string[], o: RunOpts): Promise<string> {
  const remaining = Math.floor((o.deadline - Date.now()) / 1000);
  if (remaining < 1) return Promise.reject(new TextExtractionError('Verarbeitungszeit überschritten'));
  const limit = o.maxOutput ?? 1024 * 1024;
  return new Promise((resolve, reject) => {
    const env: Record<string, string> = { LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', OMP_THREAD_LIMIT: '1', PATH: cfg.binDir };
    if (process.env.TESSDATA_PREFIX) env.TESSDATA_PREFIX = process.env.TESSDATA_PREFIX;
    const child = spawn(join(cfg.binDir, tool), args, { cwd: o.cwd, env, stdio: ['ignore', 'pipe', 'ignore'], shell: false });
    let out = '';
    let size = 0;
    let done = false;
    const finish = (err: Error | null, value = '') => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (err) {
        child.kill('SIGKILL');
        reject(err);
      } else resolve(value);
    };
    const timer = setTimeout(() => finish(new TextExtractionError('Verarbeitungszeit überschritten')), Math.min(remaining, o.maxSeconds) * 1000);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d: string) => {
      size += d.length;
      if (size > limit) return finish(new TextExtractionError('Werkzeugausgabe überschreitet die Verarbeitungsgrenze'));
      out += d;
    });
    child.on('error', (e: NodeJS.ErrnoException) => finish(e.code === 'ENOENT' || e.code === 'EACCES' ? new ToolMissingError(tool) : new TextExtractionError('Werkzeug konnte nicht gestartet werden')));
    child.on('close', (code) => finish(code === 0 ? null : new TextExtractionError('Dokument konnte nicht sicher verarbeitet werden'), out));
  });
}

async function readText(path: string): Promise<string> {
  const st = await stat(path).catch(() => null);
  if (!st || !st.isFile() || st.size > TEXT_LIMITS.textBytes) throw new TextExtractionError('Extrahierter Text überschreitet die Verarbeitungsgrenze');
  return decodeText(await readFile(path), true);
}

/** UTF-8 (mit BOM) streng; Textdateien sonst als Windows-1252 (z. B. CSV aus Excel) */
function decodeText(buf: Buffer, strict = false): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    if (strict) throw new TextExtractionError('Ungültiger Dokumenttext');
    return new TextDecoder('windows-1252').decode(buf);
  }
}

/* ------------------------------------------------------------------ ZIP (Office) begrenzt */
/** Einträge eines ZIP-Archivs prüfen und nur benötigte Teile entpacken (Grenzen gegen ZIP-Bomben, kein ZIP64) */
export function zipReader(buf: Buffer): { names: string[]; read: (name: string) => string | null } {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new TextExtractionError('Ungültiges Office-Dokument');
  const count = buf.readUInt16LE(eocd + 10);
  if (count > TEXT_LIMITS.zipEntries) throw new TextExtractionError('Office-Dokument enthält zu viele Bestandteile');
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map<string, { method: number; csize: number; usize: number; offset: number }>();
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new TextExtractionError('Ungültiges Office-Dokument');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    p += 46 + nameLen + extraLen + commentLen;
    const unsafe = !name || name.includes('\0') || name.includes('\\') || name.startsWith('/') || /(^|\/)\.\.(\/|$)|^[A-Za-z]:/.test(name);
    if (unsafe || entries.has(name) || flags & 1 || usize > TEXT_LIMITS.zipBytes - total || csize === 0xffffffff || usize === 0xffffffff) throw new TextExtractionError('Unsicheres Office-Archiv');
    total += usize;
    if (!name.endsWith('/')) entries.set(name, { method, csize, usize, offset });
  }
  const read = (name: string): string | null => {
    const e = entries.get(name);
    if (!e) return null;
    if (e.usize > TEXT_LIMITS.xmlBytes) throw new TextExtractionError('Ungültiger Dokumentinhalt');
    if (e.offset + 30 > buf.length || buf.readUInt32LE(e.offset) !== 0x04034b50) throw new TextExtractionError('Ungültiges Office-Dokument');
    const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
    const raw = buf.subarray(start, start + e.csize);
    let data: Buffer;
    if (e.method === 0) data = raw;
    else if (e.method === 8) {
      try {
        data = inflateRawSync(raw, { maxOutputLength: Math.min(e.usize, TEXT_LIMITS.xmlBytes) + 1 });
      } catch {
        throw new TextExtractionError('Ungültiger Dokumentinhalt');
      }
    } else throw new TextExtractionError('Ungültiges Office-Dokument');
    if (data.length !== e.usize) throw new TextExtractionError('Ungültiger Dokumentinhalt');
    return decodeText(data, true);
  };
  return { names: [...entries.keys()], read };
}

/* ------------------------------------------------------------------ Bildgrösse (gegen Dekompressionsbomben) */
/** Breite × Höhe aus dem Dateikopf (PNG, JPEG, WebP, TIFF); unbekannt → null */
export function imageSize(b: Buffer): { w: number; h: number } | null {
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.toString('latin1', 12, 16) === 'IHDR') return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let p = 2;
    while (p + 9 < b.length) {
      if (b[p] !== 0xff) return null;
      const marker = b[p + 1]!;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        p += 2;
        continue;
      }
      const len = b.readUInt16BE(p + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { h: b.readUInt16BE(p + 5), w: b.readUInt16BE(p + 7) };
      p += 2 + len;
    }
    return null;
  }
  if (b.length >= 30 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const kind = b.toString('latin1', 12, 16);
    if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') {
      const v = b.readUInt32LE(21);
      return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 };
    }
    if (kind === 'VP8X') return { w: b.readUIntLE(24, 3) + 1, h: b.readUIntLE(27, 3) + 1 };
    return null;
  }
  const tiff = b.length >= 8 ? b.toString('latin1', 0, 2) : '';
  if (tiff === 'II' || tiff === 'MM') {
    const le = tiff === 'II';
    const u16 = (o: number) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
    const u32 = (o: number) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
    if (u16(2) !== 42) return null;
    const ifd = u32(4);
    if (ifd + 2 > b.length) return null;
    let w = 0;
    let h = 0;
    for (let i = 0, n = u16(ifd); i < n && ifd + 2 + i * 12 + 12 <= b.length; i++) {
      const e = ifd + 2 + i * 12;
      const tag = u16(e);
      const val = u16(e + 2) === 3 ? u16(e + 8) : u32(e + 8);
      if (tag === 256) w = val;
      if (tag === 257) h = val;
    }
    return w && h ? { w, h } : null;
  }
  return null;
}

/* ------------------------------------------------------------------ Extraktion */
export interface ExtractInput {
  name: string;
  mimeType: string;
  /** Pfad des Originals (wird nur gelesen) */
  path: string;
  /** privates Arbeitsverzeichnis (wird vom Aufrufer angelegt und entfernt) */
  workDir: string;
  forceOcr?: boolean;
  /** PDF: Spalten und Zeilen wie auf der Seite (für Belege) statt Lesereihenfolge */
  layout?: boolean;
}

export const supportsText = (name: string, mimeType: string) => textFormat(name, mimeType) !== '';

export async function extractText(cfg: OcrConfig, input: ExtractInput): Promise<ExtractResult> {
  const format = textFormat(input.name, input.mimeType);
  if (!format) throw new TextExtractionError('Dateiformat wird für die Texterkennung nicht unterstützt');
  const st = await stat(input.path).catch(() => null);
  if (!st || !st.isFile() || st.size > TEXT_LIMITS.inputBytes) throw new TextExtractionError('Dokument ist nicht verfügbar oder überschreitet die Verarbeitungsgrenze');
  const deadline = Date.now() + cfg.timeoutSeconds * 1000;
  const o = { cwd: input.workDir, deadline };
  if (format === 'pdf') return pdf(cfg, input, o);
  if (format === 'image') {
    const size = imageSize(await readFile(input.path));
    if (!size || size.w < 1 || size.h < 1 || size.w * size.h > TEXT_LIMITS.imagePixels) throw new TextExtractionError('Bildgrösse überschreitet die Verarbeitungsgrenze');
    return { text: validText(await tesseract(cfg, input.path, o)), ocr: true };
  }
  const buf = await readFile(input.path);
  if (format === 'text') return { text: validText(decodeText(buf)), ocr: false };
  if (format === 'html') return { text: htmlText(decodeText(buf)), ocr: false };
  const zip = zipReader(buf);
  return { text: officeText(format as Exclude<TextFormat, 'pdf' | 'image' | 'text' | 'html'>, zip.names, zip.read), ocr: false };
}

async function tesseract(cfg: OcrConfig, image: string, o: { cwd: string; deadline: number }): Promise<string> {
  // Ausgabe nach stdout; Sprachen aus der geprüften Konfiguration
  return runTool(cfg, 'tesseract', [image, 'stdout', '-l', cfg.languages], { ...o, maxSeconds: 120, maxOutput: TEXT_LIMITS.textBytes });
}

/** PDF wie Altversion: vorhandener Text je Seite; Seiten ohne Text (oder alle bei „Texterkennung erzwingen“) per OCR */
async function pdf(cfg: OcrConfig, input: ExtractInput, o: { cwd: string; deadline: number }): Promise<ExtractResult> {
  const info = await runTool(cfg, 'pdfinfo', [input.path], { ...o, maxSeconds: 30 });
  const pages = Number(/^Pages:\s+(\d+)\s*$/m.exec(info)?.[1] ?? 0);
  if (pages < 1 || pages > TEXT_LIMITS.pdfPages || !/^Encrypted:\s+no\s*$/m.test(info)) throw new TextExtractionError('PDF ist verschlüsselt oder überschreitet die Seitengrenze');
  const txt = join(input.workDir, 'pdf.txt');
  await runTool(cfg, 'pdftotext', ['-enc', 'UTF-8', ...(input.layout ? ['-layout'] : []), input.path, txt], { ...o, maxSeconds: 60 });
  const parts = (await readText(txt)).split('\f');
  if (parts.length === pages + 1 && !parts[pages]!.trim()) parts.pop();
  const hasText = (s: string | undefined) => !!s && /[^\p{Z}\s]/u.test(s);
  const missing = Array.from({ length: pages }, (_, i) => i).filter((i) => input.forceOcr || !hasText(parts[i]));
  if (!missing.length) return { text: validText(parts.join('\n')), ocr: false, pages: parts };
  const out = Array.from({ length: pages }, (_, i) => (hasText(parts[i]) ? parts[i]! : ''));
  for (const i of missing) {
    const base = join(input.workDir, `page-${i + 1}`);
    // eine Seite als Graustufenbild, längste Seite höchstens 3500 Pixel (≈ 300 dpi A4)
    await runTool(cfg, 'pdftoppm', ['-f', String(i + 1), '-l', String(i + 1), '-singlefile', '-gray', '-png', '-scale-to', '3500', input.path, base], { ...o, maxSeconds: 60 });
    out[i] = await tesseract(cfg, `${base}.png`, o);
  }
  return { text: validText(out.join('\n')), ocr: true, pages: out };
}
