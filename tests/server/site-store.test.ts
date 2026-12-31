import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { KeyRing } from '../../apps/server/src/auth/keys';
import { verifySites } from '../../apps/server/src/backup/sites';
import { backupTick, type BackupEnv } from '../../apps/server/src/backup/worker';
import { hostingHooks } from '../../apps/server/src/routes/hosting';
import { closeSiteStoreAtStart, siteStoreHooks, siteStoreTick } from '../../apps/server/src/site-backups/store';
import { siteBackups } from '../../apps/server/src/site-backups/watch';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer } from './helpers';

/**
 * Regel 186: Websites im Speicher von CMX One, mit echtem Kopia und dem echten cmx-instance send. Abholen, einzelne Dateien,
 * Zurücksetzen, Probe; der Website-Server sieht nie etwas vom Speicher und kann mit einem bösartigen Paket nichts anrichten.
 */
const ready = ['/usr/local/bin/kopia', '/usr/bin/kopia'].find((p) => existsSync(p)) && spawnSync('zstd', ['--version']).status === 0;
const KOPIA = ['/usr/local/bin/kopia', '/usr/bin/kopia'].find((p) => existsSync(p));
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
const SECRET = 'geheimer-s3-schluessel';
const REPO_PW = 'repo-passwort-123';
const settings = { endpoint: 's3.example.ch', region: '', bucket: 'one.example.ch', prefix: 'cmx-one/', accessKeyId: 'AKIATEST', secretKey: SECRET, repositoryPassword: REPO_PW, scheduleEnabled: false, scheduleTime: '02:30', retention: 'protected' as const, objectLock: true };
hostingHooks.dir = resolve(__dirname, '../../deploy/hosting');

let fake: FakeTermix | null = null;
const poll = [hostingHooks.pollMs, siteStoreHooks.pollMs];
afterEach(async () => {
  await fake?.close();
  fake = null;
  [hostingHooks.pollMs, siteStoreHooks.pollMs] = poll as [number, number];
});
const SQL = 'CREATE TABLE `wp_options` (x int);\n-- Dump completed on 2026-12-31\n';

