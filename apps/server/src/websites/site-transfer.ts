/**
 * Website exportieren und auf einem anderen CMX One importieren (Reiny 26.12.2026, Regel 134).
 *
 * Export: eine mit Kennwort verschlüsselte Datei (transfer-file.ts). Astro: Quellcode aus dem Repo. WordPress: Dateien und
 * Datenbank, die der Hosting-Server gepackt überträgt, dazu das Repo mit Theme und Seiten, falls es eines gibt. Immer dabei:
 * Domains, Versandweg der Formulare bzw. von WordPress und die Zugangsdaten der Instanz.
 * Import: Die Instanz entsteht zuerst unter der Temp-Domain des neuen Servers; die alte Website läuft unverändert weiter.
 * Solange der Import nicht fertig ist (z. B. „Wartet auf DNS“), gehört er zu jedem „Auf Server anlegen“ dieser Instanz.
 *
 * Paket zwischen Hosting-Server und CMX: Einmal-Schlüssel je Auftrag, nur im Speicher und nur, solange der Auftrag läuft.
 * Klartext liegt auf dem CMX-Server nie auf der Platte.
 */
import { ApiError, capabilityOf, normalizeDomain, SITE_FILE_EXT, type HostingStep, type SiteExport, type SiteImportInput, type WebsiteFormsInput } from '@cmx/contracts';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { audit } from '../audit';
import { decField, encField, type KeyRing } from '../auth/keys';
import type { ForgejoConfig, ServerConfig } from '../config';
import { withTx, type Db, type Tx } from '../db/pool';
import { saveRecordTx } from '../engine/repo';
import type { Actor } from '../engine/types';
import { credentials, instances } from '../entities';
import type { HostingOps, RunHooks } from '../routes/hosting';
import { createWebsite, ensureWordpressRepo, provisionRepo } from '../routes/websites';
import { RawResponse, type Req } from '../http/http';
import { branchHead, commitFiles, deleteBranch, fastForward, readBlob, repoTree, type FileChange, type RepoEntry } from './forgejo';
import { loadForms, saveForms } from './forms';
import { isTextPath } from './site-rules';
import { CI_CURRENT, CI_PATH, ciState } from './template-files';
import { ARCHIVE, fileKey, readEntry, readManifest, readSalt, readSiteFile, REPO, SITE_FORMAT, SiteFileWriter, verifySiteFile, type SiteManifest } from './transfer-file';

type Deps = { db: Db; config: ServerConfig };
type OnStep = (s: HostingStep) => Promise<void>;

/** fertige Export-Dateien und nur hochgeladene Dateien; ein begonnener Import wartet länger (DNS) */
const KEEP_HOURS = 24;
const PENDING_DAYS = 30;
/** Dateien je Commit beim Import, Testersatz */
export const transferHooks = { batchBytes: 12 * 1024 * 1024 };
const IMPORT_BRANCH = 'cmx-import';

const dirOf = (config: ServerConfig) => join(config.storageDir, 'site-transfer');
export const transferPath = (config: ServerConfig, id: string) => join(dirOf(config), id);
export async function transferDir(config: ServerConfig): Promise<void> {
  await mkdir(dirOf(config), { recursive: true, mode: 0o700 });
}

/* ------------------------------------------------------------------- Übertragung zwischen Hosting-Server und CMX */
interface Ticket {
  hash: Buffer;
  put?: (req: Req) => Promise<void>;
  get?: { size: number; read: () => AsyncGenerator<Buffer> };
}
const tickets = new Set<Ticket>();
const sha = (s: string) => createHash('sha256').update(s).digest();
function openTicket(config: ServerConfig, t: Omit<Ticket, 'hash'>): { env: Record<string, string>; close: () => void } {
  const token = randomBytes(24).toString('hex');
  const ticket: Ticket = { hash: sha(token), ...t };
  tickets.add(ticket);
  return { env: { TRANSFER_URL: `${config.publicOrigin}/api/v1/websites/hooks/transfer`, TRANSFER_TOKEN: token }, close: () => void tickets.delete(ticket) };
}
function ticketOf(req: Req, way: 'put' | 'get'): Ticket {
  const token = /^Bearer ([A-Za-z0-9]{20,100})$/.exec(String(req.raw.headers.authorization ?? ''))?.[1];
  const hash = token ? sha(token) : null;
  const t = hash ? [...tickets].find((x) => x[way] && timingSafeEqual(x.hash, hash)) : undefined;
  if (!t) throw new ApiError('forbidden', 'Übertragung abgelehnt.');
  return t;
}
export async function receiveTransfer(req: Req): Promise<void> {
  const t = ticketOf(req, 'put');
  // jeder Schlüssel nimmt genau eine Übertragung an
  tickets.delete(t);
  await t.put!(req);
}
export function sendTransfer(req: Req): RawResponse {
  const g = ticketOf(req, 'get').get!;
  const body = Readable.from(g.read(), { objectMode: false });
  body.on('error', () => req.raw.destroy());
  return new RawResponse(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(g.size) }, body);
}

