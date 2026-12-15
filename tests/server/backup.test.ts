import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KeyRing } from '../../apps/server/src/auth/keys';
import { backupTick, listRuns, type BackupEnv } from '../../apps/server/src/backup/worker';
import { Client, startServer } from './helpers';

/** Kopia-Sicherung wie Altversion: Einstellungen/Aufträge (App) und Sicherungsdienst mit echtem Kopia (Dateisystem-Repository statt S3). */
const KOPIA = ['/usr/local/bin/kopia', '/opt/homebrew/bin/kopia', '/usr/bin/kopia'].find((p) => existsSync(p));
const settings = { endpoint: 'https://s3.example.ch', region: 'eu-central-2', bucket: 'cmx-backup', prefix: 'one/', accessKeyId: 'AKIATEST', secretKey: 'geheimer-s3-schluessel', repositoryPassword: 'repo-passwort-123', scheduleEnabled: false, scheduleTime: '02:30', retention: 'keep_all' as const };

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
    expect(s0).toMatchObject({ connected: false, secretKeyConfigured: false, passwordConfigured: false, retention: 'keep_all', version: 0 });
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
    expect(o.snapshots.map((x) => x.source).sort()).toEqual(['Dateiablage', 'Datenbank', 'Pocket ID']);
    expect(o.snapshots.find((x) => x.source === 'Dateiablage')?.files).toBe(1); // tmp/ ausgenommen
    expect(o.lastRunAt).not.toBeNull();
    // Prüfung
    await api.backup.verify();
    await backupTick(env, s.db, keys);
    expect((await api.backup.overview()).jobs?.[0]).toMatchObject({ kind: 'verify', state: 'succeeded' });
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
    const sched = (await s.db.query('SELECT count(*)::int AS n FROM backup_job WHERE scheduled')).rows[0].n;
    expect(sched).toBe(1);
    await backupTick({ ...env, kopiaBin: '/bin/false' }, s.db, keys);
    expect((await s.db.query('SELECT count(*)::int AS n FROM backup_job WHERE scheduled')).rows[0].n).toBe(1);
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
