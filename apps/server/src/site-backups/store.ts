/**
 * Websites mitsichern, App-Seite (Regel 186): holt je Website die jüngste Tagessicherung vom Website-Server ab und übergibt sie
 * dem Sicherungsdienst (backup/sites.ts), der sie in den Speicher legt. Der Website-Server bekommt nur einen Einmal-Schlüssel
 * für diese eine Übertragung, nie Zugangsdaten des Speichers. Es ist immer nur eine Website unterwegs, damit auf dem
 * CMX-Server nicht alle zugleich Platz brauchen.
 * Zurücksetzen: Der Sicherungsdienst packt den Stand, der Website-Server holt ihn auf dieselbe Art und spielt ihn ein.
 */
import { ApiError, siteRestoreActive, type SiteInStore } from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { readdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { HostingOps } from '../routes/hosting';
import { audit } from '../audit';
import { copyFileName, restoreFileName } from '../backup/sites';
import type { ServerConfig } from '../config';
import type { Db } from '../db/pool';
import type { Actor } from '../engine/types';
import type { Req } from '../http/http';
import { ensureHostingHelpers, hostingBusy, hostingHooks, parseLines } from '../routes/hosting';
import { termixHostId } from '../routes/terminal';
import { openTicket } from '../websites/site-transfer';
import { pluginCall, type ServerRow } from './watch';

/** freier Platz, der auf dem CMX-Server immer bleibt */
const RESERVE = 2 * 1024 ** 3;
const FETCH_MAX_MS = 6 * 3600_000;
/** nach einem Fehlschlag erst nach so vielen Minuten nochmals */
const RETRY_MINUTES = 60;
/** Testersatz */
export const siteStoreHooks = { pollMs: 5000, checkMs: 60_000 };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const stampOf = (d: Date) => d.toISOString().replace(/[-:T]/g, '').slice(0, 14);

interface Next {
  domain: string;
  type: 'wordpress' | 'astro';
  latest_at: Date;
  server_id: string;
}
/** Website, deren jüngste Tagessicherung noch nicht im Speicher liegt; bei Umzügen zählt der Server der Instanz */
async function next(db: Db): Promise<Next | undefined> {
  return (
    await db.query(
      `SELECT * FROM (
         SELECT DISTINCT ON (b.domain) b.domain, b.type, b.latest_at, b.server_id
           FROM site_backup b JOIN server s ON s.id = b.server_id AND s.deleted_at IS NULL AND s.access_fingerprint IS NOT NULL
           JOIN server_hosting h ON h.server_id = s.id AND h.state = 'ready'
          WHERE b.latest_at IS NOT NULL
          ORDER BY b.domain, EXISTS (SELECT 1 FROM instance i WHERE i.server_id = b.server_id AND i.deleted_at IS NULL AND lower(i.domain) = b.domain) DESC, b.latest_at DESC) n
       LEFT JOIN LATERAL (SELECT saved_stamp, state, updated_at FROM site_copy c WHERE c.domain = n.domain) c ON true
       WHERE (c.saved_stamp IS NULL OR c.saved_stamp < n.latest_at) AND (c.state IS DISTINCT FROM 'failed' OR c.updated_at < now() - make_interval(mins => $1))
       ORDER BY c.saved_stamp NULLS FIRST, n.latest_at LIMIT 1`,
      [RETRY_MINUTES],
    )
  ).rows[0] as Next | undefined;
}

/** Übertragung des Website-Servers in eine Datei schreiben; zählt nur vollständig und mit passender Prüfsumme */
async function receive(req: Req, dir: string, file: string): Promise<void> {
  const sum = String(req.raw.headers['x-cmx-sha256'] ?? '');
  const size = Number(req.raw.headers['x-cmx-size']);
  if (!/^[0-9a-f]{64}$/.test(sum) || !Number.isSafeInteger(size) || size <= 0) throw new ApiError('validation', 'Grösse oder Prüfsumme fehlt.');
  // ausgepackt braucht eine Website auf demselben Server nochmals Platz
  const f = await statfs(dir);
  const free = f.bavail * f.bsize - RESERVE;
  if (free < size * 4) throw new ApiError('unavailable', 'Auf dem CMX-Server ist zu wenig Platz frei.');
  const hash = createHash('sha256');
  let got = 0;
  const part = `${file}.teil`;
  try {
    await pipeline(
      req.raw,
      new Transform({
        transform(c: Buffer, _e, cb) {
          got += c.length;
          hash.update(c);
          // mehr als angekündigt (tar braucht etwas Rand): nicht den Server füllen
          cb(got > size * 1.1 + 1024 ** 2 ? new ApiError('validation', 'Übertragung grösser als angekündigt.') : null, c);
        },
      }),
      createWriteStream(part, { mode: 0o600 }),
    );
    if (hash.digest('hex') !== sum) throw new ApiError('validation', 'Übertragung unvollständig.');
    await rename(part, file);
  } catch (e) {
    await rm(part, { force: true });
    throw e;
  }
}

/** Eine Tagessicherung abholen */
async function fetchSite(db: Db, config: ServerConfig, dir: string, n: Next): Promise<void> {
  const cfg = config.termix!;
  const set = (state: 'received' | 'failed', error: string | null) => db.query("UPDATE site_copy SET state = $2, error = $3, tries = tries + CASE WHEN $2 = 'failed' THEN 1 ELSE 0 END, updated_at = now() WHERE domain = $1", [n.domain, state, error?.slice(0, 1000) ?? null]);
  await db.query(
    `INSERT INTO site_copy (domain, type, server_id, stamp, state) VALUES ($1, $2, $3, $4, 'fetching')
     ON CONFLICT (domain) DO UPDATE SET type = $2, server_id = $3, stamp = $4, state = 'fetching', updated_at = now()`,
    [n.domain, n.type, n.server_id, n.latest_at],
  );
  const file = join(dir, copyFileName(n.domain));
  let problem: string | null = null;
  const ticket = openTicket(config, {
    put: (req) =>
      receive(req, dir, file).catch((e) => {
        problem = e instanceof ApiError ? e.message : 'Die Sicherung liess sich auf dem CMX-Server nicht speichern.';
        throw e;
      }),
  });
  try {
    await rm(file, { force: true });
    const s = (await db.query('SELECT id, name, hostname, host(ip_address) AS ip_address, ssh_port, ssh_user, access_fingerprint FROM server WHERE id = $1', [n.server_id])).rows[0] as ServerRow;
    const host = { host_id: await termixHostId(db, cfg, s), fingerprint: s.access_fingerprint };
    const call = <R>(path: string, b: Record<string, unknown>, ms: number) => pluginCall<R>(cfg, path, { ...host, ...b }, ms);
    if ((await ensureHostingHelpers(call, s.id)).state === 'failed') throw new Error('Die Skripte auf dem Website-Server liessen sich nicht aktualisieren.');
    const started = await call<{ exit_code: number; job: string | null; stdout: string }>('/hosting/job', { action: 'send', domain: n.domain, stamp: stampOf(new Date(n.latest_at)), transfer: ticket.env }, 90_000);
    if (started.exit_code !== 0 || !started.job) throw new Error('Der Website-Server hat den Auftrag nicht angenommen.');
    const until = Date.now() + FETCH_MAX_MS;
    let offset = 0;
    let text = '';
    let errors = 0;
    for (;;) {
      await wait(hostingHooks.pollMs);
      if (Date.now() > until) throw new Error('Die Übertragung dauerte zu lange.');
      let p: { state: 'running' | 'done' | 'none'; output: string; offset: number };
      try {
        p = await call('/hosting/poll', { job: started.job, offset }, 45_000);
        errors = 0;
      } catch (e) {
        if (++errors > 30) throw e;
        continue;
      }
      offset = p.offset;
      text += p.output;
      if (p.state !== 'running') break;
    }
    const res = parseLines(text).result;
    if (res?.ok !== true) throw new Error(problem ?? (typeof res?.error === 'string' ? res.error : 'Die Übertragung brach ab.'));
    if (!(await stat(file).catch(() => null))) throw new Error('Die Sicherung ist nicht bei CMX One angekommen.');
    await set('received', null);
  } catch (e) {
    await rm(file, { force: true }).catch(() => undefined);
    await set('failed', problem ?? (e as Error).message);
  } finally {
    ticket.close();
  }
}

/** Eine Website weiter. true = gleich nochmals fragen */
export async function siteStoreTick(db: Db, config: ServerConfig): Promise<boolean> {
  const dir = config.sitesDir;
  if (!dir || !config.termix?.credentialId) return false;
  if (!(await db.query('SELECT 1 FROM backup_settings WHERE connected')).rowCount) return false;
  // der Sicherungsdienst hat noch eine: auf ihn warten
  if ((await db.query("SELECT 1 FROM site_copy WHERE state = 'received'")).rowCount) return true;
  const n = await next(db);
  if (!n || (await hostingBusy(db, n.server_id))) return false;
  await fetchSite(db, config, dir, n);
  return true;
}

export function startSiteStore(db: Db, config: ServerConfig, log: (m: string) => void): () => void {
  if (!config.sitesDir) return () => undefined;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const loop = async () => {
    let more = false;
    try {
      more = await siteStoreTick(db, config);
    } catch (e) {
      log(`[websites-sichern] ${(e as Error).message}`);
    }
    if (!stopped) timer = setTimeout(() => void loop(), more ? siteStoreHooks.pollMs : siteStoreHooks.checkMs);
  };
  void closeSiteStoreAtStart(db, config).catch((e) => log(`[websites-sichern] ${(e as Error).message}`)).then(() => {
    if (!stopped) timer = setTimeout(() => void loop(), siteStoreHooks.checkMs);
  });
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
/** Nach einem Neustart: Unterbrochenes gilt als gescheitert, liegen gebliebene Dateien weg */
export async function closeSiteStoreAtStart(db: Db, config: ServerConfig): Promise<void> {
  await db.query("UPDATE site_copy SET state = 'failed', error = 'Unterbrochen (CMX neu gestartet).', updated_at = now() - interval '1 day' WHERE state = 'fetching'");
  await db.query("UPDATE site_restore SET state = 'failed', finished_at = now(), error = 'Unterbrochen (CMX neu gestartet). Bitte in der Instanz prüfen, ob die Website läuft.' WHERE state NOT IN ('succeeded','failed')");
  const keep = new Set((await db.query("SELECT domain FROM site_copy WHERE state = 'received'")).rows.map((r) => copyFileName(r.domain)));
  for (const f of await readdir(config.sitesDir!).catch(() => [] as string[])) if (/^(eingang|ausgang)-/.test(f) && !keep.has(f)) await rm(join(config.sitesDir!, f), { force: true });
}

/* ------------------------------------------------------------------------------------------------ Anzeige und Zurücksetzen */
const iso = (v: unknown) => new Date(v as string).toISOString();
const INSTANCE = "SELECT i.id FROM instance i JOIN server_hosting h ON h.server_id = i.server_id AND h.state = 'ready' WHERE i.deleted_at IS NULL AND lower(i.domain) = $1 ORDER BY i.created_at LIMIT 1";
export async function sitesInStore(db: Db): Promise<SiteInStore[]> {
  const snaps = (await db.query("SELECT id, site_domain, site_type, created_at, size_bytes, files FROM backup_snapshot WHERE source = 'website' ORDER BY created_at DESC")).rows;
  const copies = (await db.query("SELECT domain, type, state, error FROM site_copy")).rows;
  const by = new Map<string, SiteInStore>();
  const of = (domain: string, type: SiteInStore['type']) => {
    let x = by.get(domain);
    if (!x) by.set(domain, (x = { domain, type, instanceId: null, stands: [], error: null, restore: null }));
    return x;
  };
  for (const s of snaps) of(s.site_domain, s.site_type).stands.push({ id: s.id, at: iso(s.created_at), sizeBytes: Number(s.size_bytes), files: s.files });
  for (const c of copies) of(c.domain, c.type).error = c.state === 'failed' ? c.error : null;
  if (!by.size) return [];
  for (const r of (await db.query(`SELECT d.domain, (${INSTANCE.replace('$1', 'd.domain')}) AS id FROM unnest($1::text[]) AS d(domain)`, [[...by.keys()]])).rows) by.get(r.domain)!.instanceId = r.id;
  const last = (
    await db.query("SELECT DISTINCT ON (b.site_domain) b.site_domain, r.state, r.error, r.created_at FROM site_restore r JOIN backup_snapshot b ON b.id = r.snapshot_id ORDER BY b.site_domain, r.created_at DESC")
  ).rows;
  for (const r of last) if (by.has(r.site_domain)) by.get(r.site_domain)!.restore = { state: r.state, error: r.error, at: iso(r.created_at) };
  return [...by.values()].sort((a, b) => a.domain.localeCompare(b.domain));
}

/** Website auf einen Stand aus dem Speicher setzen; läuft im Hintergrund weiter, Schritte stehen in der Instanz */
export async function startSiteRestore(db: Db, config: ServerConfig, ops: HostingOps, actor: Actor, snapshotId: string): Promise<void> {
  const b = (await db.query("SELECT site_domain, site_type, created_at FROM backup_snapshot WHERE id = $1 AND source = 'website'", [snapshotId])).rows[0];
  if (!b || !config.sitesDir) throw new ApiError('not_found', 'Diesen Stand gibt es nicht mehr.');
  const inst = (await db.query(INSTANCE, [b.site_domain])).rows[0];
  if (!inst) throw new ApiError('validation', `Für ${b.site_domain} gibt es keine Instanz. Lege sie zuerst an und erstelle sie mit „Auf Server anlegen“.`);
  const target = await ops.target((await db.query('SELECT id, server_id, domain, application FROM instance WHERE id = $1', [inst.id])).rows[0]);
  if (target.type !== b.site_type) throw new ApiError('validation', `Die Instanz ${b.site_domain} ist heute vom Typ ${target.type === 'astro' ? 'Astro' : 'WordPress'}, die Sicherung nicht.`);
  if ((await sitesInStore(db)).some((x) => x.domain === b.site_domain && siteRestoreActive(x))) throw new ApiError('conflict', 'Diese Website wird gerade zurückgesetzt.');
  const id = randomUUID();
  try {
    await db.query("INSERT INTO site_restore (id, snapshot_id, instance_id, state, requested_by) VALUES ($1, $2, $3, 'queued', $4)", [id, snapshotId, inst.id, actor.user.id]);
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new ApiError('conflict', 'Diese Website wird gerade zurückgesetzt.');
    throw e;
  }
  await audit(db, actor, 'instance', inst.id, 'update', `Zurücksetzen auf den Stand vom ${iso(b.created_at).slice(0, 16).replace('T', ' ')} UTC gestartet (${b.site_domain})`);
  void follow(db, config, ops, actor, id, inst.id).catch(async (e) => {
    await db.query("UPDATE site_restore SET state = 'failed', finished_at = now(), error = $2 WHERE id = $1 AND state NOT IN ('succeeded','failed')", [id, (e instanceof ApiError || e instanceof Error ? e.message : 'Fehler').slice(0, 1000)]).catch(() => undefined);
    await rm(join(config.sitesDir!, restoreFileName(id)), { force: true }).catch(() => undefined);
  });
}
async function follow(db: Db, config: ServerConfig, ops: HostingOps, actor: Actor, id: string, instanceId: string): Promise<void> {
  const file = join(config.sitesDir!, restoreFileName(id));
  const until = Date.now() + FETCH_MAX_MS;
  let r: { state: string; sha256: string; bytes: string } | undefined;
  for (;;) {
    r = (await db.query('SELECT state, sha256, bytes FROM site_restore WHERE id = $1', [id])).rows[0];
    if (!r || r.state === 'failed') return;
    if (r.state === 'packed') break;
    if (Date.now() > until) throw new ApiError('unavailable', 'Der Sicherungsdienst hat den Stand nicht bereitgestellt.');
    await wait(siteStoreHooks.pollMs);
  }
  const ticket = openTicket(config, { get: { size: Number(r.bytes), read: async function* () { yield* createReadStream(file) as AsyncIterable<Buffer>; } } });
  const done = async (error: string | null) => {
    ticket.close();
    await rm(file, { force: true }).catch(() => undefined);
    await db.query('UPDATE site_restore SET state = $2, finished_at = now(), error = $3 WHERE id = $1', [id, error ? 'failed' : 'succeeded', error?.slice(0, 1000) ?? null]);
  };
  await db.query("UPDATE site_restore SET state = 'running' WHERE id = $1", [id]);
  try {
    await ops.startRestore(actor, instanceId, { transfer: { ...ticket.env, TRANSFER_SHA256: r.sha256, TRANSFER_SIZE: String(r.bytes) }, done });
  } catch (e) {
    await done(e instanceof ApiError ? e.message : 'Das Zurücksetzen liess sich nicht starten.');
  }
}
