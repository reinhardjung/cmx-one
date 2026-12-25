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

/** Minimaler IMAP-Server (IMAPS oder STARTTLS): CAPABILITY, LOGIN, EXAMINE, SELECT, LIST, UID SEARCH/FETCH/MOVE, LOGOUT */
export async function fakeImap(key: Buffer, cert: Buffer, opts: { starttls?: boolean; user?: string; password?: string; uidValidity?: number; junk?: boolean; prefix?: boolean } = {}) {
  type Msg = { uid: number; raw: Buffer; seen: boolean };
  // weitere Ordner nur für MailScan; `messages` ist immer der Posteingang
  const folders = { Spam: [] as Msg[], Gesendet: [] as Msg[] };
  // „prefix“: Ordner heissen „INBOX.Spam“ und tragen keine Kennzeichen (z. B. Courier, cPanel)
  const short = (name: string) => (opts.prefix ? name.replace(/^INBOX\./, '') : name);
  const box = {
    password: opts.password ?? 'Imap-Geheim-7',
    folders, uidValidity: opts.uidValidity ?? 42, messages: [] as { uid: number; raw: Buffer; seen: boolean }[], nextUid: 1, commands: [] as string[] };
  const add = (raw: string | Buffer, seen = false) => box.messages.push({ uid: box.nextUid++, seen, raw: Buffer.isBuffer(raw) ? raw : Buffer.from(raw.replace(/\r?\n/g, '\r\n'), 'utf8') });
  const handle = (raw: Socket | TLSSocket, secure: boolean) => {
    let sock: Socket | TLSSocket = raw;
    let buf = '';
    let tlsOn = secure;
    let authed = false;
    let cur: Msg[] = box.messages;
    let writable = false;
    const out = (s: string | Buffer) => sock.write(s);
    const onLine = (line: string) => {
      const [tag, ...rest] = line.split(' ');
      const cmd = rest.join(' ');
      const up = cmd.toUpperCase();
      box.commands.push(up.split(' ').slice(0, 3).join(' '));
      if (up === 'CAPABILITY') out(`* CAPABILITY IMAP4rev1${authed ? ' MOVE' : ''}${opts.starttls && !tlsOn ? ' STARTTLS LOGINDISABLED' : ''}${tlsOn ? ' AUTH=PLAIN' : ''}\r\n${tag} OK\r\n`);
      else if (up === 'STARTTLS') {
        out(`${tag} OK Los\r\n`);
        sock.removeAllListeners('data');
        const t = new TLSSocket(sock, { isServer: true, key, cert });
        tlsOn = true;
        sock = t;
        t.on('data', onData);
      } else if (up.startsWith('LOGIN ')) {
        const m = /^LOGIN "((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)"$/i.exec(cmd);
        authed = !!m && m[1] === (opts.user ?? 'support@example.ch') && m[2]!.replace(/\\(.)/g, '$1') === box.password;
        out(authed ? `${tag} OK angemeldet\r\n` : `${tag} NO [AUTHENTICATIONFAILED] falsch\r\n`);
      } else if (!authed) out(`${tag} BAD nicht angemeldet\r\n`);
      else if (up === 'LIST "" "*"') out(opts.prefix ? `* LIST () "." "INBOX"\r\n* LIST () "." "INBOX.Spam"\r\n* LIST () "." "INBOX.Gesendet"\r\n${tag} OK\r\n` : `* LIST () "/" "INBOX"\r\n${opts.junk ? '* LIST (\\Junk) "/" "Spam"\r\n* LIST (\\Sent) "/" "Gesendet"\r\n' : ''}${tag} OK\r\n`);
      else if (opts.junk && /^(EXAMINE|SELECT) /.test(up)) {
        const name = short(/"(.*)"/.exec(cmd)![1]!);
        writable = up.startsWith('SELECT');
        cur = name in folders ? folders[name as keyof typeof folders] : box.messages;
        out(`* ${cur.length} EXISTS\r\n* OK [UIDVALIDITY ${box.uidValidity}] ok\r\n* OK [UIDNEXT ${box.nextUid}] ok\r\n${tag} OK fertig\r\n`);
      } else if (up.startsWith('UID MOVE ')) {
        const m = /^UID MOVE (\d+) "(.*)"$/i.exec(cmd)!;
        const i = cur.findIndex((x) => x.uid === Number(m[1]));
        if (!writable || i < 0) return void out(`${tag} NO nicht möglich\r\n`);
        const [msg] = cur.splice(i, 1);
        (short(m[2]!) in folders ? folders[short(m[2]!) as keyof typeof folders] : box.messages).push({ ...msg!, uid: box.nextUid++ });
        out(`${tag} OK\r\n`);
      } else if (/^UID SEARCH TO /.test(up)) {
        const m = /^UID SEARCH TO "(.*)"$/i.exec(cmd)!;
        const hits = cur.filter((x) => x.raw.toString('utf8').split('\r\n\r\n')[0]!.toLowerCase().split('\r\n').some((l) => l.startsWith('to:') && l.includes(m[1]!.toLowerCase())));
        out(`* SEARCH${hits.map((x) => ` ${x.uid}`).join('')}\r\n${tag} OK\r\n`);
      } else if (up.startsWith('EXAMINE ')) out(`* ${box.messages.length} EXISTS\r\n* OK [UIDVALIDITY ${box.uidValidity}] ok\r\n* OK [UIDNEXT ${box.nextUid}] ok\r\n${tag} OK [READ-ONLY] fertig\r\n`);
      else if (up === 'UID SEARCH UNSEEN') out(`* SEARCH${box.messages.filter((m) => !m.seen).map((m) => ` ${m.uid}`).join('')}\r\n${tag} OK\r\n`);
      else if (up.startsWith('UID SEARCH UID ')) {
        const from = Number(/UID (\d+):\*/i.exec(cmd)![1]);
        const hits = cur.filter((m) => m.uid >= from).map((m) => m.uid);
        // RFC 3501: n:* liefert mindestens die letzte Nachricht
        if (!hits.length && cur.length) hits.push(cur[cur.length - 1]!.uid);
        out(`* SEARCH ${hits.join(' ')}\r\n${tag} OK\r\n`);
      } else if (up.startsWith('UID FETCH ')) {
        const m = /^UID FETCH ([\d,]+) \((.*)\)$/i.exec(cmd)!;
        const uids = m[1]!.split(',').map(Number);
        for (const u of uids) {
          const msg = cur.find((x) => x.uid === u);
          if (!msg) continue;
          const seq = cur.indexOf(msg) + 1;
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

