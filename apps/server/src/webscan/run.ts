/**
 * WebScan (Reiny 24.12.2026): deploy/webscan/cmx-webscan.py prüft Internetanschluss und Domains, auf diesem Server oder auf
 * einem gewählten Scanner (remote.ts). webscan_doku.py macht daraus den Bericht (HTML), Chromium druckt das PDF. PDF und
 * ZIP (JSON, CSV) liegen danach in Dateien → „WebScans“. Der Scan läuft im Hintergrund, höchstens einer gleichzeitig.
 */
import { regionTimeZone, ApiError, isIpv4, WEBSCAN_MAX_ENTRIES, type WebscanCandidate, type WebscanCheck, type WebscanInput, type WebscanOverview, type WebscanRun } from '@cmx/contracts';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import type { Actor } from '../engine/types';
import { ownServerId } from '../hostsec/actions';
import { druckePdf, legeAb } from '../netscan/create';
import { objectPath } from '../routes/files';
import { consentDto, consentRequired, CONSENT_COLS, CONSENT_FILE, notifyWebScan, webConsent, webConsents, WEBSCAN_FOLDER } from '../scan-consent';
import { contactNameSql } from '../entities';
import type { KeyRing } from '../auth/keys';
import { webscanLog } from './customer';
import { remoteScan, scannerOf, pendingScanners, scanners, type Scanner } from './remote';

const CHECK_MS = 90_000;
/** 16 Adressen mit allen Ports brauchen rund eine Stunde */
const SCAN_MS = 3 * 3600_000;
const HERE = 'CMX One (dieser Server)';

type Result = { code: number | null; stdout: string; stderr: string };
/** Testersatz für die Python-Skripte; `done` wartet im Test auf das Ende des Hintergrundlaufs */
export const webscanHooks: { run?: (script: string, args: string[], onLine: (l: string) => void) => Promise<Result>; done?: Promise<void> } = {};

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

