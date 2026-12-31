/**
 * Kopia-Sicherungsdienst wie Altversion (docs/backup/architecture.md): fester Auftragsvertrag über die Datenbank,
 * Aufträge mit FOR UPDATE SKIP LOCKED, native PostgreSQL-Sicherung (pg_dump), Pocket-ID-SQLite über die
 * Online-Backup-Funktion, Dateiablage und RustDesk-Schlüssel als Kopia-Snapshots mit Lauf-Tag.
 * Geheimnisse nur über die Prozessumgebung (nie als Argument), Fehlertexte ohne Zugangsdaten.
 */
import { BACKUP_EXTRACT_MAX_BYTES, BACKUP_LOCK_DAYS, BACKUP_VERIFY_DAYS, backupSafeError, backupScheduleDue, isBackupEntryName, KOPIA_RETENTION_ARGS } from '@cmx/contracts';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rm, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { applyRegion, loadRegion } from '../region';
import { decField, type KeyRing } from '../auth/keys';
import { createPool, withTx, type Db } from '../db/pool';
import { enqueueBackupJob, loadBackupSettings, PASSWORD_AAD, SECRET_AAD, type SettingsRow } from '../routes/backup';
import { ACCESS_FILE, openAccess } from './access';
import { ensureBucket, ensureCleanup, hiddenObject, proveLock, S3Error, type S3Target } from './s3';

export interface BackupEnv {
  kopiaBin: string;
  /** privates Arbeitsverzeichnis (Kopia-Konfiguration, Cache, Staging) */
  stateDir: string;
  /** Quellen, die gesichert werden, sofern vorhanden */
  storageDir: string;
  pocketIdDir: string | null;
  rustdeskDir: string | null;
  /** Export der Zusatzdienste (deploy/services/export.sh); null/fehlend = keiner */
  servicesDir?: string | null;
  /** Instanzschlüssel, nur zum Prüfen des verschlossenen Fachs bei der Probe */
  instanceKey?: Buffer | null;
  /** Wiederherstellung aus einem früheren Stand des Speichers (ISO-Zeit), falls dort jemand gelöscht hat */
  pointInTime?: string | null;
  /** Datenbankverbindung für pg_dump/pg_restore */
  databaseUrl: string;
  /** Nur Tests: lokales Kopia-Dateisystem-Repository statt S3 */
  filesystemRepo?: string | null;
  /** Nur lokale Abnahme: S3 ohne TLS (z. B. SeaweedFS) */
  allowHttp?: boolean;
  /** Testersatz für pg_dump */
  dump?: (file: string) => Promise<void>;
  log?: (m: string) => void;
}

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function run(cmd: string, args: string[], env: Record<string, string>, timeoutMs: number, cwd?: string): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env: { PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin', HOME: env.HOME ?? '/tmp', ...env }, cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const cap = (s: string, d: Buffer) => (s.length < 4_000_000 ? s + d.toString('utf8') : s);
    child.stdout.on('data', (d: Buffer) => (stdout = cap(stdout, d)));
    child.stderr.on('data', (d: Buffer) => (stderr = cap(stderr, d)));
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: 127, stdout, stderr: `${cmd}: ${(e as Error).message}` });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

/** Wie run, aber stdout als Bytes mit Obergrenze (Dateiinhalt aus einem Snapshot) */
function runBytes(cmd: string, args: string[], env: Record<string, string>, timeoutMs: number, maxBytes: number): Promise<{ code: number; stdout: Buffer; stderr: string; tooLarge: boolean }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env: { PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin', HOME: env.HOME ?? '/tmp', ...env }, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      size += d.length;
      if (size > maxBytes) {
        tooLarge = true;
        child.kill('SIGKILL');
      } else chunks.push(d);
    });
    child.stderr.on('data', (d: Buffer) => (stderr = stderr.length < 100_000 ? stderr + d.toString('utf8') : stderr));
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ code: 127, stdout: Buffer.alloc(0), stderr: `${cmd}: ${(e as Error).message}`, tooLarge });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stdout: Buffer.concat(chunks), stderr, tooLarge });
    });
  });
}

class JobError extends Error {}

/** Zugriff auf Kopia mit entschlüsselten Zugangsdaten (nur Umgebung) */
function kopia(env: BackupEnv, s: SettingsRow, keys: KeyRing) {
  const password = s.repo_password ? decField(keys.sharedKey(), ...PASSWORD_AAD, s.repo_password) : '';
  const secret = s.secret_key ? decField(keys.sharedKey(), ...SECRET_AAD, s.secret_key) : '';
  const k = join(env.stateDir, 'kopia');
  const procEnv: Record<string, string> = {
    KOPIA_PASSWORD: password,
    AWS_ACCESS_KEY_ID: s.access_key_id,
    AWS_SECRET_ACCESS_KEY: secret,
    KOPIA_CONFIG_PATH: join(k, 'repository.config'),
    KOPIA_CACHE_DIRECTORY: join(k, 'cache'),
    KOPIA_LOG_DIR: join(k, 'logs'),
    KOPIA_CHECK_FOR_UPDATES: 'false',
    HOME: k,
  };
  const secrets = [password, secret];
  const exec = async (args: string[], timeoutMs = 30 * 60_000) => run(env.kopiaBin, args, procEnv, timeoutMs);
  const bytes = async (args: string[], maxBytes: number, timeoutMs = 10 * 60_000) => runBytes(env.kopiaBin, args, procEnv, timeoutMs, maxBytes);
  const must = async (args: string[], what: string, timeoutMs?: number) => {
    const r = await exec(args, timeoutMs);
    if (r.code !== 0) throw new JobError(`${what} fehlgeschlagen: ${backupSafeError(r.stderr || r.stdout, secrets) || `Code ${r.code}`}`);
    return r;
  };
  const storage = (): string[] => {
    if (env.filesystemRepo) return ['filesystem', `--path=${env.filesystemRepo}`];
    const a = ['s3', `--bucket=${s.bucket}`, `--endpoint=${s.endpoint}`];
    if (s.prefix) a.push(`--prefix=${s.prefix}`);
    if (s.region) a.push(`--region=${s.region}`);
    if (env.allowHttp) a.push('--disable-tls');
    return a;
  };
  const s3: S3Target | null = env.filesystemRepo ? null : { endpoint: s.endpoint, region: s.region, bucket: s.bucket, accessKeyId: s.access_key_id, secretKey: secret, insecure: env.allowHttp };
  return { exec, must, bytes, storage, secrets, s3, dir: k };
}

