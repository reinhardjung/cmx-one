/**
 * Bilder der Visitenkarte (Regel 116), alles im Browser gezeichnet: zugeschnittenes Foto, QR-Code als PNG und das
 * Hochformat-Bild fürs iPhone. Der QR-Code ist immer schwarz auf weiss mit Rand und Fehlerkorrektur H; das Bild in der
 * Mitte bleibt unter einem Viertel der Breite, damit er sicher lesbar bleibt (tests/e2e/business-card.spec.ts vergleicht die Module des fertigen Bildes).
 */
import { CARD_PHOTO_MAX_BYTES, CARD_PHOTO_PX, cardName, qrMatrix, type CardCenter, type CardView } from '@cmx/contracts';

export function loadImage(src: Blob | string): Promise<HTMLImageElement> {
  const url = typeof src === 'string' ? src : URL.createObjectURL(src);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      resolve(img);
      if (typeof src !== 'string') setTimeout(() => URL.revokeObjectURL(url), 10_000);
    };
    img.onerror = () => reject(new Error('Das Bild lässt sich nicht lesen.'));
    img.src = url;
  });
}
function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}
const size = (img: HTMLImageElement) => ({ w: img.naturalWidth || 300, h: img.naturalHeight || 300 });

/** Mittiger quadratischer Ausschnitt als JPEG (Base64); neu gezeichnet, also ohne Aufnahmeort und andere Metadaten */
export async function squarePhoto(file: Blob): Promise<string> {
  const img = await loadImage(file);
  const { w, h } = size(img);
  const s = Math.min(w, h);
  const [c, g] = canvas(CARD_PHOTO_PX, CARD_PHOTO_PX);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = 'high';
  // Hochformat: Gesichter liegen eher oben
  g.drawImage(img, (w - s) / 2, (h - s) / (h > w ? 3 : 2), s, s, 0, 0, c.width, c.height);
  for (const q of [0.86, 0.7, 0.5]) {
    const b64 = c.toDataURL('image/jpeg', q).split(',')[1]!;
    if ((b64.length * 3) / 4 <= CARD_PHOTO_MAX_BYTES) return b64;
  }
  throw new Error('Das Bild ist zu gross.');
}

/** Häufigste kräftige Farbe des Logos als Vorschlag; null, wenn das Logo keine Farbe hat */
export function logoColor(img: HTMLImageElement): string | null {
  const [, g] = canvas(64, 64);
  g.drawImage(img, 0, 0, 64, 64);
  const px = g.getImageData(0, 0, 64, 64).data;
  const seen = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < px.length; i += 4) {
    const [r, gr, b, a] = [px[i]!, px[i + 1]!, px[i + 2]!, px[i + 3]!];
    if (a < 200 || Math.max(r, gr, b) - Math.min(r, gr, b) < 48) continue;
    const key = ((r >> 5) << 6) | ((gr >> 5) << 3) | (b >> 5);
    const e = seen.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    seen.set(key, { n: e.n + 1, r: e.r + r, g: e.g + gr, b: e.b + b });
  }
  const top = [...seen.values()].sort((a, b) => b.n - a.n)[0];
  return top && top.n >= 20 ? `#${[top.r, top.g, top.b].map((v) => Math.round(v / top.n).toString(16).padStart(2, '0')).join('')}` : null;
}

