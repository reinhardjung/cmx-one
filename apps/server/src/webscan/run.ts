/**
 * WebScan (Reiny 24.12.2026): deploy/webscan/cmx-webscan.py prüft Internetanschluss und Domains eines Kunden, seit 29.12.2026
 * immer auf dem verbundenen Scanner (remote.ts), nie auf dem Server von CMX One. webscan_doku.py macht daraus den Bericht (HTML), Chromium druckt das PDF. PDF und
 * ZIP (JSON, CSV) liegen danach in Dateien → „WebScans“. Der Datensatz (Kontakt, Adressen, Artikel, Notizen) läuft über die gemeinsame
 * Schnittstelle (`webscans` in entities.ts). Gescannt wird im Hintergrund, höchstens drei gleichzeitig und dieselbe Adresse nie
 * doppelt; weitere warten und starten von selbst, auch nach einem Neustart.
 */
import { regionTimeZone, ApiError, WEBSCAN_PARALLEL, type WebscanSetup, type WebscanState, type WebscanStatus, type WebscanTarget } from '@cmx/contracts';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import { agreementActor } from '../agreements';
import { withTx, type Db, type Queryable } from '../db/pool';
import type { Actor } from '../engine/types';
import { UUID_RE } from '../engine/values';
import { druckePdf, legeAb } from '../netscan/create';
import { objectPath } from '../routes/files';
import { consentRequired, createWebConsent, notifyWebScan, sendWebConsent, webConsent, webConsentById, WEBSCAN_FOLDER } from '../scan-consent';
import { contactNameSql } from '../entities';
import type { KeyRing } from '../auth/keys';
import { webscanLog } from './customer';
import { webscanOrder, type WebscanOrder } from './input';
import { remoteScan, requireScanner, scannerInfo } from './remote';

const CHECK_MS = 90_000;
/** 16 Adressen mit allen Ports brauchen rund eine Stunde */
const SCAN_MS = 3 * 3600_000;

type Result = { code: number | null; stdout: string; stderr: string };
/** Testersatz für die Python-Skripte; `done` wartet im Test auf das Ende des Hintergrundlaufs */
export const webscanHooks: { run?: (script: string, args: string[]) => Promise<Result>; done?: Promise<void> } = {};

/**
 * Im Abbild /app/webscan neben /app/dist, in der Entwicklung deploy/webscan. Der Build legt gemeinsamen Code nach
 * dist/assets, darum beide Tiefen (24.12.2026: auf dem Server hiess es sonst „nicht installiert“).
 */
export function scriptDir(from: string = import.meta.url): string {
  for (const p of ['../webscan/', '../../webscan/', '../../../../deploy/webscan/', '../../../deploy/webscan/']) {
    const dir = fileURLToPath(new URL(p, from));
    if (existsSync(join(dir, 'cmx-webscan.py'))) return dir;
  }
  throw new ApiError('unavailable', 'WebScan ist auf diesem Server nicht installiert.');
}

