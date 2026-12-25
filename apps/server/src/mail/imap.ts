import { connect as netConnect, type Socket } from 'node:net';
import { checkServerIdentity, connect as tlsConnect, type ConnectionOptions, type TLSSocket } from 'node:tls';

/**
 * Schlanker IMAP4rev1-Client (RFC 3501) ohne Zusatzbibliothek: ausschliesslich IMAPS oder STARTTLS mit
 * Zertifikatsprüfung, Anmeldung nur über TLS. Das Postfach wird nur gelesen (EXAMINE, BODY.PEEK) –
 * keine Flags, keine Löschungen; das Original bleibt immer im Postfach. Einzige Ausnahme ist MailScan
 * (Regel 125): `select` und `move` verschieben einzelne Nachrichten in einen anderen Ordner desselben Postfachs.
 */
export interface ImapConfig {
  host: string;
  port: number;
  tls: 'imaps' | 'starttls';
  user: string;
  password: string;
  /** nur Tests: zusätzliche Vertrauensanker */
  ca?: string | Buffer;
  /**
   * Interner Weg zum eigenen Mailserver (z. B. stalwart:993): verbunden wird dorthin, das TLS-Zertifikat wird aber
   * weiter gegen `host` geprüft. Vermeidet den Umweg über die öffentliche Adresse des eigenen Servers (15.12.2026).
   */
  via?: { host: string; port: number };
  timeoutMs?: number;
}

export class ImapError extends Error {
  constructor(
    message: string,
    readonly permanent = false,
  ) {
    super(message);
  }
}

interface Untagged {
  text: string;
  literals: Buffer[];
}

const SAFE = (s: string) => s.replace(/[^\x20-\x7e]/g, '').slice(0, 200);
const MAX_LITERAL = 64 * 1024 * 1024;

class Reader {
  private buf: Buffer = Buffer.alloc(0);
  private wake: (() => void) | null = null;
  private failed: Error | null = null;
  constructor(
    public sock: Socket | TLSSocket,
    private readonly timeoutMs: number,
  ) {
    this.attach(sock);
  }
  attach(sock: Socket | TLSSocket) {
    this.sock = sock;
    sock.on('data', (d: Buffer) => {
      this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
      this.wake?.();
    });
    sock.on('error', (e) => this.fail(e));
    sock.on('close', () => this.fail(new Error('Verbindung vom IMAP-Server geschlossen.')));
  }
  detach() {
    this.sock.removeAllListeners('data');
    this.sock.removeAllListeners('error');
    this.sock.removeAllListeners('close');
  }
  private fail(e: Error) {
    if (!this.failed) this.failed = e;
    this.wake?.();
  }
  private async need(pred: () => boolean): Promise<void> {
    while (!pred()) {
      if (this.failed) throw this.failed;
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => {
          this.wake = null;
          reject(new Error('Zeitüberschreitung beim IMAP-Server.'));
        }, this.timeoutMs);
        this.wake = () => {
          clearTimeout(t);
          this.wake = null;
          resolve();
        };
      });
    }
  }
  async line(): Promise<string> {
    await this.need(() => this.buf.indexOf('\r\n') >= 0 || this.buf.length > 1024 * 1024);
    const i = this.buf.indexOf('\r\n');
    if (i < 0) throw new Error('Antwortzeile des IMAP-Servers zu lang.');
    const l = this.buf.subarray(0, i).toString('utf8');
    this.buf = this.buf.subarray(i + 2);
    return l;
  }
  async bytes(n: number): Promise<Buffer> {
    await this.need(() => this.buf.length >= n);
    const b = Buffer.from(this.buf.subarray(0, n));
    this.buf = this.buf.subarray(n);
    return b;
  }
  /** Eine logische Antwort inkl. Literale {n} */
  async response(): Promise<Untagged> {
    let text = '';
    const literals: Buffer[] = [];
    for (;;) {
      const l = await this.line();
      const m = /\{(\d+)\+?\}$/.exec(l);
      if (!m) return { text: text + l, literals };
      const n = Number(m[1]);
      if (n > MAX_LITERAL) throw new Error('Nachricht zu gross.');
      text += `${l.slice(0, m.index)}\u0000${literals.length}\u0000`;
      literals.push(await this.bytes(n));
    }
  }
}

