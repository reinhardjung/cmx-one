/**
 * Altversion „PDF-Signatur (Zertifikat)“: digitale Signatur von Beleg-PDFs mit eigenem Zertifikat – ohne Zusatzbibliothek.
 * - selbstsigniertes X.509-v3-Zertifikat (RSA, SHA-256) für den Belegaussteller,
 * - CMS SignedData (detached, PAdES-Basis: adbe.pkcs7.detached) mit signierten Attributen,
 * - Signaturfeld als inkrementelles Update an der fertigen PDF (Inhalt bleibt unverändert).
 * Kryptografie (SHA-256, RSA-Signatur) kommt von aussen: Node-Crypto im Server, WebCrypto im Mock.
 */

export interface SignCrypto {
  sha256(data: Uint8Array): Promise<Uint8Array>;
  /** RSASSA-PKCS1-v1_5 mit SHA-256 über die übergebenen Daten (Hash bildet die Funktion selbst) */
  sign(data: Uint8Array): Promise<Uint8Array>;
}

/* ------------------------------------------------------------------------------- DER */
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const lenBytes = (n: number): Uint8Array => {
  if (n < 0x80) return Uint8Array.of(n);
  const b: number[] = [];
  for (let x = n; x > 0; x >>= 8) b.unshift(x & 0xff);
  return Uint8Array.of(0x80 | b.length, ...b);
};
const tlv = (tag: number, ...content: Uint8Array[]) => {
  const c = concat(...content);
  return concat(Uint8Array.of(tag), lenBytes(c.length), c);
};
const seq = (...c: Uint8Array[]) => tlv(0x30, ...c);
const set = (...c: Uint8Array[]) => tlv(0x31, ...c);
const ctx = (n: number, ...c: Uint8Array[]) => tlv(0xa0 + n, ...c);
const NULL = Uint8Array.of(0x05, 0x00);
const utf8 = (s: string) => new TextEncoder().encode(s);
const octets = (b: Uint8Array) => tlv(0x04, b);
const bitString = (b: Uint8Array) => tlv(0x03, Uint8Array.of(0), b);
function integer(b: Uint8Array | number): Uint8Array {
  let bytes = typeof b === 'number' ? Uint8Array.of(...(b === 0 ? [0] : bigEndian(b))) : b;
  let i = 0;
  while (i < bytes.length - 1 && bytes[i] === 0 && !(bytes[i + 1]! & 0x80)) i++;
  bytes = bytes.slice(i);
  if (bytes[0]! & 0x80) bytes = concat(Uint8Array.of(0), bytes);
  return tlv(0x02, bytes);
}
function bigEndian(n: number): number[] {
  const b: number[] = [];
  for (let x = n; x > 0; x = Math.floor(x / 256)) b.unshift(x % 256);
  return b;
}
export function oid(dotted: string): Uint8Array {
  const p = dotted.split('.').map(Number);
  const out = [40 * p[0]! + p[1]!];
  for (const v of p.slice(2)) {
    const stack = [v & 0x7f];
    for (let x = Math.floor(v / 128); x > 0; x = Math.floor(x / 128)) stack.unshift((x & 0x7f) | 0x80);
    out.push(...stack);
  }
  return tlv(0x06, Uint8Array.from(out));
}
const pad2 = (n: number) => String(n).padStart(2, '0');
function time(d: Date): Uint8Array {
  const y = d.getUTCFullYear();
  const body = `${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`;
  // RFC 5280: bis 2049 UTCTime, danach GeneralizedTime
  return y < 2050 ? tlv(0x17, utf8(`${pad2(y % 100)}${body}`)) : tlv(0x18, utf8(`${y}${body}`));
}

const OID = {
  sha256: '2.16.840.1.101.3.4.2.1',
  sha256WithRSA: '1.2.840.113549.1.1.11',
  rsaEncryption: '1.2.840.113549.1.1.1',
  data: '1.2.840.113549.1.7.1',
  signedData: '1.2.840.113549.1.7.2',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5',
  signingCertificateV2: '1.2.840.113549.1.9.16.2.47',
  cn: '2.5.4.3',
  o: '2.5.4.10',
  c: '2.5.4.6',
  basicConstraints: '2.5.29.19',
  keyUsage: '2.5.29.15',
  extKeyUsage: '2.5.29.37',
  emailProtection: '1.3.6.1.5.5.7.3.4',
  documentSigning: '1.3.6.1.4.1.311.10.3.12',
} as const;
const alg = (o: string, withNull = true) => (withNull ? seq(oid(o), NULL) : seq(oid(o)));