type Center = { kind: CardCenter; img: HTMLImageElement | null };
/** Zeichnet den QR-Code samt weissem Rand (4 Module) in ein Quadrat und liefert die wirkliche Kantenlänge */
function drawQr(g: CanvasRenderingContext2D, text: string, x: number, y: number, max: number, center: Center): number {
  const m = qrMatrix(text, 'H');
  const n = m.length + 8;
  const px = Math.floor(max / n); // ganze Pixel je Modul: scharfe Kanten
  const side = px * n;
  g.fillStyle = '#ffffff';
  g.fillRect(x, y, side, side);
  g.fillStyle = '#111111';
  m.forEach((row, r) => row.forEach((on, c) => on && g.fillRect(x + (c + 4) * px, y + (r + 4) * px, px, px)));
  if (center.img && center.kind !== 'none') {
    const box = m.length * px * 0.24;
    const cx = x + side / 2;
    const cy = y + side / 2;
    const { w, h } = size(center.img);
    // Logo: breite Logos dürfen breiter sein, die verdeckte Fläche bleibt höchstens gleich
    const k = Math.min(box / Math.sqrt(w * h), (box * 1.45) / Math.max(w, h)) * 0.88;
    const pad = box * 0.07;
    const [lw, lh] = [w * k, h * k];
    g.save();
    g.fillStyle = '#ffffff';
    g.beginPath();
    if (center.kind === 'photo') g.arc(cx, cy, box / 2, 0, Math.PI * 2);
    else g.roundRect(cx - lw / 2 - pad, cy - lh / 2 - pad, lw + 2 * pad, lh + 2 * pad, pad);
    g.fill();
    g.imageSmoothingQuality = 'high';
    if (center.kind === 'photo') {
      const d = box * 0.9;
      g.beginPath();
      g.arc(cx, cy, d / 2, 0, Math.PI * 2);
      g.clip();
      g.drawImage(center.img, cx - d / 2, cy - d / 2, d, d);
    } else {
      g.drawImage(center.img, cx - lw / 2, cy - lh / 2, lw, lh);
    }
    g.restore();
  }
  return side;
}
const png = (c: HTMLCanvasElement) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('Das Bild lässt sich nicht erzeugen.'))), 'image/png'));

export async function qrPng(text: string, center: Center, max = 1480): Promise<Blob> {
  const px = Math.floor(max / (qrMatrix(text, 'H').length + 8));
  const side = px * (qrMatrix(text, 'H').length + 8);
  const [c, g] = canvas(side, side);
  drawQr(g, text, 0, 0, side, center);
  return png(c);
}

const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
/** Text in höchstens `lines` Zeilen, Schrift schrumpft bei Bedarf; liefert die nächste freie Höhe */
function fitText(g: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, px: number, weight: number, color: string): number {
  let s = px;
  do g.font = `${weight} ${s}px ${FONT}`;
  while (g.measureText(text).width > width && (s -= 2) > px * 0.55);
  let t = text;
  while (g.measureText(t).width > width && t.length > 4) t = `${t.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'top';
  g.fillText(t, x, y);
  return y + s * 1.28;
}
const shade = (hex: string, k: number) => `rgb(${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k)).join(',')})`;

/**
 * Hochformat-Bild 1290 × 2796 (iPhone Pro Max, passt sich auf allen iPhones ein). Oben bleibt ein Drittel frei für Uhr
 * und Widgets, unten der Platz für Taschenlampe und Kamera: So taugt es auch als Sperrbildschirm.
 */
export async function phoneImage(view: CardView, url: string, photo: HTMLImageElement | null, center: Center): Promise<Blob> {
  const W = 1290;
  const H = 2796;
  const [c, g] = canvas(W, H);
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, shade(view.color, 0.72));
  bg.addColorStop(1, shade(view.color, 0.38));
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);

  const v = view.values;
  const face = view.photo && photo;
  const r = 130;
  const x = 145;
  const w = W - 2 * x;
  const texts: [string, number, number, string][] = [[cardName(v), 82, 700, '#15191f']];
  if (v.jobTitle) texts.push([v.jobTitle, 46, 400, '#5b6573']);
  if (v.company) texts.push([v.company, 46, 600, '#15191f']);
  const qr = 780;
  const top = 1040;
  const head = face ? r + 36 : 72;
  const h = head + texts.reduce((n, t) => n + t[1] * 1.28, 0) + 24 + qr + 40;
  g.save();
  g.shadowColor = 'rgba(0,0,0,.28)';
  g.shadowBlur = 70;
  g.shadowOffsetY = 24;
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.roundRect(x, top, w, h, 72);
  g.fill();
  g.restore();
  if (face) {
    g.save();
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(W / 2, top, r + 12, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.arc(W / 2, top, r, 0, Math.PI * 2);
    g.clip();
    g.drawImage(face, W / 2 - r, top - r, 2 * r, 2 * r);
    g.restore();
  }
  let y = top + head;
  for (const [t, px, weight, color] of texts) y = fitText(g, t, W / 2, y, w - 120, px, weight, color);
  const n = qrMatrix(url, 'H').length + 8;
  const side = Math.floor(qr / n) * n;
  drawQr(g, url, Math.round((W - side) / 2), Math.round(y + 24), qr, center);
  return png(c);
}