// Passwort nie im Repository-Config bzw. Schlüsselbund speichern – nur über die Umgebung (KOPIA_PASSWORD)
const IDENTITY = ['--override-hostname=cmx-one', '--override-username=backup', '--no-persist-credentials'];

interface KopiaSnap {
  id: string;
  startTime: string;
  tags?: Record<string, string>;
  rootEntry?: { summ?: { size?: number; files?: number } };
}
const SOURCES = ['database', 'storage', 'pocket-id', 'rustdesk', 'services'];
/** Am Tag der Installation gibt es noch keinen nächtlichen Export: Das muss dabeistehen, sonst wiegt es in falscher Sicherheit. */
const NO_SERVICES = ' · noch ohne Zugangsdaten und Zusatzdienste, für einen neuen Server reicht erst die Sicherung der nächsten Nacht';

/** CMX-Snapshots (mit Lauf- und Quellen-Tag) direkt aus dem Repository */
async function listCmxSnapshots(k: ReturnType<typeof kopia>): Promise<(KopiaSnap & { run: string; source: string })[]> {
  const r = await k.must(['snapshot', 'list', '--all', '--json'], 'Snapshots auflisten');
  let all: KopiaSnap[] = [];
  try {
    all = JSON.parse(r.stdout || '[]');
  } catch {
    throw new JobError('Snapshot-Liste von Kopia nicht lesbar.');
  }
  return all
    .map((x) => ({ ...x, run: x.tags?.['tag:cmx-run'] ?? '', source: x.tags?.['tag:cmx-source'] ?? '' }))
    .filter((x) => /^[0-9a-f-]{36}$/.test(x.run) && SOURCES.includes(x.source));
}
/** Katalog aus dem Repository ergänzen (z. B. nach Neuinstallation oder Wiederherstellung) */
async function syncCatalog(k: ReturnType<typeof kopia>, db: Db): Promise<number> {
  let n = 0;
  for (const x of await listCmxSnapshots(k)) {
    const job = (await db.query('SELECT 1 FROM backup_job WHERE id = $1', [x.run])).rowCount ? x.run : null;
    const res = await db.query('INSERT INTO backup_snapshot (id, job_id, source, created_at, size_bytes, files) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING', [
      x.id,
      job,
      x.source,
      x.startTime,
      Number(x.rootEntry?.summ?.size ?? 0),
      Number(x.rootEntry?.summ?.files ?? 0),
    ]);
    n += res.rowCount ?? 0;
  }
  return n;
}

/** Meldungen des Speichers sind schon verständlich und ohne Geheimnisse */
const s3Step = <T>(p: Promise<T>): Promise<T> =>
  p.catch((e) => {
    throw e instanceof S3Error ? new JobError(e.message) : e;
  });

/** Vom Speicher abgelaufene Stände auch aus der Anzeige nehmen */
async function pruneCatalog(k: ReturnType<typeof kopia>, db: Db) {
  const ids = (await listCmxSnapshots(k)).map((x) => x.id);
  if (ids.length) await db.query('DELETE FROM backup_snapshot WHERE NOT (id = ANY($1))', [ids]);
}

