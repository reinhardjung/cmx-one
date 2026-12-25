/**
 * Beleg-PDF lesen (Regel 133): Text mit Poppler bzw. Texterkennung, Zahlungsangaben aus dem Swiss QR Code. Alles läuft
 * auf dem eigenen Server; es wird nichts an einen fremden Dienst gegeben.
 */
import { parseSwissQr, readReceipt, type ReceiptReading, type SwissQrBill } from '@cmx/contracts';
import jsQR from 'jsqr';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ServerConfig } from '../config';
import { extractText, runTool, type ExtractResult } from './extract';

const MAX_SECONDS = 180;
/** So viele Seiten werden nach einem QR-Code abgesucht */
const QR_PAGES = 4;
const PAYMENT_PART = /Zahlteil|Empfangsschein|Section paiement|Récépissé|Sezione pagamento|Payment part/i;

/** Graustufenbild (PGM P5) → QR-Inhalt; zuerst die untere Hälfte, dort liegt der Zahlteil */
export function qrFromPgm(pgm: Buffer): string | null {
  const head = /^P5\s+(?:#[^\n]*\s+)*(\d+)\s+(\d+)\s+255\s/.exec(pgm.toString('latin1', 0, 200));
  if (!head) return null;
  const [w, h] = [Number(head[1]), Number(head[2])];
  const data = pgm.subarray(head[0].length);
  if (data.length < w * h) return null;
  const scan = (top: number): string | null => {
    const rgba = new Uint8ClampedArray(w * (h - top) * 4);
    for (let i = 0, p = w * top; p < w * h; p++, i += 4) {
      rgba[i] = rgba[i + 1] = rgba[i + 2] = data[p]!;
      rgba[i + 3] = 255;
    }
    return jsQR(rgba, w, h - top, { inversionAttempts: 'dontInvert' })?.data ?? null;
  };
  const low = scan(Math.floor(h / 2));
  return low && parseSwissQr(low) ? low : scan(0);
}

export async function readReceiptPdf(config: Pick<ServerConfig, 'storageDir' | 'ocr'>, pdf: Buffer, meta: { fileName: string; subject: string }): Promise<ReceiptReading & { readable: boolean }> {
  const workDir = join(config.storageDir, 'tmp', `beleg-${randomUUID()}`);
  await mkdir(workDir, { recursive: true, mode: 0o700 });
  const path = join(workDir, 'beleg.pdf');
  const ocr = { ...config.ocr, timeoutSeconds: Math.min(config.ocr.timeoutSeconds, MAX_SECONDS) };
  try {
    await writeFile(path, pdf, { mode: 0o600 });
    // verschlüsselt, beschädigt oder zu gross: der Beleg bleibt unerkannt, die Datei geht trotzdem nicht verloren
    const doc: ExtractResult | null = await extractText(ocr, { name: 'beleg.pdf', mimeType: 'application/pdf', path, workDir, layout: true }).catch(() => null);
    const pages = doc?.pages ?? [];
    const likely = pages.flatMap((p, i) => (PAYMENT_PART.test(p) ? [i] : []));
    const order = [...new Set([...likely, ...(pages.length <= QR_PAGES || doc?.ocr ? pages.map((_, i) => i) : [])])].slice(0, QR_PAGES);
    let qr: SwissQrBill | null = null;
    for (const i of order) {
      const base = join(workDir, `qr-${i + 1}`);
      try {
        await runTool(ocr, 'pdftoppm', ['-f', String(i + 1), '-l', String(i + 1), '-singlefile', '-gray', '-scale-to', '2600', path, base], { cwd: workDir, deadline: Date.now() + 60_000, maxSeconds: 60 });
        qr = parseSwissQr(qrFromPgm(await readFile(`${base}.pgm`)) ?? '');
      } catch {
        qr = null;
      }
      if (qr) break;
    }
    return { ...readReceipt({ text: pages.join('\f'), fileName: meta.fileName, subject: meta.subject, qr }), readable: !!doc };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
