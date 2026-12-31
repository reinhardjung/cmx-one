/**
 * 6.4 WebDAV-Zugang wie Altversion CMX Files (sabre/dav: WebDav/Endpoint, Directory, File, Locks, Browser) – ohne
 * Zusatzbibliothek, RFC 4918 Klasse 1 und 2 (Sperren für Finder und Office).
 *
 * Adressen: /dav/ zeigt die Ablagen als Ordner (Dateien, Bilder, …, DMS); darunter Ordner und Dateien wie in CMX.
 * Anmeldung ausschliesslich per Basic mit E-Mail-Adresse und Anwendungspasswort – nie mit Sitzungs-Cookies (kein CSRF).
 * Rechte wie in der Oberfläche (files.read/write/delete). Löschen verschiebt in den Papierkorb. Inhalte werden über die
 * gemeinsamen Funktionen gespeichert (Versionen, Texterkennung, Grenzen, gesperrte Dateitypen).
 * Punktdateien von Betriebssystemen (.DS_Store, ._*) liegen getrennt je Benutzer und erscheinen nie in der Ablage.
 */
import { ApiError, can, DAV_FOLDERS, type FileArea, type Permission, type SessionUser } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { ServerConfig } from '../config';
import { audit } from '../audit';
import { withTx, type Db, type Queryable, type Tx } from '../db/pool';
import { notifyText } from '../documents/worker';
import type { Actor } from '../engine/types';
import { BLOCKED_EXT, insertFile, newFileRevision, objectPath, placeObject, receiveObject, sanitizeFileName, serveObject } from '../routes/files';
import { readBody, sendRaw } from '../http/http';
import { guardBuffer, isQuarantined, VirusFound } from '../virus/guard';
import { authenticateAppPassword, davBlocked } from './app-passwords';

const AREA_BY_NAME = new Map(DAV_FOLDERS.map(([a, n]) => [n.toLowerCase(), a]));
const NAME_OF_AREA = new Map(DAV_FOLDERS.map(([a, n]) => [a, n]));
const MAX_LOCK_SECONDS = 3600;
const MAX_HIDDEN_BYTES = 1024 * 1024;
const MAX_COPY_ITEMS = 1000;
const NIL = '00000000-0000-0000-0000-000000000000';

class DavError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly extraHeaders: Record<string, string> = {},
  ) {
    super(message);
  }
}

/* ------------------------------------------------------------------ Hilfen: XML, Pfade, Typen */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const httpDate = (d: Date | string) => new Date(d).toUTCString();
const iso = (d: Date | string) => new Date(d).toISOString().replace(/\.\d{3}Z$/, 'Z');
const encodePath = (segs: string[]) => segs.map((s) => encodeURIComponent(s)).join('/');

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  svg: 'image/svg+xml',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  html: 'text/html',
  htm: 'text/html',
  xml: 'application/xml',
  json: 'application/json',
  zip: 'application/zip',
  eml: 'message/rfc822',
  ics: 'text/calendar',
  vcf: 'text/vcard',
  rtf: 'application/rtf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
  pages: 'application/vnd.apple.pages',
  numbers: 'application/vnd.apple.numbers',
  key: 'application/vnd.apple.keynote',
};
const MIME_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/i;
/** Endung hat Vorrang (Finder sendet oft application/octet-stream), sonst gültiger Content-Type */
function mimeFor(name: string, header: string | undefined): string {
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
  if (MIME_BY_EXT[ext]) return MIME_BY_EXT[ext]!;
  const ct = String(header ?? '').split(';')[0]!.trim().toLowerCase();
  return MIME_RE.test(ct) ? ct : 'application/octet-stream';
}

/** Punktdateien (.DS_Store, ._Datei, .~lock…) werden getrennt gespeichert */
const isHidden = (name: string) => name.startsWith('.');

/** Pfadsegmente nach /dav/ dekodieren und prüfen */
function segmentsOf(pathname: string): string[] {
  const rest = pathname.replace(/^\/dav(?:\/|$)/, '');
  const raw = rest.split('/').filter((s) => s !== '');
  return raw.map((s) => {
    let d: string;
    try {
      d = decodeURIComponent(s);
    } catch {
      throw new DavError(400, 'Ungültige Adresse.');
    }
    if (d === '.' || d === '..' || /[\u0000-\u001f\u007f/\\]/.test(d) || d.length > 255) throw new DavError(400, 'Ungültiger Name.');
    return d.normalize('NFC');
  });
}

/* ------------------------------------------------------------------ Auflösung */
interface FolderRow {
  id: string;
  name: string;
  parent_id: string | null;
  area: FileArea;
  created_at: Date;
}
interface FileRow {
  id: string;
  name: string;
  mime_type: string;
  size_bytes: string;
  storage_key: string;
  area: FileArea;
  folder_id: string | null;
  revision: number;
  version: number;
  modified_at: Date;
  uploaded_at: Date;
  created_by: string | null;
}
interface HiddenRow {
  id: string;
  name: string;
  area: FileArea;
  folder_id: string | null;
  modified_at: Date;
  size: number;
}
type Parent = { area: FileArea; folderId: string | null; folderPath: string[] };
type Res =
  | { kind: 'root' }
  | { kind: 'area'; area: FileArea; parent: Parent }
  | { kind: 'folder'; folder: FolderRow; parent: Parent; self: Parent }
  | { kind: 'file'; file: FileRow; parent: Parent; name: string }
  | { kind: 'hidden'; hidden: HiddenRow; parent: Parent; name: string }
  | { kind: 'missing'; parent: Parent; name: string };

interface Entry {
  name: string;
  kind: 'folder' | 'file' | 'hidden';
  folder?: FolderRow;
  file?: FileRow;
  hidden?: HiddenRow;
}

/** Kinder eines Ordners; doppelte Dateinamen erhalten einen eindeutigen Zusatz „Name (1a2b3c4d).ext“ (neueste behält den Namen) */
async function childrenOf(q: Queryable, user: SessionUser, area: FileArea, folderId: string | null): Promise<Entry[]> {
  const folders = (await q.query<FolderRow>('SELECT id, name, parent_id, area, created_at FROM folder WHERE area = $1 AND parent_id IS NOT DISTINCT FROM $2 ORDER BY lower(name)', [area, folderId])).rows;
  const files = (
    await q.query<FileRow>(
      `SELECT id, name, mime_type, size_bytes, storage_key, area, folder_id, revision, version, modified_at, uploaded_at, created_by
       FROM file WHERE area = $1 AND folder_id IS NOT DISTINCT FROM $2 AND deleted_at IS NULL ORDER BY modified_at DESC, id LIMIT 5000`,
      [area, folderId],
    )
  ).rows;
  const hidden = (
    await q.query<HiddenRow>('SELECT id, name, area, folder_id, modified_at, octet_length(content) AS size FROM dav_hidden_file WHERE user_id = $1 AND area = $2 AND folder_id IS NOT DISTINCT FROM $3', [user.id, area, folderId])
  ).rows;
  const taken = new Set(folders.map((f) => f.name.toLowerCase()));
  const out: Entry[] = folders.map((f) => ({ name: f.name, kind: 'folder', folder: f }));
  for (const f of files) {
    let name = f.name;
    if (taken.has(name.toLowerCase()) || isHidden(name)) {
      const dot = name.lastIndexOf('.');
      const base = dot > 0 ? name.slice(0, dot) : name.replace(/^\.+/, '');
      name = `${base} (${f.id.slice(0, 8)})${dot > 0 ? name.slice(dot) : ''}`;
    }
    taken.add(name.toLowerCase());
    out.push({ name, kind: 'file', file: f });
  }
  for (const h of hidden) if (!taken.has(h.name.toLowerCase())) out.push({ name: h.name, kind: 'hidden', hidden: h });
  return out;
}

