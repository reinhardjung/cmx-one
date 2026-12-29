import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PATCH_TILES } from '@cmx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { bootIdHooks, hostActionTick } from '../../apps/server/src/hostsec/actions';
import { serverJobTick } from '../../apps/server/src/hostsec/jobs';
import { hostRebootTick, REBOOT_WINDOW_SQL, rebootHooks } from '../../apps/server/src/hostsec/reboot';
import { OWN_SERVER_NOTE } from '../../apps/server/src/platform/install-owner';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer, type TestServer } from './helpers';

/** PatchMon: Liste der betroffenen Server mit „Neu starten“ und „Updates installieren und neu starten“ (Regel 162) */
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const fp = (hex: string) => 'SHA256:' + createHash('sha256').update(Buffer.from(hex, 'hex')).digest('base64').replace(/=+$/, '');
const bootFile = bootIdHooks.read;
let fake: FakeTermix | null = null;
afterEach(async () => {
  await fake?.close();
  fake = null;
  rebootHooks.checkMs = 30_000;
  bootIdHooks.read = bootFile;
});

const base = { status: 'active' as const, ipAddress: '', os: 'Debian', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: 'cloudmeister' };

async function setup() {
  fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
  const dir = await mkdtemp(join(tmpdir(), 'cmx-hostsec-'));
  await mkdir(join(dir, 'inbox'));
  await mkdir(join(dir, 'runs'));
  await writeFile(join(dir, 'host-ready'), 'x\n');
  const termix: TermixConfig = { url: fake.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: PUB };
  const s = await startServer({ termix, hostsecDir: dir });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const web = await api.servers.save({ data: { ...base, name: 'kunde.ch · Web', hostname: 'web1.kunde.ch' } });
  await api.serverAccess.verify(web.id);
  await api.serverAccess.verify(web.id, fp(fake.serverKey.hex));
  const own = await api.servers.save({ data: { ...base, name: 'example.ch · ONE', hostname: 'one.example.ch' } });
  await s.db.query('UPDATE server SET created_by = NULL, notes = $2 WHERE id = $1', [own.id, OWN_SERVER_NOTE]);
  rebootHooks.checkMs = 0;
  const { key } = await api.alarms.createKey('PatchMon', 'patchmon');
  const report = async (hosts: Record<string, unknown>[]) => {
    const r = await fetch(`${s.url}/api/v1/monitoring/patchmon`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ schema: 1, kind: 'patchmon-hosts', hosts: hosts.map((h) => ({ last_seen: new Date().toISOString(), ...h })) }) });
    expect(r.status).toBe(200);
  };
  const patchRun = async (o: Record<string, unknown>) => {
    const r = await fetch(`${s.url}/api/v1/monitoring/patchmon`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ schema: 1, kind: 'patchmon-run', run: o }) });
    expect(r.status).toBe(200);
    return r.json();
  };
  const hosts = async () => Object.fromEntries((await api.monitor.detail('patchmon')).tables[0]!.rows.map((r) => [r.cells.name, r.patch!]));
  return { s, c, api, web, own, dir, f: fake, report, hosts, patchRun };
}
const drain = async (s: TestServer) => {
  for (let i = 0; i < 20 && (await serverJobTick(s.db, s.config)); i++);
};
/** Server auf der anderen Seite: Stand des losgelösten Laufs und Boot-Kennung (null = nicht erreichbar) */
function machine(f: FakeTermix) {
  const m = { boot: A as string | null, poll: '@@STATE running\n', starts: 0, script: '', shutdowns: 0 };
  f.execHandler.fn = (cmd, stdin) => {
    if (!m.boot) throw new Error('connect ECONNREFUSED');
    if (cmd.includes('CMX_JOB_STARTED')) {
      m.starts++;
      m.script = stdin ?? '';
      return { stdout: 'CMX_JOB_STARTED\n', code: 0 };
    }
    if (cmd.includes('@@STATE')) return { stdout: m.poll, code: 0 };
    if (cmd.includes('shutdown -r')) return m.shutdowns++, { stdout: `CMX_REBOOT:${m.boot}\n`, code: 0 };
    if (cmd.includes('boot_id')) return { stdout: `CMX_BOOT:${m.boot}\n`, code: 0 };
    return null;
  };
  return m;
}
const age = (s: TestServer, minutes: number) => s.db.query("UPDATE host_action SET started_at = now() - make_interval(mins => $1) WHERE state = 'running'", [minutes]);
const last = async (api: Awaited<ReturnType<typeof setup>>['api'], id: string) => (await api.hostSecurity.actions(id)).runs[0]!;
const notes = async (api: Awaited<ReturnType<typeof setup>>['api'], id: string) => ((await api.servers.get(id)).notes ?? []).map((n) => n.text);

