import { createHash, randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { serverJobTick } from '../../apps/server/src/hostsec/jobs';
import { hostRebootTick, rebootHooks, releaseHeldAlarms } from '../../apps/server/src/hostsec/reboot';
import { hostActionTick } from '../../apps/server/src/hostsec/actions';
import { hostWatchTick } from '../../apps/server/src/hostsec/watch';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer, type TestServer } from './helpers';

/**
 * Neustart eines Hosting-Servers (Reiny 22.12.2026): Knopf „Server neu starten“ wie am CMX-Server, aber über den
 * CMX-Zugang (Termix-Plugin). Fertig ist der Auftrag erst, wenn der Server mit neuer Boot-Kennung wieder antwortet;
 * so lange hält CMX Ausfallmeldungen dieses Servers zurück und meldet sie nur, wenn sie danach noch bestehen.
 */
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
const BOOT_A = '11111111-1111-4111-8111-111111111111';
const BOOT_B = '22222222-2222-4222-8222-222222222222';
const fp = (hex: string) => 'SHA256:' + createHash('sha256').update(Buffer.from(hex, 'hex')).digest('base64').replace(/=+$/, '');
let fake: FakeTermix | null = null;
afterEach(async () => {
  await fake?.close();
  fake = null;
  rebootHooks.checkMs = 30_000;
});

async function setup() {
  fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
  const termix: TermixConfig = { url: fake.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: PUB };
  const s = await startServer({ termix });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const server = await api.servers.save({ data: { name: 'kunde.ch · Hosting', status: 'active', hostname: 'host.example.ch', ipAddress: '', os: 'Debian', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: 'cloudmeister' } });
  const inst = await api.instances.save({ data: { name: 'Shop', status: 'active', serverId: server.id, domain: 'shop.example.ch', application: 'Astro', appVersion: '', contactId: null, notes: [], responsibleUserId: null, installPath: '/srv/shop' } });
  await api.serverAccess.verify(server.id);
  await api.serverAccess.verify(server.id, fp(fake.serverKey.hex));
  await s.db.query("INSERT INTO server_hosting (server_id, state, ready_at) VALUES ($1, 'ready', now())", [server.id]);
  rebootHooks.checkMs = 0;
  return { s, c, api, server, inst, f: fake };
}
const drain = async (s: TestServer) => {
  for (let i = 0; i < 20 && (await serverJobTick(s.db, s.config)); i++);
};
/** Neustart liegt `minutes` zurück */
const age = (s: TestServer, minutes: number) => s.db.query("UPDATE host_action SET started_at = now() - make_interval(mins => $1) WHERE state = 'running'", [minutes]);
const kuma = (status: 0 | 1, time: string, name = 'shop.example.ch', url = 'https://shop.example.ch/') => ({ monitor: { id: 7, name, url }, heartbeat: { status, time, msg: status ? '200 - OK' : 'connect ECONNREFUSED' }, msg: '' });
const tickets = async (s: TestServer) => (await s.db.query("SELECT subject FROM ticket WHERE subject LIKE '[System]%' ORDER BY created_at")).rows.map((r: { subject: string }) => r.subject);

/** Server antwortet: `boot` = aktuelle Boot-Kennung, null = nicht erreichbar */
function machine(f: FakeTermix) {
  const m = { boot: BOOT_A as string | null, shutdowns: 0 };
  f.execHandler.fn = (cmd) => {
    if (cmd.includes('shutdown -r')) {
      m.shutdowns++;
      return { stdout: `CMX_REBOOT:${m.boot}\nNeustart in einer Minute (ausgelöst in CMX One).\n`, code: 0 };
    }
    if (cmd.includes('boot_id')) {
      if (!m.boot) throw new Error('connect ECONNREFUSED');
      return { stdout: `CMX_BOOT:${m.boot}\n`, code: 0 };
    }
    return null;
  };
  return m;
}

