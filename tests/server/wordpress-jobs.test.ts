import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { wordpressTick, wpHooks } from '../../apps/server/src/wordpress/jobs';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer, type TestServer } from './helpers';

/**
 * 7.3 WordPress wie Altversion: CMX-Zugang mit bestätigtem Host-Schlüssel, Messwerte per WP-CLI über das echte
 * CMX-Plugin (lokale Shell + WP-CLI-Ersatz), freigegebene Aufträge mit Sicherung davor, Wiederherstellung.
 */
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
const FAKE_WP = fileURLToPath(new URL('./fake-wp', import.meta.url));
let fake: FakeTermix | null = null;
afterEach(async () => {
  await fake?.close();
  fake = null;
  wpHooks.probe = undefined;
});

const fp = (hex: string) => 'SHA256:' + createHash('sha256').update(Buffer.from(hex, 'hex')).digest('base64').replace(/=+$/, '');
const d2 = (n: number) => String(n).padStart(2, '0');
const logStamp = (d: Date) => `${d2(d.getUTCDate())}-${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]}-${d.getUTCFullYear()} ${d2(d.getUTCHours())}:${d2(d.getUTCMinutes())}:${d2(d.getUTCSeconds())} UTC`;

async function setup() {
  fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
  const home = await realpath(await mkdtemp(join(tmpdir(), 'cmx-wp-home-')));
  const site = await realpath(await mkdtemp(join(tmpdir(), 'cmx-wp-site-')));
  mkdirSync(join(site, 'wp-content', 'plugins'), { recursive: true });
  writeFileSync(join(site, 'wp-content', 'marker.txt'), 'vorher');
  const now = new Date();
  writeFileSync(
    join(site, 'wp-content', 'debug.log'),
    [
      `[${logStamp(new Date(now.getTime() - 3600_000))}] PHP Fatal error:  Uncaught Error: Call to undefined function foo() in ${site}/wp-content/plugins/shop/shop.php:42`,
      `[${logStamp(new Date(now.getTime() - 1800_000))}] PHP Warning:  Undefined variable $x in ${site}/wp-content/themes/t/functions.php on line 7`,
      `[${logStamp(new Date(now.getTime() - 3 * 86400_000))}] PHP Fatal error:  alt in ${site}/x.php:1`,
    ].join('\n'),
  );
  const state = join(home, 'wp-state.json');
  writeFileSync(
    state,
    JSON.stringify({
      core: '6.6.2',
      coreUpdate: '6.7.1',
      plugins: [
        { slug: 'shop', title: 'Shop', status: 'active', version: '2.0.0', update: '2.1.0' },
        { slug: 'alt-plugin', title: 'Alt', status: 'inactive', version: '1.0.0', update: null },
      ],
      themes: [{ slug: 'twentytwentyfour', title: 'Twenty Twenty-Four', status: 'active', version: '1.2', update: null }],
    }),
  );
  Object.assign(fake.execEnv, { PATH: `${FAKE_WP}:${process.env.PATH}`, HOME: home, CMX_FAKE_WP_STATE: state });
  wpHooks.probe = async () => ({ httpStatus: 200, responseMs: 123, sslValidUntil: '2027-03-01' });
  const termix: TermixConfig = { url: fake.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: PUB };
  const s = await startServer({ termix });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const server = await api.servers.save({ data: { name: 'Web 1', status: 'active', hostname: 'web1.example.ch', ipAddress: '', os: 'Debian', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: '', responsibleUserId: null, sshPort: 22, sshUser: 'deploy' } });
  const inst = await api.instances.save({ data: { name: 'Shop', status: 'active', serverId: server.id, domain: 'shop.example.ch', application: 'WordPress', appVersion: '6.6', contactId: null, notes: '', responsibleUserId: null, installPath: site } });
  return { s, c, api, server, inst, site, home, state, f: fake };
}
const drain = async (s: TestServer) => {
  for (let i = 0; i < 20 && (await wordpressTick(s.db, s.config)); i++);
};
const verify = async (api: ReturnType<Client['api']>, serverId: string, f: FakeTermix) => {
  const first = await api.wordpress.verifyAccess(serverId);
  expect(first).toEqual({ state: 'confirm', fingerprint: fp(f.serverKey.hex) });
  return api.wordpress.verifyAccess(serverId, fp(f.serverKey.hex));
};