function python(script: string, args: string[], timeout: number): Promise<Result> {
  if (webscanHooks.run) return webscanHooks.run(script, args);
  return new Promise((resolve, reject) => {
    // eigene Prozessgruppe: beim Abbruch endet auch ein laufendes nmap
    const p = spawn('python3', ['-I', join(scriptDir(), script), ...args], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let stdout = '';
    let stderr = '';
    p.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
    p.stderr.setEncoding('utf8').on('data', (d: string) => (stderr = (stderr + d).slice(-20_000)));
    const timer = setTimeout(() => {
      try {
        process.kill(-p.pid!, 'SIGKILL');
      } catch {
        // schon beendet
      }
    }, timeout);
    p.on('error', (e) => (clearTimeout(timer), reject(e)));
    p.on('close', (code) => (clearTimeout(timer), resolve({ code, stdout, stderr })));
  });
}

/** „Abbruch: …“ des Skripts ist für Menschen geschrieben, alles andere nicht */
function failure(r: Result): string {
  const m = /Abbruch: ([\s\S]+)/.exec(r.stderr);
  if (m) return m[1]!.trim().replace(/\s*\n\s*/g, ' ');
  return r.code === null ? 'Zeitüberschreitung beim Scan.' : 'Der Scan ist fehlgeschlagen.';
}

const scanArgs = (x: Pick<WebscanOrder, 'targets' | 'domains'>) => [...x.targets.map((t) => `--ziel=${t}`), ...x.domains.map((d) => `--domain=${d}`)];

type Config = Pick<ServerConfig, 'storageDir' | 'termix' | 'publicOrigin' | 'smslyUrl'>;
interface Row {
  id: string;
  contact_id: string | null;
  targets: string;
  domains: string;
  state: WebscanState;
  step: string;
  error: string | null;
  scanner: string;
  consent_id: string | null;
  checked_at: string | null;
  ips: string[];
  queued_at: string | null;
  actor_id: string | null;
  created_by: string | null;
  [k: string]: unknown;
}
async function rowOf(q: Queryable, id: string, lock = false): Promise<Row> {
  const r = UUID_RE.test(id) ? (await q.query(`SELECT w.*, w.id::text, w.contact_id::text, w.consent_id::text, w.actor_id::text, w.created_by::text FROM web_scan w WHERE w.id = $1 AND w.deleted_at IS NULL${lock ? ' FOR UPDATE' : ''}`, [id])).rows[0] : null;
  if (!r) throw new ApiError('not_found', 'WebScan nicht gefunden.');
  return r as Row;
}
const isOpen = (r: Row) => r.state === 'new' || r.state === 'failed';
function mustBeOpen(r: Row): void {
  if (isOpen(r)) return;
  throw new ApiError('conflict', r.state === 'done' ? 'Dieser WebScan ist abgeschlossen. Für einen weiteren Scan bitte duplizieren.' : r.state === 'waiting' ? 'Dieser WebScan wartet schon und startet von selbst.' : 'Dieser WebScan läuft schon.');
}

/* ------------------------------------------------------------------------------- Stand */

export async function webscanStatus(q: Queryable, config: Pick<ServerConfig, 'publicOrigin'>, id: string): Promise<WebscanStatus> {
  const r = await rowOf(q, id);
  const x = (
    await q.query(
      `SELECT rf.id::text AS rf_id, rf.name AS rf_name, df.id::text AS df_id, df.name AS df_name, b.id::text AS b_id, b.number AS b_number
         FROM web_scan w LEFT JOIN file rf ON rf.id = w.report_file_id AND rf.deleted_at IS NULL LEFT JOIN file df ON df.id = w.data_file_id AND df.deleted_at IS NULL
         LEFT JOIN receipt b ON b.id = w.receipt_id AND b.deleted_at IS NULL WHERE w.id = $1`,
      [id],
    )
  ).rows[0];
  const events = (await q.query('SELECT id::text, at, text FROM web_scan_event WHERE scan_id = $1 ORDER BY at DESC LIMIT 500', [id])).rows;
  const order = isOpen(r) && r.checked_at && r.contact_id ? webscanOrder(r) : null;
  const consent = order ? await webConsent(q, config, { ...order, ips: r.ips }, true) : !isOpen(r) && r.consent_id ? await webConsentById(q, config, r.consent_id) : null;
  return {
    state: r.state,
    step: r.step,
    error: r.error ?? '',
    scanner: r.scanner,
    checked: isOpen(r) && r.checked_at ? (await q.query('SELECT ip, hostname, owner, country FROM web_scan_address WHERE scan_id = $1 ORDER BY position', [id])).rows : null,
    consentNeeded: await consentRequired(q, r.contact_id),
    consent,
    report: x.rf_id ? { id: x.rf_id, name: x.rf_name } : null,
    data: x.df_id ? { id: x.df_id, name: x.df_name } : null,
    receipt: x.b_id ? { id: x.b_id, number: x.b_number } : null,
    ports: r.ports as number,
    findings: r.findings as number,
    urgent: r.urgent as number,
    blocked: r.blocked as boolean,
    log: events.map((e) => ({ id: e.id, at: new Date(e.at).toISOString(), text: e.text })),
  };
}

export async function webscanSetup(q: Queryable, config: Pick<ServerConfig, 'termix' | 'publicOrigin'>): Promise<WebscanSetup> {
  return { scanner: await scannerInfo(q, config), publicKey: (config.termix?.credentialId && config.termix.publicKey) || '' };
}

/* ------------------------------------------------------------------------------- Adressen prüfen */

async function resolve(q: Queryable, config: Pick<ServerConfig, 'publicOrigin'>, x: WebscanOrder): Promise<WebscanTarget[]> {
  const scanner = await requireScanner(q, config);
  const r = await python('cmx-webscan.py', ['--name=Prüfung', '--nur-ziel', '--fern', ...scanArgs(x)], CHECK_MS);
  if (r.code !== 0) throw new ApiError('validation', failure(r));
  const d = JSON.parse(r.stdout) as { eigene_ip: string; ziele: { ip: string; ptr: string; halter: string; land: string }[] };
  if (scanner.ip_address && scanner.ip_address === d.eigene_ip) throw new ApiError('validation', 'Der Scanner ist der Server von CMX One selbst. Bitte einen eigenen Server als Scanner verbinden.');
  // von sich aus sieht ein Server mehr offen als das Internet: Der Bericht wäre falsch
  const self = 'Das ist die Adresse des Scanners. Er kann sich nicht selbst von aussen prüfen.';
  if (scanner.ip_address && d.ziele.some((z) => z.ip === scanner.ip_address)) throw new ApiError('validation', self, [{ field: 'targets', message: self }]);
  return d.ziele.map((z) => ({ ip: z.ip, hostname: z.ptr, owner: z.halter, country: z.land }));
}

/** Adressen auflösen und merken, wem sie gehören; für einen Kunden entsteht der Link für die Unterschrift genau dazu */
export async function checkWebscan(db: Db, config: Pick<ServerConfig, 'publicOrigin'>, actor: Actor, id: string): Promise<WebscanStatus> {
  const r = await rowOf(db, id);
  mustBeOpen(r);
  const order = webscanOrder(r);
  const checked = await resolve(db, config, order);
  const ips = checked.map((t) => t.ip);
  // inzwischen geändert oder gestartet: Die Prüfung gilt nicht mehr
  await withTx(db, async (tx) => {
    const ok = await tx.query("UPDATE web_scan SET checked_at = now(), ips = $2 WHERE id = $1 AND deleted_at IS NULL AND state IN ('new', 'failed') AND contact_id = $3 AND targets = $4 AND domains = $5", [id, ips, order.contactId, r.targets, r.domains]);
    if (!ok.rowCount) throw new ApiError('conflict', 'Die Angaben wurden inzwischen geändert. Bitte erneut prüfen.');
    await tx.query('DELETE FROM web_scan_address WHERE scan_id = $1', [id]);
    for (const [i, t] of checked.entries()) await tx.query('INSERT INTO web_scan_address (scan_id, position, ip, hostname, owner, country) VALUES ($1, $2, $3, $4, $5, $6)', [id, i + 1, t.ip, t.hostname ?? '', t.owner ?? '', t.country ?? '']);
  });
  if (await consentRequired(db, order.contactId)) await createWebConsent(db, config, actor, id, { ...order, ips });
  return webscanStatus(db, config, id);
}

export async function sendConsent(db: Db, keys: KeyRing, config: Config, actor: Actor, id: string, via: 'email' | 'sms', to: string): Promise<WebscanStatus> {
  const { consent } = await webscanStatus(db, config, id);
  if (!consent?.url) throw new ApiError('conflict', 'Es gibt keinen offenen Link. Bitte die Adressen erneut prüfen.');
  await sendWebConsent(db, keys, config, actor, id, consent.id, via, to);
  return webscanStatus(db, config, id);
}

/** erneut auflösen: unterschrieben und gescannt wird nur, was geprüft wurde (dynamische Adressen wechseln) */
async function sameAddresses(db: Db, config: Pick<ServerConfig, 'publicOrigin'>, r: Row, order: WebscanOrder): Promise<void> {
  const ips = (await resolve(db, config, order)).map((t) => t.ip);
  if (ips.length === r.ips.length && ips.every((ip) => r.ips.includes(ip))) return;
  await db.query('UPDATE web_scan SET checked_at = NULL, ips = $2 WHERE id = $1', [r.id, []]);
  throw new ApiError('validation', 'Die Adresse hat sich seit der Prüfung geändert. Bitte erneut prüfen.');
}

/* ------------------------------------------------------------------------------- Start und Warteschlange */

export async function startWebscan(db: Db, keys: KeyRing, config: Config, actor: Actor, id: string): Promise<WebscanStatus> {
  const r = await rowOf(db, id);
  mustBeOpen(r);
  const order = webscanOrder(r);
  if (!r.checked_at) throw new ApiError('validation', 'Bitte zuerst die Adressen prüfen.');
  await sameAddresses(db, config, r, order);
  await withTx(db, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`scan_consent:${order.contactId}`]);
    const now = await rowOf(tx, id, true);
    mustBeOpen(now);
    if (!now.checked_at || now.contact_id !== r.contact_id || now.targets !== r.targets || now.domains !== r.domains) throw new ApiError('conflict', 'Die Angaben wurden inzwischen geändert. Bitte erneut prüfen.');
    const consent = (await consentRequired(tx, order.contactId)) ? await webConsent(tx, config, { ...order, ips: now.ips }) : undefined;
    if (consent === null) throw new ApiError('validation', 'Das Einverständnis des Kunden für diese Adressen und Domains fehlt. Bitte zuerst unterschreiben lassen.');
    await tx.query("UPDATE web_scan SET state = 'waiting', queued_at = now(), step = '', error = NULL, finished_at = NULL, actor_id = $2, consent_id = $3 WHERE id = $1", [id, actor.user.id, consent?.id ?? null]);
    await audit(tx, actor, 'webscan', id, 'update', `WebScan gestartet: ${[...now.ips, ...order.domains].join(', ')}`);
  });
  await nextWebscans(db, keys, config);
  const now = await webscanStatus(db, config, id);
  if (now.state !== 'waiting') return now;
  await webscanLog(db, id, 'Wartet auf einen anderen Scan und startet von selbst');
  return webscanStatus(db, config, id);
}

