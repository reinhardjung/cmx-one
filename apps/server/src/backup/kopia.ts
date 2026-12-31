/**
 * Aufruf von Kopia und Verbinden mit dem Speicher, gemeinsam für CMX One (worker.ts) und die Websites (sites.ts).
 * Geheimnisse nur über die Prozessumgebung (nie als Argument), Fehlertexte ohne Zugangsdaten.
 */
import { BACKUP_LOCK_DAYS, backupSafeError, KOPIA_RETENTION_ARGS, sitesPrefix } from '@cmx/contracts';
import { spawn } from 'node:child_process';
import { mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { decField, type KeyRing } from '../auth/keys';
import { PASSWORD_AAD, SECRET_AAD, type SettingsRow } from '../routes/backup';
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
  /** Austausch der Website-Sicherungen mit der App (Regel 186); null/fehlend = keine Websites */
  sitesDir?: string | null;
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

export function run(cmd: string, args: string[], env: Record<string, string>, timeoutMs: number, cwd?: string): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env: { PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin', HOME: env.HOME ?? '/tmp', ...env }, cwd, shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const cap = (s: string, d: Buffer) => (s.length < 32_000_000 ? s + d.toString('utf8') : s);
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
export function runBytes(cmd: string, args: string[], env: Record<string, string>, timeoutMs: number, maxBytes: number): Promise<{ code: number; stdout: Buffer; stderr: string; tooLarge: boolean }> {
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

export class JobError extends Error {}

/** Zugriff auf Kopia mit entschlüsselten Zugangsdaten (nur Umgebung) */
export type Area = 'cmx' | 'sites';
export type Kopia = ReturnType<typeof kopia>;
export function kopia(env: BackupEnv, s: SettingsRow, keys: KeyRing, area: Area = 'cmx') {
  const password = s.repo_password ? decField(keys.sharedKey(), ...PASSWORD_AAD, s.repo_password) : '';
  const secret = s.secret_key ? decField(keys.sharedKey(), ...SECRET_AAD, s.secret_key) : '';
  const k = join(env.stateDir, area === 'sites' ? 'kopia-sites' : 'kopia');
  const prefix = area === 'sites' ? sitesPrefix(s.prefix) : s.prefix;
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
    if (env.filesystemRepo) return ['filesystem', `--path=${env.filesystemRepo}${area === 'sites' ? '-sites' : ''}`];
    const a = ['s3', `--bucket=${s.bucket}`, `--endpoint=${s.endpoint}`];
    if (prefix) a.push(`--prefix=${prefix}`);
    if (s.region) a.push(`--region=${s.region}`);
    if (env.allowHttp) a.push('--disable-tls');
    return a;
  };
  const s3: S3Target | null = env.filesystemRepo ? null : { endpoint: s.endpoint, region: s.region, bucket: s.bucket, accessKeyId: s.access_key_id, secretKey: secret, insecure: env.allowHttp };
  return { exec, must, bytes, storage, secrets, s3, prefix, dir: k };
}

// Passwort nie im Repository-Config bzw. Schlüsselbund speichern – nur über die Umgebung (KOPIA_PASSWORD)
export const IDENTITY = ['--override-hostname=cmx-one', '--override-username=backup', '--no-persist-credentials'];

/** Meldungen des Speichers sind schon verständlich und ohne Geheimnisse */
export const s3Step = <T>(p: Promise<T>): Promise<T> =>
  p.catch((e) => {
    throw e instanceof S3Error ? new JobError(e.message) : e;
  });

export const exists = (p: string | null) => (p ? stat(p).then(() => true, () => false) : Promise.resolve(false));

/** Verbinden oder beim ersten Mal anlegen, mit Löschsperre, Aufbewahrung und Wartung */
export async function openRepo(k: Kopia, s: SettingsRow): Promise<{ created: boolean; notes: string[] }> {
  // Immer mit leerer Konfiguration und leerem Cache verbinden: Kopia hält die Repository-Beschreibung im Cache; nach einem
  // Wechsel von Bucket/Präfix würden sonst Indexdaten mit dem Schlüssel des vorherigen Repositorys geschrieben.
  await rm(k.dir, { recursive: true, force: true });
  await mkdir(k.dir, { recursive: true, mode: 0o700 });
  const notes: string[] = [];
  if (k.s3) {
    if ((await s3Step(ensureBucket(k.s3, s.object_lock))).created) notes.push(`Bucket «${s.bucket}» angelegt`);
    if (s.object_lock) {
      await s3Step(proveLock(k.s3, k.prefix));
      notes.push(`Löschsperre geprüft (${BACKUP_LOCK_DAYS} Tage)`);
      if (!(await s3Step(ensureCleanup(k.s3, [s.prefix, sitesPrefix(s.prefix)])))) notes.push('Achtung: Alte Versionen räumt der Speicher nicht selbst weg, der Platzbedarf wächst');
    }
  }
  const lock = s.object_lock && k.s3 ? ['--retention-mode=COMPLIANCE', `--retention-period=${BACKUP_LOCK_DAYS * 24}h`] : [];
  let created = false;
  const c = await k.exec(['repository', 'connect', ...k.storage(), ...IDENTITY]);
  if (c.code !== 0) {
    if (!/not initialized/i.test(c.stderr)) throw new JobError(`Repository verbinden fehlgeschlagen: ${backupSafeError(c.stderr, k.secrets)}`);
    // Nie über gelöschte Sicherungen hinweg neu beginnen: Hinter der Löschmarke sind sie noch da
    if (k.s3 && (await s3Step(hiddenObject(k.s3, `${k.prefix}kopia.repository`))))
      throw new JobError('Die Sicherungen in diesem Speicher wurden gelöscht, sind dank der Löschsperre aber noch vorhanden. Bitte nichts neu einrichten, sondern die Person beiziehen, die diesen Server betreut.');
    await k.must(['repository', 'create', ...k.storage(), ...IDENTITY, ...lock], 'Repository anlegen');
    created = true;
  } else if (lock.length) await k.must(['repository', 'set-parameters', ...lock], 'Löschsperre einschalten');
  await k.must(['policy', 'set', '--global', '--compression=zstd-fastest', ...KOPIA_RETENTION_ARGS[s.retention]], 'Aufbewahrung setzen');
  await k.must(['maintenance', 'set', '--full-interval=24h', `--extend-object-locks=${lock.length ? 'true' : 'false'}`], 'Wartung einrichten');
  return { created, notes };
}

/** Nur lesend verbinden (Wiederherstellung, Probe, Liste der Läufe): legt nie etwas an, auf Wunsch mit einem früheren Stand des Speichers */
export async function openReadonly(env: BackupEnv, s: SettingsRow, keys: KeyRing): Promise<Kopia> {
  const k = kopia({ ...env, stateDir: join(env.stateDir, 'lesen') }, s, keys);
  await rm(k.dir, { recursive: true, force: true });
  await mkdir(k.dir, { recursive: true, mode: 0o700 });
  await k.must(['repository', 'connect', ...k.storage(), ...IDENTITY, '--readonly', ...(env.pointInTime && k.s3 ? [`--point-in-time=${env.pointInTime}`] : [])], 'Repository öffnen');
  return k;
}