/** IMAP-Zeichenkette für Suchkriterien (nur druckbares ASCII, sonst null) */
export const imapString = (s: string): string | null => (quotable(s) ? quote(s) : null);
const quote = (s: string) => `"${s.replace(/[\\"]/g, '\\$&')}"`;
const quotable = (s: string) => /^[\x20-\x7e]*$/.test(s);

export class ImapSession {
  private tagN = 0;
  private caps: string[] = [];
  private constructor(private r: Reader) {}

  static async open(cfg: ImapConfig): Promise<ImapSession> {
    const timeoutMs = cfg.timeoutMs ?? 30_000;
    const target = cfg.via ?? { host: cfg.host, port: cfg.port };
    const tlsOpts = (socket?: Socket): ConnectionOptions => ({ host: target.host, port: target.port, servername: cfg.host, socket, ca: cfg.ca, minVersion: 'TLSv1.2', rejectUnauthorized: true, checkServerIdentity: (_h, cert) => checkServerIdentity(cfg.host, cert) });
    const opened: (Socket | TLSSocket)[] = [];
    try {
      const sock = await new Promise<Socket | TLSSocket>((resolve, reject) => {
        const s = cfg.tls === 'imaps' ? tlsConnect(tlsOpts(), () => resolve(s)) : netConnect({ host: target.host, port: target.port }, () => resolve(s));
        opened.push(s);
        s.once('error', reject);
        s.setTimeout(timeoutMs, () => s.destroy(new Error('Zeitüberschreitung beim Verbindungsaufbau.')));
      });
      sock.setTimeout(0);
      const ses = new ImapSession(new Reader(sock, timeoutMs));
      const greet = await ses.r.response();
      if (!/^\* (OK|PREAUTH)\b/i.test(greet.text)) throw new ImapError(`Begrüssung: ${SAFE(greet.text)}`);
      if (cfg.tls === 'starttls') {
        await ses.capability();
        if (!ses.caps.includes('STARTTLS')) throw new ImapError('Der IMAP-Server bietet kein STARTTLS an.', true);
        await ses.cmd('STARTTLS');
        ses.r.detach();
        const plain = ses.r.sock as Socket;
        const secured = await new Promise<TLSSocket>((resolve, reject) => {
          const s = tlsConnect(tlsOpts(plain), () => resolve(s));
          opened.push(s);
          s.once('error', reject);
        });
        ses.r = new Reader(secured, timeoutMs);
      }
      await ses.capability();
      if (ses.caps.includes('LOGINDISABLED')) throw new ImapError('Der IMAP-Server erlaubt keine Anmeldung.', true);
      try {
        if (quotable(cfg.user) && quotable(cfg.password)) await ses.cmd(`LOGIN ${quote(cfg.user)} ${quote(cfg.password)}`, true);
        else {
          const ir = Buffer.from(`\0${cfg.user}\0${cfg.password}`, 'utf8').toString('base64');
          if (ses.caps.includes('SASL-IR')) await ses.cmd(`AUTHENTICATE PLAIN ${ir}`, true);
          else await ses.cmd('AUTHENTICATE PLAIN', true, ir);
        }
      } catch (e) {
        throw new ImapError(`Anmeldung abgelehnt (${SAFE((e as Error).message)}).`, true);
      }
      return ses;
    } catch (e) {
      for (const s of opened) s.destroy();
      if (e instanceof ImapError) throw e;
      const m = (e as Error).message ?? String(e);
      const cert = /certificate|self[- ]signed|unable to verify|altnames|CERT_/i.test(m);
      throw new ImapError(cert ? `TLS-Zertifikat des IMAP-Servers nicht vertrauenswürdig (${SAFE(m)}).` : SAFE(m) || 'IMAP-Verbindung fehlgeschlagen.', cert);
    }
  }

