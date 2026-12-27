import { lightMailHtml, lightToPlain } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { connect as netConnect, type Socket } from 'node:net';
import { connect as tlsConnect, type ConnectionOptions, type TLSSocket } from 'node:tls';

/**
 * Schlanker SMTP-Client (RFC 5321) ohne Zusatzbibliothek, wie Altversion: ausschliesslich STARTTLS oder SMTPS mit
 * Zertifikatsprüfung, kein Klartext-Fallback, kein Debugprotokoll. AUTH PLAIN/LOGIN nur über TLS.
 * Eine SMTP-Annahme (250 nach DATA) bestätigt keine Zustellung beim Empfänger.
 */
export interface SmtpConfig {
  host: string;
  port: number;
  tls: 'starttls' | 'smtps';
  user: string;
  password: string;
  /** nur Tests: zusätzliche Vertrauensanker */
  ca?: string | Buffer;
  timeoutMs?: number;
  /** EHLO-Name; Standard: Hostname der Absenderdomain */
  helo?: string;
}

export interface MailMessage {
  from: { address: string; name: string };
  to: string;
  subject: string;
  text: string;
  /** Text stammt aus dem einfachen Editor (Regel 102): ist er formatiert, geht zusätzlich ein HTML-Teil mit. */
  light?: boolean;
  /** fertiger HTML-Teil neben text (z. B. Visitenkarte) */
  html?: string;
  attachments: { name: string; mime: string; content: Buffer }[];
  messageId?: string;
  date?: Date;
  /** Antwort-Zuordnung (RFC 5322) */
  inReplyTo?: string | null;
  references?: string[];
  /** zusätzliche Kopfzeilen, z. B. Auto-Submitted (nur ASCII, ohne Zeilenumbruch) */
  headers?: Record<string, string>;
}

/** phase: before_data = sicher nicht übergeben (Wiederholung zulässig); after_data = unklar (nie automatisch wiederholen) */
export class SmtpError extends Error {
  constructor(
    message: string,
    readonly phase: 'before_data' | 'after_data',
    readonly code?: number,
    readonly permanent = false,
  ) {
    super(message);
  }
}

