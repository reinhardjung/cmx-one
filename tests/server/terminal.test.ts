import { createHash } from 'node:crypto';
import { mkdtemp, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { SnippetExecution } from '@cmx/contracts';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer } from './helpers';

/**
 * 7.1 Terminal und Snippets wie Altversion: Server ohne SSH-Geheimnisse in Termix, Freigabe per SHA-256,
 * Ausführung über das echte CMX-Plugin in einer (lokalen) Sitzung, Ergebnis mit Exit-Code.
 */
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
let fake: FakeTermix | null = null;
afterEach(async () => {
  await fake?.close();
  fake = null;
});

async function setup() {
  fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
  const termix: TermixConfig = { url: fake.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch' };
  const s = await startServer({ termix });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const server = await api.servers.save({ data: { name: 'Web 1', status: 'active', hostname: 'web1.example.ch', ipAddress: '', os: 'Debian', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 2222, sshUser: 'deploy' } });
  return { s, c, api, server, fake };
}

/** wie der Browser in Termix: Sitzung öffnen, Freigabe einlösen, Fortschritt abfragen, Ergebnis über CMX abfragen */
async function runInTermix(f: FakeTermix, api: ReturnType<Client['api']>, url: string, execution: SnippetExecution, drop = false): Promise<SnippetExecution> {
  const u = new URL(url);
  const frag = new URLSearchParams(u.hash.slice(1));
  const session = f.openSession('native-admin', Number(u.searchParams.get('hostId')));
  const claimed = await f.pluginCall('native-admin', '/executions/claim', { id: frag.get('execution'), token: frag.get('launch'), session_id: session });
  expect(claimed.status).toBe(200);
  expect(claimed.body.state).toBe('running');
  if (drop) f.dropSession(session);
  for (let i = 0; i < 100; i++) {
    // wie das Plugin-Frontend: Fortschritt als angemeldeter Termix-Benutzer abfragen (prüft dort die Sitzung)
    await f.pluginCall('native-admin', '/executions/progress', { id: frag.get('execution') });
    const x = await api.terminal.execution(execution.id);
    if (!['prepared', 'running'].includes(x.state)) return x;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Ausführung nicht beendet');
}

describe('7.1 Terminal (Termix)', () => {
  it('ohne Einrichtung: Status „nicht eingerichtet“, Öffnen meldet die Einrichtung', async () => {
    const s = await startServer({ termix: null });
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    expect(await api.terminal.status()).toEqual({ configured: false, publicUrl: '' });
    const srv = (await api.servers.list({ page: 1, pageSize: 1 })).items[0]!;
    await expect(api.terminal.open('server', srv.id)).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('Öffnen trägt den Server ohne Geheimnisse ein, gibt ihn der Administratorrolle frei und gleicht Änderungen ab', async () => {
    const { api, server, fake: f } = await setup();
    const t = await api.terminal.open('server', server.id);
    expect(t.url).toBe(`https://term.example.ch/?view=terminal&hostId=${t.hostId}#cmx-server`);
    expect(f.hosts).toHaveLength(1);
    const h = f.hosts[0]!;
    expect(h).toMatchObject({ name: 'Web 1', ip: 'web1.example.ch', port: 2222, username: 'deploy', authType: 'none', shareSshAuth: false, notes: `CMX One one.example.ch/${server.id}` });
    expect(JSON.stringify(h)).not.toMatch(/password|privateKey|"key"/i);
    expect(f.shares.at(-1)).toEqual({ hostId: h.id, body: { targets: [{ type: 'role', id: 7 }], permissionLevel: 'connect' } });
    // erneut: derselbe Eintrag
    await api.terminal.open('server', server.id);
    expect(f.hosts).toHaveLength(1);
    // in CMX geändert → in Termix nachgeführt, übrige Termix-Einstellungen bleiben
    h.folder = 'Eigener Ordner';
    const s2 = await api.servers.save({ id: server.id, expectedVersion: server.version, data: { ...server, name: 'Web 1 neu', sshUser: 'root' } });
    await api.terminal.open('server', server.id);
    // ohne Domain im Namen: in Termix gewählter Ordner bleibt
    expect(f.hosts[0]).toMatchObject({ name: 'Web 1 neu', username: 'root', folder: 'Eigener Ordner' });
    // Namensschema „Domain · Typ“: Ordner = Domain (Gruppe wie in Kuma, PatchMon, Wazuh)
    await api.servers.save({ id: server.id, expectedVersion: s2.version, data: { ...s2, name: 'kunde-a.ch · Web' } });
    await api.terminal.open('server', server.id);
    expect(f.hosts[0]).toMatchObject({ name: 'kunde-a.ch · Web', username: 'root', folder: 'kunde-a.ch' });
    // in Termix geändert → kein stilles Überschreiben
    f.hosts[0]!.ip = '10.9.9.9';
    await expect(api.terminal.open('server', server.id)).rejects.toMatchObject({ code: 'conflict' });
  });

  it('Connector bleibt angemeldet (Termix 26.12: höchstens 10 Anmeldungen pro Minute), meldet sich nach Ablauf neu an', async () => {
    const { api, server, fake: f } = await setup();
    for (let i = 0; i < 15; i++) await api.terminal.open('server', server.id);
    expect(f.logins.count).toBe(1);
    // abgelaufene Sitzung: einmal neu anmelden, kein Fehler
    f.expireSessions();
    await api.terminal.open('server', server.id);
    expect(f.logins.count).toBe(2);
  });

  it('ohne SSH-Benutzer oder Adresse: Hinweis statt Termix-Eintrag', async () => {
    const { api, server, fake: f } = await setup();
    await api.servers.save({ id: server.id, expectedVersion: server.version, data: { ...server, sshUser: '' } });
    await expect(api.terminal.open('server', server.id)).rejects.toMatchObject({ code: 'validation' });
    expect(f.hosts).toHaveLength(0);
  });

  it('Snippets: allgemeine und alle für Server, frühere Zuordnung wirkt nicht mehr (Regel 128); Ausführung nur mit passender Prüfsumme, Ergebnis mit Exit-Code aus der Sitzung', async () => {
    const { s: { db }, api, server, fake: f } = await setup();
    const general = await api.snippets.save({ data: { name: 'Alle: ok', scope: 'general', content: 'echo "Hallo $CMX_SERVER_ID"\ntrue' } });
    const own = await api.snippets.save({ data: { name: 'Eigen: Fehler', scope: 'server', content: "printf '%s\\n' \"it's\"\nexit 3" } });
    const other = await api.snippets.save({ data: { name: 'Fremd', scope: 'server', content: 'true' } });
    // Altbestand: noch einem anderen Server zugeordnet
    const elsewhere = (await api.servers.list({ page: 1, pageSize: 50 })).items.find((x) => x.id !== server.id)!.id;
    await db.query('UPDATE snippet SET server_id = $2 WHERE id = $1', [other.id, elsewhere]);
    const inst = await api.snippets.save({ data: { name: 'Nur Instanz', scope: 'instance', content: 'true' } });
    const names = (await api.terminal.snippets('server', server.id)).map((s) => s.name);
    expect(names).toContain('Alle: ok');
    expect(names).toContain('Eigen: Fehler');
    expect(names).toContain('Fremd');
    expect(names).not.toContain('Nur Instanz');
    await expect(api.terminal.execute('server', server.id, inst.id, sha('true'))).rejects.toMatchObject({ code: 'validation' });
    // Speichern lässt den Altwert stehen; beim Wechsel von „Verfügbar für“ entfällt er
    const targetOf = async () => (await db.query('SELECT server_id FROM snippet WHERE id = $1', [other.id])).rows[0].server_id;
    const kept = await api.snippets.save({ id: other.id, expectedVersion: other.version, data: { ...other, name: 'Fremd 2' } });
    expect(await targetOf()).toBe(elsewhere);
    await api.snippets.save({ id: other.id, expectedVersion: kept.version, data: { ...other, scope: 'instance' } });
    expect(await targetOf()).toBeNull();
    // Freigabe gilt genau für den angezeigten Inhalt
    await expect(api.terminal.execute('server', server.id, general.id, sha('anders'))).rejects.toMatchObject({ code: 'conflict' });

    const ok = await api.terminal.execute('server', server.id, general.id, sha(general.content));
    expect(ok.execution).toMatchObject({ state: 'prepared', snippetName: 'Alle: ok', contentSha256: sha(general.content) });
    expect(ok.url).toMatch(new RegExp(`^https://term\\.example\\.ch/\\?view=cmx-server-terminal&hostId=\\d+#cmx-server&execution=${ok.execution.id.replace(/-/g, '')}&launch=[a-f0-9]{64}$`));
    const done = await runInTermix(f, api, ok.url, ok.execution);
    expect(done).toMatchObject({ state: 'succeeded', exitCode: 0 });
    expect(done.finishedAt).toBeTruthy();

    const bad = await api.terminal.execute('server', server.id, own.id, sha(own.content));
    expect(await runInTermix(f, api, bad.url, bad.execution)).toMatchObject({ state: 'failed', exitCode: 3 });

    // Token nur einmal; Connector darf nicht selbst ausführen
    const frag = new URLSearchParams(new URL(ok.url).hash.slice(1));
    const again = await f.pluginCall('native-admin', '/executions/claim', { id: frag.get('execution'), token: frag.get('launch'), session_id: f.openSession('native-admin', 1) });
    expect(again.status).toBe(409);
    const third = await api.terminal.execute('server', server.id, general.id, sha(general.content));
    const tf = new URLSearchParams(new URL(third.url).hash.slice(1));
    const byConnector = await f.pluginCall(CONNECTOR.userId, '/executions/claim', { id: tf.get('execution'), token: tf.get('launch'), session_id: f.openSession(CONNECTOR.userId, 1) });
    expect(byConnector).toMatchObject({ status: 403, body: { reason: 'native_user_required' } });

    const log = await api.terminal.executions('server', server.id);
    expect(log.map((x) => x.state)).toEqual(['prepared', 'failed', 'succeeded']);
    expect(f.audits.map((a) => a.action)).toEqual(expect.arrayContaining(['cmx_snippet_started', 'cmx_snippet_succeeded', 'cmx_snippet_failed']));
  });

  it('Instanz: läuft im Installationspfad mit Instanzvariablen', async () => {
    const { api, server, fake: f } = await setup();
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'cmx-inst-')));
    const inst = await api.instances.save({ data: { name: 'Shop', status: 'active', serverId: server.id, domain: 'shop.example.ch', application: 'Astro', appVersion: '5.16', contactId: null, notes: [], responsibleUserId: null, installPath: dir } });
    const sn = await api.snippets.save({ data: { name: 'Pfad', scope: 'instance', content: 'test "$(pwd -P)" = "$CMX_INSTANCE_PATH" && test -n "$CMX_INSTANCE_ID" || exit 9' } });
    expect((await api.terminal.snippets('instance', inst.id)).map((s) => s.name)).toContain('Pfad');
    const r = await api.terminal.execute('instance', inst.id, sn.id, sha(sn.content));
    expect(await runInTermix(f, api, r.url, r.execution)).toMatchObject({ state: 'succeeded', exitCode: 0 });
    await expect(api.instances.save({ id: inst.id, expectedVersion: inst.version, data: { ...inst, installPath: '../etc' } })).rejects.toMatchObject({ code: 'validation' });
  });

  it('Sitzung bricht ab: Ergebnis „unklar“, kein erfundener Erfolg', async () => {
    const { api, server, fake: f } = await setup();
    const sn = await api.snippets.save({ data: { name: 'Lang', scope: 'server', content: 'sleep 5' } });
    const r = await api.terminal.execute('server', server.id, sn.id, sha(sn.content));
    expect(await runInTermix(f, api, r.url, r.execution, true)).toMatchObject({ state: 'unknown', exitCode: null });
  });

  it('nur Administration: Mitarbeit und Nur-lesen dürfen weder öffnen noch ausführen', async () => {
    const { c, api, server } = await setup();
    const sn = await api.snippets.save({ data: { name: 'X', scope: 'server', content: 'true' } });
    for (const role of ['member', 'readonly'] as const) {
      await c.login(role);
      await expect(c.api().terminal.open('server', server.id)).rejects.toMatchObject({ code: 'forbidden' });
      await expect(c.api().terminal.execute('server', server.id, sn.id, sha('true'))).rejects.toMatchObject({ code: 'forbidden' });
    }
  });
});