describe('7.3 WordPress (WP-CLI über Termix)', () => {
  it('CMX-Zugang: öffentlicher Schlüssel, Host-Schlüssel erst nach Bestätigung, abweichender abgelehnt', async () => {
    const { api, server, f } = await setup();
    const a = await api.wordpress.access(server.id);
    expect(a).toMatchObject({ configured: true, publicKey: PUB, sshUser: 'deploy', fingerprint: null, verifiedAt: null });
    expect(a.installCommand).toContain(`'${PUB}'`);
    // erster Kontakt: nichts gespeichert, Fingerabdruck zur Bestätigung
    expect(await api.wordpress.verifyAccess(server.id)).toEqual({ state: 'confirm', fingerprint: fp(f.serverKey.hex) });
    expect(f.hostKeys.size).toBe(0);
    await expect(api.wordpress.verifyAccess(server.id, 'SHA256:' + 'A'.repeat(43))).rejects.toMatchObject({ code: 'conflict' });
    const ok = await api.wordpress.verifyAccess(server.id, fp(f.serverKey.hex));
    expect(ok.state).toBe('verified');
    expect(ok.state === 'verified' && ok.access).toMatchObject({ fingerprint: fp(f.serverKey.hex) });
    expect(f.hosts[0]).toMatchObject({ authType: 'key', credentialId: 5, overrideCredentialUsername: true, shareSshAuth: false });
    // Schlüssel beim Server entfernt → verständliche Meldung
    f.authorized.value = false;
    await expect(api.wordpress.verifyAccess(server.id)).rejects.toMatchObject({ code: 'validation', message: expect.stringContaining('deploy') });
  });

  it('Messwerte: Version, Updates, Plugins/Themes, PHP, Fehler aus debug.log (24 h), HTTP/TLS', async () => {
    const { s, api, server, inst, f } = await setup();
    await expect(api.wordpress.refresh(inst.id)).rejects.toMatchObject({ code: 'validation' });
    await verify(api, server.id, f);
    await api.wordpress.refresh(inst.id);
    await drain(s);
    const site = (await api.wordpress.sites()).find((x) => x.instanceId === inst.id)!;
    expect(site.error).toBeNull();
    expect(site.site).toMatchObject({ wpVersion: '6.6.2', wpUpdate: '6.7.1', phpVersion: '8.2.12', dbVersion: '10.11.6-MariaDB', httpStatus: 200, responseMs: 123, sslValidUntil: '2027-03-01', adminUsers: 2, phpErrors24h: 2, phpFatal24h: 1 });
    expect(site.site!.plugins).toEqual(expect.arrayContaining([expect.objectContaining({ slug: 'shop', active: true, updateVersion: '2.1.0' }), expect.objectContaining({ slug: 'alt-plugin', active: false })]));
    expect(site.site!.recentErrors[0]).toMatchObject({ level: 'warning', source: 'wp-content/themes/t/functions.php:7' });
    expect(JSON.stringify(site.site!.recentErrors)).not.toContain('/tmp');
  });

  it('Auftrag nach Freigabe: Sicherung davor, Plugin-Update, Messwerte danach neu; zweiter Auftrag gesperrt', async () => {
    const { s, api, server, inst, f, home, state } = await setup();
    await verify(api, server.id, f);
    const p = await api.wordpress.preview(inst.id, { action: 'plugin.update', slug: 'shop' });
    expect(p.backupFirst).toBe(true);
    expect(p.steps.join('\n')).toContain('wp plugin update shop');
    await expect(api.wordpress.run(inst.id, { action: 'plugin.update', slug: 'shop' }, 'f'.repeat(64), 'req-wp-0001')).rejects.toMatchObject({ code: 'conflict' });
    const job = await api.wordpress.run(inst.id, { action: 'plugin.update', slug: 'shop' }, p.intentHash, 'req-wp-0002');
    expect(job.state).toBe('queued');
    expect((await api.wordpress.run(inst.id, { action: 'plugin.update', slug: 'shop' }, p.intentHash, 'req-wp-0002')).id).toBe(job.id);
    const p2 = await api.wordpress.preview(inst.id, { action: 'backup' });
    await expect(api.wordpress.run(inst.id, { action: 'backup' }, p2.intentHash, 'req-wp-0003')).rejects.toMatchObject({ code: 'conflict' });
    await drain(s);
    const done = await api.wordpress.job(job.id);
    expect(done).toMatchObject({ state: 'succeeded', exitCode: 0 });
    expect(done.backupStamp).toMatch(/^\d{8}T\d{6}Z$/);
    expect(existsSync(join(home, 'cmx-backups', inst.id.replace(/-/g, ''), done.backupStamp!, 'db.sql.gz'))).toBe(true);
    expect(JSON.parse(readFileSync(state, 'utf8')).calls).toEqual(expect.arrayContaining(['db export -', 'plugin update shop']));
    const site = (await api.wordpress.sites()).find((x) => x.instanceId === inst.id)!;
    expect(site.site!.plugins.find((x) => x.slug === 'shop')).toMatchObject({ version: '2.1.0', updateVersion: null });
    expect(site.site!.lastBackupAt).toBeTruthy();
    expect((await api.wordpress.backups(inst.id)).map((b) => b.stamp)).toContain(done.backupStamp);
  });

  it('Wiederherstellung: Sicherung des aktuellen Stands, Datenbank und wp-content aus der gewählten Sicherung', async () => {
    const { s, api, server, inst, f, site, state } = await setup();
    await verify(api, server.id, f);
    const b = await api.wordpress.run(inst.id, { action: 'backup' }, (await api.wordpress.preview(inst.id, { action: 'backup' })).intentHash, 'req-wp-0010');
    await drain(s);
    const stamp = (await api.wordpress.job(b.id)).backupStamp!;
    writeFileSync(join(site, 'wp-content', 'marker.txt'), 'nachher');
    await expect(api.wordpress.preview(inst.id, { action: 'restore', stamp: '20200101T000000Z', scope: 'all' })).rejects.toMatchObject({ code: 'validation' });
    const p = await api.wordpress.preview(inst.id, { action: 'restore', stamp, scope: 'all' });
    expect(p.steps.join('\n')).toContain(`wp db import ← Sicherung ${stamp}`);
    const r = await api.wordpress.run(inst.id, { action: 'restore', stamp, scope: 'all' }, p.intentHash, 'req-wp-0011');
    // Zeitstempel der neuen Sicherung muss sich unterscheiden
    await new Promise((x) => setTimeout(x, 1100));
    await drain(s);
    expect(await api.wordpress.job(r.id)).toMatchObject({ state: 'succeeded' });
    expect(readFileSync(join(site, 'wp-content', 'marker.txt'), 'utf8')).toBe('vorher');
    expect(JSON.parse(readFileSync(state, 'utf8')).imported).toBe(1);
  });

  it('Fehler: WP-CLI-Fehler sichtbar, geänderter Host-Schlüssel verhindert jede Ausführung', async () => {
    const { s, api, server, inst, f, state } = await setup();
    await verify(api, server.id, f);
    const st = JSON.parse(readFileSync(state, 'utf8'));
    writeFileSync(state, JSON.stringify({ ...st, failOn: 'plugin install' }));
    const p = await api.wordpress.preview(inst.id, { action: 'plugin.install', slug: 'kaputt' });
    const j = await api.wordpress.run(inst.id, { action: 'plugin.install', slug: 'kaputt' }, p.intentHash, 'req-wp-0020');
    await drain(s);
    const failed = await api.wordpress.job(j.id);
    expect(failed.state).toBe('failed');
    expect(failed.output).toContain('simulierter Fehler');
    f.serverKey.hex = 'cd'.repeat(51);
    await api.wordpress.refresh(inst.id);
    await drain(s);
    expect((await api.wordpress.sites()).find((x) => x.instanceId === inst.id)!.error).toContain('Host-Schlüssel');
  });

  it('nur Administration ändert; Leserolle sieht Messwerte und Protokoll', async () => {
    const { c, api, server, inst, f } = await setup();
    await verify(api, server.id, f);
    await c.login('member');
    await expect(c.api().wordpress.preview(inst.id, { action: 'backup' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(c.api().wordpress.verifyAccess(server.id)).rejects.toMatchObject({ code: 'forbidden' });
    await c.login('readonly');
    expect(await c.api().wordpress.jobs(inst.id)).toEqual([]);
  });
});