/* ------------------------------------------------------------------------------------------------------- Export */
const running = new Set<string>();
const iso = (v: unknown) => new Date(v as string).toISOString();

export async function exportOf({ db }: Deps, actor: Actor, id: string): Promise<SiteExport> {
  const read = async () => (await db.query("SELECT * FROM site_transfer WHERE id = $1 AND kind = 'export' AND created_by = $2", [id, actor.user.id])).rows[0];
  let r = await read();
  if (r?.state === 'running' && !running.has(id)) {
    await db.query("UPDATE site_transfer SET state = 'failed', error = 'Unterbrochen (CMX neu gestartet). Bitte erneut exportieren.' WHERE id = $1 AND state = 'running'", [id]);
    r = await read();
  }
  if (!r) throw new ApiError('not_found', 'Export nicht gefunden.');
  return { id: r.id, state: r.state, step: r.step, error: r.error, fileName: r.file_name, bytes: Number(r.bytes), expiresAt: iso(r.expires_at) };
}

interface RepoSource {
  owner: string;
  repo: string;
  files: RepoEntry[];
}
async function repoSource(db: Db, fg: ForgejoConfig | null, instanceId: string, needed: boolean): Promise<RepoSource | null> {
  const w = (await db.query('SELECT repo_owner, repo_name, default_branch, repo_error FROM website WHERE instance_id = $1', [instanceId])).rows[0];
  if (!w || !fg || w.repo_error) {
    if (needed) throw new ApiError('validation', 'Zu dieser Website gibt es kein Repository mit Quellcode.');
    return null;
  }
  const head = await branchHead(fg, w.repo_owner, w.repo_name, w.default_branch);
  if (!head) {
    if (needed) throw new ApiError('validation', 'Das Repository dieser Website ist leer.');
    return null;
  }
  // Symlinks und Submodule lassen sich über die Schnittstelle nicht wieder anlegen
  return { owner: w.repo_owner, repo: w.repo_name, files: (await repoTree(fg, w.repo_owner, w.repo_name, head)).filter((f) => f.mode.startsWith('100')) };
}

async function collect({ db, config }: Deps, keys: KeyRing, actor: Actor, inst: { id: string; name: string; domain: string }, kind: SiteManifest['kind']): Promise<Omit<SiteManifest, 'entries' | 'sha256'>> {
  const shared = keys.sharedKey();
  const doms = (await db.query('SELECT domain FROM website_domain WHERE instance_id = $1 ORDER BY position', [inst.id])).rows.map((r) => r.domain as string);
  const stage = (await db.query('SELECT stage_domain FROM instance_stage WHERE instance_id = $1', [inst.id])).rows[0]?.stage_domain ?? null;
  const f = await loadForms(db, config, inst.id);
  const pw = (await db.query('SELECT smtp_password FROM website_form WHERE instance_id = $1', [inst.id])).rows[0]?.smtp_password ?? null;
  const creds = (
    await db.query(
      `SELECT c.*, coalesce(c.id = (SELECT admin_credential_id FROM wp_site WHERE instance_id = $1), false) AS wp_admin
         FROM credential c WHERE c.instance_id = $1 AND c.deleted_at IS NULL ORDER BY c.created_at`,
      [inst.id],
    )
  ).rows;
  const list: SiteManifest['credentials'] = [];
  for (const c of creds) {
    const k = await keys.userKey(db, c.owner_user_id);
    const dec = (col: string) => decField(k, 'credential', col, c.id, c[`${col}_enc`]);
    list.push({ title: c.title, username: dec('username'), password: dec('password'), address: dec('address'), port: c.port, notes: dec('notes'), wpAdmin: c.wp_admin });
    await audit(db, actor, 'credential', c.id, 'access', `Passwort von „${c.title}“ in die Export-Datei der Website übernommen`);
  }
  return {
    format: SITE_FORMAT,
    createdAt: new Date().toISOString(),
    kind,
    name: inst.name,
    domain: inst.domain,
    domains: [inst.domain, ...doms.filter((d) => d !== inst.domain)],
    stage,
    forms: { mode: f.mode, endpoint: f.endpoint, smtpHost: f.smtpHost, smtpPort: f.smtpPort, smtpTls: f.smtpTls, smtpUser: f.smtpUser, password: pw ? decField(shared, 'website_form', 'smtp_password', inst.id, pw) : '', fromAddress: f.fromAddress, fromName: f.fromName, recipients: f.recipients },
    credentials: list,
  };
}