async function setup() {
  hostingHooks.pollMs = 20;
  siteStoreHooks.pollMs = 20;
  const dir = await mkdtemp(join(tmpdir(), 'cmx-sites-'));
  const sitesDir = join(dir, 'austausch');
  await mkdir(sitesDir);
  fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
  const termix: TermixConfig = { url: fake.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: PUB };
  const s = await startServer({ termix, sitesDir, publicOrigin: 'https://one.example.ch' });
  const c = new Client(s.url, 'https://one.example.ch');
  await c.login();
  const api = c.api();
  const server = await api.servers.save({ data: { name: 'kunde.ch · Hosting', status: 'active', hostname: '', ipAddress: '203.0.113.10', os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: 'cloudmeister' } });
  await s.db.query('UPDATE server SET access_fingerprint = $2, access_verified_at = now() WHERE id = $1', [server.id, 'SHA256:' + createHash('sha256').update(Buffer.from(fake.serverKey.hex, 'hex')).digest('base64').replace(/=+$/, '')]);
  await s.db.query("INSERT INTO server_hosting (server_id, state, ready_at) VALUES ($1, 'ready', now())", [server.id]);
  await s.db.query("INSERT INTO server_capability (server_id, capability) VALUES ($1, 'wordpress'), ($1, 'astro')", [server.id]);
  const inst = await api.instances.save({ data: { name: 'Blog', status: 'active', serverId: server.id, domain: 'blog.kunde.ch', application: 'WordPress', appVersion: '', contactId: null, notes: [], responsibleUserId: null, installPath: '' } });

  // Website-Server: Ordner /srv/cmx unter dir/vps, das echte Skript mit http zum Testserver
  const vps = join(dir, 'vps');
  const bin = join(dir, 'bin');
  await mkdir(join(vps, 'backups'), { recursive: true });
  await mkdir(bin);
  await writeFile(join(bin, 'id'), '#!/bin/sh\necho 0\n');
  await chmod(join(bin, 'id'), 0o755);
  const script = join(dir, 'cmx-instance');
  await writeFile(script, (await readFile(resolve(__dirname, '../../deploy/hosting/cmx-instance'), 'utf8')).replaceAll('/srv/cmx', vps));
  const seen = { stdin: [] as string[], commands: [] as string[], got: null as Buffer | null, restoreError: '' };
  let state = '@@STATE running\n';
  fake.execHandler.fn = (cmd, stdin) => {
    seen.commands.push(cmd);
    const up = /printf %s '([A-Za-z0-9+/=]+)' \| base64 -d \| gzip -dc > \/tmp\/cmx-hosting\/[a-z.-]+\.new/.exec(cmd);
    if (up) return { stdout: createHash('sha256').update(gunzipSync(Buffer.from(up[1]!, 'base64'))).digest('hex') + '\n', code: 0 };
    if (cmd.includes('@@STATE')) return { stdout: state, code: 0 };
    if (!cmd.includes('CMX_JOB_STARTED')) return { stdout: 'CMX_HELPERS_OK 0\n', code: 0 };
    seen.stdin.push(stdin ?? '');
    state = '@@STATE running\n';
    const send = /cmx-instance send \S*?([a-z0-9.-]+\.ch)\S* (\d{14}) /.exec(cmd);
    void (async () => {
      const env = stdin!.replaceAll('https://one.example.ch', s.url);
      if (send) {
        const f = join(dir, 'auftrag');
        await writeFile(f, env);
        const { spawn } = await import('node:child_process');
        const p = spawn('bash', [script, 'send', send[1]!, send[2]!, f], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CMX_TRANSFER_PROTO: 'http', no_proxy: '127.0.0.1,localhost' } });
        let out = '';
        p.stdout.on('data', (d) => (out += d));
        p.on('close', (code) => (state = `@@STATE done ${code}\n${out}`));
        return;
      }
      const v = Object.fromEntries(env.trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
      const r = await fetch(v.TRANSFER_URL!, { headers: { Authorization: `Bearer ${v.TRANSFER_TOKEN}` } });
      seen.got = Buffer.from(await r.arrayBuffer());
      expect([createHash('sha256').update(seen.got).digest('hex'), String(seen.got.length)]).toEqual([v.TRANSFER_SHA256, v.TRANSFER_SIZE]);
      state = seen.restoreError ? `@@STATE done 1\n${JSON.stringify({ ok: false, error: seen.restoreError })}\n` : `@@STATE done 0\n${JSON.stringify({ step: 'db', state: 'ok', msg: 'x' })}\n${JSON.stringify({ ok: true })}\n`;
    })();
    return { stdout: 'CMX_JOB_STARTED\n', code: 0 };
  };

  const t0 = Math.floor(Date.now() / 1000) * 1000;
  const at = (h: number) => new Date(t0 - h * 3600_000);
  const stamp = (d: Date) => d.toISOString().replace(/[-:T]/g, '').slice(0, 14);
  /** Tagessicherung wie von cmx-backup auf den Website-Server legen und dem Stand in CMX melden */
  const nightly = async (domain: string, type: 'wordpress' | 'astro', when: Date, files: Record<string, string>, prepare?: (d: string) => Promise<void>) => {
    const src = await mkdtemp(join(dir, 'quelle-'));
    const root = type === 'wordpress' ? 'wp-content' : 'current';
    await mkdir(join(src, root), { recursive: true });
    for (const [n, t] of Object.entries(files)) {
      await mkdir(join(src, root, n, '..'), { recursive: true });
      await writeFile(join(src, root, n), t);
    }
    await prepare?.(join(src, root));
    const b = join(vps, 'backups', domain);
    await mkdir(b, { recursive: true });
    if (type === 'wordpress') {
      await mkdir(join(b, stamp(when)));
      execFileSync('zstd', ['-q', '-o', join(b, stamp(when), 'db.sql.zst')], { input: SQL });
      execFileSync('tar', ['--zstd', '-cf', join(b, stamp(when), 'wp-content.tar.zst'), '-C', src, root]);
    } else execFileSync('tar', ['--zstd', '-cf', join(b, `${stamp(when)}.tar.zst`), '-C', src, root]);
    await s.db.query("INSERT INTO site_backup (server_id, domain, type, count, latest_at, since, last_run_at, last_ok) VALUES ($1, $2, $3, 1, $4, now() - interval '9 days', $4, true) ON CONFLICT (server_id, domain) DO UPDATE SET latest_at = $4", [server.id, domain, type, when]);
  };
  const env: BackupEnv = { kopiaBin: KOPIA!, stateDir: join(dir, 'state'), storageDir: join(dir, 'fehlt'), pocketIdDir: null, rustdeskDir: null, sitesDir, databaseUrl: 'postgres://unused', filesystemRepo: join(dir, 'repo'), dump: async (f) => writeFile(f, 'PGDMP') };
  await mkdir(env.filesystemRepo!);
  await mkdir(`${env.filesystemRepo}-sites`);
  const keys = new KeyRing(s.config.instanceKey);
  const tick = (e = env) => backupTick(e, s.db, keys);
  await api.backup.saveSettings({ ...settings, expectedVersion: 0 });
  const connect = async () => (await api.backup.connect(), await tick());
  const site = async (domain: string) => (await api.backup.overview()).sites!.find((x) => x.domain === domain);
  return { s, c, api, dir, sitesDir, server, inst, seen, at, nightly, env, keys, tick, connect, site };
}

