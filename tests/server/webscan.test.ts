import { ApiError, type ServerInput, type WebscanInput } from '@cmx/contracts';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { netscanHooks } from '../../apps/server/src/netscan/create';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { remoteHooks } from '../../apps/server/src/webscan/remote';
import { closeWebscansAtStart, webscanHooks } from '../../apps/server/src/webscan/run';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer } from './helpers';

/**
 * WebScan (Reiny 24.12.2026): Adressen prüfen und bestätigen, Scan im Hintergrund auf diesem Server oder einem gewählten
 * Scanner, PDF und ZIP in Dateien → „WebScans“; Rechte, Fehler, höchstens einer gleichzeitig.
 */
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
const fp = (hex: string) => 'SHA256:' + createHash('sha256').update(Buffer.from(hex, 'hex')).digest('base64').replace(/=+$/, '');
const input: WebscanInput = { name: 'Muster AG', contactId: null, targetServerId: null, serverId: null, targets: ['kunde.example'], domains: ['müster.ch'] };

let fake: FakeTermix | null = null;
afterEach(async () => {
  await webscanHooks.done;
  webscanHooks.run = undefined;
  webscanHooks.done = undefined;
  netscanHooks.pdf = undefined;
  remoteHooks.pollMs = 3000;
  await fake?.close();
  fake = null;
});

const err = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  throw new Error('Fehler erwartet');
};

/** Ersatz für die Python-Skripte */
function scripts(o: { ip?: string; scan?: () => Promise<{ code: number; stderr?: string }> } = {}) {
  const st = { ip: o.ip ?? '203.0.113.10', calls: [] as string[][] };
  netscanHooks.pdf = async () => Buffer.from('%PDF-1.4 test');
  webscanHooks.run = async (script, args, onLine) => {
    st.calls.push([script, ...args]);
    const out = (code: number, stdout = '', stderr = '') => ({ code, stdout, stderr });
    if (args.includes('--nur-ziel')) return out(0, JSON.stringify({ eigene_ip: '198.51.100.7', ziele: [{ ip: st.ip, ptr: 'host.example', halter: 'Provider AG', land: 'CH' }] }));
    if (script === 'webscan_doku.py') {
      await writeFile(args.find((a) => a.startsWith('--html='))!.slice(7), '<html></html>');
      return out(0, JSON.stringify({ name: 'x', ports: 4, hinweise: 3, dringend: 1, gesperrt: true }));
    }
    onLine('203.0.113.10: alle 65535 TCP-Ports …');
    const r = await (o.scan?.() ?? { code: 0 });
    if (r.code === 0) await writeFile(join(args.find((a) => a.startsWith('--ausgabe='))!.slice(10), 'cmx-webscan-x.zip'), 'PK-lokal');
    return out(r.code, '', 'stderr' in r ? r.stderr : '');
  };
  return st;
}

async function setup(termix?: TermixConfig) {
  const s = await startServer({ termix });
  const c = new Client(s.url);
  await c.login('admin');
  return { s, api: c.api() };
}

