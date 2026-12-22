/**
 * Stille überspringen (Meeting-Transkript, 22.12.2026): In der Tonspur einer Person ist es meist still, Whisper rechnet
 * aber für jede Sekunde gleich lange. Aus der WAV-Spur gehen darum nur die hörbaren Stellen an Whisper, dicht
 * hintereinander in Stücken von höchstens zwei Minuten; danach werden die Zeiten auf die Aufnahme zurückgerechnet.
 * Bewusst vorsichtig: Es zählt nur die Lautstärke, nicht ob es nach Sprache klingt. Im Zweifel wird abgeschrieben.
 * (Whispers eigene Erkennung taugt hier nicht: Sie wird auf einem belasteten Server über 20-mal langsamer.)
 */
import { open, type FileHandle } from 'node:fs/promises';

const FRAME = 0.02;
/** kürzere Pausen bleiben Teil der Wortmeldung */
const MIN_SILENCE = 0.6;
/** Rand um jede Stelle, damit leise Wortanfänge und -enden dabei sind */
const PAD = 0.4;
/** kürzer ist ein Knacken, kein Wort */
const MIN_SOUND = 0.06;
/** Stille zwischen zwei Stellen im Stück */
const GAP = 0.6;
const CHUNK_MAX = 120;
/** Schwelle: 6 dB über dem Grundrauschen, aber nie über -50 dB (leises Sprechen) und nie unter -65 dB */
const ABOVE_NOISE = 6;
const LEVEL_MIN = -65;
const LEVEL_MAX = -50;

export interface Region {
  start: number;
  end: number;
}
/** Stelle der Aufnahme (start, end) ab Sekunde `at` im Stück */
export interface Part extends Region {
  at: number;
}
interface Word {
  start: number;
  text: string;
}
export interface ChunkSegment {
  start: number;
  end: number;
  text: string;
  words?: Word[];
}

export interface Wav {
  file: FileHandle;
  rate: number;
  offset: number;
  samples: number;
}

/** WAV (16 Bit, mono) öffnen; null = anderes Format */
export async function openWav(path: string): Promise<Wav | null> {
  const file = await open(path, 'r');
  try {
    const size = (await file.stat()).size;
    const h = Buffer.alloc(12);
    await file.read(h, 0, 12, 0);
    if (h.toString('latin1', 0, 4) === 'RIFF' && h.toString('latin1', 8, 12) === 'WAVE') {
      let rate = 0;
      for (let pos = 12; pos + 8 <= size; ) {
        const c = Buffer.alloc(24);
        await file.read(c, 0, 24, pos);
        const id = c.toString('latin1', 0, 4);
        const len = c.readUInt32LE(4);
        if (id === 'fmt ') {
          if (c.readUInt16LE(10) !== 1 || c.readUInt16LE(22) !== 16) break;
          rate = c.readUInt32LE(12);
        } else if (id === 'data') {
          if (!rate) break;
          return { file, rate, offset: pos + 8, samples: Math.floor(Math.min(len, size - pos - 8) / 2) };
        }
        pos += 8 + len + (len % 2);
      }
    }
  } catch (e) {
    await file.close();
    throw e;
  }
  await file.close();
  return null;
}

/** Lautstärke je 20 ms in dB (0 = Vollaussteuerung) */
export async function levels(w: Wav): Promise<Float32Array> {
  const n = Math.round(w.rate * FRAME);
  const out = new Float32Array(Math.ceil(w.samples / n));
  const block = Buffer.alloc(n * 2 * 500);
  for (let f = 0; f < out.length; f += 500) {
    const { bytesRead } = await w.file.read(block, 0, Math.min(block.length, (w.samples - f * n) * 2), w.offset + f * n * 2);
    for (let i = 0; i * n * 2 < bytesRead; i++) {
      let sum = 0;
      const to = Math.min((i + 1) * n, bytesRead >> 1);
      for (let s = i * n; s < to; s++) sum += block.readInt16LE(s * 2) ** 2;
      out[f + i] = 10 * Math.log10(sum / (to - i * n) / 32768 ** 2 + 1e-12);
    }
  }
  return out;
}