describe('PatchMon-Hosts und Server in CMX One', () => {
  it('ordnet über Name, Hostname und die Kennung des eigenen Servers zu und sagt sonst, warum es keinen Knopf gibt', async () => {
    const { api, web, own, report, hosts } = await setup();
    await api.servers.save({ data: { ...base, name: 'Ohne Zugang', hostname: 'neu.kunde.ch' } });
    await api.servers.save({ data: { ...base, name: 'Doppelt', hostname: 'a.kunde.ch' } });
    await api.servers.save({ data: { ...base, name: 'Doppelt', hostname: 'b.kunde.ch' } });
    await report([
      { id: 'h1', name: 'kunde.ch · Web', updates: 3, security: 1, reboot: false },
      { id: 'h2', name: 'vmi123.provider.net', own: true, updates: 0, security: 0, reboot: true },
      { id: 'h3', name: 'neu.kunde.ch', updates: 1, security: 0, reboot: false },
      { id: 'h4', name: 'Doppelt', updates: 1, security: 0, reboot: false },
      { id: 'h5', name: 'fremd', updates: 1, security: 0, reboot: false },
    ]);
    const h = await hosts();
    expect(h['kunde.ch · Web']).toMatchObject({ server: { id: web.id, name: 'kunde.ch · Web', hostname: 'web1.kunde.ch', own: false }, reason: null, run: null });
    expect(h['vmi123.provider.net']).toMatchObject({ server: { id: own.id, own: true }, reason: null });
    expect(h['neu.kunde.ch']!.reason).toMatch(/CMX-Zugang/);
    expect(h['Doppelt']).toMatchObject({ server: null, reason: expect.stringMatching(/Mehrere Server/) });
    expect(h['fremd']).toMatchObject({ server: null, reason: expect.stringMatching(/Kein Server in CMX One/) });
  });

  it('zwei PatchMon-Hosts auf denselben Server sind nicht eindeutig; der kurze Rechnername allein genügt nicht', async () => {
    const { report, hosts } = await setup();
    await report([{ id: 'h1', name: 'kunde.ch · Web', updates: 1 }, { id: 'h2', name: 'web1.kunde.ch', updates: 1 }]);
    for (const h of Object.values(await hosts())) expect(h).toMatchObject({ server: null, reason: expect.stringMatching(/Mehrere Hosts/) });
    await report([{ id: 'h1', name: 'web1', updates: 1 }]);
    expect((await hosts()).web1!.server).toBeNull();
  });

  it('Zahl der Kachel und Liste stimmen überein (Regel 132)', async () => {
    const { api, report } = await setup();
    const old = new Date(Date.now() - 9 * 86400_000).toISOString();
    await report([
      { id: 'h1', name: 'a', updates: 12, security: 3, reboot: true, security_since: old },
      { id: 'h2', name: 'b', updates: 5, security: 0, reboot: false },
      { id: 'h3', name: 'c', updates: 0, security: 0, reboot: true, last_seen: old },
    ]);
    const d = await api.monitor.detail('patchmon');
    const list = d.tables[0]!.rows.map((r) => r.patch!);
    const count = Object.fromEntries(d.facts.map((f) => [f.tile, Number(f.value)]));
    const rows = (k: keyof typeof PATCH_TILES) => list.filter(PATCH_TILES[k].match);
    expect(count).toEqual({ hosts: 3, security: 3, updates: 17, reboot: 2, overdue: 1, stale: 1 });
    expect(rows('reboot')).toHaveLength(2);
    expect(rows('security').reduce((n, h) => n + h.security!, 0)).toBe(3);
    expect(rows('updates').reduce((n, h) => n + h.updates!, 0)).toBe(17);
    expect([rows('hosts').length, rows('overdue').length, rows('stale').length]).toEqual([3, 1, 1]);
  });
});