describe.skipIf(!ready)('Websites im Speicher von CMX One', () => {
  it('holt jede Website ab, legt sie einzeln ab, zeigt Dateien und setzt zurück; nichts vom Speicher geht an den Website-Server', async () => {
    const t = await setup();
    const { s, api } = t;
    await t.nightly('blog.kunde.ch', 'wordpress', t.at(30), { 'uploads/bild.txt': 'erste Fassung' }, (d) => symlink('uploads', join(d, 'link')));
    await t.nightly('kunde.ch', 'astro', t.at(5), { 'index.html': '<h1>Kunde</h1>' });
    // ohne verbundenen Speicher geschieht nichts
    expect(await siteStoreTick(s.db, s.config)).toBe(false);
    expect(t.seen.commands).toHaveLength(0);
    await t.connect();
    // immer nur eine Website unterwegs
    expect(await siteStoreTick(s.db, s.config)).toBe(true);
    expect((await s.db.query('SELECT domain, state, error FROM site_copy')).rows).toEqual([{ domain: 'blog.kunde.ch', state: 'received', error: null }]);
    const n = t.seen.stdin.length;
    expect(await siteStoreTick(s.db, s.config)).toBe(true);
    expect(t.seen.stdin).toHaveLength(n);
    expect(await t.tick()).toBe(true);
    expect((await s.db.query('SELECT state, error FROM site_copy')).rows).toEqual([{ state: 'saved', error: null }]);
    await siteStoreTick(s.db, s.config);
    await t.tick();
    expect(await siteStoreTick(s.db, s.config)).toBe(false);
    // Durchgang wieder leer, auf dem CMX-Server bleibt keine Kopie
    expect(await readdir(t.sitesDir)).toEqual([]);
    expect(await readdir(join(t.env.stateDir, 'websites', 'wordpress'))).toEqual([]);
    // CMX One und Websites getrennt abgelegt
    expect((await readdir(`${t.env.filesystemRepo}-sites`)).length).toBeGreaterThan(1);
    // Der Website-Server kennt weder Speicher noch Schlüssel
    const all = [...t.seen.commands, ...t.seen.stdin].join('\n');
    for (const x of [SECRET, REPO_PW, 'AKIATEST', 's3.example.ch']) expect(all).not.toContain(x);
    expect(t.seen.commands.some((x) => x.includes('TRANSFER_TOKEN='))).toBe(false);

    expect(await t.site('kunde.ch')).toMatchObject({ type: 'astro', instanceId: null, error: null, stands: [{ at: t.at(5).toISOString(), files: 1 }] });
    const blog = (await t.site('blog.kunde.ch'))!;
    expect(blog).toMatchObject({ instanceId: t.inst.id, restore: null });
    // die Liste der CMX-Sicherungen bleibt davon frei
    expect((await api.backup.overview()).snapshots).toEqual([]);

    // einzelne Datei
    let b = await api.backup.browse(blog.stands[0]!.id);
    await t.tick();
    b = await api.backup.browseStatus(b.id);
    expect(b.entries.map((e) => e.name)).toEqual(['wp-content', 'db.sql']);
    for (const name of ['wp-content', 'uploads']) {
      b = await api.backup.browse(blog.stands[0]!.id, { requestId: b.id, name });
      await t.tick();
      b = await api.backup.browseStatus(b.id);
    }
    let x = await api.backup.extract(b.id, 'bild.txt');
    await t.tick();
    x = await api.backup.extractStatus(x.id);
    expect(await (await api.backup.download(x.id)).text()).toBe('erste Fassung');

    // zweiter Stand, dann auf den ersten zurück
    await t.nightly('blog.kunde.ch', 'wordpress', t.at(6), { 'uploads/bild.txt': 'zweite Fassung' });
    await siteStoreTick(s.db, s.config);
    await t.tick();
    const two = (await t.site('blog.kunde.ch'))!;
    expect(two.stands).toHaveLength(2);
    expect((await api.backup.restoreSite(two.stands[1]!.id)).sites!.find((y) => y.domain === 'blog.kunde.ch')!.restore).toMatchObject({ state: 'queued' });
    await expect(api.backup.restoreSite(two.stands[0]!.id)).rejects.toMatchObject({ code: 'conflict' });
    await t.tick();
    const finished = async () => {
      for (let i = 0; i < 400; i++) {
        const r = (await t.site('blog.kunde.ch'))!.restore!;
        if (r.state === 'succeeded' || r.state === 'failed') return r;
        await new Promise((r2) => setTimeout(r2, 25));
      }
      throw new Error('Zeitüberschreitung');
    };
    expect(await finished()).toMatchObject({ state: 'succeeded', error: null });
    const back = await mkdtemp(join(t.dir, 'zurueck-'));
    await writeFile(join(back, 'p'), t.seen.got!);
    execFileSync('tar', ['--zstd', '-xf', 'p'], { cwd: back });
    expect(await readFile(join(back, 'wp-content/uploads/bild.txt'), 'utf8')).toBe('erste Fassung');
    expect(await readFile(join(back, 'db.sql'), 'utf8')).toBe(SQL);
    // Links nimmt der Website-Server nicht an, darum gar nicht erst darin
    expect(await readdir(join(back, 'wp-content'))).toEqual(['uploads']);
    expect(await readdir(t.sitesDir)).toEqual([]);
    expect((await s.db.query("SELECT state FROM hosting_run WHERE kind = 'restore'")).rows).toEqual([{ state: 'ok' }]);
    expect((await api.audit('instance', t.inst.id)).map((l) => l.summary)).toEqual(expect.arrayContaining([expect.stringContaining('Website auf einen früheren Stand zurückgesetzt')]));
    // Fehler des Website-Servers kommt an
    t.seen.restoreError = 'Die Website antwortet mit diesem Stand nicht. Der bisherige Stand ist wieder aktiv.';
    await api.backup.restoreSite(two.stands[1]!.id);
    await t.tick();
    expect(await finished()).toEqual({ state: 'failed', error: t.seen.restoreError, at: expect.any(String) });
    // ohne Instanz kein Zurücksetzen
    await expect(api.backup.restoreSite((await t.site('kunde.ch'))!.stands[0]!.id)).rejects.toMatchObject({ code: 'validation' });

    // einmal am Tag Wartung, danach Ruhe
    expect(await t.tick()).toBe(true);
    expect((await s.db.query('SELECT maintained_at IS NOT NULL AS ok, error FROM site_store')).rows[0]).toEqual({ ok: true, error: null });
    expect(await t.tick()).toBe(false);
    // wöchentliche Prüfung: reihum eine Website ganz zurückholen
    expect([await verifySites(t.env, s.db, t.keys), await verifySites(t.env, s.db, t.keys)]).toEqual([' · 2 Websites im Speicher, blog.kunde.ch zur Probe zurückgeholt', ' · 2 Websites im Speicher, kunde.ch zur Probe zurückgeholt']);
    // Neuinstallation: Der Sicherungsdienst findet alles im Speicher wieder
    await s.db.query("DELETE FROM backup_snapshot WHERE source = 'website'");
    await rm(t.env.stateDir, { recursive: true, force: true });
    await t.connect();
    await s.db.query("UPDATE site_store SET maintained_at = NULL, tried_at = NULL");
    await s.db.query("INSERT INTO backup_snapshot (id, source, site_domain, site_type, created_at) VALUES ('abgelaufen', 'website', 'kunde.ch', 'astro', now())");
    await t.tick();
    expect((await api.backup.overview()).sites!.map((y) => [y.domain, y.stands.length])).toEqual([['blog.kunde.ch', 2], ['kunde.ch', 1]]);
  }, 180_000);

  it('unbrauchbare und bösartige Pakete landen nicht im Speicher und schaden nicht; Meldung und Ticket-Ampel', async () => {
    const t = await setup();
    const { s } = t;
    await t.connect();
    const geheim = join(t.dir, 'geheim');
    await writeFile(geheim, 'nur für CMX');
    // Link nach aussen (je nach tar bleibt er ein Link oder wird eine Datei mit dem Ziel als Text); die Startseite ist nur ein Link
    await t.nightly('kunde.ch', 'astro', t.at(5), {}, async (d) => {
      await symlink(geheim, join(d, 'raus'));
      await symlink('raus', join(d, 'index.html'));
    });
    await siteStoreTick(s.db, s.config);
    await t.tick();
    expect((await t.site('kunde.ch'))!).toMatchObject({ stands: [], error: 'Die Startseite fehlt in der Sicherung.' });
    expect(await readFile(geheim, 'utf8')).toBe('nur für CMX');
    // vor Ablauf einer Stunde nicht nochmals
    expect(await siteStoreTick(s.db, s.config)).toBe(false);
    // abgebrochener Datenbankabzug
    const when = t.at(4);
    await t.nightly('blog.kunde.ch', 'wordpress', when, { a: 'a' });
    const b = join(t.dir, 'vps/backups/blog.kunde.ch', when.toISOString().replace(/[-:T]/g, '').slice(0, 14));
    execFileSync('zstd', ['-q', '-f', '-o', join(b, 'db.sql.zst')], { input: 'CREATE TABLE `wp_options`' });
    await siteStoreTick(s.db, s.config);
    await t.tick();
    expect((await t.site('blog.kunde.ch'))!).toMatchObject({ stands: [], error: 'Die Datenbank in der Sicherung ist unvollständig.' });
    // beim ersten Mal geduldig, nach drei Versuchen Warnung (Alarmregel S3)
    const health = async () => (await siteBackups(s.db)).find((x) => x.domain === 'blog.kunde.ch')!;
    expect((await health()).health).toBe('ok');
    await s.db.query('UPDATE site_copy SET tries = 3');
    expect(await health()).toMatchObject({ health: 'warning', text: 'Noch nie in den Speicher gelegt: Die Datenbank in der Sicherung ist unvollständig.' });
    await s.db.query("UPDATE site_copy SET saved_stamp = now() - interval '3 days'");
    expect((await health()).text).toMatch(/^Seit 3 Tagen nicht in den Speicher gelegt/);
    // Neustart mitten in der Übertragung
    await s.db.query("UPDATE site_copy SET state = 'fetching'");
    await writeFile(join(t.sitesDir, 'eingang-kunde.ch.tar.teil'), 'x');
    await closeSiteStoreAtStart(s.db, s.config);
    expect(await readdir(t.sitesDir)).toEqual([]);
    expect(await siteStoreTick(s.db, s.config)).toBe(true);
    // ohne gültigen Einmal-Schlüssel nimmt CMX nichts an
    expect((await fetch(`${s.url}/api/v1/websites/hooks/transfer`, { method: 'PUT', headers: { Authorization: `Bearer ${'a'.repeat(48)}` }, body: 'x' })).status).toBe(403);
  }, 120_000);
});
