/**
 * Websites mitsichern (Regel 186): Die App holt jede Tagessicherung vom Website-Server ab (site-backups/store.ts) und legt sie in
 * den Austauschordner. Hier wird sie ausgepackt und mit demselben Kopia in denselben Bucket gesichert, im Ordner sites/, je
 * Website ein Snapshot. Ausgepackt, weil Kopia nur so Gleiches nicht doppelt speichert und einzelne Dateien findbar sind.
 * Was vom Website-Server kommt, gilt als fremd: Links, Geräte und Pfade nach aussen werden nie befolgt.
 */
import { BACKUP_LOCK_DAYS, backupSafeError, KOPIA_RETENTION_ARGS } from '@cmx/contracts';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, mkdir, open, readdir, rm, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import type { KeyRing } from '../auth/keys';
import type { Db } from '../db/pool';
import { loadBackupSettings } from '../routes/backup';
import { exists, JobError, kopia, openRepo, run, type BackupEnv, type Kopia } from './kopia';

const LONG = 6 * 60 * 60_000;
const DOMAIN_RE = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** freier Platz, der auf dem Server immer bleibt */
const RESERVE = 2 * 1024 ** 3;
/** Dateien im Austauschordner */
export const copyFileName = (domain: string) => `eingang-${domain}.tar`;
export const restoreFileName = (id: string) => `ausgang-${id}.tar.zst`;

interface SiteSnap {
  id: string;
  domain: string;
  type: 'wordpress' | 'astro';
  at: string;
  size: number;
  files: number;
}
async function listSites(k: Kopia): Promise<SiteSnap[]> {
  let all: { id: string; startTime: string; tags?: Record<string, string>; rootEntry?: { summ?: { size?: number; files?: number } } }[];
  try {
    all = JSON.parse((await k.must(['snapshot', 'list', '--all', '--json'], 'Websites auflisten')).stdout || '[]');
  } catch (e) {
    throw e instanceof JobError ? e : new JobError('Snapshot-Liste von Kopia nicht lesbar.');
  }
  return all.flatMap((x) => {
    const domain = x.tags?.['tag:cmx-site'] ?? '';
    const type = x.tags?.['tag:cmx-type'];
    const at = x.tags?.['tag:cmx-stamp'] ?? '';
    if (!DOMAIN_RE.test(domain) || (type !== 'wordpress' && type !== 'astro')) return [];
    return [{ id: x.id, domain, type, at: Number.isNaN(Date.parse(at)) ? x.startTime : at, size: Number(x.rootEntry?.summ?.size ?? 0), files: Number(x.rootEntry?.summ?.files ?? 0) }];
  });
}
/** Anzeige an den Speicher angleichen (abgelaufene Stände, Neuinstallation, anderer Speicher) */
async function syncSites(k: Kopia, db: Db): Promise<void> {
  const list = await listSites(k);
  await db.query("DELETE FROM backup_snapshot WHERE source = 'website' AND NOT (id = ANY($1))", [list.map((x) => x.id)]);
  for (const x of list) await addSnapshot(db, x);
  // eine Website gilt nur so lange als gesichert, wie ihr Stand im Speicher liegt
  await db.query("UPDATE site_copy c SET saved_stamp = NULL, saved_at = NULL WHERE saved_stamp IS NOT NULL AND NOT EXISTS (SELECT 1 FROM backup_snapshot b WHERE b.source = 'website' AND b.site_domain = c.domain)");
}
const addSnapshot = (db: Db, x: SiteSnap) =>
  db.query("INSERT INTO backup_snapshot (id, source, site_domain, site_type, created_at, size_bytes, files) VALUES ($1, 'website', $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING", [x.id, x.domain, x.type, x.at, x.size, x.files]);

/** Ablage der Websites; verbindet sich beim ersten Mal und nach jedem Wechsel des Speichers von selbst */
export async function openSites(env: BackupEnv, db: Db, keys: KeyRing): Promise<Kopia> {
  const s = await loadBackupSettings(db);
  if (!s.connected) throw new JobError('Das Repository ist nicht verbunden.');
  const k = kopia(env, s, keys, 'sites');
  if ((await exists(k.dir)) && (await k.exec(['repository', 'status'])).code === 0) return k;
  await openRepo(k, s);
  await syncSites(k, db);
  return k;
}

