/**
 * ZIP lesen/schreiben ohne Fremdbibliothek (G37). Schreiben: Methode „deflate“ über die eingebaute
 * CompressionStream (Browser, Node ≥ 18), sonst „stored“. Lesen: „stored“ und „deflate“ (z. B. vom Finder
 * oder Explorer neu gepackte Archive). UTF-8-Dateinamen (Bit 11). Grenze 4 GB je Archiv;
 * ZIP64 nur für die Anzahl der Einträge (mehr als 65 534).
 */

import { zoneParts } from '../region';

export interface ZipEntry {
  name: string;
  data: Uint8Array;
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function viaStream(data: Uint8Array, stream: TransformStream<Uint8Array, Uint8Array>): Promise<Uint8Array> {
  const src = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(data);
      c.close();
    },
  });
  const reader = src.pipeThrough(stream).getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    total += value.length;
  }
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}
const canDeflate = () => typeof CompressionStream !== 'undefined';
const deflateRaw = (d: Uint8Array) => viaStream(d, new CompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>);
const inflateRaw = (d: Uint8Array) => viaStream(d, new DecompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>);

function dosDateTime(d: Date): [number, number] {
  // ZIP kennt keine Zeitzone: Ortszeit der Installation
  const p = zoneParts(d);
  const time = (p.hour << 11) | (p.minute << 5) | Math.floor(p.second / 2);
  const date = ((Math.max(1980, p.year) - 1980) << 9) | (p.month << 5) | p.day;
  return [time, date];
}

export async function writeZip(entries: ZipEntry[], now = new Date()): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const [time, date] = dosDateTime(now);
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name);
    const crc = crc32(e.data);
    let method = 0;
    let body = e.data;
    if (canDeflate() && e.data.length > 64) {
      const z = await deflateRaw(e.data);
      if (z.length < e.data.length) {
        method = 8;
        body = z;
      }
    }
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, method, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, body.length, true);
    lv.setUint32(22, e.data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, body.length, true);
    cv.setUint32(24, e.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    locals.push(local, body);
    centrals.push(central);
    offset += local.length + body.length;
  }
  const cdSize = centrals.reduce((s, c) => s + c.length, 0);
  if (offset + cdSize > 0xfffffffe) throw new Error('ZIP-Archiv über 4 GB wird nicht unterstützt.');
  // Das Feld für die Anzahl fasst 16 Bit: darüber ZIP64-Ende und -Verweis, sonst fehlten beim Lesen stillschweigend Dateien
  const many = entries.length >= 0xffff;
  const end = new Uint8Array(many ? 98 : 22);
  if (many) {
    const z = new DataView(end.buffer);
    z.setUint32(0, 0x06064b50, true);
    z.setBigUint64(4, 44n, true);
    z.setUint16(12, 45, true);
    z.setUint16(14, 45, true);
    z.setBigUint64(24, BigInt(entries.length), true);
    z.setBigUint64(32, BigInt(entries.length), true);
    z.setBigUint64(40, BigInt(cdSize), true);
    z.setBigUint64(48, BigInt(offset), true);
    z.setUint32(56, 0x07064b50, true);
    z.setBigUint64(64, BigInt(offset + cdSize), true);
    z.setUint32(72, 1, true);
  }
  const ev = new DataView(end.buffer, end.length - 22);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, Math.min(entries.length, 0xffff), true);
  ev.setUint16(10, Math.min(entries.length, 0xffff), true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + end.length);
  let p = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

/** Entpackt höchstens `max` Bytes; mehr bricht ab, bevor es den Speicher füllt */
async function inflateMax(d: Uint8Array, max: number): Promise<Uint8Array> {
  const reader = (new Blob([d as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw')) as ReadableStream<Uint8Array>).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      throw new Error('ZIP-Eintrag ist entpackt zu gross.');
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let p = 0;
  for (const x of parts) (out.set(x, p), (p += x.length));
  return out;
}

/** `only` liest nur den ersten passenden Eintrag, entpackt höchstens `max` Bytes (für Dateien von aussen) */
export async function readZip(bytes: Uint8Array, only?: { match: (name: string) => boolean; max: number }): Promise<ZipEntry[]> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Keine gültige ZIP-Datei.');
  let count = v.getUint16(eocd + 10, true);
  if (count === 0xffff && eocd >= 76 && v.getUint32(eocd - 20, true) === 0x07064b50) {
    const z = Number(v.getBigUint64(eocd - 12, true));
    if (z + 56 > eocd || v.getUint32(z, true) !== 0x06064b50) throw new Error('ZIP-Verzeichnis beschädigt.');
    count = Number(v.getBigUint64(z + 32, true));
  }
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('ZIP-Verzeichnis beschädigt.');
    const method = v.getUint16(p + 10, true);
    const crc = v.getUint32(p + 16, true);
    const csize = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const localOff = v.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/') || (only && !only.match(name))) continue;
    const lNameLen = v.getUint16(localOff + 26, true);
    const lExtraLen = v.getUint16(localOff + 28, true);
    const start = localOff + 30 + lNameLen + lExtraLen;
    const raw = bytes.subarray(start, start + csize);
    let data: Uint8Array;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = only ? await inflateMax(raw, only.max) : await inflateRaw(raw);
    else throw new Error(`ZIP-Eintrag „${name}“: Kompressionsmethode ${method} wird nicht unterstützt.`);
    if (crc32(data) !== crc) throw new Error(`ZIP-Eintrag „${name}“ ist beschädigt (Prüfsumme).`);
    out.push({ name, data });
    if (only) break;
  }
  return out;
}
