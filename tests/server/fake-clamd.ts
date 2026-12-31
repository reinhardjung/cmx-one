import { createServer, type Socket } from 'node:net';
import type { AddressInfo } from 'node:net';

/** Prüfdatei der Virenscanner-Hersteller (harmlos), zusammengesetzt, damit diese Quelldatei selbst nicht anschlägt */
export const EICAR = ['X5O!P%@AP[4\\PZX54(P^)7CC)7}$', 'EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*'].join('');

/** clamd-Attrappe: INSTREAM und VERSION wie das Original; `down` schweigt, `date` = Stand der Signaturen */
export async function fakeClamd() {
  const state = { down: false, limit: Infinity, date: new Date(), scans: 0 };
  const open = new Set<Socket>();
  const server = createServer((sock) => {
    open.add(sock);
    sock.on('close', () => open.delete(sock)).on('error', () => undefined);
    let buf = Buffer.alloc(0);
    sock.on('data', (d: Buffer) => {
      if (state.down) return;
      buf = Buffer.concat([buf, d]);
      const nul = buf.indexOf(0);
      const cmd = buf.subarray(0, nul).toString();
      if (cmd === 'zVERSION') return void sock.end(`ClamAV 1.5.5/28210/${state.date.toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/, '$1 $3 $2 $5 $4')}\0`);
      const parts: Buffer[] = [];
      let i = nul + 1;
      for (;;) {
        if (i + 4 > buf.length) return;
        const n = buf.readUInt32BE(i);
        if (!n) break;
        if (i + 4 + n > buf.length) return;
        parts.push(buf.subarray(i + 4, i + 4 + n));
        i += 4 + n;
      }
      state.scans++;
      const all = Buffer.concat(parts);
      sock.end(all.length > state.limit ? 'INSTREAM size limit exceeded. ERROR\0' : all.includes(EICAR) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    state,
    target: { host: '127.0.0.1', port: (server.address() as AddressInfo).port },
    close: () => new Promise<void>((r) => (open.forEach((s) => s.destroy()), server.close(() => r()))),
  };
}
