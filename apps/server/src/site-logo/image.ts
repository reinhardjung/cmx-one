/**
 * Geladene Bilder prüfen (Regel 120): Art nur am Inhalt erkennen, nie an der Angabe der fremden Website, und Grösse
 * lesen. SVG nur ohne Skripte, Ereignisse, fremde Inhalte und Verweise nach aussen – sonst wird es verworfen.
 */
import { jpegInfo } from '../agreement-logo';

export interface CheckedImage {
  mime: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | 'image/svg+xml';
  width: number;
  height: number;
  content: Buffer;
}

export function safeSvg(raw: string): { text: string; width: number; height: number } | null {
  const text = raw.replace(/^\uFEFF/, '').trim();
  const body = text.replace(/^(?:<\?xml[^>]*\?>|<!--(?:(?!-->)[\s\S])*-->|<!DOCTYPE[^>[]*>|\s+)*/i, '');
  if (!/^<svg[\s>]/i.test(body) || !/<\/svg>\s*(?:<!--(?:(?!-->)[\s\S])*-->\s*)*$/i.test(body)) return null;
  if (/<(?:[\w-]+:)?(?:script|foreignObject|iframe|object|embed|audio|video|handler|listener)[\s/>]/i.test(body)) return null;
  if (/<!(?:DOCTYPE|ENTITY)/i.test(body) || /<\?/.test(body) || /[\s"'/]on[a-z]+\s*=/i.test(body) || /@import/i.test(body)) return null;
  for (const m of body.matchAll(/(?:href|\ssrc)\s*=\s*(["']?)([^"'>]*)/gi)) if (!/^\s*(?:#|data:image\/(?:png|jpeg|webp);)/i.test(m[2]!)) return null;
  for (const m of body.matchAll(/url\(\s*(?:["']|&quot;)?\s*([^"')]*)/gi)) if (!m[1]!.startsWith('#')) return null;
  const root = /^<svg(?:"[^"]*"|'[^']*'|[^'">])*>/i.exec(body)?.[0];
  if (!root) return null;
  const box = /\sviewBox\s*=\s*["']\s*[-\d.eE]+[\s,]+[-\d.eE]+[\s,]+([\d.eE+]+)[\s,]+([\d.eE+]+)\s*["']/i.exec(root);
  const side = (n: string) => Number(new RegExp(`\\s${n}\\s*=\\s*["']\\s*([\\d.]+)(?:px)?\\s*["']`, 'i').exec(root)?.[1] ?? 0);
  const width = box ? Number(box[1]) : side('width');
  const height = box ? Number(box[2]) : side('height');
  if (!(width > 0 && height > 0 && Number.isFinite(width / height))) return null;
  // eingebettete SVG aus HTML brauchen als eigenes Bild den Namensraum
  let out = body;
  if (!/\sxmlns\s*=/.test(root)) out = out.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  if (/xlink:href/.test(out) && !/xmlns:xlink/.test(root)) out = out.replace(/^<svg/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
  return { text: out, width, height };
}

function webpSize(b: Buffer): { width: number; height: number } | null {
  if (b.length < 30) return null;
  const kind = b.subarray(12, 16).toString('latin1');
  if (kind === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
  if (kind === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  if (kind === 'VP8L') {
    const v = b.readUInt32LE(21);
    return { width: (v & 0x3fff) + 1, height: ((v >>> 14) & 0x3fff) + 1 };
  }
  return null;
}

/** Zulässiges Bild oder null; minSide = kleinste erlaubte Kantenlänge bei Pixelbildern */
export function checkImage(b: Buffer, minSide = 16): CheckedImage | null {
  let mime: CheckedImage['mime'];
  let size: { width: number; height: number } | null = null;
  if (b.length > 24 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    mime = 'image/png';
    size = { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  } else if (b[0] === 0xff && b[1] === 0xd8) {
    mime = 'image/jpeg';
    size = jpegInfo(b);
  } else if (/^GIF8[79]a/.test(b.subarray(0, 6).toString('latin1')) && b.length > 10) {
    mime = 'image/gif';
    size = { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  } else if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') {
    mime = 'image/webp';
    size = webpSize(b);
  } else {
    const svg = safeSvg(b.toString('utf8'));
    return svg ? { mime: 'image/svg+xml', width: svg.width, height: svg.height, content: Buffer.from(svg.text, 'utf8') } : null;
  }
  if (!size || Math.min(size.width, size.height) < minSide || Math.max(size.width, size.height) > 8000) return null;
  return { mime, width: size.width, height: size.height, content: b };
}
