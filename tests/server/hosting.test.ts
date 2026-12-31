import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { termixHostId } from '../../apps/server/src/routes/terminal';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { hostingHooks } from '../../apps/server/src/routes/hosting';
import { objectPath } from '../../apps/server/src/routes/files';
import { kumaHooks } from '../../apps/server/src/monitoring/kuma-write';
import { fakeKuma } from './fake-kuma';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer } from './helpers';

/**
 * Hosting-Server (16.12.2026): Erstanmeldung mit Kennwort (nie gespeichert), Host-Schlüssel bestätigen, Bootstrap mit
 * Live-Schritten, Aussperr-Schutz vor der Härtung, state.json → „Bereit“, Setup-Protokoll; Instanz anlegen/entfernen.
 */
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
const USER_KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl inhaber@mac';
hostingHooks.pollMs = 5;
hostingHooks.dir = resolve(__dirname, '../../deploy/hosting');

let fake: FakeTermix | null = null;
afterEach(async () => {
  kumaHooks.connect = undefined;
  await fake?.close();
  fake = null;
});
const fp = (hex: string) => 'SHA256:' + createHash('sha256').update(Buffer.from(hex, 'hex')).digest('base64').replace(/=+$/, '');
const line = (step: string, state: string, msg: string) => JSON.stringify({ step, state, msg });
const STATE = JSON.stringify({ bootstrap_version: '1.0.0', os: 'ubuntu 24.04', capabilities: ['astro', 'wordpress'], proxy: 'running', runtime: { engine: 'docker', version: '27' }, instances: [] });

/** Einstellungsdateien der Aufrufe „cmx-wp setup“ */
const setups: string[] = [];
/** simulierter VPS: antwortet auf die festen Abläufe des Plugins */
function vps(f: FakeTermix, opts: { helpers?: boolean; sudo?: boolean; jobOutput?: string[]; jobCode?: number; state?: string; sudoVia?: (ip: string) => boolean } = {}) {
  const commands: string[] = [];
  let polls = 0;
  const output = opts.jobOutput ?? [line('os', 'running', 'Betriebssystem prüfen'), line('os', 'ok', 'Ubuntu 24.04'), line('docker', 'ok', 'Docker 27 mit Compose'), line('done', 'ok', 'Fertig')];
  f.execHandler.fn = (cmd, stdin) => {
    commands.push(cmd);
    if (cmd.includes('CMX_KEYS_OK')) return { stdout: 'CMX_KEYS_OK\n', code: 0 };
    const up = /printf %s '([A-Za-z0-9+/=]+)' \| base64 -d \| gzip -dc > \/tmp\/cmx-hosting\/[a-z.-]+\.new/.exec(cmd);
    if (up) return { stdout: createHash('sha256').update(gunzipSync(Buffer.from(up[1]!, 'base64'))).digest('hex') + '\n', code: 0 };
    // WordPress fertig einrichten (cmx-wp setup, 20.12.2026)
    if (cmd.includes('@@STATE') && cmd.includes('wp_setup-')) return { stdout: '@@STATE done 0\n' + [line('install', 'ok', 'Installiert, Administrator admin'), JSON.stringify({ ok: true, host: 'x', installed: true })].join('\n') + '\n', code: 0 };
    if (cmd.includes('cmx-wp setup')) {
      setups.push(stdin ?? '');
      return { stdout: 'CMX_JOB_STARTED\n', code: 0 };
    }
    if (cmd.includes('@@STATE')) {
      polls++;
      const half = Math.ceil(output.length / 2);
      if (polls === 1) return { stdout: '@@STATE running\n' + output.slice(0, half).join('\n') + '\n', code: 0 };
      return { stdout: `@@STATE done ${opts.jobCode ?? 0}\n` + output.slice(half).join('\n') + '\n', code: 0 };
    }
    if (cmd.includes('CMX_HELPERS_OK')) return opts.helpers === false ? { stdout: '', stderr: 'unerwartet', code: 99 } : { stdout: 'CMX_HELPERS_OK 1\n', code: 0 };
    if (cmd.includes('cmx-instance create') && stdin) setups.push(stdin);
    if (cmd.includes('CMX_JOB_STARTED')) return { stdout: 'CMX_JOB_STARTED\n', code: 0 };
    if (cmd.includes('CMX_SUDO_OK') && opts.sudoVia && !opts.sudoVia(f.hosts.at(-1)?.ip ?? '')) return { stdout: '', stderr: 'Zeitüberschreitung', code: 255 };
    if (cmd.includes('CMX_SUDO_OK')) return opts.sudo === false ? { stdout: '', stderr: 'sudo: a password is required', code: 1 } : { stdout: 'CMX_SUDO_OK\n', code: 0 };
    if (cmd.includes('--harden')) return { stdout: [line('ssh_harden', 'running', 'SSH härten'), line('ssh_harden', 'ok', 'Kennwort- und Root-Login abgeschaltet.'), line('done', 'ok', 'Fertig')].join('\n') + '\n', code: 0 };
    if (cmd.includes('cat /srv/cmx/state.json')) return { stdout: (opts.state ?? STATE) + '\n', code: 0 };
    return { stdout: '', stderr: 'unerwartet', code: 99 };
  };
  return commands;
}