async function resolve(q: Queryable, user: SessionUser, segs: string[]): Promise<Res | null> {
  if (!segs.length) return { kind: 'root' };
  const area = AREA_BY_NAME.get(segs[0]!.toLowerCase());
  if (!area) return segs.length === 1 ? { kind: 'missing', parent: { area: 'files', folderId: null, folderPath: [] }, name: segs[0]! } : null;
  let parent: Parent = { area, folderId: null, folderPath: [NAME_OF_AREA.get(area)!] };
  if (segs.length === 1) return { kind: 'area', area, parent };
  for (let i = 1; i < segs.length - 1; i++) {
    const f = (await q.query<FolderRow>('SELECT id, name, parent_id, area, created_at FROM folder WHERE area = $1 AND parent_id IS NOT DISTINCT FROM $2 AND lower(name) = lower($3)', [area, parent.folderId, segs[i]])).rows[0];
    if (!f) return null;
    parent = { area, folderId: f.id, folderPath: [...parent.folderPath, f.name] };
  }
  const name = segs[segs.length - 1]!;
  const kids = await childrenOf(q, user, area, parent.folderId);
  const hit = kids.find((k) => k.name === name) ?? kids.find((k) => k.name.toLowerCase() === name.toLowerCase());
  if (!hit) return { kind: 'missing', parent, name };
  if (hit.kind === 'folder') return { kind: 'folder', folder: hit.folder!, parent, self: { area, folderId: hit.folder!.id, folderPath: [...parent.folderPath, hit.folder!.name] } };
  if (hit.kind === 'file') return { kind: 'file', file: hit.file!, parent, name: hit.name };
  return { kind: 'hidden', hidden: hit.hidden!, parent, name: hit.name };
}

const hrefOf = (r: Res): string => {
  if (r.kind === 'root') return '/dav/';
  if (r.kind === 'area') return `/dav/${encodePath(r.parent.folderPath)}/`;
  if (r.kind === 'folder') return `/dav/${encodePath(r.self.folderPath)}/`;
  return `/dav/${encodePath([...r.parent.folderPath, r.name])}`;
};

/* ------------------------------------------------------------------ Sperren (Klasse 2) */
interface LockRow {
  token: string;
  user_id: string;
  area: FileArea;
  folder_id: string | null;
  file_id: string | null;
  depth_infinity: boolean;
  exclusive: boolean;
  owner: string;
  expires_at: Date;
}
/** Ordner-Kette (eigener Ordner zuerst) */
async function ancestors(q: Queryable, folderId: string | null): Promise<string[]> {
  if (!folderId) return [];
  const r = await q.query('WITH RECURSIVE up AS (SELECT id, parent_id, 0 AS d FROM folder WHERE id = $1 UNION ALL SELECT f.id, f.parent_id, up.d + 1 FROM folder f JOIN up ON f.id = up.parent_id) SELECT id FROM up ORDER BY d', [folderId]);
  return r.rows.map((x) => x.id as string);
}
/** Sperren, die eine Ressource betreffen: eigene Sperre, Sperre des direkten Elternordners (Mitgliedschaft) bzw. Vorfahren mit Tiefe unendlich */
async function locksFor(q: Queryable, r: Res, opts: { membership?: boolean } = {}): Promise<LockRow[]> {
  if (r.kind === 'root') return [];
  const area = r.kind === 'area' ? r.area : r.parent.area;
  const selfFolder = r.kind === 'folder' ? r.folder.id : null;
  const parentFolder = r.kind === 'area' ? null : r.parent.folderId;
  const chain = await ancestors(q, parentFolder);
  const rows = (await q.query<LockRow>('SELECT * FROM dav_lock WHERE area = $1 AND expires_at > now()', [area])).rows;
  return rows.filter((l) => {
    if (r.kind === 'file' && l.file_id === r.file.id) return true;
    if (r.kind === 'folder' && l.folder_id === selfFolder) return true;
    if (r.kind === 'area' && !l.folder_id && !l.file_id) return true;
    if (l.file_id) return false;
    const isAreaLock = !l.folder_id;
    // Elternordner (bzw. Ablage) der Ressource: Mitgliedschaft ist auch bei Tiefe 0 geschützt
    if (opts.membership && r.kind !== 'area' && ((isAreaLock && !parentFolder) || l.folder_id === parentFolder)) return true;
    if (!l.depth_infinity) return false;
    return r.kind !== 'area' && (isAreaLock || chain.includes(l.folder_id!));
  });
}
/** Lock-Token aus If-Header (alle Listen, Schreibweise <opaquelocktoken:…> bzw. <urn:uuid:…>) */
function submittedTokens(req: IncomingMessage): Set<string> {
  const h = String(req.headers.if ?? '');
  return new Set([...h.matchAll(/<(?:opaquelocktoken:|urn:uuid:)([0-9a-f-]{36})>/gi)].map((m) => m[1]!.toLowerCase()));
}
async function assertUnlocked(q: Queryable, req: IncomingMessage, user: SessionUser, r: Res, membership = false) {
  const tokens = submittedTokens(req);
  const blocking = (await locksFor(q, r, { membership })).filter((l) => !(tokens.has(l.token) && l.user_id === user.id));
  if (blocking.length) throw new DavError(423, 'Die Ressource ist gesperrt.');
}

/* ------------------------------------------------------------------ Antworten */
function xmlResponse(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}) {
  const buf = Buffer.from(`<?xml version="1.0" encoding="utf-8"?>\n${body}`, 'utf8');
  res.writeHead(status, { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Length': String(buf.length), ...SECURITY, ...headers });
  res.end(buf);
}
const SECURITY = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' };
function empty(res: ServerResponse, status: number, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'Content-Length': '0', ...SECURITY, ...headers });
  res.end();
}
function errorText(res: ServerResponse, e: DavError, method: string) {
  const body = method === 'HEAD' ? '' : `${e.message}\n`;
  res.writeHead(e.status, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': String(Buffer.byteLength(body)), ...SECURITY, ...e.extraHeaders });
  res.end(body);
}

/* ------------------------------------------------------------------ Eigenschaften (PROPFIND) */
const DAV_PROPS = ['displayname', 'resourcetype', 'getcontentlength', 'getcontenttype', 'getetag', 'getlastmodified', 'creationdate', 'supportedlock', 'lockdiscovery'] as const;
type Wanted = { all: boolean; names: boolean; props: { ns: string; local: string }[] };

/** PROPFIND-Anfrage lesen: allprop, propname oder prop mit Namensräumen */
function parsePropfind(xml: string): Wanted {
  if (!xml.trim()) return { all: true, names: false, props: [] };
  if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(xml)) throw new DavError(400, 'DTD ist nicht erlaubt.');
  const ns = new Map<string, string>();
  for (const m of xml.matchAll(/xmlns(?::([\w.-]+))?\s*=\s*["']([^"']*)["']/g)) ns.set(m[1] ?? '', m[2]!);
  if (/<(?:[\w.-]+:)?allprop\b/.test(xml)) return { all: true, names: false, props: [] };
  if (/<(?:[\w.-]+:)?propname\b/.test(xml)) return { all: false, names: true, props: [] };
  const prop = /<((?:[\w.-]+:)?)prop\b[^>]*>([\s\S]*?)<\/\1prop>/.exec(xml);
  if (!prop) throw new DavError(400, 'Ungültige PROPFIND-Anfrage.');
  const props: Wanted['props'] = [];
  for (const m of prop[2]!.matchAll(/<(?:([\w.-]+):)?([\w.-]+)\b([^>]*)\/?>/g)) {
    if (m[0].startsWith('</')) continue;
    const local = m[2]!;
    const own = /xmlns\s*=\s*["']([^"']*)["']/.exec(m[3] ?? '')?.[1];
    props.push({ ns: own ?? ns.get(m[1] ?? '') ?? 'DAV:', local });
  }
  return { all: false, names: false, props };
}