async function connectRepo(env: BackupEnv, db: Db, keys: KeyRing): Promise<string> {
  const s = await loadBackupSettings(db);
  const k = kopia(env, s, keys);
  // Immer mit leerer Konfiguration und leerem Cache verbinden: Kopia hält die Repository-Beschreibung im Cache; nach einem
  // Wechsel von Bucket/Präfix würden sonst Indexdaten mit dem Schlüssel des vorherigen Repositorys geschrieben.
  await rm(k.dir, { recursive: true, force: true });
  await mkdir(k.dir, { recursive: true, mode: 0o700 });
  const notes: string[] = [];
  if (k.s3) {
    if ((await s3Step(ensureBucket(k.s3, s.object_lock))).created) notes.push(`Bucket «${s.bucket}» angelegt`);
    if (s.object_lock) {
      await s3Step(proveLock(k.s3, s.prefix));
      await db.query('UPDATE backup_settings SET lock_proved_at = now() WHERE id = 1 AND version = $1', [s.version]);
      notes.push(`Löschsperre geprüft (${BACKUP_LOCK_DAYS} Tage)`);
      if (!(await s3Step(ensureCleanup(k.s3, s.prefix)))) notes.push('Achtung: Alte Versionen räumt der Speicher nicht selbst weg, der Platzbedarf wächst');
    }
  }
  const lock = s.object_lock && k.s3 ? ['--retention-mode=COMPLIANCE', `--retention-period=${BACKUP_LOCK_DAYS * 24}h`] : [];
  let created = false;
  const c = await k.exec(['repository', 'connect', ...k.storage(), ...IDENTITY]);
  if (c.code !== 0) {
    if (!/not initialized/i.test(c.stderr)) throw new JobError(`Repository verbinden fehlgeschlagen: ${backupSafeError(c.stderr, k.secrets)}`);
    // Nie über gelöschte Sicherungen hinweg neu beginnen: Hinter der Löschmarke sind sie noch da
    if (k.s3 && (await s3Step(hiddenObject(k.s3, `${s.prefix}kopia.repository`))))
      throw new JobError('Die Sicherungen in diesem Speicher wurden gelöscht, sind dank der Löschsperre aber noch vorhanden. Bitte nichts neu einrichten, sondern die Person beiziehen, die diesen Server betreut.');
    await k.must(['repository', 'create', ...k.storage(), ...IDENTITY, ...lock], 'Repository anlegen');
    created = true;
  } else if (lock.length) await k.must(['repository', 'set-parameters', ...lock], 'Löschsperre einschalten');
  await k.must(['policy', 'set', '--global', '--compression=zstd-fastest', ...KOPIA_RETENTION_ARGS[s.retention]], 'Aufbewahrung setzen');
  await k.must(['maintenance', 'set', '--full-interval=24h', `--extend-object-locks=${lock.length ? 'true' : 'false'}`], 'Wartung einrichten');
  await db.query('UPDATE backup_settings SET connected = true WHERE id = 1 AND version = $1', [s.version]);
  const tail = notes.length ? ` · ${notes.join(' · ')}` : '';
  if (created) {
    // neues Repository: bisherige Katalogeinträge gehören zu einem anderen Repository
    await db.query('DELETE FROM backup_snapshot');
    return `Repository angelegt und verbunden${tail}`;
  }
  const found = await syncCatalog(k, db);
  return `Repository verbunden${found ? ` (${found} vorhandene Snapshots übernommen)` : ''}${tail}`;
}

/** Nur lesend verbinden (Wiederherstellung, Liste der Läufe): legt nie etwas an, auf Wunsch mit einem früheren Stand des Speichers */
async function openReadonly(env: BackupEnv, s: SettingsRow, keys: KeyRing): Promise<ReturnType<typeof kopia>> {
  const k = kopia({ ...env, stateDir: join(env.stateDir, 'lesen') }, s, keys);
  await rm(k.dir, { recursive: true, force: true });
  await mkdir(k.dir, { recursive: true, mode: 0o700 });
  await k.must(['repository', 'connect', ...k.storage(), ...IDENTITY, '--readonly', ...(env.pointInTime && k.s3 ? [`--point-in-time=${env.pointInTime}`] : [])], 'Repository öffnen');
  return k;
}

/** Dateibaum kopieren; SQLite-Datenbanken über die Online-Backup-Funktion (konsistent trotz laufendem Pocket ID) */
async function copyTree(src: string, dst: string, sqlite: (from: string, to: string) => Promise<void>) {
  await mkdir(dst, { recursive: true });
  for (const e of await readdir(src, { withFileTypes: true })) {
    const from = join(src, e.name);
    const to = join(dst, e.name);
    if (e.isDirectory()) await copyTree(from, to, sqlite);
    else if (e.isFile()) {
      if (/\.db-(wal|shm)$/.test(e.name)) continue;
      if (/\.db$/.test(e.name)) await sqlite(from, to);
      else await copyFile(from, to);
    }
  }
}

const exists = (p: string | null) => (p ? stat(p).then(() => true, () => false) : Promise.resolve(false));