describe('WebScan', () => {
  it('prüft, scannt nach Bestätigung und legt Bericht und Rohdaten in WebScans ab', async () => {
    const st = scripts();
    const { s, api } = await setup();
    expect(await api.webscan.overview()).toMatchObject({ runs: [], servers: [] });
    expect(await api.webscan.check(input)).toEqual({ consentNeeded: false, consent: null, scannerIp: '198.51.100.7', targets: [{ ip: '203.0.113.10', hostname: 'host.example', owner: 'Provider AG', country: 'CH' }] });
    expect(st.calls[0]).toEqual(['cmx-webscan.py', '--name=Prüfung', '--nur-ziel', '--ziel=kunde.example', '--domain=xn--mster-kva.ch']);
    const r = await api.webscan.start({ ...input, confirmed: ['203.0.113.10'] });
    expect(r).toMatchObject({ name: 'Muster AG', state: 'running', scanner: 'CMX One (dieser Server)', targets: ['kunde.example'] });
    await webscanHooks.done;
    const run = (await api.webscan.overview()).runs[0]!;
    expect(run).toMatchObject({ id: r.id, state: 'succeeded', step: '', ports: 4, findings: 3, urgent: 1, blocked: true });
    expect(run.reportFile!.name).toMatch(/^WebScan Muster AG \d{4}-\d\d-\d\d\.pdf$/);
    // gescannt wird die bestätigte Adresse, nicht der Hostname
    expect(st.calls.find((x) => x.includes('--ja'))).toContain('--ziel=203.0.113.10');
    expect(Buffer.from(await (await api.files.content(run.dataFile!.id)).arrayBuffer()).toString()).toBe('PK-lokal');
    expect((await s.db.query('SELECT d.name FROM file f JOIN folder d ON d.id = f.folder_id WHERE f.id = $1', [run.reportFile!.id])).rows[0].name).toBe('WebScans');
    expect((await s.db.query('SELECT 1 FROM file_link WHERE file_id = $1', [run.reportFile!.id])).rowCount).toBe(0);
    // zweiter Scan derselben Ziele vergleicht mit dem ersten
    await api.webscan.start({ ...input, name: 'muster ag', confirmed: ['203.0.113.10'] });
    await webscanHooks.done;
    expect(st.calls.at(-1)!.some((a) => a.startsWith('--vorher='))).toBe(true);
  });

  it('scannt nicht, wenn die Adresse inzwischen gewechselt hat oder schon ein Scan läuft; Neustart beendet offene Läufe', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const st = scripts({ scan: async () => (await gate, { code: 1, stderr: '\nAbbruch: Es fehlt: nmap\n' }) });
    const { s, api } = await setup();
    st.ip = '203.0.113.99';
    expect((await err(api.webscan.start({ ...input, confirmed: ['203.0.113.10'] }))).message).toMatch(/hat sich seit der Prüfung geändert/);
    expect(st.calls.some((x) => x.includes('--ja'))).toBe(false);
    await api.webscan.start({ ...input, confirmed: ['203.0.113.99'] });
    expect((await err(api.webscan.start({ ...input, confirmed: ['203.0.113.99'] }))).code).toBe('conflict');
    release();
    await webscanHooks.done;
    expect((await api.webscan.overview()).runs[0]).toMatchObject({ state: 'failed', error: 'Es fehlt: nmap', reportFile: null });
    await s.db.query("UPDATE web_scan SET state = 'running'");
    await closeWebscansAtStart(s.db);
    expect((await api.webscan.overview()).runs[0]!.error).toMatch(/Neustart/);
  });

  it('prüft Eingaben und Rechte', async () => {
    scripts();
    const { s, api } = await setup();
    for (const [bad, field] of [[{ targets: ['--script=x'] }, 'targets'], [{ targets: ['a b'] }, 'targets'], [{ domains: ['https://x.ch'] }, 'domains'], [{ domains: ['localhost'] }, 'domains'], [{ targets: [], domains: [] }, 'targets'], [{ name: 'x'.repeat(121) }, 'name'], [{ targetServerId: 'x' }, 'name'], [{ serverId: 'x' }, 'serverId']] as const)
      expect((await err(api.webscan.check({ ...input, ...bad } as WebscanInput))).fieldErrors[0]?.field, JSON.stringify(bad)).toBe(field);
    const m = new Client(s.url);
    await m.login('member');
    for (const p of [() => m.api().webscan.overview(), () => m.api().webscan.check(input), () => m.api().webscan.start({ ...input, confirmed: ['203.0.113.10'] })]) expect((await err(p())).code).toBe('forbidden');
  });

  const serverInput = (x: Partial<ServerInput>): ServerInput => ({ name: 'Server', status: 'unknown', hostname: '', ipAddress: '', os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: '', ...x });

  it('bietet eingetragene Server mit IP und Domains an, merkt sich das Ziel und scannt nie vom geprüften Server aus', async () => {
    const st = scripts();
    const { s, api } = await setup();
    const own = await api.servers.save({ data: serverInput({ name: 'Hosting', hostname: 'host.muster.ch', ipAddress: '203.0.113.20' }) });
    await api.instances.save({ data: { name: 'Web', status: 'active', serverId: own.id, domain: 'Kunde.ch', application: '', appVersion: '', contactId: null, notes: [], responsibleUserId: null, installPath: '', url: '', tags: [] } });
    // private und VPN-Adressen sind von aussen nicht erreichbar: dann der Hostname
    await api.servers.save({ data: serverInput({ name: 'Intern', hostname: 'vpn.muster.ch', ipAddress: '100.100.1.2' }) });
    const ext = await api.servers.save({ data: serverInput({ name: 'Muster AG, Firewall', hostname: 'muster.ch', ipAddress: '203.0.113.10', external: true, status: 'error', ramUsagePercent: 99 }) });
    // CMX überwacht externe Server nicht: kein Zustand
    expect(ext).toMatchObject({ external: true, status: 'unknown', ramUsagePercent: null });
    // ohne die Server der Startdaten
    expect((await api.webscan.overview()).candidates.filter((c) => !c.id.startsWith('00000000-0007'))).toEqual([
      { id: own.id, name: 'Hosting', external: false, self: false, contactId: null, target: '203.0.113.20', domains: ['host.muster.ch', 'kunde.ch'] },
      { id: expect.any(String), name: 'Intern', external: false, self: false, contactId: null, target: 'vpn.muster.ch', domains: ['vpn.muster.ch'] },
      { id: ext.id, name: 'Muster AG, Firewall', external: true, self: false, contactId: null, target: '203.0.113.10', domains: ['muster.ch'] },
    ]);
    const x = { ...input, targetServerId: ext.id, targets: ['203.0.113.10'] };
    await api.webscan.start({ ...x, confirmed: ['203.0.113.10'] });
    await webscanHooks.done;
    // ohne Namen und ohne Eintrag: die Adresse ist der Name
    expect((await api.webscan.start({ ...input, name: '', confirmed: ['203.0.113.10'] })).name).toBe('kunde.example');
    await webscanHooks.done;
    expect((await api.webscan.overview(ext.id)).runs.map((r) => [r.name, r.targetServerId])).toEqual([['Muster AG', ext.id]]);
    expect((await api.webscan.overview()).runs).toHaveLength(2);
    // Scanner = Ziel, nach Eintrag oder nach Adresse
    await s.db.query("UPDATE server SET access_fingerprint = $2, access_verified_at = now() WHERE id = $1", [own.id, fp('00')]);
    const self = await err(api.webscan.check({ ...x, targetServerId: own.id, serverId: own.id }));
    expect(self.fieldErrors[0]).toMatchObject({ field: 'serverId', message: expect.stringMatching(/nicht selbst von aussen/) });
    st.ip = '203.0.113.20';
    expect((await err(api.webscan.check({ ...x, targetServerId: null, serverId: own.id }))).fieldErrors[0]!.field).toBe('serverId');
    expect((await err(api.webscan.check({ ...x, targetServerId: crypto.randomUUID() }))).message).toMatch(/nicht mehr eingetragen/);
    // ein verwalteter Server lässt sich nicht als extern markieren
    const cur = await api.servers.get(own.id);
    expect((await err(api.servers.save({ id: own.id, expectedVersion: cur.version, data: serverInput({ name: 'Hosting', external: true }) }))).fieldErrors[0]!.field).toBe('external');
    // umgekehrt bleibt der Bericht, wenn „Extern“ ausgeschaltet wird
    await api.servers.save({ id: ext.id, expectedVersion: ext.version, data: serverInput({ name: 'Muster AG, Firewall', ipAddress: '203.0.113.10' }) });
    expect((await api.webscan.overview(ext.id)).runs).toHaveLength(1);
    expect((await api.servers.list({ page: 1, pageSize: 10, search: 'Muster AG', filters: { external: 'Verwaltet' } })).total).toBe(1);
  });

  it('zeigt eingetragene Server ohne Zugang und verbindet sie ohne Kennwort mit dem hinterlegten CMX-Schlüssel', async () => {
    fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
    const { s, api } = await setup({ url: fake.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: PUB });
    fake.execHandler.fn = (cmd) => ({ stdout: cmd.includes('authorized_keys') ? 'CMX_KEYS_OK\n' : 'CMX_SUDO_OK\n', code: 0 });
    const saved = await api.servers.save({ data: serverInput({ name: 'CMX · Scanner', ipAddress: '198.51.100.9' }) });
    await api.servers.save({ data: serverInput({ name: 'Kunde', ipAddress: '198.51.100.10', external: true }) });
    const before = await api.webscan.overview();
    expect(before.servers).toEqual([]);
    expect(before.pending).toContainEqual({ id: saved.id, name: 'CMX · Scanner', ipAddress: '198.51.100.9' });
    expect(before.pending.map((p) => p.name)).not.toContain('Kunde');
    expect(before.publicKey).toBe(PUB);
    const x = { name: 'CMX · Scanner', ipAddress: '198.51.100.9', username: 'root', password: '' };
    const first = await api.webscan.addScanner(x);
    expect(first).toEqual({ state: 'confirm', fingerprint: fp(fake.serverKey.hex) });
    const fingerprint = fp(fake.serverKey.hex);
    // Schlüssel beim Anbieter noch nicht hinterlegt: verständlicher Hinweis, nichts eingebunden
    fake.authorized.value = false;
    const denied = await err(api.webscan.addScanner({ ...x, fingerprint }));
    expect(denied.fieldErrors[0]).toMatchObject({ field: 'username', message: expect.stringContaining('noch nicht hinterlegt') });
    fake.authorized.value = true;
    fake.execUsers.length = 0;
    expect(await api.webscan.addScanner({ ...x, fingerprint })).toEqual({ state: 'ready', serverId: saved.id });
    expect(fake.execUsers).toEqual(['root', 'cloudmeister']);
    expect(fake.loginPassword.seen).toEqual([]);
    // der Server von CMX One selbst steht nur als „CMX One (dieser Server)“ zur Wahl, nicht zusätzlich mit seinem Namen
    await s.db.query('UPDATE server SET hostname = $2 WHERE id = $1', [saved.id, new URL(s.config.publicOrigin).hostname]);
    expect((await api.webscan.overview()).servers).toEqual([]);
    await s.db.query("UPDATE server SET hostname = '' WHERE id = $1", [saved.id]);
    const after = await api.webscan.overview();
    expect(after.servers).toEqual([{ id: saved.id, name: 'CMX · Scanner' }]);
    expect(after.pending.map((p) => p.id)).not.toContain(saved.id);
  });

  it('bindet einen neuen Scanner mit IP und Kennwort ein, ohne Handgriff auf dem Server', async () => {
    fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
    const { s, api } = await setup({ url: fake.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: PUB });
    fake.execHandler.fn = (cmd) => ({ stdout: cmd.includes('authorized_keys') ? 'CMX_KEYS_OK\n' : 'CMX_SUDO_OK\n', code: 0 });
    const x = { name: 'Scanner', ipAddress: '198.51.100.9', username: 'root', password: 'falsch' };
    expect((await err(api.webscan.addScanner({ ...x, ipAddress: 'x' }))).fieldErrors[0]!.field).toBe('ipAddress');
    // war als extern eingetragen: Mit dem Zugang verwaltet ihn CMX
    await api.servers.save({ data: serverInput({ name: 'Scanner', ipAddress: x.ipAddress, external: true }) });
    const first = await api.webscan.addScanner(x);
    // vor der Bestätigung des Fingerabdrucks geht kein Kennwort an den Server
    expect(first).toEqual({ state: 'confirm', fingerprint: fp(fake.serverKey.hex) });
    expect(fake.loginPassword.seen).toEqual([]);
    const fingerprint = fp(fake.serverKey.hex);
    expect((await err(api.webscan.addScanner({ ...x, fingerprint }))).fieldErrors[0]!.field).toBe('password');
    expect((await api.webscan.overview()).servers).toEqual([]);
    const r = await api.webscan.addScanner({ ...x, password: fake.loginPassword.value, fingerprint });
    expect((await api.webscan.overview()).servers).toEqual([{ id: r.state === 'ready' ? r.serverId : '', name: 'Scanner' }]);
    expect((await s.db.query('SELECT external FROM server WHERE ip_address = $1::inet', [x.ipAddress])).rows).toEqual([{ external: false }]);
    // drei Versuche, ein Server; Kennwort steht nirgends
    expect((await s.db.query('SELECT count(*)::int AS n, min(ssh_user) AS u FROM server WHERE ip_address = $1::inet', [x.ipAddress])).rows[0]).toEqual({ n: 1, u: 'cloudmeister' });
    expect(JSON.stringify((await s.db.query('SELECT summary FROM audit_log')).rows)).not.toContain(fake.loginPassword.value);
    expect((await err(api.webscan.addScanner(x))).message).toMatch(/schon eingebunden/);
    const m = new Client(s.url);
    await m.login('member');
    expect((await err(m.api().webscan.addScanner(x))).code).toBe('forbidden');
  });

  it('scannt von einem eingebundenen Server aus, holt die ZIP ab und räumt dort auf', async () => {
    const st = scripts();
    remoteHooks.pollMs = 5;
    fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
    const { s, api } = await setup({ url: fake.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: PUB });
    const server = await api.servers.save({ data: { name: 'Scanner', status: 'unknown', hostname: '', ipAddress: '198.51.100.9', os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: 'root' } });
    const x = { ...input, serverId: server.id };
    expect((await api.webscan.overview()).servers).toEqual([]);
    expect((await err(api.webscan.check(x))).message).toMatch(/CMX-Zugang prüfen/);
    await s.db.query('UPDATE server SET access_fingerprint = $2, access_verified_at = now() WHERE id = $1', [server.id, fp(fake.serverKey.hex)]);
    expect((await api.webscan.overview()).servers).toEqual([{ id: server.id, name: 'Scanner' }]);
    expect((await api.webscan.check(x)).scannerIp).toBe('198.51.100.9');
    expect(st.calls.at(-1)).toContain('--fern');

    const log = ['  203.0.113.10: 4 offen, Dienste erkennen …\n', 'CMX_WEBSCAN_ZIP:' + Buffer.from('PK-fern').toString('base64') + '\n'];
    const seen: string[] = [];
    let polls = 0;
    let fail = false;
    fake.execHandler.fn = (cmd, stdin) => {
      if (cmd.includes('CMX_JOB_STARTED')) return seen.push('start'), expect(stdin).toMatch(/^#!\/usr\/bin\/env python3\n/), expect(cmd).toContain('--ziel=203.0.113.10'), { stdout: 'CMX_JOB_STARTED\n', code: 0 };
      if (cmd.includes('@@STATE')) {
        if (fail) return { stdout: '@@STATE done 1\n' + (/\+1 /.test(cmd) ? 'Abbruch: Dieser Rechner steht im geprüften Netz.\n' : ''), code: 0 };
        const n = polls++;
        return n === 0 ? { stdout: '@@STATE running\n' + log[0], code: 0 } : { stdout: '@@STATE done 0\n' + (n === 1 ? log[1] : ''), code: 0 };
      }
      return seen.push('stop'), { stdout: '', code: 0 };
    };
    await api.webscan.start({ ...x, confirmed: ['203.0.113.10'] });
    await webscanHooks.done;
    const run = (await api.webscan.overview()).runs[0]!;
    expect(run).toMatchObject({ state: 'succeeded', error: null, scanner: 'Scanner', serverId: server.id });
    expect(Buffer.from(await (await api.files.content(run.dataFile!.id)).arrayBuffer()).toString()).toBe('PK-fern');
    expect(seen).toEqual(['start', 'stop']);
    // angemeldet mit dem am Server eingetragenen Benutzer, kein vorbereiteter Hosting-Server nötig
    expect(new Set(fake.execUsers)).toEqual(new Set(['root']));

    fail = true;
    await api.webscan.start({ ...x, confirmed: ['203.0.113.10'] });
    await webscanHooks.done;
    expect((await api.webscan.overview()).runs[0]).toMatchObject({ state: 'failed', error: 'Dieser Rechner steht im geprüften Netz.' });
    expect(seen).toEqual(['start', 'stop', 'start', 'stop']);
  });
});
