import type { ReceiptPdfLogo } from '@cmx/contracts';
import { deflateSync, inflateSync } from 'node:zlib';

/**
 * Logo des Belegausstellers für Beleg-PDFs auf dem Server (Rechnungslauf der Abos, 20.12.2026).
 * Der Browser rechnet das Logo über ein Canvas um; der Server hat keine Bildbibliothek. Darum:
 *  - JPEG (RGB oder Graustufen) wird unverändert eingebettet,
 *  - PNG (8 Bit, nicht interlaced, alle Farbtypen) wird entpackt, Transparenz auf Weiss gerechnet und als
 *    komprimierte Rohpixel eingebettet.
 * Andere Formate → kein Logo (die Rechnung entsteht trotzdem).
 * Grösse wie im Browser: proportional in 56 × 31,5 mm.
 */
const box = (w: number, h: number) => {
  const scale = Math.min(56 / w, 31.5 / h);
  return { widthMm: w * scale, heightMm: h * scale };
};

export function jpegInfo(b: Buffer): { width: number; height: number; components: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1]!;
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    const len = b.readUInt16BE(i + 2);
    // SOF0–SOF15 ohne DHT (C4), JPG (C8), DAC (CC)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7), components: b[i + 9]! };
    }
    i += 2 + len;
  }
  return null;
}

function decodePng(b: Buffer): { width: number; height: number; rgb: Buffer } | null {
  const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (b.length < 33 || !b.subarray(0, 8).equals(SIG)) return null;
  let width = 0, height = 0, depth = 0, colorType = 0, interlace = 0;
  let palette: Buffer | null = null;
  let trns: Buffer | null = null;
  const idat: Buffer[] = [];
  let i = 8;
  while (i + 8 <= b.length) {
    const len = b.readUInt32BE(i);
    const type = b.subarray(i + 4, i + 8).toString('latin1');
    const data = b.subarray(i + 8, i + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8]!;
      colorType = data[9]!;
      interlace = data[12]!;
    } else if (type === 'PLTE') palette = data;
    else if (type === 'tRNS') trns = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    i += 12 + len;
  }
  if (!width || !height || width * height > 25_000_000 || interlace !== 0) return null;
  if (depth !== 8 || ![0, 2, 3, 4, 6].includes(colorType) || (colorType === 3 && !palette)) return null;
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType]!;
  const stride = width * channels;
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch {
    return null;
  }
  if (raw.length < (stride + 1) * height) return null;
  const px = Buffer.alloc(stride * height);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!;
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = px.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? out[x - channels]! : 0;
      const up = prev[x]!;
      const c = x >= channels ? prev[x - channels]! : 0;
      let v = line[x]!;
      if (f === 1) v += a;
      else if (f === 2) v += up;
      else if (f === 3) v += (a + up) >> 1;
      else if (f === 4) {
        const p = a + up - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? up : c;
      }
      out[x] = v & 0xff;
    }
    prev = out;
  }
  // auf Weiss flachrechnen
  const rgb = Buffer.alloc(width * height * 3);
  const over = (v: number, alpha: number) => Math.round((v * alpha + 255 * (255 - alpha)) / 255);
  for (let p = 0; p < width * height; p++) {
    let r: number, g: number, bl: number, al = 255;
    const o = p * channels;
    if (colorType === 0) {
      r = g = bl = px[o]!;
      if (trns && trns.length >= 2 && trns.readUInt16BE(0) === px[o]) al = 0;
    } else if (colorType === 2) {
      r = px[o]!; g = px[o + 1]!; bl = px[o + 2]!;
      if (trns && trns.length >= 6 && trns.readUInt16BE(0) === r && trns.readUInt16BE(2) === g && trns.readUInt16BE(4) === bl) al = 0;
    } else if (colorType === 3) {
      const k = px[o]!;
      r = palette![k * 3] ?? 0; g = palette![k * 3 + 1] ?? 0; bl = palette![k * 3 + 2] ?? 0;
      if (trns && k < trns.length) al = trns[k]!;
    } else if (colorType === 4) {
      r = g = bl = px[o]!;
      al = px[o + 1]!;
    } else {
      r = px[o]!; g = px[o + 1]!; bl = px[o + 2]!;
      al = px[o + 3]!;
    }
    rgb[p * 3] = over(r, al);
    rgb[p * 3 + 1] = over(g, al);
    rgb[p * 3 + 2] = over(bl, al);
  }
  return { width, height, rgb };
}

export function serverLogo(bytes: Buffer): ReceiptPdfLogo | null {
  const j = jpegInfo(bytes);
  if (j) {
    if (j.components !== 1 && j.components !== 3) return null; // CMYK u. a. nicht
    return { jpeg: new Uint8Array(bytes), width: j.width, height: j.height, gray: j.components === 1, ...box(j.width, j.height) };
  }
  const p = decodePng(bytes);
  if (!p) return null;
  return { jpeg: new Uint8Array(deflateSync(p.rgb)), width: p.width, height: p.height, flate: true, ...box(p.width, p.height) };
}
