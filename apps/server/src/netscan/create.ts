/**
 * Netzwerkdokumentation am Kontakt (Reiny 20.12.2026): ZIP von cmx-netscan.sh (oder die inventur.json) hochladen,
 * CMX druckt das PDF mit Chromium und legt es in Business → Dateien, Ordner „Netzwerkdokumentationen“, dem Kontakt
 * zugeordnet ab. Dazu merkt sich CMX, welches Netz wann von wem gescannt wurde (Regel 124); die Ergebnisdatei bleibt erhalten.
 */
import { ApiError, readZip, type NetscanCheck, type NetscanDocResult, type NetscanNetwork, type NetscanOverview, type NetscanOwner } from '@cmx/contracts';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import { enqueueText, notifyText } from '../documents/worker';
import type { Actor } from '../engine/types';
import { objectPath } from '../routes/files';
import { chromiumPath } from '../wordpress/visual';
import skriptVorlage from '../../../../deploy/netscan/cmx-netscan.sh?raw';
import pruefung from '../../../../deploy/webscan/cmx-webscan.py?raw';
import { baueDoku, pruefeInventur, type Inventur } from './doku';
import { vergleicheVersionen, versionenHooks } from './versionen';

export const NETSCAN_FOLDER = 'Netzwerkdokumentationen';
export const NETSCAN_MAX_BYTES = 50 * 1024 * 1024;

/** Testersatz: HTML → PDF */
export const netscanHooks: { pdf?: (html: string) => Promise<Buffer> } = {};

/** Skript zum Herunterladen: mit dem Prüfprogramm des WebScans, damit beide dieselben harmlosen Regeln anwenden (Regel 124) */
export const netscanSkript = () => skriptVorlage.replace('PRUEFUNG="@PRUEFUNG@"', () => `PRUEFUNG="${Buffer.from(pruefung).toString('base64')}"`);

/** inventur.json aus ZIP (erste Datei, die auf inventur.json endet) oder direkt als JSON */
export async function ladeInventur(raw: Buffer): Promise<Inventur> {
  let text: string;
  if (raw.length >= 4 && raw.readUInt32LE(0) === 0x04034b50) {
    let entries;
    try {
      entries = await readZip(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength));
    } catch {
      throw new ApiError('validation', 'Die ZIP-Datei lässt sich nicht lesen.');
    }
    const hit = entries.find((x) => x.name.endsWith('inventur.json'));
    if (!hit) throw new ApiError('validation', 'Keine inventur.json in der ZIP-Datei gefunden.');
    text = new TextDecoder().decode(hit.data);
  } else text = raw.toString('utf8');
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new ApiError('validation', 'Die Datei ist weder eine ZIP-Datei von cmx-netscan noch eine inventur.json.');
  }
  try {
    return pruefeInventur(data);
  } catch (e) {
    throw new ApiError('validation', (e as Error).message);
  }
}

/** HTML mit Chromium (headless) als PDF drucken; Seitengrösse kommt aus @page (A4 quer) */
export async function druckePdf(html: string): Promise<Buffer> {
  if (netscanHooks.pdf) return netscanHooks.pdf(html);
  const bin = chromiumPath();
  if (!bin) throw new ApiError('unavailable', 'Chromium fehlt auf dem Server – das PDF kann nicht erstellt werden.');
  const dir = await mkdtemp(join(tmpdir(), 'cmx-netscan-'));
  const src = join(dir, 'doku.html');
  const out = join(dir, 'doku.pdf');
  try {
    await writeFile(src, html, { mode: 0o600 });
    await new Promise<void>((resolve, reject) =>
      execFile(
        bin,
        ['--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', '--disable-extensions', '--disable-background-networking', `--user-data-dir=${dir}/profile`, '--no-pdf-header-footer', '--virtual-time-budget=5000', `--print-to-pdf=${out}`, `file://${src}`],
        { timeout: 90_000, maxBuffer: 4 * 1024 * 1024 },
        (err) => (err && !existsSync(out) ? reject(err) : resolve()),
      ),
    );
    if (!existsSync(out)) throw new Error('kein PDF');
    return await readFile(out);
  } catch {
    throw new ApiError('unavailable', 'Das PDF konnte nicht erstellt werden (Chromium).');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const dateiname = (name: string, erstellt: string) => {
  const sauber = name.replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim() || 'Netz';
  return `Netzwerkdokumentation ${sauber} ${erstellt.slice(0, 10)}.pdf`;
};

/** Datei in Dateien → <Ordner> (wird bei Bedarf angelegt) ablegen, wahlweise einem Kontakt zugeordnet; auch für WebScan */
export async function legeAb(db: Db, config: Pick<ServerConfig, 'storageDir'>, actor: Actor, contactId: string | null, x: { folder: string; name: string; mime: string; content: Buffer; summary: string }): Promise<string> {
  const sha = createHash('sha256').update(x.content).digest();
  const key = randomUUID();
  await mkdir(join(config.storageDir, 'objects', key.slice(0, 2)), { recursive: true });
  await writeFile(objectPath(config.storageDir, key), x.content, { mode: 0o600 });
  let fileId: string;
  try {
    fileId = await withTx(db, async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`folder:${x.folder}`]);
      let folder = (await tx.query("SELECT id FROM folder WHERE area = 'files' AND parent_id IS NULL AND name = $1 LIMIT 1", [x.folder])).rows[0]?.id as string | undefined;
      if (!folder) {
        folder = randomUUID();
        await tx.query("INSERT INTO folder (id, name, parent_id, area) VALUES ($1, $2, NULL, 'files')", [folder, x.folder]);
      }
      const id = randomUUID();
      await tx.query(
        `INSERT INTO file (id, name, mime_type, size_bytes, sha256, storage_key, area, folder_id, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5, $6, 'files', $7, $8, $8)`,
        [id, x.name, x.mime, x.content.length, sha, key, folder, actor.user.id],
      );
      if (contactId) await tx.query("INSERT INTO file_link (file_id, entity_type, entity_id) VALUES ($1, 'contact', $2) ON CONFLICT DO NOTHING", [id, contactId]);
      await audit(tx, actor, 'file', id, 'create', x.summary);
      if (x.mime === 'application/pdf') await enqueueText(tx, id, 1);
      return id;
    });
  } catch (e) {
    await rm(objectPath(config.storageDir, key), { force: true });
    throw e;
  }
  notifyText();
  return fileId;
}

