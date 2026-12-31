/**
 * Virenschutz (Regel 188): Verbindung zu ClamAV (clamd) im eigenen Docker-Netz. Der Inhalt geht über INSTREAM an den
 * Dienst, nie ein Dateipfad. Antwort: sauber, Fund mit Name oder ein Fehler – ein Fehler heisst nie «sauber».
 */
import { createReadStream } from 'node:fs';
import { connect } from 'node:net';
import { Readable } from 'node:stream';

export interface ClamdTarget {
  host: string;
  port: number;
}
export type Verdict = { state: 'clean' } | { state: 'infected'; signature: string } | { state: 'skipped' };
/** ClamAV antwortet nicht (startet, lädt neue Signaturen, zu wenig Arbeitsspeicher) */
export class ClamdUnavailable extends Error {}

const command = (t: ClamdTarget, name: string, body: Readable | null, timeoutMs: number): Promise<string> =>
  new Promise((resolve, reject) => {
    const sock = connect(t.port, t.host);
    let out = '';
    let settled = false;
    const finish = (error: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      body?.destroy();
      sock.destroy();
      if (error) reject(new ClamdUnavailable(error));
      else resolve(out.replace(/[\0\s]+$/, ''));
    };
    const timer = setTimeout(() => finish('ClamAV antwortet nicht rechtzeitig'), timeoutMs);
    sock.on('data', (d) => {
      out += d.toString('utf8');
      if (out.includes('\0')) finish(null);
    });
    sock.on('error', (e) => finish(out ? null : e.message));
    sock.on('close', () => finish(out ? null : 'Verbindung zu ClamAV abgebrochen'));
    sock.on('connect', () => {
      sock.write(`z${name}\0`);
      if (!body) return;
      void (async () => {
        for await (const chunk of body) {
          const b = chunk as Buffer;
          if (settled) return;
          if (!b.length) continue;
          const len = Buffer.alloc(4);
          len.writeUInt32BE(b.length);
          sock.write(len);
          if (!sock.write(b)) await new Promise<void>((r) => (sock.once('drain', r), sock.once('close', () => r())));
        }
        if (!settled) sock.write(Buffer.alloc(4));
      })().catch((e: Error) => finish(e.message));
    });
  });

export function parseVerdict(answer: string): Verdict {
  const hit = /^stream: (.+) FOUND$/.exec(answer);
  if (hit) return { state: 'infected', signature: hit[1]!.replace(/[^\w.\-/:()]/g, '').slice(0, 200) };
  if (answer === 'stream: OK') return { state: 'clean' };
  if (/size limit exceeded/i.test(answer)) return { state: 'skipped' };
  throw new ClamdUnavailable(answer.slice(0, 200) || 'leere Antwort von ClamAV');
}

export const scanBuffer = async (t: ClamdTarget, data: Buffer, timeoutMs: number): Promise<Verdict> => parseVerdict(await command(t, 'INSTREAM', Readable.from(chunks(data)), timeoutMs));
export const scanFile = async (t: ClamdTarget, path: string, timeoutMs: number): Promise<Verdict> => parseVerdict(await command(t, 'INSTREAM', createReadStream(path, { highWaterMark: CHUNK }), timeoutMs));

const CHUNK = 256 * 1024;
function* chunks(b: Buffer): Generator<Buffer> {
  for (let i = 0; i < b.length; i += CHUNK) yield b.subarray(i, i + CHUNK);
}

/** «ClamAV 1.5.5/28210/Sun Dec 13 06:26:32 2026» → Stand der Signaturen; null = unbekannt */
export async function signatureDate(t: ClamdTarget, timeoutMs = 60_000): Promise<Date | null> {
  const v = await command(t, 'VERSION', null, timeoutMs);
  const at = Date.parse(`${v.split('/')[2] ?? ''} UTC`);
  return Number.isFinite(at) ? new Date(at) : null;
}
