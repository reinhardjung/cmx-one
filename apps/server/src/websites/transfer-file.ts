/**
 * Export-Datei einer Website (.cmxsite, Regel 134): immer verschlüsselt, wird nur als Datenstrom gelesen und geschrieben.
 *
 * Aufbau: „CMXSITE1“ | Salz (16) | Nonce-Anfang (7), danach Blöcke zu je 1 MiB Klartext mit AES-256-GCM (Prüfwert 16
 * dahinter). Nonce = Anfang | Blocknummer (4) | 1 beim letzten Block, sonst 0: Vertauschte, fehlende oder abgeschnittene
 * Blöcke fallen auf. Schlüssel = scrypt(Kennwort, Salz). Klartext: Länge (4) | Manifest (JSON) | Inhalte in der
 * Reihenfolge von manifest.entries.
 */
import { ApiError } from '@cmx/contracts';
import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import { open, type FileHandle } from 'node:fs/promises';

const MAGIC = Buffer.from('CMXSITE1');
const HEAD = MAGIC.length + 16 + 7;
const CHUNK = 1024 * 1024;
const TAG = 16;
const MAX_MANIFEST = 16 * 1024 * 1024;
export const SITE_FORMAT = 1;

export interface SiteManifest {
  format: typeof SITE_FORMAT;
  createdAt: string;
  kind: 'astro' | 'wordpress';
  name: string;
  domain: string;
  /** alle Domains der Website, die Haupt-Domain zuerst */
  domains: string[];
  /** Temp-Domain am alten Ort (für die Adresse in den Zugangsdaten) */
  stage: string | null;
  forms: { mode: 'stalwart' | 'custom'; endpoint: string | null; smtpHost: string; smtpPort: number; smtpTls: 'starttls' | 'smtps'; smtpUser: string; password: string; fromAddress: string; fromName: string; recipients: string[] } | null;
  credentials: { title: string; username: string; password: string; address: string; port: number | null; notes: string; wpAdmin: boolean }[];
  /** nur WordPress: SHA-256 des Pakets „site.tar.zst“ */
  sha256: string | null;
  entries: { name: string; size: number }[];
}

export const damaged = () => new ApiError('validation', 'Das Kennwort stimmt nicht oder die Datei ist beschädigt.', [{ field: 'password', message: 'Kennwort prüfen.' }]);
const notOurs = () => new ApiError('validation', 'Das ist keine Export-Datei einer Website aus CMX One.', [{ field: 'file', message: 'Datei mit der Endung .cmxsite wählen.' }]);

export function fileKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password.normalize('NFC'), salt, 32, { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }, (e, k) => (e ? reject(e) : resolve(k))));
}
function nonce(prefix: Buffer, no: number, last: boolean): Buffer {
  const n = Buffer.alloc(12);
  prefix.copy(n);
  n.writeUInt32BE(no, 7);
  n[11] = last ? 1 : 0;
  return n;
}
async function writeAll(fh: FileHandle, data: Buffer) {
  for (let off = 0; off < data.length; ) off += (await fh.write(data, off)).bytesWritten;
}

export class SiteFileWriter {
  private parts: Buffer[] = [];
  private held = 0;
  private no = 0;
  bytes = HEAD;
  private constructor(
    private readonly fh: FileHandle,
    private readonly key: Buffer,
    private readonly head: Buffer,
  ) {}
  static async create(path: string, password: string): Promise<SiteFileWriter> {
    const head = Buffer.concat([MAGIC, randomBytes(23)]);
    const key = await fileKey(password, head.subarray(8, 24));
    const fh = await open(path, 'wx', 0o600);
    await writeAll(fh, head);
    return new SiteFileWriter(fh, key, head);
  }
  async manifest(m: SiteManifest): Promise<void> {
    const json = Buffer.from(JSON.stringify(m), 'utf8');
    if (json.length > MAX_MANIFEST) throw new ApiError('validation', 'Die Website hat zu viele Dateien für einen Export.');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(json.length);
    await this.write(len);
    await this.write(json);
  }
  async write(data: Buffer): Promise<void> {
    this.parts.push(data);
    this.held += data.length;
    // der letzte Block trägt die Endmarke, darum immer mindestens ein Byte zurückhalten
    if (this.held <= CHUNK) return;
    let all = Buffer.concat(this.parts);
    while (all.length > CHUNK) {
      await this.block(all.subarray(0, CHUNK), false);
      all = all.subarray(CHUNK);
    }
    this.parts = [Buffer.from(all)];
    this.held = all.length;
  }
  private async block(plain: Buffer, last: boolean) {
    const c = createCipheriv('aes-256-gcm', this.key, nonce(this.head.subarray(24), this.no++, last));
    c.setAAD(this.head);
    const out = Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
    await writeAll(this.fh, out);
    this.bytes += out.length;
  }
  async end(): Promise<number> {
    await this.block(Buffer.concat(this.parts), true);
    this.parts = [];
    await this.fh.sync();
    await this.fh.close();
    return this.bytes;
  }
  async abort(): Promise<void> {
    await this.fh.close().catch(() => undefined);
  }
}

