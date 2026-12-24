/**
 * MIME-Parser (RFC 5322/2045–2049/2047/2231) ohne Zusatzbibliothek, für eingehende Ticket-Mails.
 * Liefert nur Text (HTML wird zu reinem Text, nie gespeichert), Anhänge als Bytes und die für Zuordnung und
 * Schleifenschutz nötigen Kopfzeilen. Begrenzte Tiefe/Teilezahl gegen manipulierte Nachrichten.
 */

export interface ParsedAttachment {
  name: string;
  mime: string;
  content: Buffer;
}

export interface ParsedMail {
  messageId: string | null;
  inReplyTo: string[];
  references: string[];
  from: { address: string; name: string }[];
  /** To, Cc, Delivered-To, X-Original-To (klein geschrieben) */
  recipients: string[];
  subject: string;
  /** Date-Kopfzeile (ISO) oder null */
  date: string | null;
  autoSubmitted: string;
  precedence: string;
  listId: string;
  returnPath: string | null;
  cmxMarker: string;
  text: string;
  attachments: ParsedAttachment[];
  /** Reply-To (erste Adresse, klein) oder leer */
  replyTo: string;
  /** Authentication-Results des annehmenden Servers (oberste Kopfzeile, klein geschrieben) oder leer */
  authResults: string;
  /** Hostnamen aller Links aus dem HTML-Teil, auch wenn der Text-Teil verwendet wird */
  linkHosts: string[];
  /** Teile, die nicht vollständig gelesen werden konnten */
  problems: string[];
}

const MAX_DEPTH = 8;
const MAX_PARTS = 200;

/* ------------------------------------------------------------------------------- Zeichensätze */
function decodeCharset(bytes: Buffer, charset: string | undefined): string {
  const cs = (charset || 'utf-8').trim().toLowerCase().replace(/^"|"$/g, '');
  try {
    return new TextDecoder(cs === 'us-ascii' ? 'utf-8' : cs, { fatal: false }).decode(bytes);
  } catch {
    return bytes.toString('latin1');
  }
}

function qpBytes(s: string, header: boolean): Buffer {
  const src = header ? s.replace(/_/g, ' ') : s.replace(/=\r?\n/g, '');
  const out: number[] = [];
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    if (c === 61 /* = */ && /^[0-9A-Fa-f]{2}$/.test(src.slice(i + 1, i + 3))) {
      out.push(parseInt(src.slice(i + 1, i + 3), 16));
      i += 2;
    } else if (c > 255) out.push(...Buffer.from(src[i]!, 'utf8'));
    else out.push(c);
  }
  return Buffer.from(out);
}

/** RFC 2047: =?charset?B|Q?…?= ; Leerraum zwischen kodierten Wörtern entfällt */
export function decodeWords(s: string): string {
  return s
    .replace(/(=\?[^?\s]+\?[bBqQ]\?[^?\s]*\?=)\s+(?==\?[^?\s]+\?[bBqQ]\?[^?\s]*\?=)/g, '$1')
    .replace(/=\?([^?\s]+)\?([bBqQ])\?([^?\s]*)\?=/g, (_, cs: string, enc: string, txt: string) => {
      const charset = cs.split('*')[0];
      const bytes = enc.toUpperCase() === 'B' ? Buffer.from(txt, 'base64') : qpBytes(txt, true);
      return decodeCharset(bytes, charset);
    });
}

/* ------------------------------------------------------------------------------- Kopfzeilen */
type Headers = Map<string, string[]>;

function parseHeaders(block: Buffer): Headers {
  // Kopfzeilen sind 7-Bit oder (RFC 6532) UTF-8
  const text = block.toString('utf8').replace(/\r?\n[ \t]+/g, ' ');
  const h: Headers = new Map();
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    const k = line.slice(0, i).trim().toLowerCase();
    const v = line.slice(i + 1).trim();
    const list = h.get(k);
    if (list) list.push(v);
    else h.set(k, [v]);
  }
  return h;
}
const first = (h: Headers, k: string) => h.get(k)?.[0] ?? '';