type Bekannt = { id: string; name: string; contact_id: string | null; router: string; router_mac: string };

const zeitVon = (inv: Inventur): string => {
  const t = inv.erstellt.slice(0, 16).replace(' ', 'T');
  if (Number.isNaN(Date.parse(`${t}:00Z`))) throw new ApiError('validation', 'Zeitpunkt des Scans fehlt oder ist ungültig.');
  return t;
};
const macVon = (inv: Inventur) => {
  const m = inv.geraete.find((g) => g.ist_router)?.mac;
  return typeof m === 'string' ? m.toLowerCase() : '';
};
const kurz = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, max) : '');

/** Netze mit derselben Adresse, je mit Router aus dem letzten Scan */
const mitAdresse = async (q: Queryable, cidr: string): Promise<Bekannt[]> =>
  (
    await q.query(
      `SELECT n.id::text, coalesce(c.display_name, n.name) AS name, c.id::text AS contact_id, l.router, l.router_mac FROM net_network n
         LEFT JOIN contact c ON c.id = n.contact_id AND c.deleted_at IS NULL
         JOIN LATERAL (SELECT router, router_mac FROM net_scan WHERE network_id = n.id ORDER BY scanned_at DESC, created_at DESC LIMIT 1) l ON true
        WHERE n.cidr = $1 ORDER BY n.created_at DESC`,
      [cidr],
    )
  ).rows as Bekannt[];

/**
 * Dasselbe Netz wie früher? Viele Kunden haben 192.168.1.0/24, darum zählt die MAC-Adresse des Routers. Fehlt sie in einem der
 * Scans, reichen Netz- und Routeradresse nur, wenn genau ein Netz passt. Vorgeschlagen wird es, bestätigen muss die Person.
 */
export async function pruefeNetscan(db: Db, raw: Buffer): Promise<NetscanCheck> {
  const inv = await ladeInventur(raw);
  const cidr = kurz(inv.netz.cidr, 100);
  const router = kurz(inv.netz.router, 100);
  const mac = macVon(inv);
  const netze = await mitAdresse(db, cidr);
  const gleich = netze.filter((n) => n.router === router && (!mac || !n.router_mac));
  const hit = (mac && netze.find((n) => n.router_mac === mac)) || (gleich.length === 1 ? gleich[0] : undefined);
  return { name: kurz(inv.name, 120), cidr, router, scannedAt: zeitVon(inv), devices: inv.geraete.length, known: hit ? { networkId: hit.id, contactId: hit.contact_id, name: hit.name } : null };
}

/**
 * Dokumentation erzeugen, ablegen und den Scan beim Netz eintragen. `owner` als Text = Kontakt (Upload am Kontakt, Regel 79),
 * sonst die Angabe von der Seite „NetScan“; deren Name steht auch im Bericht.
 */
