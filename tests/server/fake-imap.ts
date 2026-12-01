import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as netServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as tlsServer, TLSSocket } from 'node:tls';

/** Testzertifikat für localhost (nur für Tests, wird danach gelöscht) */
export function testCert(): { key: Buffer; cert: Buffer; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-imap-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' });
  return { key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Minimaler IMAP-Server (IMAPS oder STARTTLS): CAPABILITY, LOGIN, EXAMINE, UID SEARCH/FETCH, LOGOUT */
export async function fakeImap(key: Buffer, cert: Buffer, opts: { starttls?: boolean; user?: string; password?: string; uidValidity?: number } = {}) {
  const box = { uidValidity: opts.uidValidity ?? 42, messages: [] as { uid: number; raw: Buffer; seen: boolean }[], nextUid: 1, commands: [] as string[] };
  const add = (raw: string | Buffer, seen = false) => box.messages.push({ uid: box.nextUid++, seen, raw: Buffer.isBuffer(raw) ? raw : Buffer.from(raw.replace(/\r?\n/g, '\r\n'), 'utf8') });
  const handle = (raw: Socket | TLSSocket, secure: boolean) => {
    let sock: Socket | TLSSocket = raw;
    let buf = '';
    let tlsOn = secure;
    let authed = false;
    const out = (s: string | Buffer) => sock.write(s);
    const onLine = (line: string) => {
      const [tag, ...rest] = line.split(' ');
      const cmd = rest.join(' ');
      const up = cmd.toUpperCase();
      box.commands.push(up.split(' ').slice(0, 3).join(' '));
      if (up === 'CAPABILITY') out(`* CAPABILITY IMAP4rev1${opts.starttls && !tlsOn ? ' STARTTLS LOGINDISABLED' : ''}${tlsOn ? ' AUTH=PLAIN' : ''}\r\n${tag} OK\r\n`);
      else if (up === 'STARTTLS') {
        out(`${tag} OK Los\r\n`);
        sock.removeAllListeners('data');
        const t = new TLSSocket(sock, { isServer: true, key, cert });
        tlsOn = true;
        sock = t;
        t.on('data', onData);
      } else if (up.startsWith('LOGIN ')) {
        const m = /^LOGIN "((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)"$/i.exec(cmd);
        authed = !!m && m[1] === (opts.user ?? 'support@example.ch') && m[2]!.replace(/\\(.)/g, '$1') === (opts.password ?? 'Imap-Geheim-7');
        out(authed ? `${tag} OK angemeldet\r\n` : `${tag} NO [AUTHENTICATIONFAILED] falsch\r\n`);
      } else if (!authed) out(`${tag} BAD nicht angemeldet\r\n`);
      else if (up.startsWith('EXAMINE ')) out(`* ${box.messages.length} EXISTS\r\n* OK [UIDVALIDITY ${box.uidValidity}] ok\r\n* OK [UIDNEXT ${box.nextUid}] ok\r\n${tag} OK [READ-ONLY] fertig\r\n`);
      else if (up === 'UID SEARCH UNSEEN') out(`* SEARCH${box.messages.filter((m) => !m.seen).map((m) => ` ${m.uid}`).join('')}\r\n${tag} OK\r\n`);
      else if (up.startsWith('UID SEARCH UID ')) {
        const from = Number(/UID (\d+):\*/i.exec(cmd)![1]);
        const hits = box.messages.filter((m) => m.uid >= from).map((m) => m.uid);
        // RFC 3501: n:* liefert mindestens die letzte Nachricht
        if (!hits.length && box.messages.length) hits.push(box.messages[box.messages.length - 1]!.uid);
        out(`* SEARCH ${hits.join(' ')}\r\n${tag} OK\r\n`);
      } else if (up.startsWith('UID FETCH ')) {
        const m = /^UID FETCH ([\d,]+) \((.*)\)$/i.exec(cmd)!;
        const uids = m[1]!.split(',').map(Number);
        for (const u of uids) {
          const msg = box.messages.find((x) => x.uid === u);
          if (!msg) continue;
          const seq = box.messages.indexOf(msg) + 1;
          if (/RFC822\.SIZE/i.test(m[2]!)) out(`* ${seq} FETCH (UID ${u} RFC822.SIZE ${msg.raw.length})\r\n`);
          else if (/HEADER\.FIELDS \(([^)]*)\)/i.test(m[2]!)) {
            const want = /HEADER\.FIELDS \(([^)]*)\)/i.exec(m[2]!)![1]!.toLowerCase().split(' ');
            const head = msg.raw.subarray(0, msg.raw.indexOf('\r\n\r\n')).toString('utf8').split(/\r\n(?![ \t])/);
            const data = Buffer.from(head.filter((l) => want.includes(l.split(':')[0]!.toLowerCase())).join('\r\n') + '\r\n\r\n', 'utf8');
            out(Buffer.concat([Buffer.from(`* ${seq} FETCH (UID ${u} BODY[HEADER.FIELDS (${want.join(' ').toUpperCase()})] {${data.length}}\r\n`), data, Buffer.from(')\r\n')]));
          } else {
            const header = /HEADER/i.test(m[2]!);
            const data = header ? msg.raw.subarray(0, msg.raw.indexOf('\r\n\r\n') + 4) : msg.raw;
            out(Buffer.concat([Buffer.from(`* ${seq} FETCH (UID ${u} BODY[${header ? 'HEADER' : ''}] {${data.length}}\r\n`), data, Buffer.from(')\r\n')]));
          }
        }
        out(`${tag} OK\r\n`);
      } else if (up === 'LOGOUT') {
        out(`* BYE\r\n${tag} OK\r\n`);
        sock.end();
      } else out(`${tag} BAD unbekannt\r\n`);
    };
    const onData = (d: Buffer) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        onLine(line);
      }
    };
    sock.on('data', onData);
    sock.on('error', () => undefined);
    out('* OK fake IMAP bereit\r\n');
  };
  const server: Server = opts.starttls ? netServer((s) => handle(s, false)) : tlsServer({ key, cert }, (s) => handle(s, true));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { box, add, port: (server.address() as AddressInfo).port, close: () => new Promise<void>((r) => server.close(() => r())) };
}