  /** Befehl senden, Antworten bis zur getaggten Statuszeile sammeln */
  private async cmd(command: string, secret = false, continuation?: string): Promise<Untagged[]> {
    const tag = `C${++this.tagN}`;
    this.r.sock.write(`${tag} ${command}\r\n`);
    const out: Untagged[] = [];
    for (;;) {
      const resp = await this.r.response();
      if (resp.text.startsWith(`${tag} `)) {
        const m = /^\S+ (OK|NO|BAD)\b ?(.*)$/i.exec(resp.text);
        if (!m || m[1]!.toUpperCase() !== 'OK') throw new ImapError(secret ? (m?.[2] ? SAFE(m[2]) : 'abgelehnt') : `${command.split(' ')[0]}: ${SAFE(m?.[2] ?? resp.text)}`);
        return out;
      }
      if (/^\* BYE\b/i.test(resp.text)) throw new ImapError(`Server beendet die Verbindung: ${SAFE(resp.text)}`);
      if (resp.text.startsWith('+')) {
        if (continuation === undefined) throw new ImapError('Unerwartete Rückfrage des IMAP-Servers.');
        this.r.sock.write(`${continuation}\r\n`);
        continuation = undefined;
        continue;
      }
      out.push(resp);
    }
  }

  private async capability() {
    const r = await this.cmd('CAPABILITY');
    const c = r.find((x) => /^\* CAPABILITY /i.test(x.text));
    this.caps = c ? c.text.slice(13).toUpperCase().split(/\s+/) : [];
  }

  /** Nur lesend öffnen */
  async examine(folder: string): Promise<{ uidValidity: number; uidNext: number | null; exists: number }> {
    const r = await this.cmd(`EXAMINE ${quote(folder)}`);
    let uidValidity = 0;
    let uidNext: number | null = null;
    let exists = 0;
    for (const x of r) {
      const v = /\[UIDVALIDITY (\d+)\]/i.exec(x.text);
      if (v) uidValidity = Number(v[1]);
      const n = /\[UIDNEXT (\d+)\]/i.exec(x.text);
      if (n) uidNext = Number(n[1]);
      const e = /^\* (\d+) EXISTS/i.exec(x.text);
      if (e) exists = Number(e[1]);
    }
    if (!uidValidity) throw new ImapError('Der IMAP-Server liefert keine UIDVALIDITY.');
    return { uidValidity, uidNext, exists };
  }

  /** Zum Verschieben öffnen (nur MailScan); liefert die UIDVALIDITY */
  async select(folder: string): Promise<number> {
    // viele Server nennen MOVE und UIDPLUS erst nach der Anmeldung
    await this.capability();
    const r = await this.cmd(`SELECT ${quote(folder)}`);
    for (const x of r) {
      const v = /\[UIDVALIDITY (\d+)\]/i.exec(x.text);
      if (v) return Number(v[1]);
    }
    throw new ImapError('Der IMAP-Server liefert keine UIDVALIDITY.');
  }

  /** Eine Nachricht des mit `select` geöffneten Ordners verschieben; Flags (ungelesen) bleiben. */
  async move(uid: number, folder: string): Promise<void> {
    if (this.caps.includes('MOVE')) return void (await this.cmd(`UID MOVE ${uid} ${quote(folder)}`));
    // ohne UIDPLUS würde EXPUNGE auch andere zum Löschen markierte Nachrichten entfernen
    if (!this.caps.includes('UIDPLUS')) throw new ImapError('Der IMAP-Server kann keine Nachrichten verschieben (MOVE/UIDPLUS fehlt).', true);
    await this.cmd(`UID COPY ${uid} ${quote(folder)}`);
    await this.cmd(`UID STORE ${uid} +FLAGS.SILENT (\\Deleted)`);
    await this.cmd(`UID EXPUNGE ${uid}`);
  }

  /** UIDs grösser als `after` (aufsteigend) */
  async uidsAfter(after: number): Promise<number[]> {
    const r = await this.cmd(`UID SEARCH UID ${after + 1}:*`);
    const s = r.find((x) => /^\* SEARCH\b/i.test(x.text));
    return s ? s.text.slice(8).trim().split(/\s+/).filter(Boolean).map(Number).filter((n) => n > after).sort((a, b) => a - b) : [];
  }