const room = async (dir: string, need: number) => {
  const f = await statfs(dir);
  if (f.bavail * f.bsize < need + RESERVE) throw new JobError(`Auf dem CMX-Server ist zu wenig Platz frei (nötig etwa ${Math.ceil((need + RESERVE) / 1024 ** 3)} GB).`);
};
const plain = async (p: string) => (await lstat(p).catch(() => null))?.isFile() ?? false;
async function untar(file: string, target: string, zstd: boolean) {
  const r = await run('tar', [...(zstd ? ['--zstd'] : []), '-xf', file, '-C', target, '--no-same-owner', '--no-same-permissions', '--delay-directory-restore'], {}, LONG);
  if (r.code !== 0) throw new JobError(`Die Sicherung vom Website-Server lässt sich nicht auspacken: ${backupSafeError(r.stderr)}`);
}

/** Eingang → { db.sql, wp-content/ } bzw. { current/ } */
async function unpack(file: string, target: string, type: string) {
  const tmp = `${target}.tmp`;
  await rm(tmp, { recursive: true, force: true });
  await rm(target, { recursive: true, force: true });
  await mkdir(tmp, { recursive: true, mode: 0o700 });
  await mkdir(target, { recursive: true, mode: 0o700 });
  try {
    await untar(file, tmp, false);
    await rm(file, { force: true });
    const [item] = await readdir(tmp);
    if (!item) throw new JobError('Die Sicherung vom Website-Server ist leer.');
    if (type === 'wordpress') {
      if (!(await lstat(join(tmp, item))).isDirectory()) throw new JobError('Die Sicherung vom Website-Server ist unvollständig.');
      const sql = join(tmp, item, 'db.sql.zst');
      const content = join(tmp, item, 'wp-content.tar.zst');
      if (!(await plain(sql)) || !(await plain(content))) throw new JobError('Die Sicherung vom Website-Server ist unvollständig.');
      const r = await run('zstd', ['-d', '-q', '-f', sql, '-o', join(target, 'db.sql')], {}, LONG);
      if (r.code !== 0) throw new JobError('Die Datenbank in der Sicherung vom Website-Server ist beschädigt.');
      await rm(sql, { force: true });
      await untar(content, target, true);
    } else {
      if (!(await plain(join(tmp, item)))) throw new JobError('Die Sicherung vom Website-Server ist unvollständig.');
      await untar(join(tmp, item), target, true);
    }
    // nur Dateien, Ordner und Links (Kopia sichert Links als Links, nie ihr Ziel); alles für das spätere Aufräumen lesbar
    await run('find', [target, '!', '-type', 'f', '!', '-type', 'd', '!', '-type', 'l', '-delete'], {}, LONG);
    await run('chmod', ['-R', 'u+rwX', target], {}, LONG);
    await check(target, type);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
/** Ist das eine brauchbare Website? */
async function check(dir: string, type: string): Promise<void> {
  if (type === 'astro') {
    if (!(await plain(join(dir, 'current', 'index.html')))) throw new JobError('Die Startseite fehlt in der Sicherung.');
    return;
  }
  if (!(await lstat(join(dir, 'wp-content')).catch(() => null))?.isDirectory()) throw new JobError('Die Dateien der Website fehlen in der Sicherung.');
  if (!(await plain(join(dir, 'db.sql')))) throw new JobError('Die Datenbank fehlt in der Sicherung.');
  // mariadb-dump schreibt am Schluss „Dump completed“: fehlt es, ist der Abzug abgebrochen
  const h = await open(join(dir, 'db.sql'));
  try {
    const { size } = await h.stat();
    const b = Buffer.alloc(Math.min(size, 4096));
    await h.read(b, 0, b.length, size - b.length);
    if (!b.includes('Dump completed')) throw new JobError('Die Datenbank in der Sicherung ist unvollständig.');
  } finally {
    await h.close();
  }
}

/** Nächste abgeholte Tagessicherung in den Speicher, sonst einmal am Tag aufräumen. false = nichts zu tun */
export async function sitesTick(env: BackupEnv, db: Db, keys: KeyRing): Promise<boolean> {
  if (!env.sitesDir) return false;
  const c = (await db.query("SELECT domain, type, stamp FROM site_copy WHERE state = 'received' ORDER BY updated_at LIMIT 1")).rows[0] as { domain: string; type: 'wordpress' | 'astro'; stamp: Date } | undefined;
  if (!c) return maintain(env, db, keys);
  const file = join(env.sitesDir, copyFileName(c.domain));
  const dir = join(env.stateDir, 'websites', c.type, c.domain);
  const at = new Date(c.stamp).toISOString();
  const done = (sql: string, x: unknown[]) => db.query(`UPDATE site_copy SET ${sql}, updated_at = now() WHERE domain = $1 AND stamp = $2`, [c.domain, c.stamp, ...x]);
  try {
    if (!DOMAIN_RE.test(c.domain)) throw new JobError('Ungültige Domain.');
    if (!(await plain(file))) throw new JobError('Die abgeholte Sicherung ist nicht mehr da.');
    await mkdir(env.stateDir, { recursive: true });
    await room(env.stateDir, (await stat(file)).size * 4);
    const k = await openSites(env, db, keys);
    await unpack(file, dir, c.type);
    // Zeitpunkt der Tagessicherung, nicht des Ablegens: Danach zählt die Aufbewahrung ihre Tage und Monate
    const time = `${at.slice(0, 19).replace('T', ' ')} UTC`;
    const r = await k.must(['snapshot', 'create', dir, '--json', `--start-time=${time}`, `--end-time=${time}`, `--tags=cmx-site:${c.domain}`, `--tags=cmx-type:${c.type}`, `--tags=cmx-stamp:${at}`, `--description=Website ${c.domain}`], 'Website sichern', LONG);
    const m = JSON.parse(r.stdout.trim().split('\n').filter((l) => l.startsWith('{')).pop() ?? '{}') as { id?: string; rootEntry?: { summ?: { size?: number; files?: number; numFailed?: number } } };
    if (!m.id || m.rootEntry?.summ?.numFailed) throw new JobError('Nicht alle Dateien der Website liessen sich sichern.');
    // Kopia hat dabei womöglich einen älteren Stand abgelöst: nur anbieten, was wirklich da ist
    await syncSites(k, db);
    await done("state = 'saved', error = NULL, tries = 0, saved_stamp = stamp, saved_at = now()", []);
  } catch (e) {
    if (!(e instanceof JobError)) env.log?.(`[backup] ${(e as Error).stack ?? e}`);
    await done("state = 'failed', tries = tries + 1, error = $3", [(e instanceof JobError ? e.message : 'Interner Fehler im Sicherungsdienst.').slice(0, 1000)]);
  } finally {
    await rm(file, { force: true }).catch(() => undefined);
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
  return true;
}

/** Einmal am Tag: Abgelaufenes entfernen und die Löschsperre aller behaltenen Stände verlängern */
async function maintain(env: BackupEnv, db: Db, keys: KeyRing): Promise<boolean> {
  const due = (
    await db.query(
      `UPDATE site_store SET tried_at = now() WHERE id = 1 AND coalesce(maintained_at, 'epoch') < now() - interval '22 hours' AND coalesce(tried_at, 'epoch') < now() - interval '1 hour'
         AND EXISTS (SELECT 1 FROM backup_settings WHERE connected) AND EXISTS (SELECT 1 FROM backup_snapshot WHERE source = 'website')
         AND NOT EXISTS (SELECT 1 FROM site_copy WHERE state IN ('fetching','received')) RETURNING id`,
    )
  ).rowCount;
  if (!due) return false;
  try {
    const k = await openSites(env, db, keys);
    await k.must(['policy', 'set', '--global', ...KOPIA_RETENTION_ARGS[(await loadBackupSettings(db)).retention]], 'Aufbewahrung der Websites setzen');
    await k.must(['maintenance', 'run', '--full'], `Wartung der Websites und Verlängerung der Löschsperre (${BACKUP_LOCK_DAYS} Tage)`, LONG);
    await syncSites(k, db);
    await db.query('UPDATE site_store SET maintained_at = now(), error = NULL WHERE id = 1');
  } catch (e) {
    if (!(e instanceof JobError)) env.log?.(`[backup] ${(e as Error).stack ?? e}`);
    await db.query('UPDATE site_store SET error = $1 WHERE id = 1', [(e instanceof JobError ? e.message : 'Interner Fehler im Sicherungsdienst.').slice(0, 1000)]);
  }
  return true;
}

/** Früheren Stand für den Website-Server packen; geholt und eingespielt wird er von dort aus (store.ts, cmx-instance restore) */
export async function packTick(env: BackupEnv, db: Db, keys: KeyRing): Promise<boolean> {
  if (!env.sitesDir) return false;
  const r = (
    await db.query(
      `UPDATE site_restore SET state = 'packing' WHERE id = (SELECT id FROM site_restore WHERE state = 'queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING id, snapshot_id, (SELECT site_type FROM backup_snapshot WHERE id = snapshot_id) AS type, (SELECT size_bytes FROM backup_snapshot WHERE id = snapshot_id) AS size`,
    )
  ).rows[0] as { id: string; snapshot_id: string; type: string; size: string } | undefined;
  if (!r) return false;
  const dir = join(env.stateDir, 'websites-zurueck');
  const file = join(env.sitesDir, restoreFileName(r.id));
  try {
    const k = await openSites(env, db, keys);
    await fetchStand(env, k, r.snapshot_id, Number(r.size) * 2, dir);
    await check(dir, r.type);
    // Links bleiben weg: Der Website-Server nimmt in einem Archiv nur Dateien und Ordner an
    const list = await run('find', ['.', '-mindepth', '1', '(', '-type', 'f', '-o', '-type', 'd', ')', '-fprint0', `${dir}.liste`], {}, LONG, dir);
    const t = list.code ? list : await run('tar', ['--zstd', '--no-recursion', '--hard-dereference', '--transform', 's|^\\./||', '-cf', file, '--null', '--verbatim-files-from', '-T', `${dir}.liste`], {}, LONG, dir);
    if (t.code !== 0) throw new JobError(`Der Stand liess sich nicht packen: ${backupSafeError(t.stderr)}`);
    await run('chmod', ['0644', file], {}, 10_000);
    const sum = await new Promise<string>((resolve, reject) => {
      const h = createHash('sha256');
      createReadStream(file).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
    });
    // zwischendurch abgebrochen (CMX neu gestartet): nichts liegen lassen
    if (!(await db.query("UPDATE site_restore SET state = 'packed', sha256 = $2, bytes = $3 WHERE id = $1 AND state = 'packing'", [r.id, sum, (await stat(file)).size])).rowCount) await rm(file, { force: true });
  } catch (e) {
    if (!(e instanceof JobError)) env.log?.(`[backup] ${(e as Error).stack ?? e}`);
    await rm(file, { force: true }).catch(() => undefined);
    await db.query("UPDATE site_restore SET state = 'failed', finished_at = now(), error = $2 WHERE id = $1 AND state = 'packing'", [r.id, (e instanceof JobError ? e.message : 'Interner Fehler im Sicherungsdienst.').slice(0, 1000)]);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(`${dir}.liste`, { force: true });
  }
  return true;
}
async function fetchStand(env: BackupEnv, k: Kopia, snapshot: string, need: number, dir: string) {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await room(env.stateDir, need);
  await k.must(['snapshot', 'restore', snapshot, dir, '--skip-owners'], 'Website aus dem Speicher holen', LONG);
}

/** Teil der wöchentlichen Prüfung: Stichprobe aller Dateien und eine Website ganz zurückholen, reihum */
export async function verifySites(env: BackupEnv, db: Db, keys: KeyRing): Promise<string> {
  const n = Number((await db.query("SELECT count(DISTINCT site_domain) AS n FROM backup_snapshot WHERE source = 'website'")).rows[0].n);
  if (!env.sitesDir || !n) return '';
  const k = await openSites(env, db, keys);
  await k.must(['snapshot', 'verify', '--verify-files-percent=10'], 'Prüfung der Websites', LONG);
  const x = (
    await db.query(
      `SELECT id, site_domain, site_type, size_bytes FROM (
         SELECT DISTINCT ON (site_domain) id, site_domain, site_type, size_bytes, (SELECT max(probed_at) FROM backup_snapshot p WHERE p.site_domain = b.site_domain) AS probed
           FROM backup_snapshot b WHERE source = 'website' ORDER BY site_domain, created_at DESC) l
       ORDER BY probed NULLS FIRST, site_domain LIMIT 1`,
    )
  ).rows[0] as { id: string; site_domain: string; site_type: string; size_bytes: string } | undefined;
  if (!x) return '';
  const dir = join(env.stateDir, 'probe-website');
  try {
    await fetchStand(env, k, x.id, Number(x.size_bytes), dir);
    await check(dir, x.site_type);
    await db.query('UPDATE backup_snapshot SET probed_at = now() WHERE id = $1', [x.id]);
  } catch (e) {
    throw e instanceof JobError ? new JobError(`Probe der Website ${x.site_domain}: ${e.message}`) : e;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  return ` · ${n} ${n === 1 ? 'Website' : 'Websites'} im Speicher, ${x.site_domain} zur Probe zurückgeholt`;
}