function lockDiscovery(locks: LockRow[], href: (l: LockRow) => string): string {
  return locks
    .map(
      (l) =>
        `<d:activelock><d:locktype><d:write/></d:locktype><d:lockscope>${l.exclusive ? '<d:exclusive/>' : '<d:shared/>'}</d:lockscope><d:depth>${l.depth_infinity ? 'infinity' : '0'}</d:depth>${l.owner ? `<d:owner>${l.owner}</d:owner>` : ''}<d:timeout>Second-${Math.max(0, Math.round((new Date(l.expires_at).getTime() - Date.now()) / 1000))}</d:timeout><d:locktoken><d:href>opaquelocktoken:${l.token}</d:href></d:locktoken><d:lockroot><d:href>${esc(href(l))}</d:href></d:lockroot></d:activelock>`,
    )
    .join('');
}

async function propResponse(q: Queryable, r: Res, display: string, w: Wanted): Promise<string> {
  const collection = r.kind === 'root' || r.kind === 'area' || r.kind === 'folder';
  const locks = r.kind === 'root' ? [] : (await locksFor(q, r)).filter((l) => (r.kind === 'file' ? l.file_id === r.file.id : r.kind === 'folder' ? l.folder_id === r.folder.id : r.kind === 'area' ? !l.folder_id && !l.file_id : false));
  const href = hrefOf(r);
  const v: Record<string, string | null> = {
    displayname: esc(display),
    resourcetype: collection ? '<d:collection/>' : '',
    getcontentlength: r.kind === 'file' ? String(r.file.size_bytes) : r.kind === 'hidden' ? String(r.hidden.size) : null,
    getcontenttype: r.kind === 'file' ? esc(r.file.mime_type) : r.kind === 'hidden' ? 'application/octet-stream' : null,
    getetag: r.kind === 'file' ? `"${r.file.id}-${r.file.revision}"` : r.kind === 'hidden' ? `"${r.hidden.id}-${new Date(r.hidden.modified_at).getTime()}"` : null,
    getlastmodified: r.kind === 'file' ? httpDate(r.file.modified_at) : r.kind === 'hidden' ? httpDate(r.hidden.modified_at) : r.kind === 'folder' ? httpDate(r.folder.created_at) : null,
    creationdate: r.kind === 'file' ? iso(r.file.uploaded_at) : r.kind === 'folder' ? iso(r.folder.created_at) : null,
    supportedlock:
      r.kind === 'root'
        ? null
        : '<d:lockentry><d:lockscope><d:exclusive/></d:lockscope><d:locktype><d:write/></d:locktype></d:lockentry><d:lockentry><d:lockscope><d:shared/></d:lockscope><d:locktype><d:write/></d:locktype></d:lockentry>',
    lockdiscovery: r.kind === 'root' ? null : lockDiscovery(locks, () => href),
  };
  const ok: string[] = [];
  const missing: string[] = [];
  if (w.names) for (const k of DAV_PROPS) if (v[k] !== null) ok.push(`<d:${k}/>`);
  if (w.all) for (const k of DAV_PROPS) if (v[k] !== null) ok.push(`<d:${k}>${v[k]}</d:${k}>`);
  for (const p of w.props) {
    const val = p.ns === 'DAV:' ? v[p.local] : undefined;
    if (val !== undefined && val !== null) ok.push(`<d:${p.local}>${val}</d:${p.local}>`);
    else missing.push(p.ns === 'DAV:' ? `<d:${esc(p.local)}/>` : `<x:${esc(p.local)} xmlns:x="${esc(p.ns)}"/>`);
  }
  return `<d:response><d:href>${esc(href)}</d:href>${ok.length ? `<d:propstat><d:prop>${ok.join('')}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>` : ''}${missing.length ? `<d:propstat><d:prop>${missing.join('')}</d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>` : ''}</d:response>`;
}

const childRes = (parent: Parent, e: Entry): Res =>
  e.kind === 'folder'
    ? { kind: 'folder', folder: e.folder!, parent, self: { area: parent.area, folderId: e.folder!.id, folderPath: [...parent.folderPath, e.folder!.name] } }
    : e.kind === 'file'
      ? { kind: 'file', file: e.file!, parent, name: e.name }
      : { kind: 'hidden', hidden: e.hidden!, parent, name: e.name };

/* ------------------------------------------------------------------ HTML-Ansicht im Browser (wie Altversion Browser.php) */
function browserView(res: ServerResponse, title: string, base: string, items: { name: string; folder: boolean }[], isRoot: boolean, head: boolean) {
  const li = [
    ...(isRoot ? [] : [`<li><a href="../">← Übergeordneter Ordner</a></li>`]),
    ...items.map((i) => `<li><a href="${esc(base + encodeURIComponent(i.name) + (i.folder ? '/' : ''))}"><span>${esc(i.name)}</span><small>${i.folder ? 'Ordner öffnen' : 'Herunterladen'}</small></a></li>`),
  ];
  const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>WebDAV · CMX One</title><style>*{box-sizing:border-box}body{margin:0;padding:32px 20px;background:#f8f9fb;color:#202b37;font:14px/1.6 system-ui,sans-serif}main{max-width:900px;margin:auto;background:#fff;border:1px solid #edf0f3;border-radius:18px;padding:28px}h1{font-size:26px;margin:0 0 12px}h2{font-size:18px;overflow-wrap:anywhere}.hint{color:#687384}a{color:inherit;text-decoration:none}ul{list-style:none;margin:0;padding:0;border:1px solid #edf0f3;border-radius:10px;overflow:hidden}li+li{border-top:1px solid #edf0f3}li a{display:flex;justify-content:space-between;gap:16px;padding:13px 16px}li a:hover{background:#f5f6fa}li span{min-width:0;overflow-wrap:anywhere}li small{color:#87909e;flex-shrink:0}.empty{padding:16px;color:#87909e}@media(prefers-color-scheme:dark){body{background:#0f141a;color:#e6e9ee}main{background:#151b22;border-color:#232b35}ul,li+li{border-color:#232b35}li a:hover{background:#1b232c}}</style></head><body><main><h1>WebDAV ist verbunden</h1><p class="hint">Du kannst hier Ordner durchsuchen und Dateien herunterladen. Im Finder „Gehe zu → Mit Server verbinden“ (⌘K) wählen und diese Adresse mit dem Anwendungspasswort aus „WebDAV-Zugang“ verwenden.</p><h2>${esc(title)}</h2><ul>${li.length ? li.join('') : '<li class="empty">Dieser Ordner ist leer.</li>'}</ul></main></body></html>`;
  const buf = Buffer.from(html, 'utf8');
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': String(buf.length),
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    'X-Frame-Options': 'DENY',
    ...SECURITY,
  });
  res.end(head ? undefined : buf);
}