  /** höchste UID im Ordner (für den Startpunkt ohne UIDNEXT) */
  async maxUid(): Promise<number> {
    const all = await this.uidsAfter(0);
    return all.length ? all[all.length - 1]! : 0;
  }

  async sizes(uids: number[]): Promise<Map<number, number>> {
    const m = new Map<number, number>();
    if (!uids.length) return m;
    for (const x of await this.cmd(`UID FETCH ${uids.join(',')} (UID RFC822.SIZE)`)) {
      const u = /\bUID (\d+)/i.exec(x.text);
      const s = /\bRFC822\.SIZE (\d+)/i.exec(x.text);
      if (u && s) m.set(Number(u[1]), Number(s[1]));
    }
    return m;
  }

  /** Ganze Nachricht (oder nur Kopf) ohne \Seen zu setzen */
  async fetch(uid: number, headerOnly = false): Promise<Buffer | null> {
    const r = await this.cmd(`UID FETCH ${uid} (UID BODY.PEEK[${headerOnly ? 'HEADER' : ''}])`);
    for (const x of r) {
      const u = /\bUID (\d+)/i.exec(x.text);
      if (u && Number(u[1]) !== uid) continue;
      const lit = /BODY\[(HEADER)?\] \u0000(\d+)\u0000/i.exec(x.text);
      if (lit) return x.literals[Number(lit[2])]!;
      const q = /BODY\[(HEADER)?\] "((?:[^"\\]|\\.)*)"/i.exec(x.text);
      if (q) return Buffer.from(q[2]!.replace(/\\(.)/g, '$1'), 'utf8');
    }
    return null;
  }

  /** UIDs ungelesener Nachrichten (aufsteigend) */
  async unseen(): Promise<number[]> {
    return this.search('UNSEEN');
  }

  /**
   * UID SEARCH mit vorbereiteten Kriterien (aufsteigend). Freie Werte nur über `imapString` einsetzen.
   */
  async search(criteria: string): Promise<number[]> {
    const r = await this.cmd(`UID SEARCH ${criteria}`);
    const s = r.find((x) => /^\* SEARCH\b/i.test(x.text));
    return s ? s.text.slice(8).trim().split(/\s+/).filter(Boolean).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0).sort((a, b) => a - b) : [];
  }

  /** Kopf, Flags und Eingangsdatum mehrerer Nachrichten, ohne \Seen zu setzen */
  async summaries(uids: number[], fields = ['FROM', 'TO', 'SUBJECT', 'DATE']): Promise<Map<number, { flags: string[]; internalDate: string | null; header: Buffer }>> {
    const m = new Map<number, { flags: string[]; internalDate: string | null; header: Buffer }>();
    if (!uids.length) return m;
    const list = fields.map((f) => f.toUpperCase().replace(/[^A-Z0-9-]/g, '')).join(' ');
    for (const x of await this.cmd(`UID FETCH ${uids.join(',')} (UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (${list})])`)) {
      const u = /\bUID (\d+)/i.exec(x.text);
      if (!u) continue;
      const f = /\bFLAGS \(([^)]*)\)/i.exec(x.text);
      const d = /\bINTERNALDATE "([^"]+)"/i.exec(x.text);
      let header: Buffer = Buffer.alloc(0);
      const lit = /BODY\[HEADER\.FIELDS \([^)]*\)\] \u0000(\d+)\u0000/i.exec(x.text);
      if (lit) header = x.literals[Number(lit[1])]!;
      else {
        const q = /BODY\[HEADER\.FIELDS \([^)]*\)\] "((?:[^"\\]|\\.)*)"/i.exec(x.text);
        if (q) header = Buffer.from(q[1]!.replace(/\\(.)/g, '$1'), 'utf8');
      }
      const when = d ? new Date(d[1]!.replace(/^(\s?\d{1,2})-(\w{3})-(\d{4})/, '$1 $2 $3')) : null;
      m.set(Number(u[1]), { flags: f ? f[1]!.split(/\s+/).filter(Boolean).map((x) => x.toLowerCase()) : [], internalDate: when && !Number.isNaN(when.getTime()) ? when.toISOString() : null, header });
    }
    return m;
  }

  /** Ordner mit Sonderverwendung (RFC 6154): Gesendet und Spam; ohne Angabe des Servers per Namen */
  async specialFolders(): Promise<{ sent: string | null; junk: string | null }> {
    const out = { sent: null as string | null, junk: null as string | null };
    const names: string[] = [];
    for (const x of await this.cmd('LIST "" "*"')) {
      const m = /^\* LIST \(([^)]*)\) (?:"(?:[^"\\]|\\.)*"|NIL) (.+)$/i.exec(x.text);
      if (!m) continue;
      let name = m[2]!.trim();
      const lit = /^\u0000(\d+)\u0000$/.exec(name);
      if (lit) name = x.literals[Number(lit[1])]!.toString('utf8');
      else if (name.startsWith('"')) name = name.slice(1, -1).replace(/\\(.)/g, '$1');
      names.push(name);
      const flags = m[1]!.toLowerCase();
      if (flags.includes('\\sent') && !out.sent) out.sent = name;
      if (flags.includes('\\junk') && !out.junk) out.junk = name;
    }
    // ohne Angabe des Servers: Name samt Vorsatz, z. B. „INBOX.Spam“ oder „INBOX/Gesendet“
    const byName = (re: RegExp) => names.find((n) => re.test(n.replace(/^INBOX[./]/i, ''))) ?? null;
    out.sent ??= byName(/^(sent([ -]?(items|messages|mail))?|gesendet(e (objekte|elemente|nachrichten))?)$/i);
    out.junk ??= byName(/^(junk([ -]?e?-?mail)?|spam(verdacht)?|unerwünscht|unerw&APw-nscht)$/i);
    return out;
  }

  /** Ausgewählte Kopfzeilen mehrerer Nachrichten, ohne \Seen zu setzen */
  async headerFields(uids: number[], fields: string[]): Promise<Map<number, Buffer>> {
    const m = new Map<number, Buffer>();
    if (!uids.length) return m;
    const list = fields.map((f) => f.toUpperCase().replace(/[^A-Z0-9-]/g, '')).join(' ');
    for (const x of await this.cmd(`UID FETCH ${uids.join(',')} (UID BODY.PEEK[HEADER.FIELDS (${list})])`)) {
      const u = /\bUID (\d+)/i.exec(x.text);
      if (!u) continue;
      const lit = /BODY\[HEADER\.FIELDS \([^)]*\)\] \u0000(\d+)\u0000/i.exec(x.text);
      if (lit) m.set(Number(u[1]), x.literals[Number(lit[1])]!);
      else {
        const q = /BODY\[HEADER\.FIELDS \([^)]*\)\] "((?:[^"\\]|\\.)*)"/i.exec(x.text);
        if (q) m.set(Number(u[1]), Buffer.from(q[1]!.replace(/\\(.)/g, '$1'), 'utf8'));
      }
    }
    return m;
  }

  async logout(): Promise<void> {
    try {
      await this.cmd('LOGOUT');
    } catch {
      /* Verbindung wird ohnehin geschlossen */
    } finally {
      this.r.sock.end();
      setTimeout(() => this.r.sock.destroy(), 1000).unref();
    }
  }

  close(): void {
    this.r.sock.destroy();
  }
}

/**
 * Interner Weg zum eigenen Mailserver aus CMX_MAIL_INTERNAL_IMAP („mail.example.ch=stalwart:993“): gilt nur für genau
 * diesen öffentlichen Namen, alle anderen Postfächer werden normal verbunden.
 */
export function internalImapRoute(host: string, env: NodeJS.ProcessEnv = process.env): { host: string; port: number } | undefined {
  const m = /^([a-z0-9.-]+)=([a-z0-9.-]+):(\d{1,5})$/i.exec((env.CMX_MAIL_INTERNAL_IMAP ?? '').trim());
  if (!m || m[1]!.toLowerCase() !== host.toLowerCase()) return undefined;
  return { host: m[2]!, port: Number(m[3]) };
}