function python(script: string, args: string[], timeout: number, onLine: (l: string) => void = () => undefined): Promise<Result> {
  if (webscanHooks.run) return webscanHooks.run(script, args, onLine);
  return new Promise((resolve, reject) => {
    // eigene Prozessgruppe: beim Abbruch endet auch ein laufendes nmap
    const p = spawn('python3', ['-I', join(scriptDir(), script), ...args], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let stdout = '';
    let stderr = '';
    let rest = '';
    p.stdout.setEncoding('utf8').on('data', (d: string) => (stdout += d));
    p.stderr.setEncoding('utf8').on('data', (d: string) => {
      stderr = (stderr + d).slice(-20_000);
      const lines = (rest + d).split('\n');
      rest = lines.pop()!;
      lines.map((l) => l.trim()).filter(Boolean).forEach(onLine);
    });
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

const scanArgs = (x: Pick<WebscanInput, 'targets' | 'domains'>) => [...x.targets.map((t) => `--ziel=${t}`), ...x.domains.map((d) => `--domain=${d}`)];

/** Eintrag des Servers, auf dem CMX One läuft: der selbst angelegte, sonst der mit der Adresse von CMX One als Hostname */
async function selfId(q: Queryable, config: Pick<ServerConfig, 'publicOrigin'>): Promise<string | null> {
  const id = await ownServerId(q);
  if (id) return id;
  const host = new URL(config.publicOrigin).hostname.toLowerCase();
  return ((await q.query('SELECT id::text FROM server WHERE lower(btrim(hostname)) = $1 AND deleted_at IS NULL AND NOT external ORDER BY created_at LIMIT 1', [host])).rows[0]?.id as string | undefined) ?? null;
}

export async function checkTargets(q: Queryable, config: Pick<ServerConfig, 'publicOrigin'>, x: WebscanInput): Promise<WebscanCheck> {
  if (x.targetServerId && !(await q.query('SELECT 1 FROM server WHERE id = $1 AND deleted_at IS NULL', [x.targetServerId])).rowCount) throw new ApiError('validation', 'Dieser Server ist nicht mehr eingetragen. Bitte neu auswählen.');
  if (x.contactId && !(await q.query('SELECT 1 FROM contact WHERE id = $1 AND deleted_at IS NULL', [x.contactId])).rowCount) throw new ApiError('validation', 'Diesen Kontakt gibt es nicht mehr. Bitte neu auswählen.', [{ field: 'contactId', message: 'Diesen Kontakt gibt es nicht mehr. Bitte neu auswählen.' }]);
  // von sich aus sieht ein Server mehr offen als das Internet: Der Bericht wäre falsch
  const self = 'Ein Server kann sich nicht selbst von aussen prüfen. Bitte einen anderen Scanner wählen.';
  const selfScan = () => new ApiError('validation', self, [{ field: 'serverId', message: self }]);
  if (x.targets.length && x.targetServerId && x.targetServerId === (x.serverId ?? (await selfId(q, config)))) throw selfScan();
  const scanner = x.serverId ? await scannerOf(q, x.serverId) : null;
  const r = await python('cmx-webscan.py', ['--name=Prüfung', '--nur-ziel', ...(scanner ? ['--fern'] : []), ...scanArgs(x)], CHECK_MS);
  if (r.code !== 0) throw new ApiError('validation', failure(r));
  const d = JSON.parse(r.stdout) as { eigene_ip: string; ziele: { ip: string; ptr: string; halter: string; land: string }[] };
  const scannerIp = scanner ? scanner.ip_address : d.eigene_ip;
  if (scannerIp && d.ziele.some((z) => z.ip === scannerIp)) throw selfScan();
  const consentNeeded = !!x.contactId && (await consentRequired(q, x.contactId));
  const consent = consentNeeded ? await webConsent(q, config, { ...x, ips: d.ziele.map((z) => z.ip) }, true) : null;
  return { consentNeeded, consent, scannerIp, targets: d.ziele.map((z) => ({ ip: z.ip, hostname: z.ptr, owner: z.halter, country: z.land })) };
}

const SELECT = `SELECT w.*, coalesce(u.display_name, '') AS actor_name, rf.name AS report_name, df.name AS data_name, ${CONSENT_COLS},
    coalesce((SELECT ${contactNameSql('c')} FROM contact c WHERE c.id = w.contact_id AND c.deleted_at IS NULL), '') AS customer, b.id::text AS b_id, b.number AS b_number
  FROM web_scan w LEFT JOIN scan_consent k ON k.id = w.consent_id ${CONSENT_FILE} LEFT JOIN receipt b ON b.id = w.receipt_id AND b.deleted_at IS NULL LEFT JOIN app_user u ON u.id = w.actor_id
  LEFT JOIN file rf ON rf.id = w.report_file_id AND rf.deleted_at IS NULL LEFT JOIN file df ON df.id = w.data_file_id AND df.deleted_at IS NULL`;

const dto = (r: Record<string, unknown>): WebscanRun => ({
  id: r.id as string,
  name: r.name as string,
  targetServerId: r.target_server_id as string | null,
  serverId: r.server_id as string | null,
  scanner: r.scanner as string,
  targets: r.targets as string[],
  domains: r.domains as string[],
  state: r.state as WebscanRun['state'],
  step: r.step as string,
  error: r.error as string | null,
  startedAt: new Date(r.started_at as string).toISOString(),
  finishedAt: r.finished_at ? new Date(r.finished_at as string).toISOString() : null,
  actorName: r.actor_name as string,
  reportFile: r.report_name ? { id: r.report_file_id as string, name: r.report_name as string } : null,
  dataFile: r.data_name ? { id: r.data_file_id as string, name: r.data_name as string } : null,
  ports: r.ports as number,
  findings: r.findings as number,
  urgent: r.urgent as number,
  blocked: r.blocked as boolean,
  contactId: r.customer ? (r.contact_id as string) : null,
  customer: r.customer as string,
  consent: r.k_id ? consentDto(r) : null,
  articleId: r.article_id as string | null,
  variantId: r.variant_id as string | null,
  receipt: r.b_id ? { id: r.b_id as string, number: r.b_number as string } : null,
  log: [],
});
/** Scans samt Verlauf */
async function runsOf(q: Queryable, where: string, args: unknown[]): Promise<WebscanRun[]> {
  const runs = (await q.query(`${SELECT} WHERE ${where} ORDER BY w.started_at DESC LIMIT 500`, args)).rows.map(dto);
  const by = new Map(runs.map((r) => [r.id, r]));
  for (const e of (await q.query('SELECT id::text, scan_id::text, at, text FROM web_scan_event WHERE scan_id = ANY($1::uuid[]) ORDER BY at DESC', [[...by.keys()]])).rows) by.get(e.scan_id)!.log.push({ id: e.id, at: new Date(e.at).toISOString(), text: e.text });
  return runs;
}
export const webscanRun = async (q: Queryable, id: string): Promise<WebscanRun> => (await runsOf(q, 'w.id = $1', [id]))[0]!;

const FQDN = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
/** private und VPN-Adressen (100.64/10) sind von aussen nicht erreichbar */
const PRIVATE = /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./;

/** alle eingetragenen Server mit dem, was CMX über sie weiss */
async function candidates(q: Queryable, self: string | null): Promise<WebscanCandidate[]> {
  const rows = (
    await q.query(
      `SELECT s.id::text, s.name, s.external, s.contact_id::text AS contact_id, lower(btrim(s.hostname)) AS hostname, coalesce(host(s.ip_address), '') AS ip,
              ARRAY(SELECT lower(btrim(i.domain)) FROM instance i WHERE i.server_id = s.id AND i.deleted_at IS NULL AND NOT i.archived AND i.domain <> '' ORDER BY lower(i.domain)) AS domains
         FROM server s WHERE s.deleted_at IS NULL AND NOT s.archived ORDER BY s.external, lower(s.name)`,
    )
  ).rows as { id: string; name: string; external: boolean; contact_id: string | null; hostname: string; ip: string; domains: string[] }[];
  return rows.map((r) => {
    const host = FQDN.test(r.hostname) ? r.hostname : '';
    const ip = r.ip && !(isIpv4(r.ip) && PRIVATE.test(r.ip)) ? r.ip : isIpv4(r.hostname) && !PRIVATE.test(r.hostname) ? r.hostname : '';
    return { id: r.id, name: r.name, external: r.external, self: r.id === self, contactId: r.contact_id, target: ip || host, domains: [...new Set([host, ...(r.external ? [] : r.domains)])].filter((d) => FQDN.test(d)).slice(0, WEBSCAN_MAX_ENTRIES) };
  });
}

export async function webscanOverview(q: Queryable, config: Pick<ServerConfig, 'termix' | 'publicOrigin'>, serverId: string | null = null): Promise<WebscanOverview> {
  const runs = await runsOf(q, '($1::uuid IS NULL OR w.target_server_id = $1)', [serverId]);
  const self = await selfId(q, config);
  return {
    runs,
    consents: serverId ? [] : await webConsents(q, config),
    // ohne den eigenen Server: der steht schon als „CMX One (dieser Server)“ zur Wahl
    servers: (await scanners(q)).filter((s) => s.id !== self).map((s) => ({ id: s.id, name: s.name })),
    pending: (await pendingScanners(q)).filter((s) => s.id !== self),
    publicKey: (config.termix?.credentialId && config.termix.publicKey) || '',
    candidates: await candidates(q, self),
  };
}

/** Scans des vorigen Prozesses laufen nicht weiter */
export async function closeWebscansAtStart(db: Db): Promise<void> {
  await db.query("UPDATE web_scan SET state = 'failed', step = '', error = 'Durch einen Neustart von CMX One unterbrochen. Bitte erneut starten.', finished_at = now() WHERE state = 'running'");
}

/** erneut auflösen: unterschrieben und gescannt wird nur, was bestätigt wurde (dynamische Adressen wechseln) */
export async function confirmedIps(q: Queryable, config: Pick<ServerConfig, 'publicOrigin'>, x: WebscanInput, confirmed: string[]): Promise<string[]> {
  const ips = (await checkTargets(q, config, x)).targets.map((t) => t.ip);
  if (ips.length !== confirmed.length || ips.some((ip) => !confirmed.includes(ip))) throw new ApiError('validation', 'Die Adresse hat sich seit der Prüfung geändert. Bitte erneut prüfen.');
  return ips;
}

export async function startWebscan(db: Db, keys: KeyRing, config: Pick<ServerConfig, 'storageDir' | 'termix' | 'publicOrigin' | 'smslyUrl'>, actor: Actor, input: WebscanInput, confirmed: string[]): Promise<WebscanRun> {
  const ips = await confirmedIps(db, config, input, confirmed);
  const consent = input.contactId && (await consentRequired(db, input.contactId)) ? await webConsent(db, config, { ...input, ips }) : undefined;
  if (consent === null) throw new ApiError('validation', 'Das Einverständnis des Kunden für diese Adressen und Domains fehlt. Bitte zuerst unterschreiben lassen.');
  const customer = input.name || !input.contactId ? '' : ((await db.query(`SELECT ${contactNameSql('c')} AS name FROM contact c WHERE c.id = $1`, [input.contactId])).rows[0].name as string);
  const x = { ...input, name: (input.name || customer || input.targets[0] || input.domains[0]!).slice(0, 120) };
  const scanner = x.serverId ? await scannerOf(db, x.serverId) : null;
  const id = randomUUID();
  try {
    await withTx(db, async (tx) => {
      await tx.query("INSERT INTO web_scan (id, name, server_id, scanner, targets, domains, step, actor_id, target_server_id, contact_id, consent_id) VALUES ($1, $2, $3, $4, $5, $6, 'Scan startet …', $7, $8, $9, $10)", [id, x.name, scanner?.id ?? null, scanner?.name ?? HERE, x.targets, x.domains, actor.user.id, x.targetServerId, x.contactId, consent?.id ?? null]);
      await audit(tx, actor, 'web_scan', id, 'create', `WebScan „${x.name}“ gestartet: ${[...ips, ...x.domains].join(', ')} (von ${scanner?.name ?? HERE})`);
    });
  } catch (e) {
    if ((e as { constraint?: string }).constraint === 'web_scan_running_idx') throw new ApiError('conflict', 'Es läuft bereits ein WebScan. Bitte warten, bis er fertig ist.');
    throw e;
  }
  // erst jetzt: Läuft schon ein anderer Scan, bekommt der Kunde keine Nachricht
  const told = consent ? await notifyWebScan(db, keys, config, actor, consent, [...ips, ...x.domains]) : '';
  if (told) await webscanLog(db, id, told);
  webscanHooks.done = scan(db, config, actor, id, { ...x, targets: ips }, scanner).catch(async (e) => {
    if (!(e instanceof ApiError)) console.error(`[webscan] ${(e as Error).message}`);
    await db
      .query("UPDATE web_scan SET state = 'failed', step = '', error = $2, finished_at = now() WHERE id = $1", [id, e instanceof ApiError ? e.message : 'Der Scan ist fehlgeschlagen.'])
      .catch((err) => console.error(`[webscan] ${(err as Error).message}`));
  });
  return webscanRun(db, id);
}

async function scan(db: Db, config: Pick<ServerConfig, 'storageDir' | 'termix'>, actor: Actor, id: string, x: WebscanInput, scanner: Scanner | null): Promise<void> {
  const { name } = x;
  const dir = await mkdtemp(join(tmpdir(), 'cmx-webscan-'));
  const step = (s: string) => db.query('UPDATE web_scan SET step = $2 WHERE id = $1', [id, s.slice(0, 200)]);
  const onLine = (l: string) => {
    if (l.endsWith('…')) void step(l).catch(() => undefined);
  };
  try {
    let r: Result;
    if (scanner) {
      const script = await readFile(join(scriptDir(), 'cmx-webscan.py'), 'utf8');
      const out = await remoteScan(db, config, scanner, { run: id, name, targets: x.targets, domains: x.domains, script }, SCAN_MS, onLine);
      r = { code: out.code, stdout: '', stderr: out.output };
      if (out.zip) await writeFile(join(dir, 'cmx-webscan.zip'), out.zip, { mode: 0o600 });
    } else r = await python('cmx-webscan.py', [`--name=${name}`, '--ja', `--ausgabe=${dir}`, ...scanArgs(x)], SCAN_MS, onLine);
    const zip = (await readdir(dir)).find((f) => f.endsWith('.zip'));
    if (r.code !== 0 || !zip) throw new ApiError('unavailable', failure(r));
    await step('Bericht wird erstellt …');
    // Vergleich mit dem letzten Scan derselben Ziele desselben Kunden; ohne Ziele zählen die Domains
    const prev = (
      await db.query(
        `SELECT f.storage_key FROM web_scan w JOIN web_scan me ON me.id = $1 JOIN file f ON f.id = w.data_file_id AND f.deleted_at IS NULL
         WHERE (w.contact_id = me.contact_id OR ((w.contact_id IS NULL OR me.contact_id IS NULL) AND lower(w.name) = lower(me.name)))
           AND w.targets @> me.targets AND w.targets <@ me.targets AND (cardinality(me.targets) > 0 OR (w.domains @> me.domains AND w.domains <@ me.domains))
           AND w.state = 'succeeded' ORDER BY w.started_at DESC LIMIT 1`,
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
    await db.query("UPDATE web_scan SET state = 'succeeded', step = '', finished_at = now(), report_file_id = $2, data_file_id = $3, ports = $4, findings = $5, urgent = $6, blocked = $7 WHERE id = $1", [id, report, data, n.ports, n.hinweise, n.dringend, n.gesperrt]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