/* ------------------------------------------------------------------------------- Zertifikat */
export interface CertificateSubject {
  commonName: string;
  organization?: string;
  /** ISO-Ländercode, z. B. CH */
  country?: string;
}
function name(s: CertificateSubject): Uint8Array {
  const rdn = (o: string, value: Uint8Array) => set(seq(oid(o), value));
  return seq(
    ...(s.country && /^[A-Z]{2}$/.test(s.country) ? [rdn(OID.c, tlv(0x13, utf8(s.country)))] : []),
    ...(s.organization ? [rdn(OID.o, tlv(0x0c, utf8(s.organization.slice(0, 64))))] : []),
    rdn(OID.cn, tlv(0x0c, utf8(s.commonName.slice(0, 64) || 'CMX One'))),
  );
}

/**
 * Selbstsigniertes Signaturzertifikat (X.509 v3): Schlüsselverwendung digitale Signatur + Nichtabstreitbarkeit,
 * erweiterte Verwendung Dokumentsignatur/E-Mail-Schutz, keine Zertifizierungsstelle.
 */
export async function createSelfSignedCertificate(o: { subject: CertificateSubject; spki: Uint8Array; serial: Uint8Array; notBefore: Date; notAfter: Date; crypto: SignCrypto }): Promise<Uint8Array> {
  const subject = name(o.subject);
  const extensions = ctx(
    3,
    seq(
      seq(oid(OID.basicConstraints), Uint8Array.of(0x01, 0x01, 0xff), octets(seq())),
      seq(oid(OID.keyUsage), Uint8Array.of(0x01, 0x01, 0xff), octets(Uint8Array.of(0x03, 0x02, 0x06, 0xc0))),
      seq(oid(OID.extKeyUsage), octets(seq(oid(OID.documentSigning), oid(OID.emailProtection)))),
    ),
  );
  const tbs = seq(ctx(0, integer(2)), integer(o.serial), alg(OID.sha256WithRSA), subject, seq(time(o.notBefore), time(o.notAfter)), subject, o.spki, extensions);
  const sig = await o.crypto.sign(tbs);
  return seq(tbs, alg(OID.sha256WithRSA), bitString(sig));
}

/* ------------------------------------------------------------------------------- DER lesen (nur was wir brauchen) */
interface Node {
  tag: number;
  start: number;
  hdr: number;
  len: number;
}
function read(b: Uint8Array, at: number): Node {
  const tag = b[at]!;
  let len = b[at + 1]!;
  let hdr = 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + b[at + 2 + i]!;
    hdr = 2 + n;
  }
  return { tag, start: at, hdr, len };
}
const children = (b: Uint8Array, n: Node): Node[] => {
  const out: Node[] = [];
  for (let at = n.start + n.hdr; at < n.start + n.hdr + n.len; ) {
    const c = read(b, at);
    out.push(c);
    at = c.start + c.hdr + c.len;
  }
  return out;
};
const raw = (b: Uint8Array, n: Node) => b.slice(n.start, n.start + n.hdr + n.len);

/** Aussteller und Seriennummer aus dem Zertifikat (für IssuerAndSerialNumber im CMS). */
export function certificateIssuerSerial(cert: Uint8Array): { issuer: Uint8Array; serial: Uint8Array } {
  const tbs = children(cert, read(cert, 0))[0]!;
  const f = children(cert, tbs);
  const off = f[0]!.tag === 0xa0 ? 1 : 0;
  return { serial: raw(cert, f[off]!), issuer: raw(cert, f[off + 2]!) };
}