/** Export starten; Fortschritt und Ergebnis stehen in site_transfer */
export async function startSiteExport(deps: Deps, ops: HostingOps, keys: KeyRing, actor: Actor, instanceId: string, password: string): Promise<SiteExport> {
  const { db, config } = deps;
  if (!keys.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
  const inst = (await db.query('SELECT id, name, domain, application, server_id FROM instance WHERE id = $1 AND deleted_at IS NULL', [instanceId])).rows[0];
  if (!inst) throw new ApiError('not_found', 'Instanz nicht gefunden.');
  const kind = capabilityOf(inst.application);
  if (kind !== 'astro' && kind !== 'wordpress') throw new ApiError('validation', 'Exportieren geht für Astro und WordPress.');
  if (kind === 'wordpress') await ops.target(inst);
  if ((await db.query("SELECT id FROM site_transfer WHERE instance_id = $1 AND state IN ('running', 'pending')", [instanceId])).rows.some((r) => running.has(r.id))) throw new ApiError('conflict', 'Diese Website wird gerade exportiert.');
  await sweepTransfers(deps);
  await transferDir(config);
  const repo = await repoSource(db, config.forgejo, instanceId, kind === 'astro');
  const base = await collect(deps, keys, actor, inst, kind);
  const id = randomUUID();
  const path = transferPath(config, id);
  const fileName = `${inst.domain} ${new Date().toISOString().slice(0, 10)}${SITE_FILE_EXT}`;
  await db.query(`INSERT INTO site_transfer (id, kind, instance_id, state, step, file_name, created_by, expires_at) VALUES ($1, 'export', $2, 'running', $3, $4, $5, now() + interval '${KEEP_HOURS} hours')`, [
    id,
    instanceId,
    kind === 'astro' ? 'Quellcode wird gelesen' : 'Dateien und Datenbank werden gepackt',
    fileName,
    actor.user.id,
  ]);
  running.add(id);
  let writer: SiteFileWriter | null = null;
  const step = (text: string) => db.query('UPDATE site_transfer SET step = $2 WHERE id = $1', [id, text]);
  const finish = async (error: string | null) => {
    try {
      let bytes = 0;
      if (!error && writer) bytes = await writer.end();
      else {
        await writer?.abort();
        await rm(path, { force: true });
      }
      await db.query('UPDATE site_transfer SET state = $2, error = $3, bytes = $4, step = $5 WHERE id = $1', [id, error ? 'failed' : 'ready', error, bytes, '']);
      if (!error) await audit(db, actor, 'instance', instanceId, 'access', `Website exportiert (${kind === 'astro' ? 'Quellcode' : 'Dateien und Datenbank'}, ${base.credentials.length} Zugangsdaten, mit Kennwort verschlüsselt)`);
    } catch {
      await rm(path, { force: true }).catch(() => undefined);
      await db.query("UPDATE site_transfer SET state = 'failed', error = 'Die Export-Datei liess sich nicht schreiben.' WHERE id = $1", [id]).catch(() => undefined);
    } finally {
      running.delete(id);
    }
  };
  const repoEntries = (repo?.files ?? []).map((f) => ({ name: REPO + f.path, size: f.size }));
  const writeRepo = async () => {
    for (const f of repo?.files ?? []) {
      const data = await readBlob(config.forgejo!, repo!.owner, repo!.repo, f.sha);
      if (data.length !== f.size) throw new ApiError('unavailable', `${f.path} liess sich nicht vollständig lesen.`);
      await writer!.write(data);
    }
  };

  if (kind === 'astro') {
    void (async () => {
      writer = await SiteFileWriter.create(path, password);
      await writer.manifest({ ...base, sha256: null, entries: repoEntries });
      await writeRepo();
    })().then(
      () => finish(null),
      (e) => finish(e instanceof Error ? e.message.slice(0, 300) : 'Export fehlgeschlagen.'),
    );
    return exportOf(deps, actor, id);
  }

  let received = false;
  const ticket = openTicket(config, {
    put: async (req) => {
      const size = Number(req.raw.headers['content-length']);
      const sum = String(req.raw.headers['x-cmx-sha256'] ?? '');
      if (!Number.isSafeInteger(size) || size <= 0 || !/^[0-9a-f]{64}$/.test(sum)) throw new ApiError('validation', 'Grösse oder Prüfsumme fehlt.');
      await step('Wird an CMX One übertragen und verschlüsselt');
      writer = await SiteFileWriter.create(path, password);
      await writer.manifest({ ...base, sha256: sum, entries: [{ name: ARCHIVE, size }, ...repoEntries] });
      const hash = createHash('sha256');
      let got = 0;
      for await (const c of req.raw) {
        got += (c as Buffer).length;
        hash.update(c as Buffer);
        await writer.write(c as Buffer);
      }
      if (got !== size || hash.digest('hex') !== sum) throw new ApiError('validation', 'Übertragung unvollständig.');
      received = true;
    },
  });
  const hooks: RunHooks = {
    transfer: ticket.env,
    after: async () => {
      if (!received) throw new ApiError('unavailable', 'Die Website ist nicht bei CMX One angekommen.');
      await writeRepo();
    },
    done: async (error) => {
      ticket.close();
      await finish(error);
    },
  };
  try {
    await ops.startExport(actor, instanceId, hooks);
  } catch (e) {
    await hooks.done!(e instanceof ApiError ? e.message : 'Export liess sich nicht starten.');
    throw e;
  }
  return exportOf(deps, actor, id);
}

/* ------------------------------------------------------------------------------------------------------- Import */
const loginAddress = (host: string) => `https://${host}/wp-login.php`;

/** Datei prüfen, Instanz mit allem anlegen und auf dem Server starten; bei einem Fehler bleibt nichts zurück */
export async function startSiteImport(deps: Deps, ops: HostingOps, keys: KeyRing, actor: Actor, uploadId: string, input: SiteImportInput): Promise<{ instanceId: string }> {
  const { db, config } = deps;
  if (!keys.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
  const up = (await db.query("SELECT id FROM site_transfer WHERE id = $1 AND kind = 'import' AND state = 'uploaded' AND created_by = $2", [uploadId, actor.user.id])).rows[0];
  if (!up) throw new ApiError('not_found', 'Die hochgeladene Datei gibt es nicht mehr. Bitte erneut hochladen.');
  const path = transferPath(config, uploadId);
  const key = await fileKey(input.password, await readSalt(path));
  // ganze Datei prüfen, bevor etwas entsteht
  const m = await verifySiteFile(path, key);
  const domains = m.domains.map((d) => normalizeDomain(d));
  const dup = (what: string) => new ApiError('validation', `${what} gibt es in diesem CMX One schon.`, [{ field: 'file', message: 'Domain schon vorhanden.' }]);
  const server = (await db.query('SELECT id FROM server WHERE id = $1 AND deleted_at IS NULL', [input.serverId])).rows[0];
  if (!server) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'serverId', message: 'Server wählen.' }]);
  const application = m.kind === 'astro' ? 'Astro' : 'WordPress';
  await ops.target({ id: uploadId, server_id: input.serverId, domain: domains[0]!, application });
  if (m.kind === 'astro' && !config.forgejo) throw new ApiError('unavailable', 'Für Astro-Websites braucht dieses CMX One Forgejo (Git).');

  const instanceId = await withTx(db, async (tx) => {
    // nur ein Import je Datei, auch bei zwei Klicks gleichzeitig
    if (!(await tx.query("SELECT 1 FROM site_transfer WHERE id = $1 AND state = 'uploaded' FOR UPDATE", [uploadId])).rowCount) throw new ApiError('conflict', 'Diese Datei wird schon importiert.');
    const taken = (await tx.query('SELECT lower(domain) AS d FROM instance WHERE lower(domain) = ANY($1) AND deleted_at IS NULL UNION SELECT domain FROM website_domain WHERE domain = ANY($1)', [domains])).rows[0];
    if (taken) throw dup(`Eine Website mit der Domain ${taken.d}`);
    const id = m.kind === 'astro' ? await createWebsite(tx, keys, actor, { name: m.name, contactId: null, serverId: input.serverId, domain: domains[0]!, instanceId: null }) : await createWordPress(tx, actor, m.name, domains[0]!, input.serverId);
    if (m.kind === 'astro') for (const [i, d] of domains.entries()) if (i > 0) await tx.query('INSERT INTO website_domain (instance_id, position, domain) VALUES ($1, $2, $3)', [id, i, d]);
    for (const c of m.credentials) {
      const saved = await saveRecordTx(tx, credentials, { data: { title: c.title, serverId: null, instanceId: id, username: c.username, address: c.address, port: c.port, notes: c.notes, sharedWithUserIds: [], password: c.password } }, actor);
      // bestätigt: Dieser Eintrag gehört zur Website und wird nie automatisch gelöscht
      if (c.wpAdmin && m.kind === 'wordpress') await tx.query('INSERT INTO wp_site (instance_id, admin_credential_id, admin_confirmed) VALUES ($1, $2, true) ON CONFLICT (instance_id) DO UPDATE SET admin_credential_id = $2, admin_confirmed = true', [id, saved.id]);
    }
    await tx.query(`UPDATE site_transfer SET instance_id = $2, state = 'pending', file_key = $3, expires_at = now() + interval '${PENDING_DAYS} days' WHERE id = $1`, [uploadId, id, encField(keys.sharedKey(), 'site_transfer', 'file_key', uploadId, key.toString('hex'))]);
    await audit(tx, actor, 'instance', id, 'create', `Website aus Export-Datei importiert (${application}, ${domains.join(', ')})`.slice(0, 500));
    return id;
  });
  try {
    await ops.provision(actor, keys, instanceId, { aliases: domains.slice(1, 11), wpChoice: { plugins: false, settings: false } });
  } catch (e) {
    // z. B. läuft auf dem Server gerade ein Auftrag: alles zurück, die hochgeladene Datei bleibt für den nächsten Versuch
    await withTx(db, async (tx) => {
      await tx.query(`UPDATE site_transfer SET instance_id = NULL, state = 'uploaded', file_key = NULL, expires_at = now() + interval '${KEEP_HOURS} hours' WHERE id = $1`, [uploadId]);
      await tx.query('DELETE FROM credential WHERE instance_id = $1', [instanceId]);
      await tx.query('DELETE FROM instance WHERE id = $1', [instanceId]);
      await audit(tx, actor, 'instance', instanceId, 'delete', 'Import nicht gestartet, angelegte Instanz wieder entfernt');
    });
    throw e;
  }
  return { instanceId };
}

