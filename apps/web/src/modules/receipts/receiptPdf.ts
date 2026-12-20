import type { ReceiptPdfLogo } from '@cmx/contracts';

/** Aufbereitung der Belegdaten liegt in @cmx/contracts (auch für den Rechnungslauf auf dem Server). */
export { RECEIPT_TYPE_LABEL, formatSwissPhone, websiteUri, canDun, letterheadContact, buildReceiptPdf, type ReceiptPdfContext } from '@cmx/contracts';

/**
 * Logo für das PDF vorbereiten: proportional in 56 × 31,5 mm einpassen (Original), auf Weiss
 * flachrechnen (Transparenz) und als JPEG mit ca. 300 dpi liefern. Läuft nur im Browser.
 */
export async function prepareLogo(blob: Blob): Promise<ReceiptPdfLogo | null> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Logo nicht lesbar'));
      i.src = url;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return null;
    const scale = Math.min(56 / w, 31.5 / h);
    const widthMm = w * scale;
    const heightMm = h * scale;
    const px = (v: number) => Math.max(1, Math.round((v / 25.4) * 300));
    const cw = Math.min(px(widthMm), Math.max(w, 1) * 2);
    const ch = Math.max(1, Math.round((cw * h) / w));
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, cw, ch);
    g.drawImage(img, 0, 0, cw, ch);
    const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92));
    if (!jpeg) return null;
    return { jpeg: new Uint8Array(await jpeg.arrayBuffer()), width: cw, height: ch, widthMm, heightMm };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