/** Parameter einer Kopfzeile inkl. RFC 2231 (name*=utf-8''…, name*0*=…) */
export function headerParams(value: string): { value: string; params: Record<string, string> } {
  const parts: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i]!;
    if (c === '"' && value[i - 1] !== '\\') q = !q;
    if (c === ';' && !q) {
      parts.push(cur);
      cur = '';
    } else cur += c;
  }
  parts.push(cur);
  const raw: Record<string, { v: string; ext: boolean }[]> = {};
  const simple: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const m = /^\s*([^=\s*]+)(\*(\d+))?(\*)?\s*=\s*(.*)$/.exec(p);
    if (!m) continue;
    const name = m[1]!.toLowerCase();
    let v = m[5]!.trim();
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1).replace(/\\(.)/g, '$1');
    if (m[2] === undefined && !m[4]) simple[name] = v;
    else (raw[name] ??= [])[Number(m[3] ?? 0)] = { v, ext: !!m[4] };
  }
  const params: Record<string, string> = { ...simple };
  for (const [name, list] of Object.entries(raw)) {
    let charset = 'utf-8';
    const bytes: Buffer[] = [];
    list.forEach((seg, i) => {
      if (!seg) return;
      let v = seg.v;
      if (seg.ext) {
        if (i === 0) {
          const m = /^([^']*)'[^']*'(.*)$/.exec(v);
          if (m) {
            charset = m[1] || 'utf-8';
            v = m[2]!;
          }
        }
        bytes.push(Buffer.from(v.replace(/%([0-9A-Fa-f]{2})/g, (_, x: string) => String.fromCharCode(parseInt(x, 16))), 'latin1'));
      } else bytes.push(Buffer.from(v, 'utf8'));
    });
    params[name] = decodeCharset(Buffer.concat(bytes), charset);
  }
  return { value: parts[0]!.trim().toLowerCase(), params };
}

const EMAIL_IN = /[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/;
/** Adressliste: „Name <a@b>“, „a@b“, Gruppen; Kommata in Anführungszeichen beachten */
export function parseAddresses(value: string): { address: string; name: string }[] {
  const out: { address: string; name: string }[] = [];
  let cur = '';
  let q = false;
  let angle = 0;
  const flush = () => {
    const part = cur.trim();
    cur = '';
    if (!part) return;
    const m = /<([^<>]*)>/.exec(part);
    const addr = (m ? m[1]! : (EMAIL_IN.exec(part)?.[0] ?? '')).trim().toLowerCase();
    if (!addr) return;
    const name = decodeWords(m ? part.slice(0, m.index).trim() : '').replace(/^"|"$/g, '').replace(/\\(.)/g, '$1').trim();
    out.push({ address: addr, name });
  };
  for (const c of value) {
    if (c === '"') q = !q;
    if (!q && c === '<') angle++;
    if (!q && c === '>') angle = Math.max(0, angle - 1);
    if (!q && !angle && (c === ',' || c === ';')) flush();
    else if (!q && !angle && c === ':' && !cur.includes('@')) cur = ''; // Gruppenname
    else cur += c;
  }
  flush();
  return out;
}

const msgIds = (v: string) => [...v.matchAll(/<([^<>\s]{1,250})>/g)].map((m) => m[1]!);

/* ------------------------------------------------------------------------------- HTML → Text */
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç', euro: '€', copy: '©', reg: '®', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', bdquo: '„', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’' };
export function htmlToText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|title|template|svg|object|iframe)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote|pre|table|ul|ol)\s*>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '• ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return n > 0 && n < 0x110000 && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
      }
      return ENT[e] ?? m;
    })
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* ------------------------------------------------------------------------------- Teile */
function splitHead(raw: Buffer): { head: Buffer; body: Buffer } {
  const a = raw.indexOf('\r\n\r\n');
  const b = raw.indexOf('\n\n');
  if (a >= 0 && (b < 0 || a <= b)) return { head: raw.subarray(0, a), body: raw.subarray(a + 4) };
  if (b >= 0) return { head: raw.subarray(0, b), body: raw.subarray(b + 2) };
  return { head: raw, body: Buffer.alloc(0) };
}