export async function readSalt(path: string): Promise<Buffer> {
  const fh = await open(path, 'r');
  try {
    const b = Buffer.alloc(HEAD);
    const { bytesRead } = await fh.read(b, 0, HEAD, 0);
    if (bytesRead < HEAD || !b.subarray(0, 8).equals(MAGIC)) throw notOurs();
    return b.subarray(8, 24);
  } finally {
    await fh.close();
  }
}

/** Klartext der Datei, Block für Block geprüft; die Endmarke bestätigt, dass nichts fehlt */
async function* plain(path: string, key: Buffer): AsyncGenerator<Buffer> {
  const fh = await open(path, 'r');
  try {
    const { size } = await fh.stat();
    const head = Buffer.alloc(HEAD);
    if ((await fh.read(head, 0, HEAD, 0)).bytesRead < HEAD || !head.subarray(0, 8).equals(MAGIC)) throw notOurs();
    for (let no = 0, pos = HEAD; ; no++) {
      const len = Math.min(CHUNK + TAG, size - pos);
      if (len < TAG) throw damaged();
      const buf = Buffer.alloc(len);
      if ((await fh.read(buf, 0, len, pos)).bytesRead !== len) throw damaged();
      pos += len;
      const last = pos >= size;
      const d = createDecipheriv('aes-256-gcm', key, nonce(head.subarray(24), no, last));
      d.setAAD(head);
      d.setAuthTag(buf.subarray(len - TAG));
      let out: Buffer;
      try {
        out = Buffer.concat([d.update(buf.subarray(0, len - TAG)), d.final()]);
      } catch {
        throw damaged();
      }
      yield out;
      if (last) return;
    }
  } finally {
    await fh.close();
  }
}

/** Datei lesen: zuerst das Manifest, dann jeder Inhalt als Folge von Teilstücken (in der Reihenfolge der Datei) */
export async function* readSiteFile(path: string, key: Buffer): AsyncGenerator<{ manifest: SiteManifest } | { entry: string; size: number; data: Buffer; done: boolean }> {
  let buf: Buffer = Buffer.alloc(0);
  let manifest: SiteManifest | null = null;
  let i = 0;
  let left = 0;
  for await (const b of plain(path, key)) {
    buf = buf.length ? Buffer.concat([buf, b]) : b;
    if (!manifest) {
      if (buf.length < 4) continue;
      const len = buf.readUInt32BE(0);
      if (len > MAX_MANIFEST) throw damaged();
      if (buf.length < 4 + len) continue;
      manifest = parseManifest(buf.subarray(4, 4 + len));
      buf = buf.subarray(4 + len);
      left = manifest.entries[0]?.size ?? 0;
      yield { manifest };
    }
    while (i < manifest.entries.length && (buf.length || left === 0)) {
      const e = manifest.entries[i]!;
      const part = buf.subarray(0, left);
      buf = buf.subarray(part.length);
      left -= part.length;
      const done = left === 0;
      yield { entry: e.name, size: e.size, data: part, done };
      if (done) left = manifest.entries[++i]?.size ?? 0;
    }
  }
  if (!manifest || i < manifest.entries.length || buf.length) throw damaged();
}

function parseManifest(raw: Buffer): SiteManifest {
  let m: SiteManifest;
  try {
    m = JSON.parse(raw.toString('utf8')) as SiteManifest;
  } catch {
    throw damaged();
  }
  if (m?.format !== SITE_FORMAT) throw new ApiError('validation', 'Diese Datei stammt aus einer neueren Version von CMX One. Bitte zuerst CMX One aktualisieren.', [{ field: 'file', message: 'Neuere Version.' }]);
  const text = (v: unknown) => typeof v === 'string';
  const ok =
    ['astro', 'wordpress'].includes(m.kind) && text(m.name) && text(m.domain) && Array.isArray(m.domains) && m.domains.every(text) && m.domains[0] === m.domain &&
    Array.isArray(m.credentials) && m.credentials.length <= 500 && Array.isArray(m.entries) &&
    m.entries.every((e) => text(e?.name) && Number.isSafeInteger(e.size) && e.size >= 0) && new Set(m.entries.map((e) => e.name)).size === m.entries.length &&
    (m.kind !== 'wordpress' || (/^[0-9a-f]{64}$/.test(m.sha256 ?? '') && m.entries.some((e) => e.name === ARCHIVE && e.size > 0)));
  if (!ok) throw damaged();
  return m;
}
export const ARCHIVE = 'site.tar.zst';
export const REPO = 'repo/';

/** ganze Datei prüfen (Kennwort, Vollständigkeit) und das Manifest zurückgeben */
export async function verifySiteFile(path: string, key: Buffer): Promise<SiteManifest> {
  let m: SiteManifest | null = null;
  for await (const x of readSiteFile(path, key)) if ('manifest' in x) m = x.manifest;
  return m!;
}
/** nur das Manifest */
export async function readManifest(path: string, key: Buffer): Promise<SiteManifest> {
  for await (const x of readSiteFile(path, key)) if ('manifest' in x) return x.manifest;
  throw damaged();
}
/** Inhalt eines Eintrags als Datenstrom */
export async function* readEntry(path: string, key: Buffer, name: string): AsyncGenerator<Buffer> {
  for await (const x of readSiteFile(path, key)) {
    if ('manifest' in x || x.entry !== name) continue;
    if (x.data.length) yield x.data;
    if (x.done) return;
  }
}