/* ------------------------------------------------------------------ Handler */
export interface DavDeps {
  db: Db;
  config: ServerConfig;
  log: (m: string) => void;
}

export function createDavHandler({ db, config, log }: DavDeps) {
  const need = (user: SessionUser, p: Permission) => {
    if (!can(user, p)) throw new DavError(403, 'Für diese Aktion fehlt die Berechtigung.');
  };

  async function authenticate(req: IncomingMessage, ip: string | null): Promise<SessionUser> {
    const challenge = { 'WWW-Authenticate': 'Basic realm="CMX One WebDAV (Anwendungspasswort)", charset="UTF-8"' };
    const h = String(req.headers.authorization ?? '');
    if (!/^Basic\s+/i.test(h)) throw new DavError(401, 'Anmeldung mit Anwendungspasswort erforderlich.', challenge);
    let decoded = '';
    try {
      decoded = Buffer.from(h.replace(/^Basic\s+/i, ''), 'base64').toString('utf8');
    } catch {
      /* unten abgelehnt */
    }
    const i = decoded.indexOf(':');
    const username = i > 0 ? decoded.slice(0, i) : '';
    if (davBlocked(ip, username)) throw new DavError(429, 'Zu viele Fehlversuche. Bitte später erneut versuchen.', { 'Retry-After': '900' });
    const user = i > 0 ? await authenticateAppPassword(db, username, decoded.slice(i + 1), ip) : null;
    if (!user) throw new DavError(401, 'Anmeldung abgelehnt (Benutzername oder Anwendungspasswort prüfen).', challenge);
    need(user, 'files.read');
    return user;
  }

  /** Datei in den Papierkorb (wie Oberfläche), inkl. Prüfsumme der Rechte */
  async function trashFile(tx: Tx, actor: Actor, f: { id: string; name: string }) {
    await tx.query('UPDATE file SET deleted_at = now(), version = version + 1, updated_at = now(), updated_by = $2 WHERE id = $1 AND deleted_at IS NULL', [f.id, actor.user.id]);
    await audit(tx, actor, 'file', f.id, 'delete', `${f.name} in den Papierkorb verschoben (WebDAV)`);
  }
  /** Ordner rekursiv löschen: Dateien in den Papierkorb (Wiederherstellung auf oberster Ebene), Ordner entfernen */
  async function deleteFolder(tx: Tx, actor: Actor, folder: FolderRow) {
    const ids = (await tx.query('WITH RECURSIVE down AS (SELECT id, 0 AS d FROM folder WHERE id = $1 UNION ALL SELECT f.id, down.d + 1 FROM folder f JOIN down ON f.parent_id = down.id) SELECT id FROM down ORDER BY d DESC', [folder.id])).rows.map((x) => x.id as string);
    const files = (await tx.query('SELECT id, name FROM file WHERE folder_id = ANY($1::uuid[]) AND deleted_at IS NULL', [ids])).rows;
    for (const f of files) await trashFile(tx, actor, f);
    await tx.query('UPDATE file SET folder_id = NULL WHERE folder_id = ANY($1::uuid[])', [ids]);
    for (const id of ids) await tx.query('DELETE FROM folder WHERE id = $1', [id]);
    await audit(tx, actor, 'folder', folder.id, 'delete', `Ordner „${folder.name}“ gelöscht (WebDAV, ${files.length} Dateien in den Papierkorb)`);
  }

  async function copyObject(key: string): Promise<string> {
    if (await isQuarantined(config.storageDir, key)) throw new DavError(403, 'Diese Datei ist gesperrt: Der Virenschutz hat darin einen Virus gefunden.');
    const next = randomUUID();
    await mkdir(join(config.storageDir, 'objects', next.slice(0, 2)), { recursive: true });
    await copyFile(objectPath(config.storageDir, key), objectPath(config.storageDir, next));
    return next;
  }

  async function handlePut(req: IncomingMessage, res: ServerResponse, actor: Actor, r: Res) {
    need(actor.user, 'files.write');
    if (r.kind === 'root' || r.kind === 'area' || r.kind === 'folder') throw new DavError(405, 'Ein Ordner kann nicht überschrieben werden.');
    const name = r.kind === 'missing' ? r.name : r.name;
    if (r.parent.folderPath.length === 0) throw new DavError(403, 'Dateien bitte in einer Ablage (z. B. Dateien) speichern.');
    await assertUnlocked(db, req, actor.user, r, r.kind === 'missing');
    if ((r.kind === 'missing' && isHidden(name)) || r.kind === 'hidden') {
      const body = await readBody(req, MAX_HIDDEN_BYTES).catch(() => {
        throw new DavError(413, 'Systemdatei ist zu gross.');
      });
      await guardBuffer({ db, config, source: 'WebDAV', by: actor.user.displayName }, body, name).catch((e) => {
        throw e instanceof VirusFound ? new DavError(403, e.message) : e;
      });
      await db.query(
        `INSERT INTO dav_hidden_file (id, user_id, area, folder_id, name, content) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id, area, coalesce(folder_id, '${NIL}'::uuid), name) DO UPDATE SET content = EXCLUDED.content, modified_at = now()`,
        [randomUUID(), actor.user.id, r.parent.area, r.parent.folderId, name, body],
      );
      return empty(res, r.kind === 'hidden' ? 204 : 201);
    }
    if (r.kind === 'file') {
      const etag = `"${r.file.id}-${r.file.revision}"`;
      const ifMatch = req.headers['if-match'];
      if (ifMatch && ifMatch !== '*' && !String(ifMatch).split(',').map((s) => s.trim()).includes(etag)) throw new DavError(412, 'Die Datei wurde inzwischen geändert.');
      if (req.headers['if-none-match'] === '*') throw new DavError(412, 'Die Datei existiert bereits.');
      const obj = await receiveObject(req, r.file.name, config, { db, config, source: 'WebDAV', by: actor.user.displayName }).catch((e) => {
        throw e instanceof VirusFound ? new DavError(403, e.message) : e instanceof ApiError && e.code === 'validation' ? new DavError(413, e.message) : e;
      });
      let placed = false;
      try {
        await placeObject(config.storageDir, obj.tmp, obj.key);
        placed = true;
        const unchanged = await newFileRevision(db, config.storageDir, actor, r.file.id, null, { key: obj.key, mime: mimeFor(r.file.name, req.headers['content-type']), size: obj.size, sha256: obj.sha256 }, (n) => `Neue Version ${n} gespeichert (WebDAV)`, {
          davLocksChecked: true,
        });
        if (unchanged) await rm(objectPath(config.storageDir, obj.key), { force: true });
      } catch (e) {
        await rm(obj.tmp, { force: true });
        if (placed) await rm(objectPath(config.storageDir, obj.key), { force: true });
        throw e;
      }
      const cur = (await db.query('SELECT revision FROM file WHERE id = $1', [r.file.id])).rows[0];
      return empty(res, 204, { ETag: `"${r.file.id}-${cur.revision}"` });
    }
    // neue Datei
    const clean = sanitizeFileName(name);
    if (clean !== name) throw new DavError(400, 'Ungültiger Dateiname.');
    if (BLOCKED_EXT.test(name)) throw new DavError(403, `${name}: Dateityp ist aus Sicherheitsgründen nicht erlaubt.`);
    const obj = await receiveObject(req, name, config, { db, config, source: 'WebDAV', by: actor.user.displayName }).catch((e) => {
      throw e instanceof VirusFound ? new DavError(403, e.message) : e instanceof ApiError && e.code === 'validation' ? new DavError(413, e.message) : e;
    });
    let id = '';
    try {
      id = await withTx(db, async (tx) => {
        const fid = await insertFile(tx, actor, { name, mime: mimeFor(name, req.headers['content-type']), size: obj.size, sha256: obj.sha256, key: obj.key, area: r.parent.area, folderId: r.parent.folderId, summary: `${name} hochgeladen (WebDAV)` });
        await placeObject(config.storageDir, obj.tmp, obj.key);
        return fid;
      });
    } catch (e) {
      await rm(obj.tmp, { force: true });
      await rm(objectPath(config.storageDir, obj.key), { force: true });
      throw e;
    }
    notifyText();
    return empty(res, 201, { ETag: `"${id}-1"` });
  }

  async function handleMoveCopy(req: IncomingMessage, res: ServerResponse, actor: Actor, r: Res, copy: boolean) {
    need(actor.user, 'files.write');
    if (r.kind === 'root' || r.kind === 'area' || r.kind === 'missing') throw new DavError(r.kind === 'missing' ? 404 : 403, 'Diese Ressource kann nicht verschoben werden.');
    const destHeader = String(req.headers.destination ?? '');
    let destPath: string;
    try {
      destPath = new URL(destHeader, 'http://x').pathname;
    } catch {
      throw new DavError(400, 'Ungültiges Ziel.');
    }
    if (!/^\/dav(\/|$)/.test(destPath)) throw new DavError(502, 'Ziel liegt ausserhalb von WebDAV.');
    const overwrite = String(req.headers.overwrite ?? 'T').toUpperCase() !== 'F';
    const destSegs = segmentsOf(destPath);
    let dest = await resolve(db, actor.user, destSegs);
    if (!dest || dest.kind === 'root' || dest.kind === 'area') throw new DavError(409, 'Zielordner existiert nicht.');
    // Umbenennen nur in Gross-/Kleinschreibung: Ziel ist dieselbe Ressource unter neuem Namen
    const reqName = destSegs[destSegs.length - 1]!;
    const same = (dest.kind === 'file' && r.kind === 'file' && dest.file.id === r.file.id) || (dest.kind === 'folder' && r.kind === 'folder' && dest.folder.id === r.folder.id);
    if (same && dest.kind !== 'missing' && reqName !== (dest.kind === 'folder' ? dest.folder.name : dest.name)) dest = { kind: 'missing', parent: dest.parent, name: reqName };
    if (dest.parent.folderPath.length === 0) throw new DavError(403, 'Ziel muss in einer Ablage liegen.');
    if (!copy) await assertUnlocked(db, req, actor.user, r, true);
    await assertUnlocked(db, req, actor.user, dest, true);
    const exists = dest.kind !== 'missing';
    if (exists && !overwrite) throw new DavError(412, 'Das Ziel existiert bereits.');
    const destName = dest.kind === 'missing' ? dest.name : dest.kind === 'folder' ? dest.folder.name : dest.name;
    if (dest.kind !== 'missing' && hrefOf(dest) === hrefOf(r)) throw new DavError(403, 'Quelle und Ziel sind identisch.');

    // Punktdateien: nur unter Punktdateien verschieben/kopieren
    if (r.kind === 'hidden' || isHidden(destName)) {
      if (r.kind !== 'hidden' || !isHidden(destName) || dest.kind === 'folder' || dest.kind === 'file') throw new DavError(403, 'Systemdateien können nur als Systemdateien umbenannt werden.');
      await withTx(db, async (tx) => {
        if (dest.kind === 'hidden') await tx.query('DELETE FROM dav_hidden_file WHERE id = $1', [dest.hidden.id]);
        if (copy) await tx.query('INSERT INTO dav_hidden_file (id, user_id, area, folder_id, name, content) SELECT $2, user_id, $3, $4, $5, content FROM dav_hidden_file WHERE id = $1', [r.hidden.id, randomUUID(), dest.parent.area, dest.parent.folderId, destName]);
        else await tx.query('UPDATE dav_hidden_file SET area = $2, folder_id = $3, name = $4, modified_at = now() WHERE id = $1', [r.hidden.id, dest.parent.area, dest.parent.folderId, destName]);
      });
      return empty(res, exists ? 204 : 201);
    }

    if (r.kind === 'file') {
      if (BLOCKED_EXT.test(destName)) throw new DavError(403, `${destName}: Dateityp ist aus Sicherheitsgründen nicht erlaubt.`);
      if (sanitizeFileName(destName) !== destName) throw new DavError(400, 'Ungültiger Dateiname.');
      if (dest.kind === 'folder') throw new DavError(403, 'Eine Datei kann keinen Ordner ersetzen.');
      if (dest.kind === 'file') {
        // Ziel bleibt dieselbe Datei (ID, Verknüpfungen, Verlauf) und erhält den Inhalt der Quelle als neue Version
        const key = await copyObject(r.file.storage_key);
        const sha = (await db.query('SELECT sha256 FROM file WHERE id = $1', [r.file.id])).rows[0].sha256 as Buffer;
        const unchanged = await newFileRevision(db, config.storageDir, actor, dest.file.id, null, { key, mime: r.file.mime_type, size: Number(r.file.size_bytes), sha256: sha }, (n) => `Neue Version ${n} gespeichert (WebDAV)`, { davLocksChecked: true });
        if (unchanged) await rm(objectPath(config.storageDir, key), { force: true });
        if (!copy) await removeSource(actor, r.file);
        return empty(res, 204);
      }
      if (copy) {
        const key = await copyObject(r.file.storage_key);
        try {
          await withTx(db, async (tx) => {
            const sha = (await tx.query('SELECT sha256 FROM file WHERE id = $1', [r.file.id])).rows[0].sha256 as Buffer;
            await insertFile(tx, actor, { name: destName, mime: r.file.mime_type, size: Number(r.file.size_bytes), sha256: sha, key, area: dest.parent.area, folderId: dest.parent.folderId, summary: `${destName} als Kopie von „${r.file.name}“ angelegt (WebDAV)` });
          });
        } catch (e) {
          await rm(objectPath(config.storageDir, key), { force: true });
          throw e;
        }
        notifyText();
        return empty(res, 201);
      }
      await withTx(db, async (tx) => {
        await tx.query('UPDATE file SET name = $2, folder_id = $3, area = $4, version = version + 1, updated_at = now(), updated_by = $5 WHERE id = $1', [r.file.id, destName, dest.parent.folderId, dest.parent.area, actor.user.id]);
        await audit(tx, actor, 'file', r.file.id, 'update', destName !== r.file.name ? `Umbenannt in „${destName}“ (WebDAV)` : `Verschoben nach „${dest.parent.folderPath.join(' / ')}“ (WebDAV)`);
      });
      return empty(res, 201);
    }

    // Ordner
    if (dest.kind === 'file' || dest.kind === 'folder') throw new DavError(403, 'Vorhandene Ziele werden bei Ordnern nicht ersetzt.');
    const folder = r.folder;
    const name = destName.normalize('NFC').trim();
    if (!name || name.length > 120) throw new DavError(400, 'Ordnername (1–120 Zeichen) ist erforderlich.');
    const destChain = await ancestors(db, dest.parent.folderId);
    if (destChain.includes(folder.id)) throw new DavError(403, 'Ein Ordner kann nicht in sich selbst verschoben werden.');
    if (copy) {
      await copyFolder(actor, folder, dest.parent, name);
      notifyText();
      return empty(res, 201);
    }
    await withTx(db, async (tx) => {
      await tx.query('UPDATE folder SET name = $2, parent_id = $3 WHERE id = $1', [folder.id, name, dest.parent.folderId]);
      if (dest.parent.area !== folder.area) {
        // ganze Struktur in die neue Ablage (Ordner und Dateien)
        const ids = (await tx.query('WITH RECURSIVE down AS (SELECT id FROM folder WHERE id = $1 UNION ALL SELECT f.id FROM folder f JOIN down ON f.parent_id = down.id) SELECT id FROM down', [folder.id])).rows.map((x) => x.id);
        await tx.query('UPDATE folder SET area = $2 WHERE id = ANY($1::uuid[])', [ids, dest.parent.area]);
        await tx.query('UPDATE file SET area = $2, version = version + 1, updated_at = now() WHERE folder_id = ANY($1::uuid[])', [ids, dest.parent.area]);
        await tx.query('UPDATE dav_hidden_file SET area = $2 WHERE folder_id = ANY($1::uuid[])', [ids, dest.parent.area]);
        await tx.query('UPDATE dav_lock SET area = $2 WHERE folder_id = ANY($1::uuid[]) OR file_id IN (SELECT id FROM file WHERE folder_id = ANY($1::uuid[]))', [ids, dest.parent.area]);
      }
      await audit(tx, actor, 'folder', folder.id, 'update', `Ordner „${folder.name}“ ${name !== folder.name ? `umbenannt in „${name}“` : 'verschoben'} (WebDAV)`);
    }).catch((e) => {
      if ((e as { code?: string }).code === '23505') throw new DavError(412, 'Ein Ordner mit diesem Namen existiert bereits.');
      throw e;
    });
    return empty(res, 201);
  }

  /** Quelle nach „Verschieben auf vorhandene Datei“: kurz zuvor per WebDAV angelegte Zwischendateien (z. B. beim Speichern in Office) endgültig entfernen, sonst Papierkorb */
  async function removeSource(actor: Actor, f: FileRow) {
    const temp = f.created_by === actor.user.id && Date.now() - new Date(f.uploaded_at).getTime() < 3_600_000 && f.revision === 1;
    const key = await withTx(db, async (tx) => {
      const linked = (await tx.query('SELECT 1 FROM file_link WHERE file_id = $1 UNION ALL SELECT 1 FROM file_tag WHERE file_id = $1 LIMIT 1', [f.id])).rowCount;
      if (temp && !linked) {
        try {
          await tx.query('SAVEPOINT purge');
          await tx.query('DELETE FROM file WHERE id = $1', [f.id]);
          await tx.query('RELEASE SAVEPOINT purge');
          await audit(tx, actor, 'file', f.id, 'delete', `${f.name} als Zwischendatei endgültig entfernt (WebDAV)`);
          return f.storage_key;
        } catch {
          await tx.query('ROLLBACK TO SAVEPOINT purge');
        }
      }
      await trashFile(tx, actor, f);
      return null;
    });
    if (key) {
      const still = await db.query('SELECT 1 FROM file WHERE storage_key = $1 UNION ALL SELECT 1 FROM file_revision WHERE storage_key = $1 LIMIT 1', [key]);
      if (!still.rowCount) await rm(objectPath(config.storageDir, key), { force: true });
    }
  }

  async function copyFolder(actor: Actor, src: FolderRow, parent: Parent, name: string) {
    const count = Number((await db.query('WITH RECURSIVE down AS (SELECT id FROM folder WHERE id = $1 UNION ALL SELECT f.id FROM folder f JOIN down ON f.parent_id = down.id) SELECT (SELECT count(*) FROM down) + (SELECT count(*) FROM file WHERE folder_id IN (SELECT id FROM down) AND deleted_at IS NULL) AS n', [src.id])).rows[0].n);
    if (count > MAX_COPY_ITEMS) throw new DavError(507, `Höchstens ${MAX_COPY_ITEMS} Einträge je Kopie.`);
    const created: string[] = [];
    try {
      await withTx(db, async (tx) => {
        const walk = async (from: FolderRow, toParent: string | null, toName: string) => {
          const id = randomUUID();
          await tx.query('INSERT INTO folder (id, name, parent_id, area, created_by) VALUES ($1, $2, $3, $4, $5)', [id, toName, toParent, parent.area, actor.user.id]);
          const files = (await tx.query('SELECT id, name, mime_type, size_bytes, sha256, storage_key FROM file WHERE folder_id = $1 AND deleted_at IS NULL', [from.id])).rows;
          for (const f of files) {
            const key = await copyObject(f.storage_key);
            created.push(key);
            await insertFile(tx, actor, { name: f.name, mime: f.mime_type, size: Number(f.size_bytes), sha256: f.sha256, key, area: parent.area, folderId: id, summary: `${f.name} als Kopie angelegt (WebDAV)` });
          }
          for (const sub of (await tx.query<FolderRow>('SELECT id, name, parent_id, area, created_at FROM folder WHERE parent_id = $1', [from.id])).rows) await walk(sub, id, sub.name);
        };
        await walk(src, parent.folderId, name);
        await audit(tx, actor, 'folder', src.id, 'create', `Ordner „${src.name}“ kopiert nach „${name}“ (WebDAV)`);
      });
    } catch (e) {
      for (const k of created) await rm(objectPath(config.storageDir, k), { force: true });
      if ((e as { code?: string }).code === '23505') throw new DavError(412, 'Ein Ordner mit diesem Namen existiert bereits.');
      throw e;
    }
  }

  async function handleLock(req: IncomingMessage, res: ServerResponse, actor: Actor, r: Res) {
    need(actor.user, 'files.write');
    if (r.kind === 'root') throw new DavError(403, 'Die oberste Ebene kann nicht gesperrt werden.');
    const body = (await readBody(req, 64 * 1024)).toString('utf8');
    const timeoutHeader = String(req.headers.timeout ?? '');
    const secs = Math.min(MAX_LOCK_SECONDS, Number(/Second-(\d+)/i.exec(timeoutHeader)?.[1] ?? MAX_LOCK_SECONDS) || MAX_LOCK_SECONDS);
    const href = hrefOf(r);
    if (!body.trim()) {
      // Sperre verlängern (If-Header mit Token)
      const tokens = submittedTokens(req);
      const own = (await locksFor(db, r)).filter((l) => tokens.has(l.token) && l.user_id === actor.user.id);
      if (!own.length) throw new DavError(412, 'Keine passende Sperre zum Verlängern.');
      await db.query("UPDATE dav_lock SET expires_at = now() + make_interval(secs => $2) WHERE token = ANY($1::uuid[])", [own.map((l) => l.token), secs]);
      const fresh = (await db.query<LockRow>('SELECT * FROM dav_lock WHERE token = ANY($1::uuid[])', [own.map((l) => l.token)])).rows;
      return xmlResponse(res, 200, `<d:prop xmlns:d="DAV:"><d:lockdiscovery>${lockDiscovery(fresh, () => href)}</d:lockdiscovery></d:prop>`);
    }
    if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(body)) throw new DavError(400, 'DTD ist nicht erlaubt.');
    const exclusive = !/<(?:[\w.-]+:)?shared\b/.test(body);
    const ownerXml = /<((?:[\w.-]+:)?)owner\b[^>]*>([\s\S]*?)<\/\1owner>/.exec(body)?.[2]?.trim() ?? '';
    const ownerText = ownerXml.replace(/<[^>]*>/g, '').trim().slice(0, 500);
    const owner = ownerText ? `<d:href>${esc(ownerText)}</d:href>` : '';
    const depthInf = String(req.headers.depth ?? 'infinity').toLowerCase() !== '0';
    let target = r;
    let created = false;
    const existing = await locksFor(db, target, { membership: r.kind === 'missing' });
    if (existing.some((l) => l.exclusive || exclusive) && existing.length) throw new DavError(423, 'Die Ressource ist bereits gesperrt.');
    if (r.kind === 'missing') {
      // RFC 4918 7.3: Sperre auf neue Adresse legt eine leere Datei an
      if (r.parent.folderPath.length === 0) throw new DavError(403, 'Dateien bitte in einer Ablage speichern.');
      if (isHidden(r.name)) {
        await db.query(
          `INSERT INTO dav_hidden_file (id, user_id, area, folder_id, name, content) VALUES ($1, $2, $3, $4, $5, ''::bytea) ON CONFLICT (user_id, area, coalesce(folder_id, '${NIL}'::uuid), name) DO NOTHING`,
          [randomUUID(), actor.user.id, r.parent.area, r.parent.folderId, r.name],
        );
        // Punktdateien werden nicht gesperrt (nur je Benutzer sichtbar)
        const token = randomUUID();
        return xmlResponse(res, 201, `<d:prop xmlns:d="DAV:"><d:lockdiscovery>${lockDiscovery([{ token, user_id: actor.user.id, area: r.parent.area, folder_id: null, file_id: null, depth_infinity: false, exclusive, owner, expires_at: new Date(Date.now() + secs * 1000) }], () => href)}</d:lockdiscovery></d:prop>`, { 'Lock-Token': `<opaquelocktoken:${token}>` });
      }
      if (BLOCKED_EXT.test(r.name)) throw new DavError(403, `${r.name}: Dateityp ist aus Sicherheitsgründen nicht erlaubt.`);
      if (sanitizeFileName(r.name) !== r.name) throw new DavError(400, 'Ungültiger Dateiname.');
      const key = randomUUID();
      await mkdir(join(config.storageDir, 'tmp'), { recursive: true });
      const tmp = join(config.storageDir, 'tmp', key);
      await writeFile(tmp, Buffer.alloc(0), { mode: 0o600 });
      await withTx(db, async (tx) => {
        await insertFile(tx, actor, { name: r.name, mime: mimeFor(r.name, undefined), size: 0, sha256: Buffer.from('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'hex'), key, area: r.parent.area, folderId: r.parent.folderId, summary: `${r.name} angelegt (WebDAV)` });
        await placeObject(config.storageDir, tmp, key);
      });
      const fresh = await resolve(db, actor.user, segmentsOf(href));
      if (!fresh || fresh.kind !== 'file') throw new DavError(500, 'Datei konnte nicht angelegt werden.');
      target = fresh;
      created = true;
    }
    if (target.kind === 'hidden') {
      const token = randomUUID();
      return xmlResponse(res, 200, `<d:prop xmlns:d="DAV:"><d:lockdiscovery>${lockDiscovery([{ token, user_id: actor.user.id, area: target.parent.area, folder_id: null, file_id: null, depth_infinity: false, exclusive, owner, expires_at: new Date(Date.now() + secs * 1000) }], () => href)}</d:lockdiscovery></d:prop>`, { 'Lock-Token': `<opaquelocktoken:${token}>` });
    }
    const token = randomUUID();
    const area = target.kind === 'area' ? target.area : target.parent.area;
    const folderId = target.kind === 'folder' ? target.folder.id : null;
    const fileId = target.kind === 'file' ? target.file.id : null;
    await db.query('INSERT INTO dav_lock (token, user_id, area, folder_id, file_id, depth_infinity, exclusive, owner, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(secs => $9))', [
      token,
      actor.user.id,
      area,
      folderId,
      fileId,
      target.kind === 'file' ? false : depthInf,
      exclusive,
      owner,
      secs,
    ]);
    const lock = (await db.query<LockRow>('SELECT * FROM dav_lock WHERE token = $1', [token])).rows[0]!;
    return xmlResponse(res, created ? 201 : 200, `<d:prop xmlns:d="DAV:"><d:lockdiscovery>${lockDiscovery([lock], () => href)}</d:lockdiscovery></d:prop>`, { 'Lock-Token': `<opaquelocktoken:${token}>` });
  }

  return async function handleDav(req: IncomingMessage, res: ServerResponse, url: URL, ip: string | null): Promise<void> {
    const method = (req.method ?? 'GET').toUpperCase();
    try {
      // Basic-Anmeldung nur verschlüsselt (hinter dem Proxy meldet dieser das Protokoll)
      const proto = String(req.headers['x-forwarded-proto'] ?? '');
      if (config.cookieSecure && config.trustProxy && proto && proto !== 'https') throw new DavError(403, 'WebDAV erfordert HTTPS.');
      if (method === 'OPTIONS' && !req.headers.authorization) {
        // Erkennung durch Clients vor der Anmeldung
        return empty(res, 200, { DAV: '1, 2', 'MS-Author-Via': 'DAV', Allow: 'OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, PROPPATCH, MKCOL, COPY, MOVE, LOCK, UNLOCK' });
      }
      const user = await authenticate(req, ip);
      const actor: Actor = { user, ip };
      const segs = segmentsOf(url.pathname);
      const r = await resolve(db, user, segs);
      if (!r) throw new DavError(409, 'Übergeordneter Ordner existiert nicht.');

      switch (method) {
        case 'OPTIONS':
          return empty(res, 200, { DAV: '1, 2', 'MS-Author-Via': 'DAV', Allow: 'OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, PROPPATCH, MKCOL, COPY, MOVE, LOCK, UNLOCK' });

        case 'PROPFIND': {
          if (r.kind === 'missing') throw new DavError(404, 'Nicht gefunden.');
          const depth = String(req.headers.depth ?? 'infinity').toLowerCase();
          if (depth !== '0' && depth !== '1') return xmlResponse(res, 403, '<d:error xmlns:d="DAV:"><d:propfind-finite-depth/></d:error>');
          const w = parsePropfind((await readBody(req, 256 * 1024)).toString('utf8'));
          const display = r.kind === 'root' ? 'CMX One' : r.kind === 'area' ? NAME_OF_AREA.get(r.area)! : r.kind === 'folder' ? r.folder.name : r.name;
          const parts = [await propResponse(db, r, display, w)];
          if (depth === '1') {
            if (r.kind === 'root') {
              for (const [area, name] of DAV_FOLDERS) parts.push(await propResponse(db, { kind: 'area', area, parent: { area, folderId: null, folderPath: [name] } }, name, w));
            } else if (r.kind === 'area' || r.kind === 'folder') {
              const self = r.kind === 'area' ? r.parent : r.self;
              for (const e of await childrenOf(db, user, self.area, self.folderId)) parts.push(await propResponse(db, childRes(self, e), e.name, w));
            }
          }
          return xmlResponse(res, 207, `<d:multistatus xmlns:d="DAV:">${parts.join('')}</d:multistatus>`);
        }

        case 'PROPPATCH': {
          // Eigene Eigenschaften (z. B. Windows-Zeitstempel) werden bestätigt, aber nicht gespeichert
          if (r.kind === 'missing') throw new DavError(404, 'Nicht gefunden.');
          need(user, 'files.write');
          const body = (await readBody(req, 64 * 1024)).toString('utf8');
          if (/<!\s*(?:DOCTYPE|ENTITY)/i.test(body)) throw new DavError(400, 'DTD ist nicht erlaubt.');
          const names = [...body.matchAll(/<(?:(?:[\w.-]+):)?prop\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?prop>/g)].flatMap((m) => [...m[1]!.matchAll(/<([\w.-]+:)?([\w.-]+)\b[^>]*?(?:\/>|>)/g)].filter((x) => !x[0].startsWith('</')).map((x) => x[2]!));
          return xmlResponse(res, 207, `<d:multistatus xmlns:d="DAV:" xmlns:x="urn:cmx:ignored"><d:response><d:href>${esc(hrefOf(r))}</d:href><d:propstat><d:prop>${[...new Set(names)].map((n) => `<x:${esc(n)}/>`).join('')}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`);
        }

        case 'GET':
        case 'HEAD': {
          if (r.kind === 'missing') throw new DavError(404, 'Nicht gefunden.');
          if (r.kind === 'file') {
            const out = await serveObject(config.storageDir, r.file.storage_key, { name: r.file.name, mimeType: r.file.mime_type, sizeBytes: Number(r.file.size_bytes) }, String(req.headers.range ?? '') || undefined, true);
            out.headers.ETag = `"${r.file.id}-${r.file.revision}"`;
            out.headers['Last-Modified'] = httpDate(r.file.modified_at);
            if (method === 'HEAD') {
              (out.body as { destroy?: () => void } | null)?.destroy?.();
              return sendRaw(res, { status: out.status, headers: out.headers, body: null } as never);
            }
            return sendRaw(res, out);
          }
          if (r.kind === 'hidden') {
            const row = (await db.query('SELECT content FROM dav_hidden_file WHERE id = $1', [r.hidden.id])).rows[0];
            res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(row.content.length), ...SECURITY });
            return void res.end(method === 'HEAD' ? undefined : row.content);
          }
          if (r.kind === 'root') return browserView(res, 'CMX One', '/dav/', DAV_FOLDERS.map(([, n]) => ({ name: n, folder: true })), true, method === 'HEAD');
          const self = r.kind === 'area' ? r.parent : r.self;
          const kids = (await childrenOf(db, user, self.area, self.folderId)).filter((k) => k.kind !== 'hidden');
          return browserView(res, self.folderPath.join(' / '), hrefOf(r), kids.map((k) => ({ name: k.name, folder: k.kind === 'folder' })), false, method === 'HEAD');
        }

        case 'PUT':
          return await handlePut(req, res, actor, r);

        case 'MKCOL': {
          need(user, 'files.write');
          if (r.kind !== 'missing') throw new DavError(405, 'Existiert bereits.');
          if (r.parent.folderPath.length === 0) throw new DavError(403, 'Auf oberster Ebene gibt es nur die Ablagen.');
          if ((await readBody(req, 1)).length) throw new DavError(415, 'MKCOL ohne Inhalt erwartet.');
          await assertUnlocked(db, req, user, r, true);
          const name = r.name.normalize('NFC').trim();
          if (!name || name.length > 120 || isHidden(name)) throw new DavError(403, 'Ordnername ist nicht erlaubt.');
          await withTx(db, async (tx) => {
            const id = randomUUID();
            await tx.query('INSERT INTO folder (id, name, parent_id, area, created_by) VALUES ($1, $2, $3, $4, $5)', [id, name, r.parent.folderId, r.parent.area, user.id]);
            await audit(tx, actor, 'folder', id, 'create', `Ordner „${name}“ angelegt (WebDAV)`);
          }).catch((e) => {
            if ((e as { code?: string }).code === '23505') throw new DavError(405, 'Existiert bereits.');
            throw e;
          });
          return empty(res, 201);
        }

        case 'DELETE': {
          if (r.kind === 'missing') throw new DavError(404, 'Nicht gefunden.');
          if (r.kind === 'root' || r.kind === 'area') throw new DavError(403, 'Ablagen können nicht gelöscht werden.');
          if (r.kind === 'hidden') {
            await db.query('DELETE FROM dav_hidden_file WHERE id = $1 AND user_id = $2', [r.hidden.id, user.id]);
            return empty(res, 204);
          }
          need(user, 'files.delete');
          await assertUnlocked(db, req, user, r, true);
          await withTx(db, async (tx) => {
            if (r.kind === 'file') await trashFile(tx, actor, r.file);
            else await deleteFolder(tx, actor, r.folder);
          });
          return empty(res, 204);
        }

        case 'MOVE':
        case 'COPY':
          return await handleMoveCopy(req, res, actor, r, method === 'COPY');

        case 'LOCK':
          return await handleLock(req, res, actor, r);

        case 'UNLOCK': {
          const token = /<(?:opaquelocktoken:|urn:uuid:)([0-9a-f-]{36})>/i.exec(String(req.headers['lock-token'] ?? ''))?.[1]?.toLowerCase();
          if (!token) throw new DavError(400, 'Lock-Token fehlt.');
          if (r.kind === 'hidden') return empty(res, 204);
          const lock = (await locksFor(db, r)).find((l) => l.token === token);
          if (!lock) throw new DavError(409, 'Keine passende Sperre.');
          if (lock.user_id !== user.id && user.role !== 'admin') throw new DavError(403, 'Die Sperre gehört einem anderen Benutzer.');
          await db.query('DELETE FROM dav_lock WHERE token = $1', [token]);
          return empty(res, 204);
        }

        default:
          throw new DavError(405, 'Methode nicht unterstützt.', { Allow: 'OPTIONS, GET, HEAD, PUT, DELETE, PROPFIND, PROPPATCH, MKCOL, COPY, MOVE, LOCK, UNLOCK' });
      }
    } catch (e) {
      const err =
        e instanceof DavError
          ? e
          : e instanceof ApiError
            ? new DavError({ validation: 400, not_found: 404, conflict: 409, forbidden: 403, duplicate: 412, unauthenticated: 401 }[e.code as string] ?? 500, e.message)
            : (log(`[dav] ${(e as Error)?.stack ?? String(e)}`), new DavError(500, 'Interner Fehler.'));
      if (!res.headersSent) errorText(res, err, method);
      else res.destroy();
    }
  };
}