async function createWordPress(tx: Tx, actor: Actor, name: string, domain: string, serverId: string): Promise<string> {
  const data = { name, status: 'unknown' as const, serverId, domain, application: 'WordPress', appVersion: '', contactId: null, notes: [], responsibleUserId: actor.user.id, installPath: `/srv/cmx/wordpress/${domain}`, url: `https://${domain}`, tags: [] };
  return (await saveRecordTx(tx, instances, { data }, actor)).id;
}

/** Zusätze für „Auf Server anlegen“, solange zu dieser Instanz ein Import gehört; sonst leer */
export async function importHooks(deps: Deps, keys: KeyRing, actor: Actor, instanceId: string, stage: string | null): Promise<RunHooks> {
  const { db, config } = deps;
  const row = (await db.query("SELECT id, state, file_key FROM site_transfer WHERE instance_id = $1 AND kind = 'import' AND state IN ('pending', 'expired') ORDER BY created_at DESC LIMIT 1", [instanceId])).rows[0];
  if (!row) return {};
  const path = transferPath(config, row.id);
  // nie still eine leere Website anlegen, wo eine importierte erwartet wird
  if (row.state === 'expired' || !(await stat(path).catch(() => null))) throw new ApiError('validation', 'Die Export-Datei dieses Imports ist abgelaufen. Bitte die Instanz löschen und die Website erneut importieren.');
  const key = Buffer.from(decField(keys.sharedKey(), 'site_transfer', 'file_key', row.id, row.file_key), 'hex');
  const m = await readManifest(path, key);
  const archive = m.entries.find((e) => e.name === ARCHIVE);
  const ticket = m.kind === 'wordpress' && archive ? openTicket(config, { get: { size: archive.size, read: () => readEntry(path, key, ARCHIVE) } }) : null;
  return {
    ...(ticket ? { transfer: { ...ticket.env, TRANSFER_SHA256: m.sha256!, TRANSFER_SIZE: String(archive!.size) } } : {}),
    before: async (onStep) => {
      await applyForms(deps, keys, actor, instanceId, m, onStep);
      if (stage) await adminAddress(db, keys, instanceId, m, stage);
    },
    after: async (onStep) => {
      if (m.entries.some((e) => e.name.startsWith(REPO))) await importRepo(deps, keys, actor, instanceId, m, path, key, onStep);
      await db.query("UPDATE site_transfer SET state = 'done', file_key = NULL WHERE id = $1", [row.id]);
      await rm(path, { force: true });
    },
    done: async () => ticket?.close(),
  };
}