async function backupRun(env: BackupEnv, db: Db, keys: KeyRing, jobId: string): Promise<string> {
  const s = await loadBackupSettings(db);
  const k = kopia(env, s, keys);
  if ((await k.exec(['repository', 'status'])).code !== 0) await connectRepo(env, db, keys);
  await k.must(['policy', 'set', '--global', ...KOPIA_RETENTION_ARGS[s.retention]], 'Aufbewahrung setzen');
  const staging = join(env.stateDir, 'staging');
  const sources: { source: string; path: string }[] = [];
  // 1. Datenbank: nativer Dump im Custom-Format
  const dbDir = join(staging, 'database');
  await rm(dbDir, { recursive: true, force: true });
  await mkdir(dbDir, { recursive: true, mode: 0o700 });
  if (env.dump) await env.dump(join(dbDir, 'cmx.dump'));
  else {
    const r = await run('pg_dump', ['--format=custom', '--no-owner', `--file=${join(dbDir, 'cmx.dump')}`, `--dbname=${env.databaseUrl}`], {}, 60 * 60_000);
    if (r.code !== 0) throw new JobError(`Datenbanksicherung fehlgeschlagen: ${backupSafeError(r.stderr, [env.databaseUrl])}`);
  }
  sources.push({ source: 'database', path: dbDir });
  // 2. Dateiablage (ohne temporäre Uploads)
  if (await exists(env.storageDir)) {
    await k.must(['policy', 'set', env.storageDir, '--add-ignore=tmp/'], 'Ausnahmen setzen');
    sources.push({ source: 'storage', path: env.storageDir });
  }
  // 3. Pocket ID (SQLite online gesichert)
  if (await exists(env.pocketIdDir)) {
    const pid = join(staging, 'pocket-id');
    await rm(pid, { recursive: true, force: true });
    await copyTree(env.pocketIdDir!, pid, async (from, to) => {
      const r = await run('sqlite3', [from, `.backup '${to.replace(/'/g, "''")}'`], {}, 10 * 60_000);
      if (r.code !== 0) throw new JobError(`Pocket-ID-Datenbank konnte nicht gesichert werden: ${backupSafeError(r.stderr)}`);
    });
    sources.push({ source: 'pocket-id', path: pid });
  }
  // 4. RustDesk-Serverschlüssel
  if (await exists(env.rustdeskDir)) sources.push({ source: 'rustdesk', path: env.rustdeskDir! });
  // 5. Zusatzdienste: fertiger Export (Datenbank-Abzüge, Volumes, Zugangsdaten verschlüsselt mit dem Instanzschlüssel)
  const exported = async () => (env.servicesDir ? readFile(join(env.servicesDir, 'EXPORTED_AT'), 'utf8').then((x) => x.trim(), () => '') : '');
  let problem = '';
  let stamp = await exported();
  if (stamp && (await exists(join(env.servicesDir!, 'SHA256SUMS')))) {
    sources.push({ source: 'services', path: env.servicesDir! });
    if (!(Date.now() - Date.parse(stamp) < SERVICES_STALE_HOURS * 3600_000)) problem = `Die Daten der Zusatzdienste sind veraltet (Stand ${stamp.slice(0, 10)}): Ihr nächtlicher Export läuft nicht.`;
    else if (!(await exists(join(env.servicesDir!, ACCESS_FILE)))) problem = 'Die verschlüsselten Zugangsdaten des Servers fehlen im Export der Zusatzdienste.';
  } else if (env.servicesDir) {
    // Ganz neue Installation: Der erste Export kommt in der Nacht
    const young = (await db.query("SELECT coalesce(max(applied_at), now()) > now() - make_interval(hours => $1) AS y FROM schema_migration", [SERVICES_STALE_HOURS])).rows[0].y;
    if (!young) problem = 'Die Zusatzdienste fehlen in der Sicherung: Ihr nächtlicher Export läuft nicht.';
  }

  let size = 0;
  let files = 0;
  const snapshot = async (src: { source: string; path: string }) => {
    const r = await k.must(['snapshot', 'create', src.path, '--json', `--tags=cmx-run:${jobId}`, `--tags=cmx-source:${src.source}`, `--description=CMX One ${src.source}`], `Snapshot ${src.source}`, 6 * 60 * 60_000);
    let m: { id?: string; startTime?: string; rootEntry?: { summ?: { size?: number; files?: number; numFailed?: number } } };
    try {
      m = JSON.parse(r.stdout.trim().split('\n').filter((l) => l.startsWith('{')).pop() ?? '{}');
    } catch {
      throw new JobError(`Snapshot ${src.source}: Antwort von Kopia nicht lesbar.`);
    }
    if (!m.id) throw new JobError(`Snapshot ${src.source}: keine Snapshot-ID erhalten.`);
    if (m.rootEntry?.summ?.numFailed) throw new JobError(`Snapshot ${src.source}: ${m.rootEntry.summ.numFailed} Einträge nicht lesbar.`);
    return m;
  };
  for (const src of sources) {
    let m = await snapshot(src);
    // Während des Sicherns kam ein neuer Export: alt und neu wären gemischt, darum nochmals
    if (src.source === 'services' && (await exported()) !== stamp) {
      const mixed = m.id!;
      stamp = await exported();
      m = await snapshot(src);
      await k.must(['snapshot', 'delete', mixed, '--delete'], 'Unvollständigen Stand entfernen');
    }
    const sz = Number(m.rootEntry?.summ?.size ?? 0);
    const fl = Number(m.rootEntry?.summ?.files ?? 0);
    size += sz;
    files += fl;
    await db.query('INSERT INTO backup_snapshot (id, job_id, source, created_at, size_bytes, files) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING', [m.id, jobId, src.source, m.startTime ?? new Date().toISOString(), sz, fl]);
  }
  await rm(dbDir, { recursive: true, force: true });
  await rm(join(staging, 'pocket-id'), { recursive: true, force: true });
  // Volle Wartung nach jeder Sicherung: räumt auf und verlängert die Löschsperre aller Stände, die noch gebraucht werden
  await k.must(['maintenance', 'run', '--full'], 'Sicherung gespeichert, aber Wartung und Verlängerung der Löschsperre', 6 * 60 * 60_000);
  await pruneCatalog(k, db);
  if (problem) throw new JobError(`Datenbank und Dateien sind gesichert. ${problem}`);
  return `${sources.length} Snapshots (${sources.map((x) => x.source).join(', ')}), ${files} Dateien, ${(size / 1024 / 1024).toFixed(1)} MB${sources.some((x) => x.source === 'services') ? '' : NO_SERVICES}`;
}

const SERVICES_STALE_HOURS = 48;

async function verifyRun(env: BackupEnv, db: Db, keys: KeyRing): Promise<string> {
  const s = await loadBackupSettings(db);
  const k = kopia(env, s, keys);
  if ((await k.exec(['repository', 'status'])).code !== 0) await connectRepo(env, db, keys);
  await k.must(['snapshot', 'verify', '--verify-files-percent=10'], 'Prüfung', 6 * 60 * 60_000);
  let lock = '';
  if (k.s3 && s.object_lock) {
    await s3Step(proveLock(k.s3, s.prefix));
    await db.query('UPDATE backup_settings SET lock_proved_at = now() WHERE id = 1 AND version = $1', [s.version]);
    lock = ' · Löschsperre wirkt';
  }
  return `${await rehearse(env, db, keys)} · 10 % aller Dateien im Speicher gelesen${lock}`;
}