/** Hörbare Stellen; überlange werden an der leisesten Stelle geteilt */
export function regions(level: Float32Array): Region[] {
  // Grundrauschen = leisestes Zehntel ohne die völlig stummen Teile (Mikrofon aus)
  const heard = level.filter((x) => x > -80).sort();
  if (!heard.length) return [];
  const min = Math.min(LEVEL_MAX, Math.max(LEVEL_MIN, heard[Math.floor(heard.length / 10)]! + ABOVE_NOISE));
  const raw: { from: number; to: number; loud: number }[] = [];
  for (let i = 0; i < level.length; i++) {
    if (level[i]! < min) continue;
    const last = raw.at(-1);
    if (last && (i - last.to) * FRAME < MIN_SILENCE) {
      last.to = i + 1;
      last.loud++;
    } else raw.push({ from: i, to: i + 1, loud: 1 });
  }
  const total = level.length * FRAME;
  const out: Region[] = [];
  for (const r of raw) {
    if (r.loud * FRAME < MIN_SOUND - 1e-9) continue;
    const start = Math.max(0, r.from * FRAME - PAD);
    const end = Math.min(total, r.to * FRAME + PAD);
    const last = out.at(-1);
    if (last && start <= last.end) last.end = end;
    else out.push({ start, end });
  }
  return out.flatMap((r) => {
    const parts: Region[] = [];
    let start = r.start;
    while (r.end - start > CHUNK_MAX) {
      let cut = Math.round((start + CHUNK_MAX - 20) / FRAME);
      for (let i = cut; i < (start + CHUNK_MAX) / FRAME - 1; i++) if (level[i]! < level[cut]!) cut = i;
      parts.push({ start, end: cut * FRAME });
      start = cut * FRAME;
    }
    return [...parts, { start, end: r.end }];
  });
}

/** Stellen zu Stücken von höchstens zwei Minuten zusammenlegen */
export function pack(rs: Region[]): Part[][] {
  const chunks: Part[][] = [];
  let length = 0;
  for (const r of rs) {
    const len = r.end - r.start;
    const cur = chunks.at(-1);
    if (cur && length + GAP + len <= CHUNK_MAX) {
      cur.push({ ...r, at: length + GAP });
      length += GAP + len;
    } else {
      chunks.push([{ ...r, at: 0 }]);
      length = len;
    }
  }
  return chunks;
}

/** Ein Stück als eigene WAV-Datei */
export async function chunkWav(w: Wav, parts: Part[]): Promise<Buffer> {
  const last = parts.at(-1)!;
  const data = Buffer.alloc(Math.round((last.at + last.end - last.start) * w.rate) * 2);
  for (const p of parts) {
    const from = Math.round(p.start * w.rate);
    const to = Math.round(p.at * w.rate) * 2;
    const len = Math.min((Math.min(w.samples, Math.round(p.end * w.rate)) - from) * 2, data.length - to);
    if (len > 0) await w.file.read(data, to, len, w.offset + from * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'latin1');
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8, 'latin1');
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(w.rate, 24);
  h.writeUInt32LE(w.rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36, 'latin1');
  h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

/** Zeiten eines Stücks auf die Aufnahme zurückrechnen; Sätze über eine übersprungene Pause hinweg werden dort geteilt */
export function toRecording(segs: ChunkSegment[], parts: Part[]): ChunkSegment[] {
  // Teil, in dem (oder in dessen Nähe) die Sekunde t des Stücks liegt
  const partAt = (t: number) => {
    let i = 0;
    while (i + 1 < parts.length && t >= parts[i + 1]!.at - GAP / 2) i++;
    return i;
  };
  const time = (t: number, i: number) => Math.min(parts[i]!.end, parts[i]!.start + Math.max(0, t - parts[i]!.at));
  return segs.flatMap((s) => {
    const first = partAt(s.start);
    const last = Math.max(first, partAt(Math.max(s.start, s.end - 0.05)));
    const words = s.words ?? [];
    if (first === last || !words.length) return [{ start: time(s.start, first), end: time(s.end, last), text: s.text }];
    const out: { i: number; start: number; text: string }[] = [];
    for (const w of words) {
      const cur = out.at(-1);
      // nur vor einem neuen Wort teilen (Whisper liefert Wortteile; ein neues Wort beginnt mit Leerzeichen)
      const i = Math.min(last, Math.max(cur?.i ?? first, partAt(w.start)));
      if (cur && (i === cur.i || !/^\s/.test(w.text))) cur.text += w.text;
      else out.push({ i, start: Math.max(w.start, s.start), text: w.text });
    }
    return out.map((o, n) => ({ start: time(o.start, o.i), end: n === out.length - 1 ? time(s.end, o.i) : parts[o.i]!.end, text: o.text }));
  });
}