const parts = (r: Row) => new Set([...r.ips, ...r.domains.split(', ').filter(Boolean)]);
/** Wartende Scans starten, solange Plätze frei sind; wer dieselbe Adresse wie ein laufender hat, wartet weiter */
export async function nextWebscans(db: Db, keys: KeyRing, config: Config): Promise<void> {
  const ids = await withTx(db, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['webscan_queue']);
    // im Papierkorb oder Archiv: wartet nicht mehr
    await tx.query("UPDATE web_scan SET state = 'new', queued_at = NULL, consent_id = NULL WHERE state = 'waiting' AND (deleted_at IS NOT NULL OR archived)");
    const rows = (await tx.query("SELECT w.*, w.id::text FROM web_scan w WHERE w.state IN ('waiting', 'running') ORDER BY w.queued_at, w.id FOR UPDATE")).rows as Row[];
    const busy = new Set(rows.filter((r) => r.state === 'running').flatMap((r) => [...parts(r)]));
    let free = WEBSCAN_PARALLEL - rows.filter((r) => r.state === 'running').length;
    const next: string[] = [];
    for (const r of rows) {
      if (r.state !== 'waiting' || free <= 0 || [...parts(r)].some((p) => busy.has(p))) continue;
      for (const p of parts(r)) busy.add(p);
      free--;
      next.push(r.id);
    }
    await tx.query("UPDATE web_scan SET state = 'running', started_at = now(), step = 'Scan startet …' WHERE id = ANY($1::uuid[])", [next]);
    return next;
  });
  for (const id of ids) {
    const job = launch(db, keys, config, id);
    webscanHooks.done = Promise.all([webscanHooks.done, job]).then(() => undefined);
  }
}