/** Beim Start des Dienstes: Es gibt nur einen, ein noch laufender Auftrag gehört also zu einem abgestürzten Vorgänger und hielte alle weiteren auf. */
export const releaseOrphans = async (db: Db) => {
  for (const t of ['backup_job', 'backup_request']) await db.query(`UPDATE ${t} SET state = 'failed', finished_at = now(), error = 'Der Sicherungsdienst wurde unterbrochen.' WHERE state = 'running'`);
};
/** Nach dem Zurückspielen: Die Sicherung entstand mitten in ihrem eigenen Lauf, er steht darin als laufend. Auch in deploy/cmx.sh (restore). */
export const dropRestoredJobs = async (db: Db) => {
  for (const t of ['backup_job', 'backup_request']) await db.query(`DELETE FROM ${t} WHERE state IN ('queued','running')`);
};

/** Lebenszeichen, Zeitplan, abgebrochene Läufe, nächster Auftrag. false = nichts zu tun */
export async function backupTick(env: BackupEnv, db: Db, keys: KeyRing, now = new Date()): Promise<boolean> {
  const version = (await run(env.kopiaBin, ['--version'], {}, 10_000)).stdout.split(/\s/)[0] ?? '';
  await db.query('INSERT INTO backup_worker (id, seen_at, kopia_version) VALUES (1, now(), $1) ON CONFLICT (id) DO UPDATE SET seen_at = now(), kopia_version = $1', [version]);
  await db.query("UPDATE backup_job SET state = 'failed', finished_at = now(), error = 'Der Sicherungsdienst wurde unterbrochen.' WHERE state = 'running' AND lease_until < now()");
  const s = await loadBackupSettings(db);
  applyRegion(await loadRegion(db)); // eigener Dienst: Zeitplan nach der aktuellen Zeitzone der Installation
  if (s.schedule_enabled && s.connected) {
    const last = (await db.query("SELECT created_at FROM backup_job WHERE scheduled AND kind = 'backup' ORDER BY created_at DESC LIMIT 1")).rows[0];
    if (backupScheduleDue(now, s.schedule_time, last ? new Date(last.created_at) : null)) await enqueueBackupJob(db, 'backup', null, true).catch(() => undefined);
    else if (await verifyDue(db)) await enqueueBackupJob(db, 'verify', null, true).catch(() => undefined);
  }
  // G01: Auflistungen und Dateibereitstellungen sind kurz – vor langen Sicherungsaufträgen
  if (await requestTick(env, db, keys)) return true;
  const job = (
    await db.query(
      `UPDATE backup_job SET state = 'running', started_at = now(), lease_until = now() + interval '8 hours'
       WHERE id = (SELECT id FROM backup_job WHERE state = 'queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
    )
  ).rows[0];
  if (!job) return false;
  try {
    const msg = job.kind === 'connect' ? await connectRepo(env, db, keys) : job.kind === 'backup' ? await backupRun(env, db, keys, job.id) : await verifyRun(env, db, keys);
    await db.query("UPDATE backup_job SET state = 'succeeded', finished_at = now(), message = $2, lease_until = NULL WHERE id = $1", [job.id, msg]);
  } catch (e) {
    const text = e instanceof JobError ? e.message : 'Interner Fehler im Sicherungsdienst.';
    if (!(e instanceof JobError)) env.log?.(`[backup] ${(e as Error).stack ?? e}`);
    await db.query("UPDATE backup_job SET state = 'failed', finished_at = now(), error = $2, lease_until = NULL WHERE id = $1", [job.id, text.slice(0, 1000)]);
  }
  return true;
}

/* ------------------------------------------------------------------ Probe des Zurückspielens (Regel 183) */
/** Einmal je Woche, sobald eine Sicherung geklappt hat; nach einem Fehlschlag am nächsten Tag nochmals */
async function verifyDue(db: Db): Promise<boolean> {
  return (
    await db.query(
      `SELECT EXISTS (SELECT 1 FROM backup_job WHERE kind = 'backup' AND state = 'succeeded' AND finished_at > now() - interval '36 hours')
          AND NOT EXISTS (SELECT 1 FROM backup_job WHERE kind = 'verify' AND state = 'succeeded' AND created_at > now() - make_interval(days => $1))
          AND NOT EXISTS (SELECT 1 FROM backup_job WHERE kind = 'verify' AND created_at > now() - interval '20 hours')
          AND NOT EXISTS (SELECT 1 FROM backup_job WHERE state IN ('queued','running')) AS due`,
      [BACKUP_VERIFY_DAYS],
    )
  ).rows[0].due;
}

const fileSha = (p: string) =>
  new Promise<string>((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(p).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });

/** eigene, wegwerfbare Datenbank der Probe – nie die echte */
const PROBE_DB = 'cmx_sicherungsprobe';

/**
 * Den neusten Stand aus dem Speicher holen und in getrennter Umgebung zurückspielen: Datenbank in eine eigene Datenbank,
 * Dateien in einen eigenen Ordner. Bestanden nur, wenn sich Tresorschlüssel und Zugangsdaten mit dem Instanzschlüssel
 * öffnen lassen und jede Datei der Dateiablage da ist. Danach wird alles wieder gelöscht.
 */
export async function rehearse(env: BackupEnv, db: Db, keys: KeyRing): Promise<string> {
  const k = await openReadonly(env, await loadBackupSettings(db), keys);
  const target = join(env.stateDir, 'probe');
  const url = new URL(env.databaseUrl);
  if (url.pathname.slice(1) === PROBE_DB) throw new JobError('Probe: Die Datenbank der Probe darf nicht die echte sein.');
  const admin = new URL(url);
  admin.pathname = '/postgres';
  url.pathname = `/${PROBE_DB}`;
  const sql = async (q: string) => {
    const r = await run('psql', [`--dbname=${admin.toString()}`, '-v', 'ON_ERROR_STOP=1', '-c', q], {}, 10 * 60_000);
    if (r.code !== 0) throw new JobError(`Probe: ${backupSafeError(r.stderr, [env.databaseUrl])}`);
  };
  const cleanup = async () => {
    await rm(target, { recursive: true, force: true });
    await rm(k.dir, { recursive: true, force: true });
    await sql(`DROP DATABASE IF EXISTS "${PROBE_DB}" WITH (FORCE)`);
  };
  try {
    await rm(target, { recursive: true, force: true });
    await mkdir(target, { recursive: true, mode: 0o700 });
    const list = await listCmxSnapshots(k);
    // abgebrochene Läufe zählen nicht: der neuste Lauf mit Datenbank und Dateiablage
    const last = list.filter((x) => x.source === 'database' && list.some((y) => y.run === x.run && y.source === 'storage')).sort((a, b) => b.startTime.localeCompare(a.startTime))[0];
    if (!last) throw new JobError('Probe: Im Speicher liegt noch keine vollständige Sicherung.');
    const snaps = list.filter((x) => x.run === last.run);
    const need = snaps.reduce((n, x) => n + Number(x.rootEntry?.summ?.size ?? 0), 0);
    const fs = await statfs(target);
    if (fs.bavail * fs.bsize < need * 2 + 1024 ** 3) throw new JobError(`Probe: Auf dem Server ist zu wenig Platz frei (nötig etwa ${Math.ceil((need * 2) / 1024 ** 3) + 1} GB).`);
    for (const x of snaps) await k.must(['snapshot', 'restore', x.id, join(target, x.source)], `Probe: ${x.source} zurückholen`, 6 * 60 * 60_000);
    const done: string[] = [];
    // 1. Datenbank samt Schlüsseln der Benutzer (öffnen nur mit dem Instanzschlüssel)
    await sql(`DROP DATABASE IF EXISTS "${PROBE_DB}" WITH (FORCE)`);
    await sql(`CREATE DATABASE "${PROBE_DB}"`);
    const r = await run('pg_restore', ['--no-owner', '--exit-on-error', `--dbname=${url.toString()}`, join(target, 'database', 'cmx.dump')], {}, 2 * 60 * 60_000);
    if (r.code !== 0) throw new JobError(`Probe: Datenbank nicht lesbar: ${backupSafeError(r.stderr, [env.databaseUrl, url.toString()])}`);
    const probe = createPool(url.toString(), 1);
    try {
      const users = (await probe.query('SELECT user_id FROM user_key')).rows as { user_id: string }[];
      for (const u of users)
        await keys.userKey(probe, u.user_id).catch(() => {
          throw new JobError('Probe: Der Tresor in der Sicherung lässt sich mit dem Instanzschlüssel dieses Servers nicht öffnen.');
        });
      done.push(`Datenbank samt Tresor (${users.length} Benutzer)`);
      // 2. Dateiablage: jede Datei, die die Datenbank kennt und die auf dem Server liegt, muss auch in der Sicherung sein
      const files = (await probe.query('SELECT storage_key FROM file WHERE deleted_at IS NULL')).rows as { storage_key: string }[];
      let missing = 0;
      let found = 0;
      for (const f of files) {
        const rel = join('objects', f.storage_key.slice(0, 2), f.storage_key);
        if (await exists(join(target, 'storage', rel))) found++;
        else if (await exists(join(env.storageDir, rel))) missing++;
      }
      if (missing) throw new JobError(`Probe: ${missing} von ${files.length} Dateien fehlen in der Sicherung.`);
      done.push(`${found} Dateien`);
    } finally {
      await probe.end();
    }
    // 3. Anmeldung (Pocket ID)
    if (snaps.some((x) => x.source === 'pocket-id')) {
      for (const f of (await readdir(join(target, 'pocket-id'), { recursive: true })).filter((x) => /\.db$/.test(x))) {
        const c = await run('sqlite3', [join(target, 'pocket-id', f), 'PRAGMA integrity_check'], {}, 10 * 60_000);
        if (c.code !== 0 || c.stdout.trim() !== 'ok') throw new JobError('Probe: Die Datenbank der Anmeldung (Pocket ID) ist in der Sicherung beschädigt.');
      }
      done.push('Anmeldung');
    }
    // 4. Zusatzdienste und Zugangsdaten
    if (snaps.some((x) => x.source === 'services')) {
      const dir = join(target, 'services');
      const sums = (await readFile(join(dir, 'SHA256SUMS'), 'utf8')).split('\n').map((l) => /^([0-9a-f]{64}) [ *](.+)$/.exec(l)).filter((m) => m !== null);
      for (const m of sums) if ((await fileSha(join(dir, m[2]!)).catch(() => '')) !== m[1]) throw new JobError(`Probe: ${m[2]} der Zusatzdienste ist in der Sicherung beschädigt.`);
      const access = await readFile(join(dir, ACCESS_FILE)).catch(() => null);
      if (!access) throw new JobError('Probe: Die verschlüsselten Zugangsdaten des Servers fehlen in der Sicherung.');
      if (env.instanceKey && !openAccess(access, env.instanceKey)) throw new JobError('Probe: Die Zugangsdaten in der Sicherung lassen sich mit dem Instanzschlüssel dieses Servers nicht öffnen.');
      done.push(`${sums.length} Teile der Zusatzdienste`, 'Zugangsdaten');
    }
    return `Zurückspielen geprobt, Stand vom ${last.startTime.slice(0, 10).split('-').reverse().join('.')}: ${done.join(', ')}${snaps.some((x) => x.source === 'services') ? '' : NO_SERVICES}`;
  } finally {
    await cleanup().catch((e) => env.log?.(`[backup] Probe aufräumen: ${backupSafeError((e as Error).message, [env.databaseUrl])}`));
  }
}

/* ------------------------------------------------------------------ G01 einzelne Dateien aus einer Sicherung */
const OBJ_RE = /^[A-Za-z0-9]{1,128}$/;
interface KopiaDirEntry {
  name?: string;
  type?: string;
  size?: number;
  mtime?: string;
  obj?: string;
}
/** Einen Auftrag (Ordner auflisten bzw. Datei bereitstellen) abarbeiten; veraltete Inhalte nach einer Stunde löschen */
export async function requestTick(env: BackupEnv, db: Db, keys: KeyRing): Promise<boolean> {
  await db.query("UPDATE backup_request SET state = 'failed', finished_at = now(), error = 'Der Sicherungsdienst wurde unterbrochen.' WHERE state = 'running' AND lease_until < now()");
  await db.query("DELETE FROM backup_request WHERE created_at < now() - interval '1 hour'");
  const req = (
    await db.query(
      `UPDATE backup_request SET state = 'running', lease_until = now() + interval '15 minutes'
       WHERE id = (SELECT id FROM backup_request WHERE state = 'queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,
    )
  ).rows[0];
  if (!req) return false;
  try {
    const s = await loadBackupSettings(db);
    const k = kopia(env, s, keys);
    if ((await k.exec(['repository', 'status'])).code !== 0) throw new JobError('Das Repository ist nicht verbunden.');
    let obj: string | undefined = req.object_id ?? undefined;
    if (!obj) {
      const snap = (await listCmxSnapshots(k)).find((x) => x.id === req.snapshot_id) as (KopiaSnap & { rootEntry?: { obj?: string } }) | undefined;
      obj = snap?.rootEntry?.obj;
      if (!obj) throw new JobError('Snapshot nicht mehr im Repository vorhanden.');
    }
    if (!OBJ_RE.test(obj)) throw new JobError('Ungültiger Eintrag.');
    if (req.kind === 'browse') {
      const r = await k.must(['show', obj], 'Ordner lesen', 5 * 60_000);
      let dir: { stream?: string; entries?: KopiaDirEntry[] };
      try {
        dir = JSON.parse(r.stdout);
      } catch {
        throw new JobError('Ordner aus der Sicherung nicht lesbar.');
      }
      if (dir.stream !== 'kopia:directory') throw new JobError('Der Eintrag ist kein Ordner.');
      const rows = (dir.entries ?? [])
        .filter((e) => (e.type === 'd' || e.type === 'f') && typeof e.name === 'string' && isBackupEntryName(e.name) && typeof e.obj === 'string' && OBJ_RE.test(e.obj))
        .sort((a, b) => (a.type === b.type ? a.name!.localeCompare(b.name!, 'de-CH') : a.type === 'd' ? -1 : 1))
        .slice(0, 5000);
      await withTx(db, async (tx) => {
        for (const [i, e] of rows.entries())
          await tx.query('INSERT INTO backup_request_entry (request_id, position, name, kind, size_bytes, modified_at, object_id) VALUES ($1, $2, $3, $4, $5, $6, $7)', [req.id, i, e.name, e.type === 'd' ? 'dir' : 'file', Math.max(0, Number(e.size ?? 0)), e.mtime && !Number.isNaN(Date.parse(e.mtime)) ? e.mtime : null, e.obj]);
        await tx.query("UPDATE backup_request SET state = 'succeeded', finished_at = now(), lease_until = NULL, object_id = $2 WHERE id = $1", [req.id, obj]);
      });
    } else {
      const r = await k.bytes(['show', obj], BACKUP_EXTRACT_MAX_BYTES);
      if (r.tooLarge) throw new JobError(`Die Datei ist grösser als ${BACKUP_EXTRACT_MAX_BYTES / 1024 / 1024} MB – bitte vollständig wiederherstellen.`);
      if (r.code !== 0) throw new JobError(`Datei lesen fehlgeschlagen: ${backupSafeError(r.stderr, k.secrets) || `Code ${r.code}`}`);
      await db.query("UPDATE backup_request SET state = 'succeeded', finished_at = now(), lease_until = NULL, content = $2, size_bytes = $3 WHERE id = $1", [req.id, r.stdout, r.stdout.length]);
    }
  } catch (e) {
    const text = e instanceof JobError ? e.message : 'Interner Fehler im Sicherungsdienst.';
    if (!(e instanceof JobError)) env.log?.(`[backup] ${(e as Error).stack ?? e}`);
    await db.query("UPDATE backup_request SET state = 'failed', finished_at = now(), lease_until = NULL, error = $2 WHERE id = $1", [req.id, text.slice(0, 1000)]);
  }
  return true;
}

/* ------------------------------------------------------------------ Wiederherstellung (nur über deploy/cmx.sh) */
export async function restoreRun(env: BackupEnv & { pocketIdTarget?: string | null; servicesTarget?: string | null }, db: Db, keys: KeyRing, which: string, log: (m: string) => void): Promise<void> {
  const s = await loadBackupSettings(db);
  const k = await openReadonly(env, s, keys);
  // Auswahl aus dem Repository selbst (funktioniert auch auf einem frisch installierten Server)
  const list = await listCmxSnapshots(k);
  const runId = which === 'latest' ? list.filter((x) => x.source === 'database').sort((a, b) => b.startTime.localeCompare(a.startTime))[0]?.run : which;
  if (!runId) throw new JobError('Keine CMX-Sicherung im Repository gefunden.');
  const snaps = list.filter((x) => x.run === runId).map((x) => ({ id: x.id, source: x.source }));
  if (!snaps.some((x) => x.source === 'database')) throw new JobError(`Lauf ${runId}: kein Datenbank-Snapshot im Repository.`);
  const target = join(env.stateDir, 'restore', runId);
  await rm(target, { recursive: true, force: true });
  for (const sn of snaps) {
    log(`Kopia: Snapshot ${sn.source} (${sn.id}) wird geladen …`);
    await k.must(['snapshot', 'restore', sn.id, join(target, sn.source)], `Wiederherstellen ${sn.source}`, 6 * 60 * 60_000);
  }
  // Datenbank ersetzen (eigene Verbindung zur Verwaltungsdatenbank „postgres“)
  const admin = new URL(env.databaseUrl);
  const dbName = admin.pathname.slice(1) || 'cmx';
  admin.pathname = '/postgres';
  log('Datenbank wird ersetzt …');
  for (const sql of [`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`, `CREATE DATABASE "${dbName}" OWNER "${decodeURIComponent(admin.username)}"`]) {
    const r = await run('psql', [`--dbname=${admin.toString()}`, '-v', 'ON_ERROR_STOP=1', '-c', sql], {}, 10 * 60_000);
    if (r.code !== 0) throw new JobError(`Datenbank: ${backupSafeError(r.stderr, [env.databaseUrl])}`);
  }
  // Verbindung zur alten Datenbank ist durch DROP beendet: Katalog nach dem Import erneut lesbar
  const r = await run('pg_restore', ['--no-owner', `--dbname=${env.databaseUrl}`, join(target, 'database', 'cmx.dump')], {}, 6 * 60 * 60_000);
  if (r.code !== 0) throw new JobError(`pg_restore: ${backupSafeError(r.stderr, [env.databaseUrl])}`);
  await dropRestoredJobs(db);
  // Inhalt ersetzen; Besitzer wie bisher (z. B. App-Benutzer der Dateiablage), sonst kann der Dienst nicht lesen
  const replace = async (from: string, to: string) => {
    const owner = await stat(to);
    for (const e of await readdir(to)) await rm(join(to, e), { recursive: true, force: true });
    await copyTree(from, to, async (a, b) => copyFile(a, b));
    if (process.getuid?.() === 0) {
      const r = await run('chown', ['-R', `${owner.uid}:${owner.gid}`, to], {}, 30 * 60_000);
      if (r.code !== 0) throw new JobError(`Besitzer setzen fehlgeschlagen: ${backupSafeError(r.stderr)}`);
    }
  };
  if (snaps.some((x) => x.source === 'storage')) {
    log('Dateiablage wird ersetzt …');
    await replace(join(target, 'storage'), env.storageDir);
  }
  const hasPocket = await exists(env.pocketIdTarget ?? null);
  const hasRustdesk = await exists(env.rustdeskDir);
  if (hasPocket && snaps.some((x) => x.source === 'pocket-id')) {
    log('Pocket ID wird ersetzt …');
    await replace(join(target, 'pocket-id'), env.pocketIdTarget!);
  }
  if (hasRustdesk && snaps.some((x) => x.source === 'rustdesk')) {
    log('RustDesk-Schlüssel werden ersetzt …');
    await replace(join(target, 'rustdesk'), env.rustdeskDir!);
  }
  // Zusatzdienste: Export nur bereitstellen; eingespielt wird er auf dem Host (deploy/services/export.sh restore)
  const hasServices = await exists(env.servicesTarget ?? null);
  if (hasServices && snaps.some((x) => x.source === 'services')) {
    log('Export der Zusatzdienste wird bereitgestellt …');
    await replace(join(target, 'services'), env.servicesTarget!);
  }
  const skipped = snaps
    .filter((x) => (x.source === 'pocket-id' && !hasPocket) || (x.source === 'rustdesk' && !hasRustdesk) || (x.source === 'services' && !hasServices))
    .map((x) => x.source);
  if (skipped.length) log(`Nicht übernommen (auf diesem Server nicht eingerichtet): ${skipped.join(', ')}`);
  await rm(target, { recursive: true, force: true });
  // Katalog der wiederhergestellten Datenbank um die Snapshots ergänzen, die nach dem Dump entstanden
  await syncCatalog(k, db).catch(() => 0);
  log(`Wiederhergestellt aus Lauf ${runId} (${snaps.map((x) => x.source).join(', ')}).`);
}

/** Läufe im Repository für die Auswahl bei der Wiederherstellung */
export async function listRuns(env: BackupEnv, db: Db, keys: KeyRing): Promise<{ run: string; at: string; sources: string[] }[]> {
  const s = await loadBackupSettings(db);
  const k = await openReadonly(env, s, keys);
  const runs = new Map<string, { run: string; at: string; sources: string[] }>();
  for (const x of await listCmxSnapshots(k)) {
    const r = runs.get(x.run) ?? { run: x.run, at: x.startTime, sources: [] };
    r.sources.push(x.source);
    if (x.startTime < r.at) r.at = x.startTime;
    runs.set(x.run, r);
  }
  return [...runs.values()].sort((a, b) => b.at.localeCompare(a.at));
}