/* ------------------------------------------------------------------------------- MIME */
const b64lines = (b: Buffer) => b.toString('base64').replace(/.{1,76}/g, '$&\r\n');
/** RFC 2047 für Header mit Nicht-ASCII */
const encWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const quoteName = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? `"${s.replace(/["\\]/g, '\\$&')}"` : encWord(s));
/** RFC 2231 für Dateinamen */
const fileParam = (name: string) => (/^[\x20-\x7e]*$/.test(name) && !/["\\]/.test(name) ? `filename="${name}"` : `filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())}`);
const noCrlf = (s: string) => {
  if (/[\r\n]/.test(s)) throw new SmtpError('Ungültige Kopfzeile.', 'before_data', undefined, true);
  return s;
};

const textPart = (boundary: string, kind: 'plain' | 'html', text: string) =>
  [`--${boundary}`, `Content-Type: text/${kind}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', b64lines(Buffer.from(text.replace(/\r?\n/g, '\r\n'), 'utf8'))].join('\r\n');
const alternative = (plain: string, html: string, outer: string) => {
  const b = `${outer}-alt`;
  return [`--${outer}`, `Content-Type: multipart/alternative; boundary="${b}"`, '', textPart(b, 'plain', plain), textPart(b, 'html', html), `--${b}--`, ''].join('\r\n');
};

export function buildMime(m: MailMessage): { data: Buffer; messageId: string } {
  const domain = m.from.address.split('@')[1] ?? 'localhost';
  const messageId = m.messageId ?? `<${randomUUID()}@${domain}>`;
  const boundary = `cmx-${randomUUID()}`;
  const head = [
    `From: ${m.from.name ? `${quoteName(noCrlf(m.from.name))} ` : ''}<${noCrlf(m.from.address)}>`,
    `To: <${noCrlf(m.to)}>`,
    `Subject: ${encWord(noCrlf(m.subject))}`,
    `Date: ${(m.date ?? new Date()).toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: ${messageId}`,
    ...(m.inReplyTo ? [`In-Reply-To: <${noCrlf(m.inReplyTo)}>`] : []),
    ...(m.references?.length ? [`References: ${m.references.map((r) => `<${noCrlf(r)}>`).join(' ')}`] : []),
    ...Object.entries(m.headers ?? {}).map(([k, v]) => {
      if (!/^[A-Za-z][A-Za-z0-9-]{0,60}$/.test(k) || !/^[\x20-\x7e]*$/.test(v)) throw new SmtpError('Ungültige Kopfzeile.', 'before_data', undefined, true);
      return `${k}: ${v}`;
    }),
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
  ];
  // Formatierter Text (Regel 102): Textteil und HTML-Teil als Alternativen, sonst nur Text
  const html = m.html ?? (m.light ? lightMailHtml(m.text) : null);
  const plain = m.light ? lightToPlain(m.text) : m.text;
  const parts = [
...(html ? [alternative(plain, html, boundary)] : [textPart(boundary, 'plain', plain)]),
    ...m.attachments.map((a) =>
      [`--${boundary}`, `Content-Type: ${noCrlf(a.mime)}; name="${encWord(noCrlf(a.name)).replace(/"/g, '')}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; ${fileParam(noCrlf(a.name))}`, '', b64lines(a.content)].join('\r\n'),
    ),
  ];
  return { messageId, data: Buffer.from(`${head.join('\r\n')}\r\n\r\n${parts.join('\r\n')}\r\n--${boundary}--\r\n`, 'utf8') };
}

/* ------------------------------------------------------------------------------- Protokoll */
class Conn {
  private buf = '';
  private waiters: ((line: string | Error) => void)[] = [];
  private lines: string[] = [];
  private failed: Error | null = null;
  constructor(
    public sock: Socket | TLSSocket,
    private readonly timeoutMs: number,
  ) {
    this.attach(sock);
  }
  attach(sock: Socket | TLSSocket) {
    this.sock = sock;
    sock.setEncoding('utf8');
    sock.on('data', (d: string) => {
      this.buf += d;
      if (this.buf.length > 64 * 1024) return this.fail(new Error('Antwort des SMTP-Servers zu lang.'));
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).replace(/\r$/, '');
        this.buf = this.buf.slice(i + 1);
        const w = this.waiters.shift();
        if (w) w(line);
        else this.lines.push(line);
      }
    });
    sock.on('error', (e) => this.fail(e));
    sock.on('close', () => this.fail(new Error('Verbindung vom SMTP-Server geschlossen.')));
  }
  detach() {
    this.sock.removeAllListeners('data');
    this.sock.removeAllListeners('error');
    this.sock.removeAllListeners('close');
  }
  private fail(e: Error) {
    if (this.failed) return;
    this.failed = e;
    for (const w of this.waiters.splice(0)) w(e);
  }
  private line(): Promise<string> {
    if (this.lines.length) return Promise.resolve(this.lines.shift()!);
    if (this.failed) return Promise.reject(this.failed);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== cb);
        reject(new Error('Zeitüberschreitung beim SMTP-Server.'));
      }, this.timeoutMs);
      const cb = (l: string | Error) => {
        clearTimeout(timer);
        if (l instanceof Error) reject(l);
        else resolve(l);
      };
      this.waiters.push(cb);
    });
  }
  /** Mehrzeilige Antwort lesen: „250-…“ bis „250 …“ */
  async reply(): Promise<{ code: number; lines: string[] }> {
    const lines: string[] = [];
    for (;;) {
      const l = await this.line();
      const m = /^(\d{3})([ -])(.*)$/.exec(l);
      if (!m) throw new Error('Unerwartete Antwort des SMTP-Servers.');
      lines.push(m[3]!);
      if (m[2] === ' ' || lines.length > 200) return { code: Number(m[1]), lines };
    }
  }
  write(s: string | Buffer) {
    this.sock.write(s);
  }
}

const SAFE_TEXT = (s: string) => s.replace(/[^\x20-\x7e]/g, '').slice(0, 160);

/** Verbindung, TLS und Anmeldung prüfen, ohne eine Nachricht zu senden */
export async function verifySmtp(cfg: SmtpConfig): Promise<void> {
  await sendMail(cfg, null);
}

export async function sendMail(cfg: SmtpConfig, msg: MailMessage): Promise<{ messageId: string; response: string }>;
export async function sendMail(cfg: SmtpConfig, msg: null): Promise<{ messageId: string; response: string }>;
export async function sendMail(cfg: SmtpConfig, msg: MailMessage | null): Promise<{ messageId: string; response: string }> {
  const { data, messageId } = msg ? buildMime(msg) : { data: Buffer.alloc(0), messageId: '' };
  const timeoutMs = cfg.timeoutMs ?? 30_000;
  const helo = cfg.helo ?? (msg?.from.address.split('@')[1] || 'localhost');
  const tlsOpts = (socket?: Socket): ConnectionOptions => ({ host: cfg.host, port: cfg.port, servername: cfg.host, socket, ca: cfg.ca, minVersion: 'TLSv1.2', rejectUnauthorized: true });

  let phase: 'before_data' | 'after_data' = 'before_data';
  let conn: Conn | null = null;
  const expect = async (ok: number[], what: string) => {
    const r = await conn!.reply();
    if (!ok.includes(r.code)) throw new SmtpError(`${what}: ${r.code} ${SAFE_TEXT(r.lines.join(' '))}`, phase, r.code, r.code >= 500);
    return r;
  };
  try {
    const sock = await new Promise<Socket | TLSSocket>((resolve, reject) => {
      const s = cfg.tls === 'smtps' ? tlsConnect(tlsOpts(), () => resolve(s)) : netConnect({ host: cfg.host, port: cfg.port }, () => resolve(s));
      s.once('error', reject);
      s.setTimeout(timeoutMs, () => s.destroy(new Error('Zeitüberschreitung beim Verbindungsaufbau.')));
    });
    sock.setTimeout(0);
    conn = new Conn(sock, timeoutMs);
    await expect([220], 'Begrüssung');
    conn.write(`EHLO ${helo}\r\n`);
    let ehlo = await expect([250], 'EHLO');
    if (cfg.tls === 'starttls') {
      if (!ehlo.lines.some((l) => /^STARTTLS\b/i.test(l))) throw new SmtpError('Der SMTP-Server bietet kein STARTTLS an.', 'before_data', undefined, true);
      conn.write('STARTTLS\r\n');
      await expect([220], 'STARTTLS');
      conn.detach();
      const plain = conn.sock as Socket;
      const secured = await new Promise<TLSSocket>((resolve, reject) => {
        const s = tlsConnect(tlsOpts(plain), () => resolve(s));
        s.once('error', reject);
      });
      conn.attach(secured);
      conn.write(`EHLO ${helo}\r\n`);
      ehlo = await expect([250], 'EHLO');
    }
    if (cfg.user) {
      const auth = ehlo.lines.find((l) => /^AUTH\b/i.test(l))?.toUpperCase() ?? '';
      if (/\bPLAIN\b/.test(auth) || !/\bLOGIN\b/.test(auth)) {
        conn.write(`AUTH PLAIN ${Buffer.from(`\0${cfg.user}\0${cfg.password}`, 'utf8').toString('base64')}\r\n`);
        await expect([235], 'Anmeldung');
      } else {
        conn.write('AUTH LOGIN\r\n');
        await expect([334], 'Anmeldung');
        conn.write(`${Buffer.from(cfg.user, 'utf8').toString('base64')}\r\n`);
        await expect([334], 'Anmeldung');
        conn.write(`${Buffer.from(cfg.password, 'utf8').toString('base64')}\r\n`);
        await expect([235], 'Anmeldung');
      }
    }
    if (!msg) {
      conn.write('QUIT\r\n');
      return { messageId: '', response: 'Anmeldung erfolgreich' };
    }
    conn.write(`MAIL FROM:<${msg.from.address}>\r\n`);
    await expect([250], 'Absender');
    conn.write(`RCPT TO:<${msg.to}>\r\n`);
    await expect([250, 251], 'Empfänger');
    conn.write('DATA\r\n');
    await expect([354], 'DATA');
    // ab hier ist eine Übergabe möglich: Fehler gelten als unklar
    phase = 'after_data';
    const body = data.toString('utf8').replace(/^\./gm, '..');
    conn.write(body.endsWith('\r\n') ? body : `${body}\r\n`);
    conn.write('.\r\n');
    const r = await expect([250], 'Übergabe');
    conn.write('QUIT\r\n');
    return { messageId, response: SAFE_TEXT(r.lines.join(' ')) };
  } catch (e) {
    if (e instanceof SmtpError) throw e;
    const m = (e as Error).message ?? String(e);
    const cert = /certificate|self[- ]signed|unable to verify|altnames|CERT_/i.test(m);
    throw new SmtpError(cert ? `TLS-Zertifikat des SMTP-Servers nicht vertrauenswürdig (${SAFE_TEXT(m)}).` : SAFE_TEXT(m) || 'SMTP-Verbindung fehlgeschlagen.', phase, undefined, cert);
  } finally {
    conn?.sock.end();
    setTimeout(() => conn?.sock.destroy(), 1000).unref();
  }
}