describe('Updates installieren und neu starten, anderer Server', () => {
  it('installiert, startet neu und hält am Server fest, wer was installiert hat; erst danach „erledigt“', async () => {
    const { s, api, web, f, report, hosts } = await setup();
    const m = machine(f);
    await report([{ id: 'h1', name: 'kunde.ch · Web', updates: 1, security: 1, reboot: false }]);
    expect(await api.hostSecurity.runAction(web.id, 'updates_reboot')).toMatchObject({ state: 'queued', label: 'Updates installieren und neu starten' });
    await expect(api.hostSecurity.runAction(web.id, 'reboot')).rejects.toThrow(/läuft bereits/);
    await drain(s);
    await hostRebootTick(s.db, s.config);
    expect(m.starts).toBe(1);
    expect(m.script).toContain('--with-new-pkgs upgrade');
    // schon während der Installation: Ausfallmeldungen und Sicherheitsabfrage dieses Servers warten
    expect((await s.db.query(REBOOT_WINDOW_SQL)).rows).toEqual([{ server_id: web.id }]);
    await hostRebootTick(s.db, s.config);
    expect((await hosts())['kunde.ch · Web']!.run).toMatchObject({ action: 'updates_reboot', state: 'running' });

    m.poll = `@@STATE done 0\n1 Paket aktualisiert:\nlibssl3 3.0.1 → 3.0.2\nCMX_BOOT:${A}\n`;
    await hostRebootTick(s.db, s.config);
    m.boot = null;
    await age(s, 2);
    await hostRebootTick(s.db, s.config);
    expect((await last(api, web.id)).state).toBe('running');
    expect(await notes(api, web.id)).toEqual([]);

    m.boot = B;
    await hostRebootTick(s.db, s.config);
    expect((await last(api, web.id)).state).toBe('succeeded');
    const [note] = await notes(api, web.id);
    expect(note).toMatch(/^Updates installieren und neu starten: erledigt \(ausgelöst von .+\)\n\n1 Paket aktualisiert:\nlibssl3 3\.0\.1 → 3\.0\.2\n\n.*wieder erreichbar/);
    expect(note).not.toContain('CMX_BOOT');
    // im Verlauf und nicht doppelt unter „Serveraufträge“
    expect((await api.hostSecurity.jobs(web.id)).filter((j) => (j.action as string) === 'updates_reboot')).toEqual([]);
    expect((await hosts())['kunde.ch · Web']!.run).toMatchObject({ state: 'succeeded' });
  });

  it('CMX One war während des Neustarts weg: Das Ergebnis kommt trotzdem', async () => {
    const { s, api, web, f } = await setup();
    const m = machine(f);
    await api.hostSecurity.runAction(web.id, 'updates_reboot');
    await drain(s);
    await hostRebootTick(s.db, s.config);
    m.poll = `@@STATE done 0\nKeine Pakete geändert.\nCMX_BOOT:${A}\n`;
    m.boot = B;
    await hostRebootTick(s.db, s.config);
    await age(s, 2);
    await hostRebootTick(s.db, s.config);
    expect((await last(api, web.id)).state).toBe('succeeded');
  });

  it('scheitert die Installation, ist der Auftrag fehlgeschlagen, der Grund steht in der Notiz', async () => {
    const { s, api, web, f } = await setup();
    const m = machine(f);
    await api.hostSecurity.runAction(web.id, 'updates_reboot');
    await drain(s);
    await hostRebootTick(s.db, s.config);
    m.poll = '@@STATE done 6\nDie Updates liessen sich nicht vollständig installieren. Der Server wurde nicht neu gestartet.\n';
    await hostRebootTick(s.db, s.config);
    expect((await last(api, web.id)).state).toBe('failed');
    expect((await notes(api, web.id))[0]).toMatch(/fehlgeschlagen[\s\S]*nicht neu gestartet/);
    expect((await s.db.query(REBOOT_WINDOW_SQL)).rows).toEqual([]);
  });

  it('kurze Aussetzer zählen nicht, nach gut einer Stunde ohne Ergebnis ist es unklar', async () => {
    const { s, api, web, f } = await setup();
    const m = machine(f);
    await api.hostSecurity.runAction(web.id, 'updates_reboot');
    await drain(s);
    await hostRebootTick(s.db, s.config);
    m.boot = null;
    await age(s, 30);
    await hostRebootTick(s.db, s.config);
    expect((await last(api, web.id)).state).toBe('running');
    await age(s, 80);
    await hostRebootTick(s.db, s.config);
    expect((await last(api, web.id)).state).toBe('unknown_result');
  });

  it('lässt sich die Installation nicht starten, nennt die Notiz den Grund', async () => {
    const { s, api, web, f } = await setup();
    f.execHandler.fn = () => ({ stdout: '', code: 1 });
    await api.hostSecurity.runAction(web.id, 'updates_reboot');
    await drain(s);
    await hostRebootTick(s.db, s.config);
    expect((await notes(api, web.id))[0]).toMatch(/fehlgeschlagen[\s\S]*root oder sudo ohne Rückfrage/);
  });

  it('nur die Administration; ein externer Server hat keine Knöpfe', async () => {
    const { s, c, api, web } = await setup();
    await s.db.query('UPDATE server SET external = true WHERE id = $1', [web.id]);
    await expect(api.hostSecurity.runAction(web.id, 'updates_reboot')).rejects.toThrow();
    await s.db.query('UPDATE server SET external = false WHERE id = $1', [web.id]);
    await c.login('readonly');
    await expect(c.api().hostSecurity.runAction(web.id, 'updates_reboot')).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('Updates installieren und neu starten, eigener CMX-Server', () => {
  it('Reparatur-Dienst installiert; „erledigt“ steht erst nach dem Neustart am Server', async () => {
    const { s, api, own, dir } = await setup();
    bootIdHooks.read = async () => A;
    const run = await api.hostSecurity.runAction(own.id, 'updates_reboot');
    expect(await readFile(join(dir, 'inbox/request'), 'utf8')).toBe(`${run.id} updates_reboot\n`);
    await writeFile(join(dir, 'runs', `${run.id}.log`), `1 Paket aktualisiert:\ncurl 8.1 → 8.2\nCMX_BOOT:${A}\n`);
    await writeFile(join(dir, 'runs', `${run.id}.state`), 'state=succeeded\naction=updates_reboot\nexit=0\n');
    await hostActionTick(s.db, s.config);
    expect((await last(api, own.id)).state).toBe('running');
    expect(await notes(api, own.id)).toEqual([]);
    // nach dem Neustart läuft CMX One mit neuer Boot-Kennung
    bootIdHooks.read = async () => B;
    await hostActionTick(s.db, s.config);
    expect((await last(api, own.id)).state).toBe('succeeded');
    const [note] = await notes(api, own.id);
    expect(note).toMatch(/^Updates installieren und neu starten: erledigt \(ausgelöst von .+\)\n\n1 Paket aktualisiert:\ncurl 8\.1 → 8\.2\n\nDer Server wurde neu gestartet\.$/);
  });

  it('bleibt der Neustart aus, ist das Ergebnis unklar; scheitern die Updates, steht das sofort da', async () => {
    const { s, api, own, dir } = await setup();
    bootIdHooks.read = async () => A;
    const run = await api.hostSecurity.runAction(own.id, 'updates_reboot');
    await writeFile(join(dir, 'runs', `${run.id}.log`), `Keine Pakete geändert.\nCMX_BOOT:${A}\n`);
    await writeFile(join(dir, 'runs', `${run.id}.state`), 'state=succeeded\nexit=0\n');
    await s.db.query("UPDATE host_action SET created_at = now() - interval '90 minutes'");
    await hostActionTick(s.db, s.config);
    expect((await notes(api, own.id))[0]).toMatch(/Ergebnis unklar[\s\S]*nicht neu gestartet/);
    const again = await api.hostSecurity.runAction(own.id, 'updates_reboot');
    await writeFile(join(dir, 'runs', `${again.id}.log`), 'Die Paketlisten liessen sich nicht laden. Der Server wurde nicht neu gestartet.\n');
    await writeFile(join(dir, 'runs', `${again.id}.state`), 'state=failed\nexit=6\n');
    await hostActionTick(s.db, s.config);
    expect(await last(api, own.id)).toMatchObject({ state: 'failed', output: expect.stringContaining('Paketlisten') });
  });
});

describe('Updates, die direkt in PatchMon gestartet wurden (29.12.2026)', () => {
  const run = (o: Record<string, unknown> = {}) => ({ id: 'r-1', host_id: 'h1', state: 'succeeded', user: 'reiny', started_at: '2026-12-29T05:10:00Z', finished_at: '2026-12-29T05:20:00Z', packages: [['libc6', '2.39-1', '2.39-2'], ['curl', '', '']], error: '', output: '', ...o });

  it('stehen einmal als Notiz am Server, mit wer, wann, was und Ergebnis', async () => {
    const t = await setup();
    const srv = t.web.id;
    await t.report([{ id: 'h1', name: 'web1.kunde.ch', updates: 0, security: 0, reboot: false }]);
    expect(await t.patchRun(run())).toMatchObject({ stored: true });
    expect(await t.patchRun(run())).toMatchObject({ stored: true });
    const notes = (await t.api.servers.get(srv)).notes!;
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ date: '2026-12-29' });
    expect(notes[0]!.text).toContain('Updates aus PatchMon: erledigt (ausgelöst von reiny)');
    expect(notes[0]!.text).toMatch(/29\.12\.2026,? 06:20/);
    expect(notes[0]!.text).toContain('libc6 2.39-1 → 2.39-2');
    expect(notes[0]!.text).toContain('curl');
  });

  it('unklares Ergebnis wird durch das spätere echte ergänzt, ein fertiges bleibt', async () => {
    const t = await setup();
    const srv = t.web.id;
    await t.report([{ id: 'h1', name: 'web1.kunde.ch', updates: 0, security: 0, reboot: false }]);
    await t.patchRun(run({ state: 'unknown_result', finished_at: '2026-12-29T05:15:00Z', error: 'agent disconnected' }));
    await t.patchRun(run({ state: 'failed', error: 'exit status 100', output: 'E: Sub-process returned an error' }));
    await t.patchRun(run());
    const texts = (await t.api.servers.get(srv)).notes!.map((n) => n.text);
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain('fehlgeschlagen');
    expect(texts[0]).toContain('E: Sub-process returned an error');
    expect(texts[1]).toContain('Ergebnis unklar');
  });

  it('ohne eindeutigen Server wird nichts gespeichert und später erneut versucht', async () => {
    const t = await setup();
    await t.report([{ id: 'h1', name: 'web1', updates: 0, security: 0, reboot: false }]);
    expect(await t.patchRun(run())).toMatchObject({ stored: false });
    await t.report([{ id: 'h1', name: 'web1.kunde.ch', updates: 0, security: 0, reboot: false }]);
    expect(await t.patchRun(run())).toMatchObject({ stored: true });
    expect((await t.api.servers.get(t.web.id)).notes).toHaveLength(1);
  });
});