/** Versandweg übernehmen (nur beim ersten Mal, spätere Änderungen von Hand bleiben) */
async function applyForms({ db, config }: Deps, keys: KeyRing, actor: Actor, instanceId: string, m: SiteManifest, onStep: OnStep) {
  const f = m.forms;
  if (!f || (f.mode === 'stalwart' && (m.kind === 'wordpress' || !f.recipients.length))) return;
  const cur = await loadForms(db, config, instanceId);
  if (cur.version > 1) return;
  const input: WebsiteFormsInput = { mode: f.mode, smtpHost: f.smtpHost, smtpPort: f.smtpPort, smtpTls: f.smtpTls, smtpUser: f.smtpUser, password: f.password || undefined, fromAddress: f.fromAddress, fromName: f.fromName, recipients: f.recipients, expectedVersion: cur.version };
  try {
    await saveForms(db, config, keys, actor, instanceId, input, false);
  } catch (e) {
    await onStep({ step: 'forms', state: 'warn', msg: `Mailversand bitte in der Instanz einrichten: ${(e as Error).message}`.slice(0, 300) });
  }
}

/** Anmeldeadresse des WordPress-Administrators auf die neue Temp-Domain; beim Livegang folgt sie der Domain */
async function adminAddress(db: Db, keys: KeyRing, instanceId: string, m: SiteManifest, stage: string) {
  const c = (await db.query('SELECT c.id, c.owner_user_id, c.address_enc FROM wp_site s JOIN credential c ON c.id = s.admin_credential_id WHERE s.instance_id = $1', [instanceId])).rows[0];
  if (!c) return;
  const k = await keys.userKey(db, c.owner_user_id);
  if (![m.domain, m.stage].some((h) => h && decField(k, 'credential', 'address', c.id, c.address_enc) === loginAddress(h))) return;
  await db.query('UPDATE credential SET address_enc = $2, version = version + 1, updated_at = now() WHERE id = $1', [c.id, encField(k, 'credential', 'address', c.id, loginAddress(stage))]);
}

