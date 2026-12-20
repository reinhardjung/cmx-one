/**
 * Bildvergleich vor/nach Updates (Reiny 20.12.2026): Chromium im CMX-Abbild nimmt die wichtigsten Seiten auf
 * (Startseite und bis zu 4 Seiten aus dem Menü derselben Domain), danach wird pixelweise verglichen.
 * Ohne Fremdbibliothek: Chromium über die Kommandozeile (--screenshot), PNG-Lesen mit zlib.
 */
import { VISUAL_MAX_PAGES } from '@cmx/contracts';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

/** Testersatz: Aufnahme einer Seite */
export const visualHooks: { shot?: (url: string) => Promise<Buffer | null>; fetch?: typeof fetch } = {};

const WIDTH = 1366;
const HEIGHT = 2400;

export function chromiumPath(): string | null {
  for (const p of [process.env.CMX_CHROMIUM, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/opt/pw-browsers/chromium']) if (p && existsSync(p)) return p;
  return null;
}

async function shot(url: string): Promise<Buffer | null> {
  if (visualHooks.shot) return visualHooks.shot(url);
  const bin = chromiumPath();
  if (!bin) return null;
  const dir = await mkdtemp(join(tmpdir(), 'cmx-shot-'));
  const file = join(dir, 'shot.png');
  try {
    await new Promise<void>((resolve, reject) =>
      execFile(
        bin,
        ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--hide-scrollbars', '--mute-audio', '--no-first-run', `--user-data-dir=${dir}/profile`, `--window-size=${WIDTH},${HEIGHT}`, '--virtual-time-budget=8000', `--screenshot=${file}`, url],
        { timeout: 60_000, maxBuffer: 1024 * 1024 },
        (err) => (err && !existsSync(file) ? reject(err) : resolve()),
      ),
    );
    return existsSync(file) ? await readFile(file) : null;
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Startseite und bis zu 4 interne Links (Menü zuerst, ohne Anmeldung/Feeds/Dateien) */
export async function importantPages(domain: string): Promise<string[]> {
  const out = ['/'];
  try {
    const res = await (visualHooks.fetch ?? fetch)(`https://${domain}/`, { redirect: 'follow', signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'CMX-One' } });
    const html = (await res.text()).slice(0, 2_000_000);
    const nav = /<nav\b[\s\S]*?<\/nav>/i.exec(html)?.[0] ?? '';
    for (const src of [nav, html]) {
      for (const m of src.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#]+)["']/gi)) {
        let u: URL;
        try {
          u = new URL(m[1]!, `https://${domain}/`);
        } catch {
          continue;
        }
        if (u.hostname !== domain && u.hostname !== `www.${domain}` && `www.${u.hostname}` !== domain) continue;
        const p = u.pathname;
        if (!/^\/[^\s]{0,300}$/.test(p) || /^\/(wp-|feed|xmlrpc|cart|warenkorb|checkout|kasse|my-account|mein-konto)|\.(pdf|jpe?g|png|gif|webp|svg|zip|xml|txt)$/i.test(p)) continue;
        if (!out.includes(p)) out.push(p);
        if (out.length >= VISUAL_MAX_PAGES) return out;
      }
    }
  } catch {
    /* nur Startseite */
  }
  return out;
}

export interface SiteShots {
  domain: string;
  pages: { path: string; png: Buffer | null }[];
}

/** Aufnahmen vorher; null, wenn kein Browser vorhanden ist oder die Startseite nicht aufgenommen werden kann */
export async function captureSite(domain: string): Promise<SiteShots | null> {
  if (!visualHooks.shot && !chromiumPath()) return null;
  const paths = await importantPages(domain);
  const pages: SiteShots['pages'] = [];
  for (const path of paths) pages.push({ path, png: await shot(`https://${domain}${path}`) });
  return pages[0]?.png ? { domain, pages } : null;
}

/** Aufnahmen nachher und Abweichung in Prozent je Seite */
export async function compareSite(before: SiteShots): Promise<{ path: string; diff: number | null }[]> {
  const out: { path: string; diff: number | null }[] = [];
  for (const p of before.pages) {
    if (!p.png) {
      out.push({ path: p.path, diff: null });
      continue;
    }
    const after = await shot(`https://${before.domain}${p.path}`);
    out.push({ path: p.path, diff: after ? diffPercent(p.png, after) : null });
  }
  return out;
}

/* ------------------------------------------------------------------------------------------ PNG */
export interface Raster {
  width: number;
  height: number;
  /** RGBA, 4 Byte je Pixel */
  data: Uint8Array;
}

/** PNG (8 Bit, RGB/RGBA/Grau, ohne Interlace) lesen – genug für Chromium-Aufnahmen */
export function decodePng(buf: Buffer): Raster {
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('Kein PNG.');
  let pos = 8;
  let width = 0;
  let height = 0;
  let type = 0;
  const idat: Buffer[] = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const name = buf.toString('latin1', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (name === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[12] !== 0) throw new Error('Nur 8-Bit-PNG ohne Interlace.');
      type = body[9]!;
    } else if (name === 'IDAT') idat.push(body);
    else if (name === 'IEND') break;
    pos += 12 + len;
  }
  const ch = type === 6 ? 4 : type === 2 ? 3 : type === 0 ? 1 : type === 4 ? 2 : 0;
  if (!ch || !width || !height || width * height > 40_000_000) throw new Error('PNG-Format nicht unterstützt.');
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * ch;
  const px = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? px[dst + x - ch]! : 0;
      const b = y > 0 ? px[dst - stride + x]! : 0;
      const c = x >= ch && y > 0 ? px[dst - stride + x - ch]! : 0;
      const v = raw[src + x]!;
      let r: number;
      if (f === 0) r = v;
      else if (f === 1) r = v + a;
      else if (f === 2) r = v + b;
      else if (f === 3) r = v + ((a + b) >> 1);
      else {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        r = v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      px[dst + x] = r & 0xff;
    }
  }
  const data = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++, j += ch) {
    const g = ch <= 2;
    data[i * 4] = px[j]!;
    data[i * 4 + 1] = g ? px[j]! : px[j + 1]!;
    data[i * 4 + 2] = g ? px[j]! : px[j + 2]!;
    data[i * 4 + 3] = ch === 4 ? px[j + 3]! : ch === 2 ? px[j + 1]! : 255;
  }
  return { width, height, data };
}

/** Anteil der veränderten Pixel in Prozent (Toleranz für Kantenglättung); Grössenunterschied zählt als verändert */
export function diffPercent(a: Buffer, b: Buffer, tolerance = 40): number {
  let x: Raster;
  let y: Raster;
  try {
    x = decodePng(a);
    y = decodePng(b);
  } catch {
    return 100;
  }
  const w = Math.min(x.width, y.width);
  const h = Math.min(x.height, y.height);
  const total = Math.max(x.width, y.width) * Math.max(x.height, y.height);
  let changed = total - w * h;
  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) {
      const i = (row * x.width + col) * 4;
      const j = (row * y.width + col) * 4;
      const d = Math.abs(x.data[i]! - y.data[j]!) + Math.abs(x.data[i + 1]! - y.data[j + 1]!) + Math.abs(x.data[i + 2]! - y.data[j + 2]!);
      if (d > tolerance) changed++;
    }
  }
  return Math.round((changed / total) * 10_000) / 100;
}
