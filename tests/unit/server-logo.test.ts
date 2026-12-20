import { describe, expect, it } from 'vitest';
import { deflateSync, inflateSync } from 'node:zlib';
import { serverLogo } from '../../apps/server/src/agreement-logo';

/** Kleines PNG ohne Bildbibliothek bauen (Filter 0 bzw. 1 je Zeile) */
function png(width: number, height: number, colorType: number, rows: number[][], filters: number[]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]); // CRC wird nicht geprüft
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  const raw = Buffer.concat(rows.map((r, i) => Buffer.from([filters[i]!, ...r])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

describe('Logo für Beleg-PDFs auf dem Server', () => {
  it('PNG mit Transparenz wird auf Weiss gerechnet (Filter Sub)', () => {
    // 2×1 RGBA: rot deckend, dann voll transparent; Zeile mit Filter 1 (Sub): zweites Pixel als Differenz
    const logo = serverLogo(png(2, 1, 6, [[255, 0, 0, 255, 1, 0, 0, 1]], [1]))!;
    expect(logo.flate).toBe(true);
    expect([...inflateSync(logo.jpeg)]).toEqual([255, 0, 0, 255, 255, 255]);
    expect(logo.widthMm).toBeCloseTo(56);
    expect(logo.heightMm).toBeCloseTo(28);
  });
  it('JPEG wird unverändert übernommen, Unbekanntes ergibt kein Logo', () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x10, 0x00, 0x20, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(serverLogo(jpeg)).toMatchObject({ width: 32, height: 16, gray: false });
    expect(serverLogo(Buffer.from('GIF89a'))).toBeNull();
  });
});