const gitSha = (b: Buffer) => createHash('sha1').update(`blob ${b.length}\0`).update(b).digest('hex');

/** Repo aus der Vorlage anlegen und auf genau den exportierten Stand bringen; der Push startet Build und Auslieferung */
async function importRepo({ db, config }: Deps, keys: KeyRing, actor: Actor, instanceId: string, m: SiteManifest, path: string, key: Buffer, onStep: OnStep) {
  const fg = config.forgejo;
  if (!fg) return void (await onStep({ step: 'repo', state: 'warn', msg: 'Forgejo ist nicht angebunden, Theme und Seiten sind nur in WordPress.' }));
  await onStep({ step: 'repo', state: 'running', msg: 'Repository anlegen und füllen' });
  let r: { owner: string; repo: string; branch: string };
  if (m.kind === 'wordpress') r = await ensureWordpressRepo(db, keys, config, actor, instanceId);
  else {
    await provisionRepo(db, keys, fg, config.publicOrigin, instanceId);
    const w = (await db.query('SELECT repo_owner, repo_name, default_branch, repo_error FROM website WHERE instance_id = $1', [instanceId])).rows[0];
    if (w.repo_error) throw new ApiError('unavailable', w.repo_error);
    r = { owner: w.repo_owner, repo: w.repo_name, branch: w.default_branch };
  }
  const endpoint = m.forms?.endpoint ? (await loadForms(db, config, instanceId)).endpoint : null;
  const head = await branchHead(fg, r.owner, r.repo, r.branch);
  if (!head) throw new ApiError('unavailable', 'Das neue Repository ist noch leer. Bitte erneut versuchen.');
  const old = new Map((await repoTree(fg, r.owner, r.repo, head)).map((f) => [f.path, f]));
  const names = new Set(m.entries.filter((e) => e.name.startsWith(REPO)).map((e) => e.name.slice(REPO.length)));
  const message = `Import aus CMX One: ${m.domain}`;
  await deleteBranch(fg, r.owner, r.repo, IMPORT_BRANCH);

  let batch: FileChange[] = [...old.values()].filter((f) => !names.has(f.path) && f.path !== CI_PATH).map((f) => ({ operation: 'delete', path: f.path, sha: f.sha }));
  let held = 0;
  let last: string | null = null;
  let count = 0;
  // passt alles in einen Commit, geht er direkt auf den Haupt-Branch; sonst sammelt ein Zwischen-Branch, damit nur einmal gebaut wird
  const flush = async (final: boolean) => {
    if (!batch.length) return;
    const direct = final && last === null;
    last = await commitFiles(fg, r.owner, r.repo, { ...(direct ? { branch: r.branch } : last === null ? { branch: r.branch, newBranch: IMPORT_BRANCH } : { branch: IMPORT_BRANCH }), message, files: batch });
    if (direct) last = null;
    batch = [];
    held = 0;
  };
  let parts: Buffer[] = [];
  for await (const x of readSiteFile(path, key)) {
    if ('manifest' in x || !x.entry.startsWith(REPO)) continue;
    // Teilstücke zeigen in den Lesepuffer und gelten nur bis zum nächsten Block
    parts.push(Buffer.from(x.data));
    if (!x.done) continue;
    let data: Buffer = Buffer.concat(parts);
    parts = [];
    const p = x.entry.slice(REPO.length);
    if (p === CI_PATH && ciState(m.kind, data.toString('utf8')) !== 'custom') data = Buffer.from(CI_CURRENT[m.kind]);
    // Formulare senden ab jetzt an dieses CMX One
    if (endpoint && m.forms?.endpoint && isTextPath(p) && data.includes(m.forms.endpoint)) data = Buffer.from(data.toString('utf8').replaceAll(m.forms.endpoint, endpoint));
    const had = old.get(p);
    if (had?.sha === gitSha(data)) continue;
    if (batch.length && held + data.length > transferHooks.batchBytes) await flush(false);
    batch.push(had ? { operation: 'update', path: p, content: data, sha: had.sha } : { operation: 'create', path: p, content: data });
    held += data.length;
    count++;
  }
  await flush(true);
  if (last) await fastForward(fg, r.owner, r.repo, { from: IMPORT_BRANCH, into: r.branch, commit: last, title: message });
  await onStep({ step: 'repo', state: 'ok', msg: m.kind === 'astro' ? `${count} Dateien übernommen, die Website wird jetzt gebaut` : `${count} Dateien übernommen` });
}