/** ein Scan bis zum Bericht; danach ist der nächste an der Reihe */
async function launch(db: Db, keys: KeyRing, config: Config, id: string): Promise<void> {
  try {
    const r = await rowOf(db, id);
    const actor = await agreementActor(db, { responsibleUserId: r.actor_id, createdBy: r.created_by });
    if (!actor) throw new ApiError('unavailable', 'Es gibt keine aktive Person mit Administration.');
    await scan(db, keys, config, actor, id);
  } catch (e) {
    if (!(e instanceof ApiError)) console.error(`[webscan] ${(e as Error).message}`);
    await failed(db, id, e instanceof ApiError ? e.message : 'Der Scan ist fehlgeschlagen.').catch((err) => console.error(`[webscan] ${(err as Error).message}`));
  }
  await nextWebscans(db, keys, config).catch((e) => console.error(`[webscan] ${(e as Error).message}`));
}
async function failed(q: Queryable, id: string, message: string): Promise<void> {
  if ((await q.query("UPDATE web_scan SET state = 'failed', step = '', error = $2, finished_at = now() WHERE id = $1 AND state = 'running'", [id, message])).rowCount) await webscanLog(q, id, message);
}

/** Scans des vorigen Prozesses laufen nicht weiter, wartende starten */
export async function resumeWebscans(db: Db, keys: KeyRing, config: Config): Promise<void> {
  for (const r of (await db.query("SELECT id::text FROM web_scan WHERE state = 'running'")).rows) await failed(db, r.id, 'Durch einen Neustart von CMX One unterbrochen. Bitte erneut starten.');
  await nextWebscans(db, keys, config);
}