/* ------------------------------------------------------------------------------- CMS */
/** CMS SignedData (detached) über den Hash des PDF-Inhalts; liefert DER. */
export async function createCmsSignature(o: { content: Uint8Array; certificate: Uint8Array; signingTime: Date; crypto: SignCrypto }): Promise<Uint8Array> {
  const digest = await o.crypto.sha256(o.content);
  const certHash = await o.crypto.sha256(o.certificate);
  const { issuer, serial } = certificateIssuerSerial(o.certificate);
  const attrs = [
    seq(oid(OID.contentType), set(oid(OID.data))),
    seq(oid(OID.signingTime), set(time(o.signingTime))),
    seq(oid(OID.messageDigest), set(octets(digest))),
    // PAdES/ESS: an das Zertifikat gebunden (SigningCertificateV2, SHA-256 als Vorgabe ohne Algorithmusangabe)
    seq(oid(OID.signingCertificateV2), set(seq(seq(seq(octets(certHash)))))),
  ];
  // DER-SET: Elemente nach Kodierung sortiert
  attrs.sort((a, b) => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i]! - b[i]!;
    return a.length - b.length;
  });
  const signedAttrsForSignature = set(...attrs);
  const signature = await o.crypto.sign(signedAttrsForSignature);
  const signerInfo = seq(integer(1), seq(issuer, serial), alg(OID.sha256), ctx(0, ...attrs), alg(OID.rsaEncryption), octets(signature));
  const signedData = seq(integer(1), set(alg(OID.sha256)), seq(oid(OID.data)), ctx(0, o.certificate), set(signerInfo));
  return seq(oid(OID.signedData), ctx(0, signedData));
}

/* ------------------------------------------------------------------------------- PDF */
const SIG_HEX_LEN = 16384 * 2;
const BYTE_RANGE_PLACEHOLDER = '/ByteRange [0 0000000000 0000000000 0000000000]';
const latin1 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
};
const bytesOf = (s: string) => {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0xff;
  return b;
};
const pdfText = (s: string) => `(${s.replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, '?')})`;
const pdfDate = (d: Date) => `D:${d.getUTCFullYear()}${pad2(d.getUTCMonth() + 1)}${pad2(d.getUTCDate())}${pad2(d.getUTCHours())}${pad2(d.getUTCMinutes())}${pad2(d.getUTCSeconds())}Z`;

export class PdfSignError extends Error {}

/**
 * Hängt ein unsichtbares Signaturfeld als inkrementelles Update an und signiert den Inhalt (ByteRange).
 * Unterstützt PDFs mit klassischer xref-Tabelle (wie vom CMX-PDF-Writer erzeugt).
 */
