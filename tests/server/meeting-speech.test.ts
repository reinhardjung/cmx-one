import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pack, regions, toRecording } from '../../apps/server/src/meetings/speech';
import { whisperTranscribe } from '../../apps/server/src/meetings/transcript';

/** Stille überspringen (22.12.2026): nur hörbare Stellen an Whisper, Zeiten der Aufnahme, nichts Leises verlieren */
const RATE = 8000;
const db = (x: number) => 10 ** (x / 20) * 32768;
/** Tonspur mit Grundrauschen und Tönen [Beginn, Dauer, Pegel in dB] */
function track(seconds: number, sounds: [number, number, number][], noise = -70): Buffer {
  const pcm = Buffer.alloc(seconds * RATE * 2);
  for (let i = 0; i < seconds * RATE; i++) {
    const s = sounds.find(([at, len]) => i >= at * RATE && i < (at + len) * RATE);
    const v = (s ? Math.SQRT2 * db(s[2]) * Math.sin(i * 0.7) : 0) + (Math.random() * 2 - 1) * Math.sqrt(3) * db(noise);
    pcm.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v))), i * 2);
  }
  const fmt = Buffer.from('RIFF\0\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\0\0\0\0\0\0\0\0\x02\0\x10\0LIST\x04\0\0\0INFOdata\0\0\0\0', 'latin1');
  fmt.writeUInt32LE(RATE, 24);
  fmt.writeUInt32LE(pcm.length, fmt.length - 4);
  return Buffer.concat([fmt, pcm]);
}
/** Whisper-Attrappe: hört die Töne im gesendeten Stück und meldet sie mit Zeiten – jeden als Satz oder alle als einen */
async function fakeWhisper(joined: boolean) {
  const seconds: number[] = [];
  const s = createServer((req, res) => {
    const c: Buffer[] = [];
    req.on('data', (x: Buffer) => c.push(x));
    req.on('end', () => {
      const body = Buffer.concat(c);
      const at = body.indexOf('RIFF');
      const pcm = body.subarray(at + 44, at + 44 + body.readUInt32LE(at + 40));
      seconds.push(pcm.length / 2 / RATE);
      const found: { start: number; end: number }[] = [];
      for (let t = 0; t < pcm.length / 2; t += 80) {
        let sum = 0;
        for (let i = t; i < Math.min(t + 80, pcm.length / 2); i++) sum += pcm.readInt16LE(i * 2) ** 2;
        if (Math.sqrt(sum / 80) < db(-55)) continue;
        const last = found.at(-1);
        if (last && t / RATE - last.end < 0.3) last.end = (t + 80) / RATE;
        else found.push({ start: t / RATE, end: (t + 80) / RATE });
      }
      const words = found.map((f, i) => ({ word: ` Wort${i + 1}`, ...f }));
      const segments = joined ? [{ start: found[0]?.start, end: found.at(-1)?.end, text: words.map((w) => w.word).join(''), words }] : words.map((w) => ({ start: w.start, end: w.end, text: w.word, words: [w] }));
      res.end(JSON.stringify({ text: '', segments }));
    });
  });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, seconds, close: () => new Promise((r) => s.close(r)) };
}

describe('Meeting-Transkript: Stille überspringen', () => {
  // laut, leise (-45 dB), sehr kurz und leise, spät
  const sounds: [number, number, number][] = [[5, 2, -20], [60, 1.5, -45], [130.5, 0.2, -45], [290, 3, -30]];
  for (const joined of [false, true])
    it(joined ? 'ein Satz über übersprungene Pausen wird an den Pausen geteilt' : 'auch leise und kurze Wortmeldungen, mit den Zeiten der Aufnahme', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'cmx-speech-'));
      const w = await fakeWhisper(joined);
      try {
        await writeFile(join(dir, 'Reiny.wav'), track(300, sounds));
        const segs = await whisperTranscribe(w.url, join(dir, 'Reiny.wav'));
        expect(segs.map((s) => s.text)).toEqual(['Wort1', 'Wort2', 'Wort3', 'Wort4']);
        segs.forEach((s, i) => expect(Math.abs(s.start - sounds[i]![0]), `Beginn ${i}`).toBeLessThan(0.05));
        expect(w.seconds).toHaveLength(1);
        expect(w.seconds[0]).toBeLessThan(13);
        await writeFile(join(dir, 'Stumm.wav'), track(30, []));
        expect(await whisperTranscribe(w.url, join(dir, 'Stumm.wav'))).toEqual([]);
      } finally {
        await w.close();
        await rm(dir, { recursive: true, force: true });
      }
    });

  it('lautes Grundrauschen: im Zweifel alles abschreiben; Stücke höchstens zwei Minuten, lückenlos', () => {
    const rs = regions(new Float32Array(30_000).fill(-40));
    expect(rs[0]!.start).toBe(0);
    expect(rs.at(-1)!.end).toBeCloseTo(600);
    rs.slice(1).forEach((r, i) => expect(r.start).toBe(rs[i]!.end));
    for (const c of pack(rs)) expect(c.at(-1)!.at + c.at(-1)!.end - c.at(-1)!.start).toBeLessThanOrEqual(120);
    // wer nur zum Sprechen einschaltet: Leises bleibt trotz fehlendem Grundrauschen
    const talk = new Float32Array(1000).fill(-120).fill(-30, 100, 300).fill(-48, 600, 650);
    expect(regions(talk)).toHaveLength(2);
  });

  it('ohne Wortzeiten bleibt der Satz ganz und beginnt richtig', () => {
    const parts = [{ start: 10, end: 12, at: 0 }, { start: 100, end: 103, at: 2.6 }];
    expect(toRecording([{ start: 0.4, end: 4, text: 'a b' }], parts)).toEqual([{ start: 10.4, end: 101.4, text: 'a b' }]);
  });
});
