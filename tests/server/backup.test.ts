import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KeyRing } from '../../apps/server/src/auth/keys';
import { backupTick, dropRestoredJobs, listRuns, releaseOrphans, type BackupEnv } from '../../apps/server/src/backup/worker';
import { dbUrl } from './env';
import { Client, startServer } from './helpers';

/** Kopia-Sicherung wie Altversion: Einstellungen/Aufträge (App) und Sicherungsdienst mit echtem Kopia (Dateisystem-Repository statt S3). */
const KOPIA = ['/usr/local/bin/kopia', '/opt/homebrew/bin/kopia', '/usr/bin/kopia'].find((p) => existsSync(p));
const settings = { endpoint: 'https://s3.example.ch', region: 'eu-central-2', bucket: 'cmx-backup', prefix: 'one/', accessKeyId: 'AKIATEST', secretKey: 'geheimer-s3-schluessel', repositoryPassword: 'repo-passwort-123', scheduleEnabled: false, scheduleTime: '02:30', retention: 'keep_all' as const, objectLock: true };

async function setup() {
  const s = await startServer();
  const c = new Client(s.url);
  await c.login();
  return { s, c, api: c.api() };
}

describe('Kopia-Sicherung – App', () => {
  it('Einstellungen: Geheimnisse verschlüsselt und nie zurückgegeben, Passwort nach Verbinden fest, Repository-Wechsel trennt', async () => {
    const { s, api } = await setup();
    const s0 = await api.backup.settings();
    expect(s0).toMatchObject({ connected: false, secretKeyConfigured: false, passwordConfigured: false, retention: 'protected', objectLock: true, scheduleEnabled: true, version: 0 });
    await expect(api.backup.saveSettings({ ...settings, endpoint: 'http://s3.example.ch', expectedVersion: 0 })).rejects.toMatchObject({ code: 'validation' });
    const s1 = await api.backup.saveSettings({ ...settings, expectedVersion: 0 });
    expect(s1).toMatchObject({ endpoint: 's3.example.ch', secretKeyConfigured: true, passwordConfigured: true, version: 1 });
    expect(JSON.stringify(s1)).not.toMatch(/geheimer|repo-passwort/);
    const raw = (await s.db.query('SELECT secret_key, repo_password FROM backup_settings')).rows[0];
    expect(Buffer.concat([raw.secret_key, raw.repo_password]).toString('latin1')).not.toMatch(/geheimer|repo-passwort/);
    // Aufträge erst nach Verbinden; nur einer gleichzeitig
    await expect(api.backup.runNow()).rejects.toMatchObject({ code: 'validation' });
    const o = await api.backup.connect();
    expect(o.jobs?.[0]).toMatchObject({ kind: 'connect', state: 'queued' });
    await expect(api.backup.connect()).rejects.toMatchObject({ code: 'conflict' });
    await s.db.query("UPDATE backup_job SET state = 'succeeded'");
    await s.db.query('UPDATE backup_settings SET connected = true');
    const s2 = await api.backup.settings();
    await expect(api.backup.saveSettings({ ...settings, repositoryPassword: 'neues-passwort-456', expectedVersion: s2.version })).rejects.toMatchObject({ code: 'validation' });
    const s3 = await api.backup.saveSettings({ ...settings, repositoryPassword: undefined, scheduleEnabled: true, expectedVersion: s2.version });
    expect(s3).toMatchObject({ connected: true, scheduleEnabled: true });
    const s4 = await api.backup.saveSettings({ ...settings, repositoryPassword: undefined, bucket: 'anderer-bucket', expectedVersion: s3.version });
    expect(s4.connected).toBe(false);
    expect((await api.backup.overview()).schedule).toBe('aus');
  });

  it('unterbrochener Lauf hält die nächste Sicherung nicht auf: nach einem Absturz und nach dem Zurückspielen', async () => {
    const srv = await startServer();
    const add = (state: string) => srv.db.query("INSERT INTO backup_job (id, kind, state, lease_until) VALUES (gen_random_uuid(), 'backup', $1, now() + interval '8 hours')", [state]);
    const states = async () => (await srv.db.query('SELECT state FROM backup_job ORDER BY created_at')).rows.map((r) => r.state);
    await add('running');
    await releaseOrphans(srv.db);
    expect(await states()).toEqual(['failed']);
    await add('running');
    await dropRestoredJobs(srv.db);
    expect(await states()).toEqual(['failed']);
    await add('queued');
  });
  it('Rechte: Sicherung nur für Administratoren (seit 1.0.14), Einstellungen und Aufträge nur mit backup.manage', async () => {
    const { s } = await setup();
    const ro = new Client(s.url);
    await ro.login('readonly');
    const api = ro.api();
    await expect(api.backup.overview()).rejects.toMatchObject({ code: 'forbidden' });
    await expect(api.backup.settings()).rejects.toMatchObject({ code: 'forbidden' });
    await expect(api.backup.runNow()).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe.skipIf(!KOPIA)('Kopia-Sicherung – Sicherungsdienst mit echtem Kopia', () => {
  it('verbinden/anlegen, sichern (Datenbank, Dateiablage, Pocket ID), prüfen, Läufe aus dem Repository, Zeitplan', async () => {
    const { s, api } = await setup();
    const dir = await mkdtemp(join(tmpdir(), 'cmx-kopia-'));
    const storage = join(dir, 'storage');
    const pocket = join(dir, 'pocketid');
    await mkdir(join(storage, 'objects', 'ab'), { recursive: true });
    await mkdir(join(storage, 'tmp'), { recursive: true });
    await writeFile(join(storage, 'objects', 'ab', 'datei'), 'Inhalt der Ablage');
    await writeFile(join(storage, 'tmp', 'upload'), 'nicht sichern');
    await mkdir(pocket, { recursive: true });
    await writeFile(join(pocket, 'key.pem'), 'pocket-key');
    const env: BackupEnv = {
      kopiaBin: KOPIA!,
      stateDir: join(dir, 'state'),
      storageDir: storage,
      pocketIdDir: pocket,
      rustdeskDir: null,
      databaseUrl: 'postgres://unused',
      filesystemRepo: join(dir, 'repo'),
      dump: async (file) => writeFile(file, 'PGDMP-Testdump'),
    };
    await mkdir(env.filesystemRepo!, { recursive: true });
    const keys = new KeyRing(s.config.instanceKey);
    await api.backup.saveSettings({ ...settings, expectedVersion: 0 });
    await api.backup.connect();
    expect(await backupTick(env, s.db, keys)).toBe(true);
    let o = await api.backup.overview();
    expect(o.jobs?.[0]).toMatchObject({ kind: 'connect', state: 'succeeded', message: 'Repository angelegt und verbunden' });
    expect(o.configured).toBe(true);
    expect(o.workerSeenAt).not.toBeNull();
    // Sicherung
    await api.backup.runNow();
    expect(await backupTick(env, s.db, keys)).toBe(true);
    o = await api.backup.overview();
    expect(o.jobs?.[0]).toMatchObject({ kind: 'backup', state: 'succeeded' });
    expect(o.jobs?.[0]?.message).toMatch(/^3 Snapshots \(database, storage, pocket-id\)/);
    expect(o.jobs?.[0]?.message).toContain('noch ohne Zugangsdaten und Zusatzdienste'); // Tag der Installation
    expect(o.snapshots.map((x) => x.source).sort()).toEqual(['Dateiablage', 'Datenbank', 'Pocket ID']);
    expect(o.snapshots.find((x) => x.source === 'Dateiablage')?.files).toBe(1); // tmp/ ausgenommen
    expect(o.lastRunAt).not.toBeNull();
    // Läufe direkt aus dem Repository (auch ohne Katalog, z. B. nach Neuinstallation)
    const runId = o.jobs![0]!.id;
    await s.db.query('DELETE FROM backup_snapshot');
    const runs = await listRuns(env, s.db, keys);
    expect(runs[0]).toMatchObject({ run: runId });
    expect(runs[0]!.sources.sort()).toEqual(['database', 'pocket-id', 'storage']);
    // erneutes Verbinden übernimmt vorhandene Snapshots in den Katalog
    await api.backup.connect();
    await backupTick(env, s.db, keys);
    expect((await api.backup.overview()).jobs?.[0]?.message).toBe('Repository verbunden (3 vorhandene Snapshots übernommen)');
    // falsches Passwort: verständlicher Fehler, kein Geheimnis im Text
    await s.db.query("UPDATE backup_settings SET connected = false, repo_password = NULL");
    const cur = await api.backup.settings();
    await api.backup.saveSettings({ ...settings, repositoryPassword: 'falsches-passwort-1', expectedVersion: cur.version });
    await mkdir(join(env.stateDir, 'kopia'), { recursive: true });
    await writeFile(join(env.stateDir, 'kopia', 'repository.config'), '{}');
    await api.backup.connect();
    await backupTick(env, s.db, keys);
    const failed = (await api.backup.overview()).jobs![0]!;
    expect(failed.state).toBe('failed');
    expect(failed.error).not.toContain('falsches-passwort');
    // Zeitplan legt einen geplanten Auftrag an (einmal pro Tag)
    await s.db.query("UPDATE backup_settings SET connected = true, schedule_enabled = true, schedule_time = '00:00'");
    await s.db.query("UPDATE backup_job SET state = 'failed' WHERE state IN ('queued','running')");
    await backupTick({ ...env, kopiaBin: '/bin/false' }, s.db, keys);
    const sched = (await s.db.query('SELECT count(*)::int AS n FROM backup_job WHERE scheduled AND kind = \'backup\'')).rows[0].n;
    expect(sched).toBe(1);
    await backupTick({ ...env, kopiaBin: '/bin/false' }, s.db, keys);
    expect((await s.db.query('SELECT count(*)::int AS n FROM backup_job WHERE scheduled AND kind = \'backup\'')).rows[0].n).toBe(1);
  }, 120_000);

  it('Wechsel des Repositorys: neues Repository bleibt auf einem frischen Server lesbar (kein veralteter Kopia-Cache)', async () => {
    const { s, api } = await setup();
    const dir = await mkdtemp(join(tmpdir(), 'cmx-kopia-switch-'));
    const storage = join(dir, 'storage');
    await mkdir(storage, { recursive: true });
    await writeFile(join(storage, 'a.txt'), 'A');
    const base: BackupEnv = { kopiaBin: KOPIA!, stateDir: join(dir, 'state'), storageDir: storage, pocketIdDir: null, rustdeskDir: null, databaseUrl: 'postgres://unused', filesystemRepo: join(dir, 'repoA'), dump: async (f) => writeFile(f, 'PGDMP') };
    await mkdir(base.filesystemRepo!, { recursive: true });
    await mkdir(join(dir, 'repoB'), { recursive: true });
    const keys = new KeyRing(s.config.instanceKey);
    await api.backup.saveSettings({ ...settings, expectedVersion: 0 });
    await api.backup.connect();
    await backupTick(base, s.db, keys);
    await api.backup.runNow();
    await backupTick(base, s.db, keys);
    // anderer Bucket → nicht mehr verbunden → neu verbinden legt Repository B an (gleicher Arbeitsordner mit altem Cache)
    const cur = await api.backup.settings();
    expect((await api.backup.saveSettings({ ...settings, repositoryPassword: undefined, bucket: 'anderer-bucket', expectedVersion: cur.version })).connected).toBe(false);
    const envB = { ...base, filesystemRepo: join(dir, 'repoB') };
    await api.backup.connect();
    await backupTick(envB, s.db, keys);
    expect((await api.backup.overview()).snapshots).toEqual([]); // Katalog von Repository A geleert
    await api.backup.runNow();
    await backupTick(envB, s.db, keys);
    const runB = (await api.backup.overview()).jobs![0]!.id;
    // frischer Server (leerer Arbeitsordner) liest Repository B
    const runs = await listRuns({ ...envB, stateDir: join(dir, 'fresh') }, s.db, keys);
    expect(runs.map((r) => r.run)).toEqual([runB]);
  }, 120_000);
});

describe.skipIf(!KOPIA)('G01 einzelne Dateien aus einer Sicherung (echtes Kopia)', () => {
  it('Ordner durchsuchen, Datei bereitstellen und herunterladen; nur eigene Aufträge, keine Pfade vom Browser', async () => {
    const { s, c, api } = await setup();
    const dir = await mkdtemp(join(tmpdir(), 'cmx-kopia-g01-'));
    const storage = join(dir, 'storage');
    await mkdir(join(storage, 'objects', 'ab'), { recursive: true });
    await writeFile(join(storage, 'objects', 'ab', 'datei.txt'), 'Inhalt der Ablage – äöü');
    const env: BackupEnv = { kopiaBin: KOPIA!, stateDir: join(dir, 'state'), storageDir: storage, pocketIdDir: null, rustdeskDir: null, databaseUrl: 'postgres://unused', filesystemRepo: join(dir, 'repo'), dump: async (file) => writeFile(file, 'PGDMP-Testdump') };
    await mkdir(env.filesystemRepo!, { recursive: true });
    const keys = new KeyRing(s.config.instanceKey);
    await api.backup.saveSettings({ ...settings, expectedVersion: 0 });
    await api.backup.connect();
    await backupTick(env, s.db, keys);
    await api.backup.runNow();
    await backupTick(env, s.db, keys);
    const snap = (await api.backup.overview()).snapshots.find((x) => x.source === 'Dateiablage')!;
    // Wurzel auflisten (Auftrag an den Sicherungsdienst)
    let b = await api.backup.browse(snap.id);
    expect(b.state).toBe('queued');
    expect(await backupTick(env, s.db, keys)).toBe(true);
    b = await api.backup.browseStatus(b.id);
    expect(b).toMatchObject({ state: 'succeeded', path: [] });
    expect(b.entries.map((e) => [e.name, e.kind])).toEqual([['objects', 'dir']]);
    // Unterordner über Auftrag + Name
    let sub = await api.backup.browse(snap.id, { requestId: b.id, name: 'objects' });
    await backupTick(env, s.db, keys);
    sub = await api.backup.browseStatus(sub.id);
    expect(sub.path).toEqual(['objects']);
    let ab = await api.backup.browse(snap.id, { requestId: sub.id, name: 'ab' });
    await backupTick(env, s.db, keys);
    ab = await api.backup.browseStatus(ab.id);
    expect(ab.entries).toEqual([expect.objectContaining({ name: 'datei.txt', kind: 'file', sizeBytes: Buffer.byteLength('Inhalt der Ablage – äöü') })]);
    // Datei bereitstellen und herunterladen (Inhalt identisch, protokolliert)
    let x = await api.backup.extract(ab.id, 'datei.txt');
    await backupTick(env, s.db, keys);
    x = await api.backup.extractStatus(x.id);
    expect(x.state).toBe('succeeded');
    expect(await (await api.backup.download(x.id)).text()).toBe('Inhalt der Ablage – äöü');
    const log = await api.audit('backup', x.id);
    expect(log.map((l) => l.summary)).toEqual(expect.arrayContaining([expect.stringContaining('objects/ab/datei.txt“ aus Sicherung heruntergeladen')]));
    // keine Pfade oder unbekannten Einträge; Ordner nicht herunterladbar, Datei nicht öffnen
    await expect(api.backup.extract(ab.id, '../../etc/passwd')).rejects.toMatchObject({ code: 'validation' });
    await expect(api.backup.extract(ab.id, 'fehlt.txt')).rejects.toMatchObject({ code: 'not_found' });
    await expect(api.backup.extract(sub.id, 'ab')).rejects.toMatchObject({ code: 'validation' });
    await expect(api.backup.browse(snap.id, { requestId: ab.id, name: 'datei.txt' })).rejects.toMatchObject({ code: 'validation' });
    // fremde Aufträge sind nicht sichtbar; Mitglieder ohne Recht
    await s.db.query("UPDATE backup_request SET requested_by = (SELECT id FROM app_user WHERE id <> $1 LIMIT 1) WHERE id = $2", [(await api.auth.session())!.user.id, x.id]);
    await expect(api.backup.download(x.id)).rejects.toMatchObject({ code: 'not_found' });
    const m = new Client(s.url);
    await m.login('member');
    await expect(m.api().backup.browse(snap.id)).rejects.toMatchObject({ code: 'forbidden' });
    void c;
  });
});

describe.skipIf(!KOPIA)('Regel 183: Zusatzdienste mitsichern und das Zurückspielen proben (echtes Kopia, echte Datenbank)', () => {
  it('Prüfung spielt die Sicherung getrennt zurück; falscher Instanzschlüssel, beschädigter oder fehlender Teil fallen auf', async () => {
    const { s, api } = await setup();
    const dir = await mkdtemp(join(tmpdir(), 'cmx-kopia-probe-'));
    const storage = join(dir, 'storage');
    const services = join(dir, 'services');
    await mkdir(join(storage, 'objects', 'ab'), { recursive: true });
    await writeFile(join(storage, 'objects', 'ab', 'abcdef'), 'Inhalt');
    const databaseUrl = dbUrl((await s.db.query('SELECT current_database() AS n')).rows[0].n);
    const env: BackupEnv = { kopiaBin: KOPIA!, stateDir: join(dir, 'state'), storageDir: storage, pocketIdDir: null, rustdeskDir: null, servicesDir: services, databaseUrl, filesystemRepo: join(dir, 'repo'), instanceKey: s.config.instanceKey };
    await mkdir(env.filesystemRepo!, { recursive: true });
    const keys = new KeyRing(s.config.instanceKey);
    // Export wie deploy/services/export.sh, mit dessen echter Zeile zum Verschlüsseln
    const line = readFileSync(resolve(__dirname, '../../deploy/services/export.sh'), 'utf8').match(/tar -C \. --exclude=secrets\/instance_key [\s\S]*?zugang\.tgz\.enc"/)![0];
    const exportServices = async (stamp: Date) => {
      await mkdir(join(dir, 'deploy', 'secrets'), { recursive: true });
      await writeFile(join(dir, 'deploy', '.env'), 'CMX_BASE_DOMAIN=beispiel.ch\n');
      await writeFile(join(dir, 'deploy', 'secrets', 'instance_key'), `${s.config.instanceKey!.toString('base64')}\n`);
      await writeFile(join(dir, 'deploy', 'secrets', 'oidc_client_secret'), 'geheim');
      await mkdir(services, { recursive: true });
      await writeFile(join(services, 'listmonk.dump'), 'PGDMP');
      execFileSync('bash', ['-c', `set -euo pipefail; ${line}; cd "$TMP"; sha256sum listmonk.dump zugang.tgz.enc > SHA256SUMS`], { cwd: join(dir, 'deploy'), env: { ...process.env, TMP: services } });
      await writeFile(join(services, 'EXPORTED_AT'), stamp.toISOString());
    };
    const last = async () => (await api.backup.overview()).jobs![0]!;
    const run = async (kind: 'runNow' | 'verify', k = keys, e = env) => {
      await api.backup[kind]();
      await backupTick(e, s.db, k);
      return last();
    };
    await exportServices(new Date());
    await api.backup.saveSettings({ ...settings, retention: 'protected', expectedVersion: 0 });
    await api.backup.connect();
    await backupTick(env, s.db, keys);
    await keys.userKey(s.db, (await api.auth.session())!.user.id); // Tresorschlüssel anlegen
    expect(await run('runNow')).toMatchObject({ state: 'succeeded', message: expect.stringMatching(/^3 Snapshots \(database, storage, services\)/) });
    expect((await api.backup.overview()).snapshots.map((x) => x.source).sort()).toEqual(['Dateiablage', 'Datenbank', 'Zusatzdienste']);
    // Der Instanzschlüssel steckt nicht in den Zugangsdaten
    const names = execFileSync('bash', ['-c', 'openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 -pass file:deploy/secrets/instance_key -in services/zugang.tgz.enc | tar -tzf -'], { cwd: dir, encoding: 'utf8' });
    expect(names).toContain('secrets/oidc_client_secret');
    expect(names).toContain('.env');
    expect(names).not.toContain('instance_key');
    // bestandene Probe, danach ist alles wieder aufgeräumt
    expect(await run('verify')).toMatchObject({ state: 'succeeded', message: expect.stringMatching(/Zurückspielen geprobt.*Datenbank samt Tresor \(\d+ Benutzer\), 0 Dateien, 2 Teile der Zusatzdienste, Zugangsdaten/) });
    expect((await api.backup.overview()).verifiedAt).not.toBeNull();
    const tidy = async () => {
      expect((await s.db.query("SELECT 1 FROM pg_database WHERE datname LIKE 'cmx_sicherungsprobe%'")).rowCount).toBe(0);
      expect((await readdir(env.stateDir)).includes('probe')).toBe(false);
    };
    await tidy();
    // falscher Instanzschlüssel: weder die Zugangsdaten noch der Tresor gehen auf
    const wrong = randomBytes(32);
    expect(await run('verify', keys, { ...env, instanceKey: wrong })).toMatchObject({ state: 'failed', error: expect.stringContaining('Zugangsdaten in der Sicherung lassen sich') });
    // Datei nach der Prüfsumme verändert
    await writeFile(join(services, 'listmonk.dump'), 'PGDMP kaputt');
    await run('runNow');
    expect(await run('verify')).toMatchObject({ state: 'failed', error: expect.stringContaining('listmonk.dump der Zusatzdienste ist in der Sicherung beschädigt') });
    await tidy();
    // veralteter Export: der Rest ist gesichert, der Lauf meldet das Problem
    await exportServices(new Date(Date.now() - 3 * 86_400_000));
    expect(await run('runNow')).toMatchObject({ state: 'failed', error: expect.stringContaining('Daten der Zusatzdienste sind veraltet') });
    // fehlt der Export ganz, gilt das auf einer älteren Installation als Fehler
    await s.db.query("UPDATE schema_migration SET applied_at = now() - interval '9 days'");
    expect(await run('runNow', keys, { ...env, servicesDir: join(dir, 'fehlt') })).toMatchObject({ state: 'failed', error: expect.stringContaining('Zusatzdienste fehlen in der Sicherung') });
    // wöchentliche Prüfung von selbst: erst wenn eine Sicherung geklappt hat und die letzte bestandene Prüfung 7 Tage alt ist
    await exportServices(new Date());
    await s.db.query("UPDATE backup_job SET created_at = created_at - interval '8 days' WHERE kind = 'verify'");
    await s.db.query("UPDATE backup_settings SET schedule_enabled = true, schedule_time = '00:00'");
    await backupTick(env, s.db, keys);
    expect(await last()).toMatchObject({ kind: 'backup', scheduled: true, state: 'succeeded' });
    await backupTick(env, s.db, keys);
    expect(await last()).toMatchObject({ kind: 'verify', scheduled: true, state: 'succeeded' });
    expect(await backupTick(env, s.db, keys)).toBe(false);
  }, 180_000);
});