export async function signPdf(pdf: Uint8Array, o: { certificate: Uint8Array; crypto: SignCrypto; signingTime?: Date; reason?: string; location?: string; signer?: string }): Promise<Uint8Array> {
  const src = latin1(pdf);
  const sx = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(src);
  const trailer = src.slice(src.lastIndexOf('trailer'));
  const size = /\/Size (\d+)/.exec(trailer);
  const root = /\/Root (\d+) 0 R/.exec(trailer);
  const info = /\/Info (\d+) 0 R/.exec(trailer);
  if (!sx || !size || !root) throw new PdfSignError('PDF-Struktur wird für die Signatur nicht unterstützt.');
  if (/\/Type\s*\/Sig\b/.test(src)) throw new PdfSignError('PDF ist bereits signiert.');
  const objBody = (n: string | number) => {
    const m = new RegExp(`(?:^|\\n)${n} 0 obj\\n([\\s\\S]*?)\\nendobj`).exec(src);
    if (!m) throw new PdfSignError('PDF-Objekt nicht gefunden.');
    return m[1]!;
  };
  const catalog = objBody(root[1]!);
  const pageNo = /(?:^|\n)(\d+) 0 obj\n<< \/Type \/Page /.exec(src)?.[1];
  if (!pageNo || !catalog.includes('/Type /Catalog') || catalog.includes('/AcroForm')) throw new PdfSignError('PDF-Struktur wird für die Signatur nicht unterstützt.');
  const page = objBody(pageNo);
  const when = o.signingTime ?? new Date();
  const sigNo = Number(size[1]);
  const fieldNo = sigNo + 1;
  const newPage = page.includes('/Annots [') ? page.replace('/Annots [', `/Annots [${fieldNo} 0 R `) : page.replace(/>>\s*$/, ` /Annots [${fieldNo} 0 R] >>`);
  const newCatalog = catalog.replace(/>>\s*$/, ` /AcroForm << /Fields [${fieldNo} 0 R] /SigFlags 3 >> >>`);

  const prefix = src.endsWith('\n') ? src : `${src}\n`;
  const objects: [number, string][] = [
    [sigNo, `<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached ${BYTE_RANGE_PLACEHOLDER} /Contents <${'0'.repeat(SIG_HEX_LEN)}> /M (${pdfDate(when)})${o.signer ? ` /Name ${pdfText(o.signer)}` : ''}${o.reason ? ` /Reason ${pdfText(o.reason)}` : ''}${o.location ? ` /Location ${pdfText(o.location)}` : ''} >>`],
    [fieldNo, `<< /Type /Annot /Subtype /Widget /FT /Sig /T (Signatur) /F 132 /Rect [0 0 0 0] /V ${sigNo} 0 R /P ${pageNo} 0 R >>`],
    [Number(root[1]), newCatalog],
    [Number(pageNo), newPage],
  ];
  let body = '';
  const offsets = new Map<number, number>();
  for (const [n, b] of objects) {
    offsets.set(n, prefix.length + body.length);
    body += `${n} 0 obj\n${b}\nendobj\n`;
  }
  const xrefAt = prefix.length + body.length;
  const sorted = [...offsets.entries()].sort((a, b) => a[0] - b[0]);
  let xref = 'xref\n0 1\n0000000000 65535 f \n';
  for (const [n, off] of sorted) xref += `${n} 1\n${String(off).padStart(10, '0')} 00000 n \n`;
  const out = `${prefix}${body}${xref}trailer\n<< /Size ${fieldNo + 1} /Root ${root[1]} 0 R${info ? ` /Info ${info[1]} 0 R` : ''} /Prev ${sx[1]} >>\nstartxref\n${xrefAt}\n%%EOF\n`;

  // ByteRange: alles ausser dem Signaturwert <...>
  const cStart = out.indexOf('/Contents <', prefix.length) + '/Contents '.length;
  const cEnd = cStart + SIG_HEX_LEN + 2;
  const range = `/ByteRange [0 ${cStart} ${cEnd} ${out.length - cEnd}]`;
  if (range.length > BYTE_RANGE_PLACEHOLDER.length) throw new PdfSignError('PDF ist zu gross für die Signatur.');
  const filled = out.replace(BYTE_RANGE_PLACEHOLDER, range.padEnd(BYTE_RANGE_PLACEHOLDER.length, ' '));
  const bytes = bytesOf(filled);
  const content = concat(bytes.subarray(0, cStart), bytes.subarray(cEnd));
  const cms = await createCmsSignature({ content, certificate: o.certificate, signingTime: when, crypto: o.crypto });
  let hex = '';
  for (const b of cms) hex += b.toString(16).padStart(2, '0');
  if (hex.length > SIG_HEX_LEN) throw new PdfSignError('Signatur ist zu gross.');
  bytes.set(bytesOf(hex.padEnd(SIG_HEX_LEN, '0')), cStart + 1);
  return bytes;
}

/** Signaturbereich einer signierten PDF (für Prüfungen und Tests). */
export function pdfSignatureParts(pdf: Uint8Array): { byteRange: number[]; cms: Uint8Array; signed: Uint8Array } | null {
  const s = latin1(pdf);
  const m = /\/ByteRange \[(\d+) (\d+) (\d+) (\d+)\s*\]/.exec(s);
  if (!m) return null;
  const r = m.slice(1).map(Number);
  const hex = s.slice(r[1]! + 1, r[2]! - 1);
  const cmsBytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < cmsBytes.length; i++) cmsBytes[i] = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  // nachgestellte Null-Bytes gehören nicht zum DER (Länge aus dem äusseren SEQUENCE)
  const outer = read(cmsBytes.length ? cmsBytes : Uint8Array.of(0x30, 0), 0);
  return { byteRange: r, cms: cmsBytes.slice(0, outer.hdr + outer.len), signed: concat(pdf.subarray(r[0]!, r[0]! + r[1]!), pdf.subarray(r[2]!, r[2]! + r[3]!)) };
}

/** PEM-Darstellung (Zertifikat zum Herunterladen/Weitergeben). */
export function toPem(der: Uint8Array, label = 'CERTIFICATE'): string {
  let bin = '';
  for (const b of der) bin += String.fromCharCode(b);
  const b64 = btoa(bin);
  return `-----BEGIN ${label}-----\n${b64.replace(/(.{64})/g, '$1\n').replace(/\n$/, '')}\n-----END ${label}-----\n`;
}

/** Base64 für grosse Binärdaten (Browser und Node, ohne Stapelüberlauf). */
export function bytesToBase64(b: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < b.length; i += 8192) bin += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(bin);
}
export function base64ToBytes(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