export async function createNetscanDoc(db: Db, config: Pick<ServerConfig, 'storageDir' | 'env'>, actor: Actor, owner: string | NetscanOwner, raw: Buffer): Promise<NetscanDocResult> {
  const o: NetscanOwner = typeof owner === 'string' ? { networkId: null, contactId: owner, name: '' } : owner;
  const contact = o.contactId ? (await db.query('SELECT display_name FROM contact WHERE id = $1 AND deleted_at IS NULL', [o.contactId])).rows[0] : null;
  if (o.contactId && !contact) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
  const inv = await ladeInventur(raw);
  const zeit = zeitVon(inv);
  const name = (contact?.display_name as string | undefined) || o.name;
  if (typeof owner !== 'string' && name) inv.name = name;
  // Tests fragen die Lücken-Datenbank nicht wirklich an (CMX_NVD=0 schaltet den Vergleich ab)
  const vergleich = (config.env === 'test' && !versionenHooks.lade) || process.env.CMX_NVD === '0' ? null : await vergleicheVersionen(inv.geraete, inv.luecken?.firmware);
  const doku = baueDoku(inv, name || 'Netz', vergleich);
  const content = await druckePdf(doku.html);
  const datei = dateiname(doku.name, inv.erstellt);
  const fileId = await legeAb(db, config, actor, o.contactId, { folder: NETSCAN_FOLDER, name: datei, mime: 'application/pdf', content, summary: `${datei} aus cmx-netscan erstellt (${doku.geraete} Geräte, ${doku.hinweise} Hinweise)` });
  const zip = raw.length >= 4 && raw.readUInt32LE(0) === 0x04034b50;
  const daten = datei.replace(/\.pdf$/, zip ? '.zip' : '.json');
  const dataId = await legeAb(db, config, actor, null, { folder: NETSCAN_FOLDER, name: daten, mime: zip ? 'application/zip' : 'application/json', content: raw, summary: `${daten} abgelegt (Ergebnisdatei von cmx-netscan)` });
  const cidr = kurz(inv.netz.cidr, 100);
  await withTx(db, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`netscan:${cidr}`]);
    const netze = await mitAdresse(tx, cidr);
    const netz =
      netze.find((n) => n.id === o.networkId && (n.contact_id === o.contactId && (o.contactId || n.name.toLowerCase() === doku.name.toLowerCase()))) ??
      netze.find((n) => (o.contactId ? n.contact_id === o.contactId : !n.contact_id && n.name.toLowerCase() === doku.name.toLowerCase()));
    const id = netz?.id ?? randomUUID();
    if (!netz) await tx.query('INSERT INTO net_network (id, name, contact_id, cidr) VALUES ($1, $2, $3, $4)', [id, name || doku.name, o.contactId, cidr]);
    await tx.query('INSERT INTO net_scan (id, network_id, scanned_at, router, router_mac, devices, findings, report_file_id, data_file_id, actor_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)', [
      randomUUID(), id, zeit, kurz(inv.netz.router, 100), macVon(inv), doku.geraete, doku.hinweise, fileId, dataId, actor.user.id,
    ]);
  });
  return { fileId, name: datei, devices: doku.geraete, findings: doku.hinweise };
}

/** Netze mit allen Scans; dazu die Berichte von früher, die zu keinem Netz gehören */
export async function netscanOverview(q: Queryable): Promise<NetscanOverview> {
  const rows = (
    await q.query(
      `SELECT n.id::text AS network_id, coalesce(c.display_name, n.name) AS network_name, c.id::text AS contact_id, n.cidr,
              s.id::text, to_char(s.scanned_at, 'YYYY-MM-DD"T"HH24:MI') AS scanned_at, s.router, s.devices, s.findings, s.created_at, coalesce(u.display_name, '') AS actor_name,
              rf.id::text AS report_id, rf.name AS report_name, df.id::text AS data_id, df.name AS data_name
         FROM net_network n JOIN net_scan s ON s.network_id = n.id LEFT JOIN contact c ON c.id = n.contact_id AND c.deleted_at IS NULL LEFT JOIN app_user u ON u.id = s.actor_id
         LEFT JOIN file rf ON rf.id = s.report_file_id AND rf.deleted_at IS NULL LEFT JOIN file df ON df.id = s.data_file_id AND df.deleted_at IS NULL
        ORDER BY s.scanned_at DESC, s.created_at DESC`,
    )
  ).rows;
  const networks = new Map<string, NetscanNetwork>();
  for (const r of rows) {
    if (!networks.has(r.network_id)) networks.set(r.network_id, { id: r.network_id, name: r.network_name, contactId: r.contact_id, cidr: r.cidr, scans: [] });
    networks.get(r.network_id)!.scans.push({
      id: r.id,
      scannedAt: r.scanned_at,
      router: r.router,
      devices: r.devices,
      findings: r.findings,
      uploadedAt: new Date(r.created_at).toISOString(),
      uploadedBy: r.actor_name,
      reportFile: r.report_id ? { id: r.report_id, name: r.report_name } : null,
      dataFile: r.data_id ? { id: r.data_id, name: r.data_name } : null,
    });
  }
  const older = (
    await q.query(
      `SELECT f.id, f.name, f.created_at FROM file f JOIN folder d ON d.id = f.folder_id
       WHERE d.area = 'files' AND d.parent_id IS NULL AND d.name = $1 AND f.mime_type = 'application/pdf' AND f.deleted_at IS NULL AND NOT f.archived
         AND NOT EXISTS (SELECT 1 FROM net_scan s WHERE s.report_file_id = f.id)
       ORDER BY f.created_at DESC LIMIT 100`,
      [NETSCAN_FOLDER],
    )
  ).rows.map((r) => ({ id: r.id, name: r.name, createdAt: new Date(r.created_at).toISOString() }));
  return { networks: [...networks.values()], older };
}