async function scan(db: Db, keys: KeyRing, config: Config, actor: Actor, id: string): Promise<void> {
  const r0 = await rowOf(db, id);
  const order = webscanOrder(r0);
  const scanner = await requireScanner(db, config);
  // hat er länger gewartet, kann sich inzwischen etwas geändert haben
  if (r0.queued_at && Date.now() - new Date(r0.queued_at).getTime() > 5 * 60_000) await sameAddresses(db, config, r0, order);
  const consent = r0.consent_id ? await webConsentById(db, config, r0.consent_id) : null;
  if (r0.consent_id && !(await db.query('SELECT 1 FROM scan_consent WHERE id = $1 AND revoked_at IS NULL', [r0.consent_id])).rowCount) throw new ApiError('validation', 'Das Einverständnis des Kunden wurde widerrufen.');
  const customer = (await db.query(`SELECT ${contactNameSql('c')} AS name FROM contact c WHERE c.id = $1`, [order.contactId])).rows[0]?.name as string | undefined;
  const name = (customer || order.targets[0] || order.domains[0]!).slice(0, 120);
  await db.query('UPDATE web_scan SET name = $2, server_id = $3, scanner = $4 WHERE id = $1', [id, name, scanner.id, scanner.name]);
  await webscanLog(db, id, `Scan gestartet über „${scanner.name}“`);
  const told = consent ? await notifyWebScan(db, keys, config, actor, order.contactId, consent, [...r0.ips, ...order.domains]) : '';
  if (told) await webscanLog(db, id, told);
  const x = { targets: r0.ips, domains: order.domains };
  const running = async () => (await db.query("SELECT id::text FROM web_scan WHERE state = 'running'")).rows.map((w) => w.id as string);
  const dir = await mkdtemp(join(tmpdir(), 'cmx-webscan-'));
  const step = (s: string) => db.query('UPDATE web_scan SET step = $2 WHERE id = $1', [id, s.slice(0, 200)]);
  const onLine = (l: string) => {
    if (l.endsWith('…')) void step(l).catch(() => undefined);
  };
  try {
    const script = await readFile(join(scriptDir(), 'cmx-webscan.py'), 'utf8');
    const out = await remoteScan(db, config, scanner, { run: id, name, targets: x.targets, domains: x.domains, script, running }, SCAN_MS, onLine);
    const r: Result = { code: out.code, stdout: '', stderr: out.output };
    if (out.zip) await writeFile(join(dir, 'cmx-webscan.zip'), out.zip, { mode: 0o600 });
    const zip = (await readdir(dir)).find((f) => f.endsWith('.zip'));
    if (r.code !== 0 || !zip) throw new ApiError('unavailable', failure(r));
    await step('Bericht wird erstellt …');
    // Vergleich mit dem letzten Scan derselben Ziele desselben Kunden; ohne Ziele zählen die Domains
    const list = (c: string) => `string_to_array(${c}, ', ')`;
    const same = (c: string) => `${list(`w.${c}`)} @> ${list(`me.${c}`)} AND ${list(`w.${c}`)} <@ ${list(`me.${c}`)}`;
    const prev = (
      await db.query(
        `SELECT f.storage_key FROM web_scan w JOIN web_scan me ON me.id = $1 JOIN file f ON f.id = w.data_file_id AND f.deleted_at IS NULL
         WHERE (w.contact_id = me.contact_id OR ((w.contact_id IS NULL OR me.contact_id IS NULL) AND lower(w.name) = lower(me.name)))
           AND ${same('targets')} AND (me.targets <> '' OR ${same('domains')})
           AND w.id <> me.id AND w.state = 'done' AND w.deleted_at IS NULL ORDER BY w.started_at DESC LIMIT 1`,
        [id],
      )
    ).rows[0]?.storage_key as string | undefined;
    const before = prev && objectPath(config.storageDir, prev);
    const html = join(dir, 'bericht.html');
    const fonts = [join(scriptDir(), 'schriften'), join(scriptDir(), '../../apps/server/src/netscan/fonts')].find((p) => existsSync(p));
    const d = await python('webscan_doku.py', [join(dir, zip), '--nur-html', `--html=${html}`, ...(fonts ? [`--schriften=${fonts}`] : []), ...(before && existsSync(before) ? [`--vorher=${before}`] : [])], 60_000);
    if (d.code !== 0) throw new Error(`Bericht: ${d.stderr.slice(-500)}`);
    const n = JSON.parse(d.stdout) as { ports: number; hinweise: number; dringend: number; gesperrt: boolean };
    const pdf = await druckePdf(await readFile(html, 'utf8'));
    const title = `WebScan ${name.replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim() || 'Netz'} ${new Date().toLocaleDateString('sv-SE', { timeZone: regionTimeZone() })}`;
    const counts = `${n.ports} offene Ports, ${n.hinweise} Hinweise`;
    const report = await legeAb(db, config, actor, null, { folder: WEBSCAN_FOLDER, name: `${title}.pdf`, mime: 'application/pdf', content: pdf, summary: `${title}.pdf erstellt (${counts})` });
    const data = await legeAb(db, config, actor, null, { folder: WEBSCAN_FOLDER, name: `${title}.zip`, mime: 'application/zip', content: await readFile(join(dir, zip)), summary: `${title}.zip erstellt (Rohdaten)` });
    await db.query("UPDATE web_scan SET state = 'done', step = '', finished_at = now(), report_file_id = $2, data_file_id = $3, ports = $4, findings = $5, urgent = $6, blocked = $7 WHERE id = $1", [id, report, data, n.ports, n.hinweise, n.dringend, n.gesperrt]);
    await webscanLog(db, id, `Bericht erstellt: ${counts}${n.gesperrt ? ', unvollständig, die Firewall hat den Scanner vermutlich gesperrt' : ''}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