describe('Hosting-Server neu starten', () => {
  it('bietet nur Neustart, Updates und Firewall an und meldet „erledigt“ erst, wenn der Server wirklich neu gestartet antwortet', async () => {
    const { s, api, server, f } = await setup();
    const m = machine(f);
    await s.db.query('INSERT INTO host_security (server_id, checked_at, reboot_required) VALUES ($1, now(), true)', [server.id]);
    expect(await api.hostSecurity.actions(server.id)).toEqual({ available: true, reason: null, kinds: ['reboot', 'updates_reboot', 'firewall_enable'], runs: [] });
    await expect(api.hostSecurity.runAction(server.id, 'doctor')).rejects.toThrow(/nur auf dem eigenen CMX-Server/);

    const run = await api.hostSecurity.runAction(server.id, 'reboot');
    expect(run).toMatchObject({ action: 'reboot', label: 'Server neu starten', state: 'queued' });
    await expect(api.hostSecurity.runAction(server.id, 'reboot')).rejects.toThrow(/läuft bereits/);
    await drain(s);
    await hostRebootTick(s.db, s.config);
    expect(m.shutdowns).toBe(1);
    expect((await api.hostSecurity.actions(server.id)).runs[0]!.state).toBe('running');
    // der Reparatur-Dienst des CMX-Servers hat damit nichts zu tun
    await hostActionTick(s.db, { hostsecDir: '/nirgends' });

    // noch die alte Boot-Kennung, dann weg: weiter warten
    await age(s, 2);
    await hostRebootTick(s.db, s.config);
    m.boot = null;
    await hostRebootTick(s.db, s.config);
    expect((await api.hostSecurity.actions(server.id)).runs[0]!.state).toBe('running');
    expect((await api.servers.get(server.id)).notes).toHaveLength(0);

    m.boot = BOOT_B;
    await hostRebootTick(s.db, s.config);
    expect((await api.hostSecurity.actions(server.id)).runs[0]!.state).toBe('succeeded');
    expect((await api.servers.get(server.id)).notes![0]!.text).toMatch(/^Server neu starten: erledigt \(ausgelöst von .+\)\n\n[\s\S]*wieder erreichbar/);
    expect((await api.hostSecurity.status(server.id)).rebootRequired).toBe(false);
    // steht unter „Reparaturen“, nicht doppelt unter „Serveraufträge“
    expect((await api.hostSecurity.jobs(server.id)).filter((j) => j.action === 'reboot')).toEqual([]);
  });

  it('meldet sich der Server nicht zurück, ist das Ergebnis nach 15 Minuten unklar', async () => {
    const { s, api, server, f } = await setup();
    const m = machine(f);
    await api.hostSecurity.runAction(server.id, 'reboot');
    await drain(s);
    await hostRebootTick(s.db, s.config);
    m.boot = null;
    await age(s, 16);
    await hostRebootTick(s.db, s.config);
    expect((await api.hostSecurity.actions(server.id)).runs[0]!.state).toBe('unknown_result');
    expect((await api.servers.get(server.id)).notes![0]!.text).toMatch(/^Server neu starten: Ergebnis unklar[\s\S]*nicht zurückgemeldet/);
  });

  it('lehnt der Server ab, ist der Auftrag fehlgeschlagen und nichts gilt als Neustart', async () => {
    const { s, api, server, f } = await setup();
    f.execHandler.fn = (cmd) => (cmd.includes('shutdown -r') ? { stdout: '', stderr: 'x', code: 148 } : null);
    await api.hostSecurity.runAction(server.id, 'reboot');
    await drain(s);
    await hostRebootTick(s.db, s.config);
    expect((await api.hostSecurity.actions(server.id)).runs[0]).toMatchObject({ state: 'failed', output: expect.stringMatching(/gerade Updates installiert/) });
    expect((await api.servers.get(server.id)).notes![0]!.text).toMatch(/^Server neu starten: fehlgeschlagen/);
  });

  it('kein Neustart mitten in einem Auftrag auf dem Server', async () => {
    const { s, api, server, inst } = await setup();
    await s.db.query("INSERT INTO hosting_run (id, server_id, kind, target, state) VALUES ($1, $2, 'backup', 'x', 'running')", [randomUUID(), server.id]);
    await expect(api.hostSecurity.runAction(server.id, 'reboot')).rejects.toThrow(/läuft gerade ein Auftrag/);
    await s.db.query("UPDATE hosting_run SET state = 'ok'");
    await s.db.query("INSERT INTO wp_run (id, instance_id, kind, state) VALUES ($1, $2, 'update', 'running')", [randomUUID(), inst.id]);
    await expect(api.hostSecurity.runAction(server.id, 'reboot')).rejects.toThrow(/läuft gerade ein Auftrag/);
    await s.db.query("UPDATE wp_run SET state = 'ok'");
    expect((await api.hostSecurity.runAction(server.id, 'reboot')).state).toBe('queued');
  });

  it('nicht vorbereitete Server haben den Knopf nicht; Lesende dürfen nicht neu starten', async () => {
    const { s, c, api, server } = await setup();
    await s.db.query("UPDATE server_hosting SET state = 'failed'");
    expect((await api.hostSecurity.actions(server.id)).available).toBe(false);
    await expect(api.hostSecurity.runAction(server.id, 'reboot')).rejects.toThrow();
    await s.db.query("UPDATE server_hosting SET state = 'ready'");
    await c.login('readonly');
    await expect(c.api().hostSecurity.runAction(server.id, 'reboot')).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('Alarme während des Neustarts', () => {
  async function rebooting() {
    const x = await setup();
    const m = machine(x.f);
    await x.api.hostSecurity.runAction(x.server.id, 'reboot');
    await drain(x.s);
    await hostRebootTick(x.s.db, x.s.config);
    const { key } = await x.api.alarms.createKey('Kuma', 'uptime-kuma');
    const post = async (body: unknown) => {
      const r = await fetch(`${x.s.url}/api/v1/monitoring/uptime-kuma`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      expect(r.status).toBe(200);
    };
    return { ...x, m, post };
  }

  it('Website fällt aus und kommt wieder: kein Ticket', async () => {
    const { s, post, m } = await rebooting();
    await post(kuma(0, '2026-12-22 20:01:00.000'));
    await post(kuma(1, '2026-12-22 20:03:00.000'));
    m.boot = BOOT_B;
    await age(s, 2);
    await hostRebootTick(s.db, s.config);
    await s.db.query("UPDATE host_action SET finished_at = now() - interval '10 minutes'");
    await releaseHeldAlarms(s.db, s.config);
    expect(await tickets(s)).toEqual([]);
  });

  it('Website bleibt nach dem Neustart weg: Alarm kommt nach der Karenz genau einmal, Entstörung greift', async () => {
    const { s, post, m } = await rebooting();
    await post(kuma(0, '2026-12-22 20:01:00.000'));
    m.boot = BOOT_B;
    await age(s, 2);
    await hostRebootTick(s.db, s.config);
    await releaseHeldAlarms(s.db, s.config);
    expect(await tickets(s)).toEqual([]);
    await s.db.query("UPDATE host_action SET finished_at = now() - interval '10 minutes'");
    await releaseHeldAlarms(s.db, s.config);
    await releaseHeldAlarms(s.db, s.config);
    expect(await tickets(s)).toEqual(['[System] shop.example.ch ist nicht erreichbar']);
    await post(kuma(1, '2026-12-22 20:30:00.000'));
    expect((await s.db.query('SELECT state FROM alarm_incident')).rows).toEqual([{ state: 'resolved' }]);
  });

  it('kommt der Server nicht zurück, werden zurückgehaltene Alarme sofort gemeldet', async () => {
    const { s, post, m } = await rebooting();
    await post(kuma(0, '2026-12-22 20:01:00.000'));
    m.boot = null;
    await age(s, 16);
    await hostRebootTick(s.db, s.config);
    await releaseHeldAlarms(s.db, s.config);
    expect(await tickets(s)).toEqual(['[System] shop.example.ch ist nicht erreichbar']);
  });

  it('andere Websites melden weiterhin sofort', async () => {
    const { s, post } = await rebooting();
    await post(kuma(0, '2026-12-22 20:01:00.000', 'andere.ch', 'https://andere.ch/'));
    expect(await tickets(s)).toEqual(['[System] andere.ch ist nicht erreichbar']);
  });

  it('der stündliche Sicherheitsstatus wartet die Karenz ab und wird danach neu gelesen', async () => {
    const { s, server, m } = await rebooting();
    expect(await hostWatchTick(s.db, s.config)).toBe(0);
    m.boot = BOOT_B;
    await age(s, 2);
    await hostRebootTick(s.db, s.config);
    await s.db.query('INSERT INTO host_security (server_id, checked_at) VALUES ($1, now()) ON CONFLICT (server_id) DO UPDATE SET checked_at = now()', [server.id]);
    expect(await hostWatchTick(s.db, s.config)).toBe(0);
    await s.db.query("UPDATE host_action SET finished_at = now() - interval '6 minutes'");
    await s.db.query("UPDATE host_security SET checked_at = now() - interval '20 minutes'");
    expect(await hostWatchTick(s.db, s.config)).toBe(1);
    expect(await hostWatchTick(s.db, s.config)).toBe(0);
  });
});