function transferDecode(body: Buffer, cte: string): Buffer {
  const e = cte.trim().toLowerCase();
  if (e === 'base64') return Buffer.from(body.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  if (e === 'quoted-printable') return qpBytes(body.toString('latin1'), false);
  return body;
}

function splitMultipart(body: Buffer, boundary: string): Buffer[] {
  const delim = Buffer.from(`--${boundary}`);
  const parts: Buffer[] = [];
  let pos = body.indexOf(delim);
  while (pos >= 0 && parts.length <= MAX_PARTS) {
    let start = pos + delim.length;
    if (body[start] === 45 && body[start + 1] === 45) break; // --boundary--
    while (body[start] === 32 || body[start] === 9) start++;
    if (body[start] === 13) start++;
    if (body[start] === 10) start++;
    const next = body.indexOf(delim, start);
    if (next < 0) {
      parts.push(body.subarray(start));
      break;
    }
    let end = next;
    if (body[end - 1] === 10) end--;
    if (body[end - 1] === 13) end--;
    parts.push(body.subarray(start, end));
    pos = next;
  }
  return parts;
}

interface Walk {
  plain: string[];
  html: string[];
  attachments: ParsedAttachment[];
  problems: string[];
  links: Set<string>;
  count: number;
}

function collectLinks(html: string, out: Set<string>): void {
  for (const m of html.matchAll(/\bhref\s*=\s*["']?\s*https?:\/\/([^\s"'<>\/?#]{1,253})/gi)) {
    if (out.size >= 50) return;
    out.add(m[1]!.toLowerCase().replace(/^.*@/, '').replace(/:\d+$/, ''));
  }
}

function walk(raw: Buffer, w: Walk, depth: number, inAlternative = false): void {
  if (++w.count > MAX_PARTS) {
    w.problems.push('Zu viele MIME-Teile');
    return;
  }
  const { head, body } = splitHead(raw);
  const h = parseHeaders(head);
  const ct = headerParams(first(h, 'content-type') || 'text/plain; charset=us-ascii');
  const cd = headerParams(first(h, 'content-disposition'));
  const filename = decodeWords(cd.params.filename || ct.params.name || '');
  if (ct.value.startsWith('multipart/')) {
    if (depth >= MAX_DEPTH || !ct.params.boundary) {
      w.problems.push('Verschachtelung zu tief oder Grenze fehlt');
      return;
    }
    const alt = ct.value === 'multipart/alternative';
    const parts = splitMultipart(body, ct.params.boundary);
    if (alt) {
      // bevorzugt Text; HTML nur wenn kein Text-Teil
      const sub: Walk = { plain: [], html: [], attachments: w.attachments, problems: w.problems, links: w.links, count: w.count };
      for (const p of parts) walk(p, sub, depth + 1, true);
      w.count = sub.count;
      if (sub.plain.length) w.plain.push(...sub.plain);
      else w.html.push(...sub.html);
    } else for (const p of parts) walk(p, w, depth + 1);
    return;
  }
  const data = transferDecode(body, first(h, 'content-transfer-encoding'));
  const isAttachment = cd.value === 'attachment' || (!!filename && cd.value !== 'inline') || (!ct.value.startsWith('text/') && ct.value !== 'message/delivery-status');
  if (!isAttachment && (ct.value === 'text/plain' || ct.value === 'text/html')) {
    const text = decodeCharset(data, ct.params.charset);
    if (ct.value === 'text/plain') w.plain.push(text);
    else {
      w.html.push(text);
      collectLinks(text, w.links);
    }
    return;
  }
  if (inAlternative && !filename) return;
  const name = (filename || (ct.value === 'message/rfc822' ? 'Nachricht.eml' : `Anhang-${w.attachments.length + 1}`)).replace(/[\u0000-\u001f\u007f/\\]/g, '_').slice(0, 255);
  w.attachments.push({ name, mime: /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(ct.value) ? ct.value : 'application/octet-stream', content: data });
}

function mailDate(v: string): string | null {
  const t = Date.parse(v.replace(/\([^)]*\)/g, '').trim());
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

export function parseMail(raw: Buffer): ParsedMail {
  const { head } = splitHead(raw);
  const h = parseHeaders(head);
  const w: Walk = { plain: [], html: [], attachments: [], problems: [], links: new Set(), count: 0 };
  walk(raw, w, 0);
  const text = (w.plain.length ? w.plain.join('\n\n') : w.html.map(htmlToText).join('\n\n')).replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim();
  const ids = msgIds(first(h, 'message-id'));
  const recipients = [...['to', 'cc'].flatMap((k) => (h.get(k) ?? []).flatMap(parseAddresses).map((a) => a.address)), ...['delivered-to', 'x-original-to'].flatMap((k) => (h.get(k) ?? []).map((v) => (EMAIL_IN.exec(v)?.[0] ?? '').toLowerCase()).filter(Boolean))];
  const rp = h.get('return-path');
  return {
    messageId: ids.length === 1 ? ids[0]! : null,
    inReplyTo: msgIds(first(h, 'in-reply-to')),
    references: msgIds((h.get('references') ?? []).join(' ')).slice(-50),
    from: parseAddresses(first(h, 'from')),
    recipients: [...new Set(recipients)],
    subject: decodeWords(first(h, 'subject')).replace(/[\r\n\t]+/g, ' ').trim(),
    date: mailDate(first(h, 'date')),
    autoSubmitted: first(h, 'auto-submitted').toLowerCase(),
    precedence: first(h, 'precedence').toLowerCase(),
    listId: first(h, 'list-id'),
    returnPath: rp ? rp[0]!.trim() : null,
    cmxMarker: first(h, 'x-cmx-one'),
    replyTo: parseAddresses(first(h, 'reply-to'))[0]?.address ?? '',
    authResults: first(h, 'authentication-results').replace(/\s+/g, ' ').toLowerCase().slice(0, 2000),
    linkHosts: [...w.links],
    text: text.slice(0, 100_000),
    attachments: w.attachments,
    problems: w.problems,
  };
}

/** Kundenantwort: nur den neuen Text oberhalb der Markierung bzw. des Zitats übernehmen */
export function stripQuoted(text: string, marker: string): string {
  let t = text;
  const i = t.indexOf(marker);
  if (i >= 0) t = t.slice(0, i);
  const lines = t.split('\n');
  // „Am … schrieb …:“ / „On … wrote:“ / Outlook-Kopf direkt vor dem Zitat
  const cut = lines.findIndex((l, k) => /^(Am|On|Le|Il)\b.{4,200}(schrieb|wrote|a écrit|ha scritto)\s*.*:\s*$/i.test(l.trim()) || /^-{2,}\s*(Original Message|Ursprüngliche Nachricht|Originalnachricht)\s*-{2,}$/i.test(l.trim()) || (/^(Von|From):\s/.test(l) && /^(Gesendet|Sent|Date|Datum):\s/.test(lines[k + 1] ?? '')));
  const kept = (cut >= 0 ? lines.slice(0, cut) : lines).filter((l, k, arr) => !(l.startsWith('>') && arr.slice(k).every((x) => x.startsWith('>') || !x.trim())));
  const out = kept.join('\n').trim();
  return out || text.trim();
}