/* ---------------------------------------------------------------------------------------------------- Aufräumen */
/** abgelaufene Dateien löschen, dazu alles ohne Eintrag (z. B. Instanz endgültig gelöscht) */
export async function sweepTransfers({ db, config }: Deps): Promise<void> {
  await db.query("UPDATE site_transfer SET state = 'expired', file_key = NULL WHERE kind = 'import' AND state = 'pending' AND expires_at < now()");
  await db.query("DELETE FROM site_transfer WHERE expires_at < now() AND (kind = 'export' OR state <> 'expired') AND NOT (id = ANY($1::uuid[]))", [[...running]]);
  const keep = new Set((await db.query("SELECT id::text AS id FROM site_transfer WHERE state IN ('running', 'ready', 'uploaded', 'pending')")).rows.map((r) => r.id as string));
  for (const f of await readdir(dirOf(config)).catch(() => [] as string[])) {
    if (keep.has(f) || running.has(f)) continue;
    // gerade laufende Uploads haben noch keinen Eintrag
    const st = await stat(join(dirOf(config), f)).catch(() => null);
    if (st && Date.now() - st.mtimeMs > 3600_000) await rm(join(dirOf(config), f), { force: true });
  }
}
export function startTransferSweep(db: Db, config: ServerConfig, log: (m: string) => void, everyMs = 3600_000): () => void {
  const tick = () => void sweepTransfers({ db, config }).catch((e) => log(`[website-export] Aufräumen: ${(e as Error).message}`));
  const t = setInterval(tick, everyMs);
  t.unref();
  tick();
  return () => clearInterval(t);
}