async function setup() {
  fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
  const termix: TermixConfig = { url: fake.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: PUB };
  const s = await startServer({ termix, hostingMonitor: ['BESZEL_KEY=ssh-ed25519 AAAAbeszel'] });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const server = await api.servers.save({ data: { name: 'test.example.ch · Hosting', status: 'unknown', hostname: '', ipAddress: '203.0.113.10', os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: '' } });
  return { s, c, api, server, f: fake };
}
// Auf langsamen CI-Rechnern (GitHub Actions) braucht ein Lauf länger als lokal: bis 30 s warten (17.12.2026)
const until = async <T,>(load: () => Promise<T>, ok: (v: T) => boolean) => {
  for (let i = 0; i < 3000; i++) {
    const v = await load();
    if (ok(v)) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('Zeitüberschreitung');
};
/** Lauf beendet: ein Lauf existiert schon, er läuft nicht mehr, und der Serverstatus ist nachgezogen (vorher Wettlauf auf CI) */
const finished = (x: { state: string; run?: { state: string } | null }) => !!x.run && x.run.state !== 'running' && x.state !== 'running';

describe('Hosting-Server vorbereiten', () => {
  it('Erstanmeldung, Host-Schlüssel bestätigen, Live-Schritte, Aussperr-Schutz, „Bereit“, Protokoll – Kennwort nirgends gespeichert', async () => {
    const { s, api, server, f } = await setup();
    const cmds = vps(f);
    const input = { username: 'root', password: f.loginPassword.value, publicKeys: `${USER_KEY}\n\n`, ipv6: '2001:db8::10' };
    // Eingaben prüfen
    await expect(api.hosting.prepare(server.id, { ...input, publicKeys: 'kein schlüssel' })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.hosting.prepare(server.id, { ...input, password: '' })).rejects.toMatchObject({ code: 'validation' });
    // 1. Fingerabdruck zur Bestätigung, nichts gestartet
    const first = await api.hosting.prepare(server.id, input);
    expect(first).toEqual({ state: 'confirm', fingerprint: fp(f.serverKey.hex) });
    expect((await api.hosting.get(server.id)).run).toBeNull();
    // falscher Fingerabdruck wird abgelehnt
    await expect(api.hosting.prepare(server.id, { ...input, fingerprint: 'SHA256:' + 'A'.repeat(43) })).rejects.toBeTruthy();
    // 2. bestätigt → Lauf startet
    const started = await api.hosting.prepare(server.id, { ...input, fingerprint: first.state === 'confirm' ? first.fingerprint : '' });
    expect(started.state).toBe('started');
    const done = await until(() => api.hosting.get(server.id), finished);
    expect(done.run?.error).toBeNull();
    expect(done).toMatchObject({ state: 'ready', capabilities: ['astro', 'wordpress'], os: 'ubuntu 24.04', bootstrapVersion: '1.0.0', ipv6: '', fingerprint: fp(f.serverKey.hex) });
    expect(done.run!.steps.map((x) => [x.step, x.state])).toEqual([
      ['connect', 'ok'],
      ['keys', 'ok'],
      ['upload', 'ok'],
      ['os', 'ok'],
      ['docker', 'ok'],
      ['done', 'ok'],
      ['lockout_test', 'ok'],
      ['ssh_harden', 'ok'],
      ['state_read', 'ok'],
    ]);
    // Reihenfolge: Aussperr-Test vor der Härtung; Schlüssel (eigene + CMX) für root und cloudmeister
    const iTest = cmds.findIndex((x) => x.includes('CMX_SUDO_OK'));
    const iHarden = cmds.findIndex((x) => x.includes('--harden'));
    expect(iTest).toBeGreaterThan(-1);
    expect(iHarden).toBeGreaterThan(iTest);
    const keysCmd = cmds.find((x) => x.includes('CMX_KEYS_OK'))!;
    const keys = Buffer.from(/K=\$\(printf %s '\\''([A-Za-z0-9+/=]+)'\\''/.exec(keysCmd)?.[1] ?? /printf %s '([A-Za-z0-9+/=]+)'/.exec(keysCmd)![1]!, 'base64').toString();
    expect(keys).toContain(USER_KEY);
    expect(keys).toContain(PUB);
    expect(keysCmd).toContain('cloudmeister');
    // Erstanmeldung mit dem eingegebenen Benutzer, danach alles als cloudmeister – auch der Aussperr-Test (Termix 26.12
    // übernimmt bei ausgegebenen Hosts keinen anderen Benutzernamen, daher eigene Host-Variante im Plugin)
    // (Kennwort-Aufrufe: Rückfrage, falscher Fingerabdruck, bestätigt)
    expect(f.execUsers.slice(0, 3)).toEqual(['root', 'root', 'root']);
    expect(new Set(f.execUsers.slice(3))).toEqual(new Set(['cloudmeister']));
    // Agenten-Werte nur als Datei
    expect(cmds.find((x) => x.includes('cmx-host-bootstrap.sh --name'))).toContain('monitor.env');
    // Kennwort genau einmal angemeldet (beim ersten Aufruf bricht die Host-Schlüssel-Rückfrage vor der Anmeldung ab), nie in DB oder Protokoll
    expect(f.loginPassword.seen).toEqual([f.loginPassword.value]);
    const dump = JSON.stringify((await s.db.query("SELECT * FROM audit_log")).rows) + JSON.stringify((await s.db.query('SELECT * FROM hosting_run_step')).rows) + JSON.stringify((await s.db.query('SELECT * FROM hosting_run')).rows);
    expect(dump).not.toContain(f.loginPassword.value);
    expect(cmds.join('\n')).not.toContain(f.loginPassword.value);
    // Server: cloudmeister, Setup-Protokoll in Dateien beim Server
    expect((await api.servers.get(server.id)).sshUser).toBe('cloudmeister');
    // fertig eingerichtet = Status „Aktiv“ (Reiny 21.12.2026)
    expect((await api.servers.get(server.id)).status).toBe('active');
    // Protokoll wird erst nach dem Laufende abgelegt (finally) – darauf warten, sonst Wettlauf auf CI
    const loadFile = async () => (await s.db.query("SELECT f.name, f.storage_key FROM file f JOIN file_link l ON l.file_id = f.id AND l.entity_type = 'server' AND l.entity_id = $1", [server.id])).rows[0];
    const file = await until(loadFile, (x) => !!x);
    expect(file?.name).toMatch(/^Setup-Protokoll test\.example\.ch · Hosting/);
    const text = await readFile(objectPath(s.config.storageDir, file.storage_key), 'utf8');
    expect(text).toContain('[OK  ] ssh_harden');
    expect(text).not.toContain(f.loginPassword.value);
    // Auswahl im Modul Instanzen
    expect(await api.hosting.readyServers('WordPress')).toContainEqual({ id: server.id, name: 'test.example.ch · Hosting' });
    expect(await api.hosting.readyServers('Shopware')).toEqual([]);

    // zweiter Lauf ohne Kennwort (idempotent): keine neue Erstanmeldung
    const again = await api.hosting.prepare(server.id, { username: 'root', publicKeys: '' });
    expect(again.state).toBe('started');
    await until(() => api.hosting.get(server.id), finished);
    expect(f.loginPassword.seen).toHaveLength(1);
    expect((await api.hosting.get(server.id)).state).toBe('ready');
  });

  it('Aussperr-Schutz: ohne sudo als cloudmeister wird nicht gehärtet, Schritt rot, Status fehlgeschlagen', async () => {
    const { api, server, f } = await setup();
    const cmds = vps(f, { sudo: false });
    const input = { username: 'root', password: f.loginPassword.value, publicKeys: USER_KEY };
    await api.hosting.prepare(server.id, input);
    await api.hosting.prepare(server.id, { ...input, fingerprint: fp(f.serverKey.hex) });
    const h = await until(() => api.hosting.get(server.id), finished);
    expect(h.state).toBe('failed');
    expect(h.run!.steps.find((x) => x.step === 'lockout_test')?.state).toBe('fail');
    expect(h.run!.steps.find((x) => x.step === 'ssh_harden')).toMatchObject({ state: 'fail', msg: expect.stringContaining('Kennwort-Login bleibt aktiv') });
    expect(cmds.some((x) => x.includes('--harden'))).toBe(false);
    expect((await api.hosting.readyServers('Astro')).map((x) => x.id)).not.toContain(server.id);
  });

  it('bestehender Hosting-Server nach einer Neuinstallation: CMX-Zugang geprüft → „Server vorbereiten“ ohne Kennwort mit dem Schlüssel (Regel 87)', async () => {
    const { s, api, server, f } = await setup();
    const cmds = vps(f);
    // ohne geprüften Zugang braucht es das Kennwort
    await expect(api.hosting.prepare(server.id, { username: 'root', password: '', publicKeys: '' })).rejects.toMatchObject({ code: 'validation' });
    // CMX-Zugang geprüft (Schlüssel beim Benutzer cloudmeister eingetragen, Host-Schlüssel bestätigt)
    await s.db.query("UPDATE server SET ssh_user = 'cloudmeister', access_fingerprint = $2, access_verified_at = now() WHERE id = $1", [server.id, fp(f.serverKey.hex)]);
    const r = await api.hosting.prepare(server.id, { username: 'root', password: '', publicKeys: '' });
    expect(r.state).toBe('started');
    const h = await until(() => api.hosting.get(server.id), finished);
    expect(h.state).toBe('ready');
    expect(h.run!.steps.find((x) => x.step === 'keys')?.msg).toBe('Schlüssel bereits eingetragen');
    // keine Kennwort-Anmeldung, Skripte neu übertragen
    expect(cmds.some((x) => x.includes('/tmp/cmx-hosting/cmx-instance.new'))).toBe(true);
  });

  it('NetBird (Regel 96): mit NetBird-IP im state.json verbindet sich CMX danach darüber; klappt das nicht, bleibt die alte Adresse', async () => {
    const vpnState = JSON.stringify({ ...JSON.parse(STATE), bootstrap_version: '1.2.0', vpn_ip: '100.92.10.7', ssh_vpn_only: false });
    const { s, api, server, f } = await setup();
    vps(f, { state: vpnState });
    const input = { username: 'root', password: f.loginPassword.value, publicKeys: USER_KEY };
    await api.hosting.prepare(server.id, input);
    await api.hosting.prepare(server.id, { ...input, fingerprint: fp(f.serverKey.hex) });
    const h = await until(() => api.hosting.get(server.id), finished);
    expect(h.state).toBe('ready');
    const steps = h.run!.steps.map((x) => x.step);
    expect(steps.indexOf('vpn_switch')).toBeLessThan(steps.indexOf('lockout_test'));
    expect(h.run!.steps.find((x) => x.step === 'vpn_switch')).toMatchObject({ state: 'ok', msg: expect.stringContaining('100.92.10.7') });
    expect((await s.db.query('SELECT host(vpn_ip) AS ip FROM server_hosting WHERE server_id = $1', [server.id])).rows[0].ip).toBe('100.92.10.7');
    expect(f.hosts[0]!.ip).toBe('100.92.10.7');

    // Wechsel ins gemeinsame VPN (Regel 181): Der Termix-Eintrag geht sofort auf die öffentliche Adresse, nach dem Aufnehmen auf die neue
    process.env.CMX_HOSTING_NETBIRD_SHARED = '1';
    process.env.CMX_HOSTING_NETBIRD_URL = 'https://netz.example.ch';
    try {
      const row = { id: server.id, name: server.name, hostname: '', ip_address: '203.0.113.10', ssh_port: 22, ssh_user: 'cloudmeister' };
      await termixHostId(s.db, s.config.termix!, row);
      expect(f.hosts[0]!.ip).toBe('203.0.113.10');
      vps(f, { state: vpnState.replace('100.92.10.7', '100.80.1.2') });
      await api.hosting.prepare(server.id, { username: 'cloudmeister', password: '', publicKeys: '' });
      await until(() => api.hosting.get(server.id), finished);
      expect(f.hosts[0]!.ip).toBe('100.80.1.2');
      expect((await s.db.query('SELECT vpn_net FROM server_hosting WHERE server_id = $1', [server.id])).rows[0].vpn_net).toBe('https://netz.example.ch');
    } finally {
      delete process.env.CMX_HOSTING_NETBIRD_SHARED;
      delete process.env.CMX_HOSTING_NETBIRD_URL;
    }

    // zweiter Server: über NetBird nicht erreichbar → Adresse zurück, Warnung, Vorbereitung trotzdem fertig
    const other = await api.servers.save({ data: { name: 'zwei.example.ch · Hosting', status: 'unknown', hostname: '', ipAddress: '203.0.113.11', os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: '' } });
    vps(f, { state: vpnState, sudoVia: (ip) => !ip.startsWith('100.') });
    // Termix-Einträge: der erste Server läuft weiter über NetBird, der zweite ist neu
    const before = f.hosts.length;
    await api.hosting.prepare(other.id, input);
    await api.hosting.prepare(other.id, { ...input, fingerprint: fp(f.serverKey.hex) });
    const h2 = await until(() => api.hosting.get(other.id), finished);
    expect(h2.state).toBe('ready');
    expect(h2.run!.steps.find((x) => x.step === 'vpn_switch')).toMatchObject({ state: 'warn' });
    expect((await s.db.query('SELECT vpn_ip FROM server_hosting WHERE server_id = $1', [other.id])).rows[0].vpn_ip).toBeNull();
    expect(f.hosts[before]!.ip).toBe('203.0.113.11');
  });

  it('falsches Kennwort: verständliche Meldung ohne Kennwort, nichts gestartet', async () => {
    const { api, server, f } = await setup();
    vps(f);
    const input = { username: 'root', password: 'falsch-geheim-999', publicKeys: USER_KEY };
    const c1 = await api.hosting.prepare(server.id, input);
    expect(c1.state).toBe('confirm');
    const err = await api.hosting.prepare(server.id, { ...input, fingerprint: fp(f.serverKey.hex) }).catch((e) => e);
    expect(String(err?.message)).toContain('Anmeldung abgelehnt');
    expect(String(err?.message)).not.toContain('falsch-geheim-999');
    expect((await api.hosting.get(server.id)).run).toBeNull();
  });

  it('Instanz anlegen nur auf bereitem Server, Entfernen nur mit Domain und nicht über den KI-Zugang', async () => {
    const { api, server, f } = await setup();
    vps(f);
    const input = { username: 'root', password: f.loginPassword.value, publicKeys: USER_KEY };
    const inst = await api.instances.save({ data: { name: 'Kunde', status: 'unknown', serverId: server.id, domain: 'kunde.example.ch', application: 'Astro', appVersion: '', contactId: null, notes: [], responsibleUserId: null, installPath: '' } });
    await expect(api.hosting.provision(inst.id)).rejects.toMatchObject({ code: 'validation' });
    await api.hosting.prepare(server.id, input);
    await api.hosting.prepare(server.id, { ...input, fingerprint: fp(f.serverKey.hex) });
    await until(() => api.hosting.get(server.id), (x) => x.state === 'ready' && x.run?.state !== 'running');
    const cmds = vps(f, { jobOutput: [line('dns', 'ok', 'DNS zeigt auf diesen Server'), line('proxy', 'ok', 'HTTPS für kunde.example.ch'), JSON.stringify({ ok: true, domain: 'kunde.example.ch', type: 'astro' })] });
    await api.hosting.provision(inst.id, { aliases: ['www.kunde.example.ch'] });
    const h = await until(() => api.hosting.instance(inst.id), (x) => x.run?.state !== 'running');
    expect(h.run).toMatchObject({ kind: 'create', state: 'ok' });
    expect(h.run!.steps.map((x) => x.step)).toEqual(['dns', 'proxy']);
    expect(cmds.find((x) => x.includes('CMX_JOB_STARTED'))).toMatch(/cmx-instance create astro \S*kunde\.example\.ch\S* --aliases \S*www\.kunde\.example\.ch/);
    // Lauf ist „ok“, bevor die Instanz nachgeführt ist: darauf warten (wackelte auf CI)
    expect(await until(() => api.instances.get(inst.id), (x) => x.status === 'active')).toMatchObject({ status: 'active', url: 'https://kunde.example.ch', installPath: '/srv/cmx/astro/kunde.example.ch' });
    // Entfernen: Domain zur Bestätigung
    await expect(api.hosting.remove(inst.id, 'falsch.example.ch')).rejects.toMatchObject({ code: 'validation' });

    // Regel 149: betriebene Website bleibt an ihrem Server, übrige Felder bleiben änderbar
    const { name: _n, ...rest } = server;
    const other = await api.servers.save({ data: { ...rest, name: 'zwei.example.ch · Hosting', ipAddress: '203.0.113.11' } });
    const save = async (serverId: string | null, name = 'Kunde') => {
      const i = await api.instances.get(inst.id);
      return api.instances.save({ id: i.id, expectedVersion: i.version, data: { ...i, name, serverId } });
    };
    expect((await api.instances.get(inst.id)).hosted).toBe(true);
    for (const to of [other.id, null]) await expect(save(to)).rejects.toMatchObject({ code: 'validation', fieldErrors: [{ field: 'serverId' }] });
    expect(await save(server.id, 'Kunde neu')).toMatchObject({ name: 'Kunde neu', serverId: server.id });
    // Kopie: läuft nirgends, also frei
    expect((await api.instances.duplicate(inst.id)).hosted).toBeUndefined();
    // Entfernen fehlgeschlagen: weiterhin fest; danach entfernt: frei
    vps(f, { jobOutput: [JSON.stringify({ ok: false, error: 'Backup fehlgeschlagen' })], jobCode: 1 });
    await api.hosting.remove(inst.id, 'kunde.example.ch');
    await until(() => api.hosting.instance(inst.id), (x) => x.run?.kind === 'remove' && x.run.state !== 'running');
    await expect(save(other.id)).rejects.toMatchObject({ code: 'validation' });
    vps(f, { jobOutput: [JSON.stringify({ ok: true, domain: 'kunde.example.ch', removed: true, backup: 'x' })] });
    await api.hosting.remove(inst.id, 'kunde.example.ch');
    await until(() => api.instances.get(inst.id), (x) => x.status === 'unknown' && !x.hosted);
    expect(await save(other.id)).toMatchObject({ serverId: other.id });
  });

  it('Regel 149: liegt der Server im Papierkorb, lässt sich die Website neu zuordnen', async () => {
    const { s, api, server } = await setup();
    const inst = await api.instances.save({ data: { name: 'Kunde', status: 'unknown', serverId: server.id, domain: 'kunde.example.ch', application: 'Astro', appVersion: '', contactId: null, notes: [], responsibleUserId: null, installPath: '' } });
    // auch fehlgeschlagenes Anlegen kann Teile auf dem Server hinterlassen
    await s.db.query("INSERT INTO hosting_run (id, server_id, instance_id, kind, target, state) VALUES (gen_random_uuid(), $1, $2, 'create', 'kunde.example.ch', 'fail')", [server.id, inst.id]);
    await expect(api.instances.save({ id: inst.id, expectedVersion: inst.version, data: { ...inst, serverId: null } })).rejects.toMatchObject({ code: 'validation' });
    await s.db.query('UPDATE server SET deleted_at = now() WHERE id = $1', [server.id]);
    expect(await api.instances.save({ id: inst.id, expectedVersion: inst.version, data: { ...inst, serverId: null } })).toMatchObject({ serverId: null });
  });
});

describe('Hilfsbefehle ohne „Erneut vorbereiten“ (Reiny 23.12.2026)', () => {
  it('neue Skripte nach einem CMX-Update kommen vor dem nächsten Auftrag von selbst auf den Server, danach nicht nochmals; klappt es nicht, läuft der Auftrag trotzdem', async () => {
    const { api, server, f } = await setup();
    vps(f);
    const input = { username: 'root', password: f.loginPassword.value, publicKeys: USER_KEY };
    await api.hosting.prepare(server.id, input);
    await api.hosting.prepare(server.id, { ...input, fingerprint: fp(f.serverKey.hex) });
    await until(() => api.hosting.get(server.id), (x) => x.state === 'ready' && x.run?.state !== 'running');
    const inst = await api.instances.save({ data: { name: 'Kunde', status: 'unknown', serverId: server.id, domain: 'kunde.example.ch', application: 'Astro', appVersion: '', contactId: null, notes: [], responsibleUserId: null, installPath: '' } });
    const out = [line('dns', 'ok', 'DNS zeigt auf diesen Server'), JSON.stringify({ ok: true, domain: 'kunde.example.ch', type: 'astro' })];
    const run = async () => {
      await api.hosting.provision(inst.id);
      return until(() => api.hosting.instance(inst.id), (x) => x.run?.state !== 'running');
    };
    const orig = hostingHooks.dir;
    try {
      // gleich nach dem Vorbereiten: nichts nachzuspielen
      let cmds = vps(f, { jobOutput: out });
      let h = await run();
      expect(h.run!.steps.map((x) => x.step)).toEqual(['dns']);
      expect(cmds.some((x) => x.includes('/tmp/cmx-hosting/cmx-instance.new'))).toBe(false);
      // CMX-Update bringt ein neues cmx-instance
      const dir = await mkdtemp(join(tmpdir(), 'cmx-hosting-'));
      await cp(orig!, dir, { recursive: true });
      await writeFile(join(dir, 'cmx-instance'), (await readFile(join(orig!, 'cmx-instance'), 'utf8')) + '\n# neue Version\n');
      hostingHooks.dir = dir;
      cmds = vps(f, { jobOutput: out });
      h = await run();
      expect(h.run).toMatchObject({ state: 'ok' });
      expect(h.run!.steps.map((x) => [x.step, x.state])).toEqual([['helpers', 'ok'], ['dns', 'ok']]);
      const iUp = cmds.findIndex((x) => x.includes('/tmp/cmx-hosting/cmx-instance.new'));
      const iHelpers = cmds.findIndex((x) => x.includes('CMX_HELPERS_OK'));
      const iJob = cmds.findIndex((x) => x.includes('CMX_JOB_STARTED') && x.includes('cmx-instance create'));
      expect(iUp).toBeGreaterThan(-1);
      expect(iHelpers).toBeGreaterThan(iUp);
      expect(iJob).toBeGreaterThan(iHelpers);
      // zweiter Auftrag: schon aktuell
      cmds = vps(f, { jobOutput: out });
      h = await run();
      expect(h.run!.steps.map((x) => x.step)).toEqual(['dns']);
      expect(cmds.some((x) => x.includes('CMX_HELPERS_OK'))).toBe(false);
      // altes Termix-Plugin ohne „helpers“: Hinweis, Auftrag läuft mit dem vorhandenen Stand
      await writeFile(join(dir, 'cmx-instance'), (await readFile(join(orig!, 'cmx-instance'), 'utf8')) + '\n# noch neuer\n');
      cmds = vps(f, { jobOutput: out, helpers: false });
      h = await run();
      expect(h.run).toMatchObject({ state: 'ok' });
      expect(h.run!.steps.map((x) => [x.step, x.state])).toEqual([['helpers', 'warn'], ['dns', 'ok']]);
    } finally {
      hostingHooks.dir = orig;
    }
  });
});

describe('Temp-Domain (Stage) und Live', () => {
  it('neue Astro-Instanz zuerst unter der Temp-Domain, „Auf Live übernehmen“ schaltet die Domain auf und legt den Uptime-Kuma-Monitor an; WordPress ebenso, danach nur Dateien', async () => {
    const { s, api, server, f } = await setup();
    const kuma = fakeKuma();
    s.config.monitoring.uptimeKuma = { url: 'http://uptime-kuma:3001', apiKey: 'k' };
    vps(f);
    const input = { username: 'root', password: f.loginPassword.value, publicKeys: USER_KEY };
    await api.hosting.prepare(server.id, input);
    await api.hosting.prepare(server.id, { ...input, fingerprint: fp(f.serverKey.hex) });
    await until(() => api.hosting.get(server.id), (x) => x.state === 'ready' && x.run?.state !== 'running');
    const inst = await api.instances.save({ data: { name: 'Shop', status: 'unknown', serverId: server.id, domain: 'www.shop.ch', application: 'Astro', appVersion: '', contactId: null, notes: [], responsibleUserId: null, installPath: '' } });
    // ohne Temp-Domain gibt es nichts zu übernehmen
    await expect(api.hosting.promote(inst.id)).rejects.toMatchObject({ code: 'validation' });
    let cmds = vps(f, { jobOutput: [line('dns', 'ok', 'www-shop-ch.test.example.ch zeigt auf den Server'), JSON.stringify({ ok: true, domain: 'www.shop.ch', type: 'astro', stage: 'www-shop-ch.test.example.ch', live: false })] });
    await api.hosting.provision(inst.id);
    let h = await until(() => api.hosting.instance(inst.id), (x) => x.run?.state !== 'running');
    expect(h).toMatchObject({ stageDomain: 'www-shop-ch.test.example.ch', liveAt: null, run: { kind: 'create', state: 'ok' } });
    expect(cmds.find((x) => x.includes('CMX_JOB_STARTED'))).toMatch(/cmx-instance create astro \S*www\.shop\.ch\S* --stage \S*www-shop-ch\.test\.example\.ch/);
    expect(await until(() => api.instances.get(inst.id), (x) => x.status === 'active')).toMatchObject({ url: 'https://www-shop-ch.test.example.ch' });
    // Stage bekommt keinen Monitor
    expect(kuma.calls).toEqual([]);
    // erneutes Anlegen behält die Temp-Domain
    await api.hosting.provision(inst.id);
    h = await until(() => api.hosting.instance(inst.id), (x) => x.run?.state !== 'running');
    expect(h.stageDomain).toBe('www-shop-ch.test.example.ch');

    cmds = vps(f, { jobOutput: [line('dns', 'ok', 'www.shop.ch zeigt auf den Server'), line('switch', 'ok', 'Live: 20261220-abc'), JSON.stringify({ ok: true, domain: 'www.shop.ch', release: '20261220-abc', first: true })] });
    await api.hosting.promote(inst.id);
    h = await until(() => api.hosting.instance(inst.id), (x) => x.run?.state !== 'running');
    expect(h.run).toMatchObject({ kind: 'promote', state: 'ok' });
    expect(cmds.find((x) => x.includes('CMX_JOB_STARTED'))).toContain('cmx-instance promote astro');
    expect((await until(() => api.hosting.instance(inst.id), (x) => !!x.liveAt)).liveAt).toBeTruthy();
    expect(await until(() => api.instances.get(inst.id), (x) => x.url === 'https://www.shop.ch')).toMatchObject({ url: 'https://www.shop.ch' });
    await until(async () => kuma.calls.length, (n) => n >= 2);
    expect(kuma.calls.at(-1)!.args[0]).toMatchObject({ type: 'http', url: 'https://www.shop.ch/' });

    // WordPress ebenso mit Temp-Domain; „Auf Live übernehmen“ beim ersten Mal mit Datenbank, danach nur Dateien
    const wp = await api.instances.save({ data: { name: 'Blog', status: 'unknown', serverId: server.id, domain: 'blog.shop.ch', application: 'WordPress', appVersion: '', contactId: null, notes: [], responsibleUserId: null, installPath: '' } });
    cmds = vps(f, { jobOutput: [line('install', 'ok', 'Installiert'), line('admin', 'ok', 'cmx-1'), JSON.stringify({ ok: true, domain: 'blog.shop.ch', type: 'wordpress', stage: 'blog-shop-ch.test.example.ch', live: false })] });
    await api.hosting.provision(wp.id);
    h = await until(() => api.hosting.instance(wp.id), (x) => x.run?.state !== 'running');
    expect(h).toMatchObject({ stageDomain: 'blog-shop-ch.test.example.ch', liveAt: null, run: { kind: 'create', state: 'ok' } });
    expect(cmds.find((x) => x.includes('CMX_JOB_STARTED'))).toMatch(/cmx-instance create wordpress \S*blog\.shop\.ch\S* --stage \S*blog-shop-ch\.test\.example\.ch/);
    // im selben Lauf fertig eingerichtet: Installation, Temp-Domain ohne Suchmaschinen, ohne Vorlage nackt
    expect(h.run!.steps.map((x) => x.step)).toEqual(expect.arrayContaining(['install', 'mail', 'login']));
    const first = setups.at(-1)!;
    expect(first).toMatch(/^TITLE_B64=QmxvZw==$/m);
    expect(first).toMatch(/^ADMIN_EMAIL=\S+@\S+$/m);
    expect(first).toMatch(/^PUBLIC=0$/m);
    expect(first).not.toMatch(/PLUGINS=|LOCALE=|TIMEZONE=|SMTP_/);
    expect(await until(() => api.instances.get(wp.id), (x) => x.status === 'active')).toMatchObject({ url: 'https://blog-shop-ch.test.example.ch' });
    expect(Object.values(kuma.monitors).some((m) => m.url === 'https://blog.shop.ch/')).toBe(false);
    cmds = vps(f, { jobOutput: [line('copy', 'ok', 'Dateien kopiert'), line('db', 'ok', 'Datenbank übernommen, Adressen auf blog.shop.ch'), JSON.stringify({ ok: true, domain: 'blog.shop.ch', type: 'wordpress', first: true })] });
    await api.hosting.promote(wp.id);
    h = await until(() => api.hosting.instance(wp.id), (x) => x.run?.state !== 'running');
    expect(h.run).toMatchObject({ kind: 'promote', state: 'ok' });
    expect(cmds.find((x) => x.includes('CMX_JOB_STARTED'))).toContain('cmx-instance promote wordpress');
    expect(await until(() => api.instances.get(wp.id), (x) => x.url === 'https://blog.shop.ch')).toMatchObject({ url: 'https://blog.shop.ch' });
    // erster Livegang: Suchmaschinen erlaubt
    expect(setups.at(-1)).toBe('PUBLIC=1\n');
    await until(async () => Object.values(kuma.monitors).some((m) => m.url === 'https://blog.shop.ch/'), (x) => x);
    vps(f, { jobOutput: [line('backup', 'ok', '/srv/cmx/backups/blog.shop.ch/x.tar'), line('copy', 'ok', 'Dateien übernommen'), JSON.stringify({ ok: true, domain: 'blog.shop.ch', type: 'wordpress', backup: '/srv/cmx/backups/blog.shop.ch/x.tar' })] });
    await api.hosting.promote(wp.id);
    h = await until(() => api.hosting.instance(wp.id), (x) => x.run?.state !== 'running');
    expect(h).toMatchObject({ run: { kind: 'promote', state: 'ok' }, stageDomain: 'blog-shop-ch.test.example.ch' });
    expect(h.liveAt).toBeTruthy();
    // Entfernen löscht den Monitor wieder
    vps(f, { jobOutput: [JSON.stringify({ ok: true, domain: 'blog.shop.ch', removed: true, backup: '/srv/cmx/backups/blog.shop.ch/x.tar' })] });
    await api.hosting.remove(wp.id, 'blog.shop.ch');
    await until(async () => Object.values(kuma.monitors).some((m) => m.url === 'https://blog.shop.ch/'), (x) => !x);
  });

  it('bestehende Website übernehmen: nach einer Neuinstallation von CMX übernimmt „Auf Server anlegen“ die laufende Website (Live bleibt, Monitor, Verlauf)', async () => {
    const { s, api, server, f } = await setup();
    const kuma = fakeKuma();
    s.config.monitoring.uptimeKuma = { url: 'http://uptime-kuma:3001', apiKey: 'k' };
    vps(f);
    const input = { username: 'root', password: f.loginPassword.value, publicKeys: USER_KEY };
    await api.hosting.prepare(server.id, input);
    await api.hosting.prepare(server.id, { ...input, fingerprint: fp(f.serverKey.hex) });
    await until(() => api.hosting.get(server.id), (x) => x.state === 'ready' && x.run?.state !== 'running');
    const inst = await api.instances.save({ data: { name: 'Demo', status: 'unknown', serverId: server.id, domain: 'demo.ch', application: 'Astro', appVersion: '', contactId: null, notes: [], responsibleUserId: null, installPath: '' } });
    // der Server meldet: die Instanz gab es schon, sie ist live
    const cmds = vps(f, { jobOutput: [line('takeover', 'ok', 'Bestehende Instanz übernommen – Inhalte bleiben, wie sie sind'), line('dns', 'ok', 'demo.ch zeigt auf den Server'), JSON.stringify({ ok: true, domain: 'demo.ch', existing: true, type: 'astro', stage: 'demo-ch.test.example.ch', live: true })] });
    await api.hosting.provision(inst.id);
    const h = await until(() => api.hosting.instance(inst.id), (x) => x.run?.state !== 'running');
    expect(h).toMatchObject({ stageDomain: 'demo-ch.test.example.ch', run: { kind: 'create', state: 'ok' } });
    expect(h.run!.steps.map((x) => x.step)).toContain('takeover');
    expect(cmds.find((x) => x.includes('CMX_JOB_STARTED'))).toMatch(/cmx-instance create astro \S*demo\.ch\S* --stage \S*demo-ch\.test\.example\.ch/);
    expect(await until(() => api.instances.get(inst.id), (x) => x.status === 'active')).toMatchObject({ url: 'https://demo.ch' });
    expect((await until(() => api.hosting.instance(inst.id), (x) => !!x.liveAt)).liveAt).toBeTruthy();
    await until(async () => Object.values(kuma.monitors).some((m) => m.url === 'https://demo.ch/'), (x) => x);
    const log = (await s.db.query("SELECT summary FROM audit_log WHERE entity_id = $1", [inst.id])).rows.map((r) => String(r.summary));
    expect(log.some((t) => t.startsWith('Bestehende Instanz auf dem Server übernommen'))).toBe(true);
  });
});
