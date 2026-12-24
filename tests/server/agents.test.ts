/**
 * Überwachungs-Agenten auf jedem verwalteten Server (Regel 131, 24.12.2026). Anlass: Der Scanner-Server stand in Termix,
 * aber weder in Beszel noch in Wazuh, PatchMon oder Fleet, weil CMX Agenten nur beim „Server vorbereiten“ installierte.
 */
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { agentHooks, agentTick } from '../../apps/server/src/monitoring/agents';
import { hostingHooks } from '../../apps/server/src/routes/hosting';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer } from './helpers';

const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
const VALUES = ['BESZEL_URL=https://beszel.example.ch', 'BESZEL_KEY=ssh-ed25519 AAAAbeszel', 'BESZEL_TOKEN=beszel-geheim-1', 'FLEET_URL=https://fleet.example.ch', 'FLEET_ENROLL_SECRET=fleet-geheim-1'];
agentHooks.pollMs = 2;
hostingHooks.dir = resolve(__dirname, '../../deploy/hosting');

let fake: FakeTermix | null = null;
afterEach(async () => {
  await fake?.close();
  fake = null;
});
const line = (step: string, state: string, msg: string) => JSON.stringify({ step, state, msg });

async function setup(monitor = [...VALUES, 'NETBIRD_SETUP_KEY=A1B2C3D4-1111-2222-3333-444455556666', 'SSH_ALLOW=198.51.100.7']) {
  const f = (fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' }));
  const termix: TermixConfig = { url: f.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: PUB };
  const s = await startServer({ termix, hostingMonitor: monitor });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  // Beispieldaten der Vorlage nicht mitprüfen
  await s.db.query('UPDATE server SET access_verified_at = NULL');
  const fingerprint = 'SHA256:' + createHash('sha256').update(Buffer.from(f.serverKey.hex, 'hex')).digest('base64').replace(/=+$/, '');
  let n = 10;
  const add = async (name: string, x: { verified?: boolean; external?: boolean; archived?: boolean; sshUser?: string } = {}) => {
    const r = await api.servers.save({ data: { name, status: 'unknown', hostname: '', ipAddress: `203.0.113.${n++}`, os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: x.sshUser ?? 'cloudmeister' } } as never);
    await s.db.query('UPDATE server SET access_verified_at = CASE WHEN $2 THEN now() END, access_fingerprint = CASE WHEN $2 THEN $3 END, external = $4, archived = $5 WHERE id = $1', [r.id, x.verified !== false, fingerprint, x.external === true, x.archived === true]);
    return r.id as string;
  };
  const starts: { cmd: string; stdin: string }[] = [];
  const out = { lines: [line('beszel', 'ok', 'Beszel ok'), line('fleet', 'ok', 'Fleet ok'), line('done', 'ok', 'Fertig')] };
  f.execHandler.fn = (cmd, stdin) => {
    if (cmd.includes('CMX_JOB_STARTED')) return starts.push({ cmd, stdin: stdin ?? '' }), { stdout: 'CMX_JOB_STARTED\n', code: 0 };
    if (cmd.includes('@@STATE')) return { stdout: '@@STATE done 0\n' + (cmd.includes('tail -c +1 ') ? out.lines.join('\n') + '\n' : ''), code: 0 };
    return { stdout: '', stderr: 'unerwartet', code: 99 };
  };
  const drain = async () => {
    let i = 0;
    while (await agentTick(s.db, s.config)) if (++i > 10) throw new Error('Endlosschleife');
    return i;
  };
  const row = async (id: string) => (await s.db.query('SELECT * FROM server_agents WHERE server_id = $1', [id])).rows[0];
  const audits = async (id: string) => (await s.db.query("SELECT summary FROM audit_log WHERE entity_id = $1 AND summary LIKE 'Überwachung%' ORDER BY id", [id])).rows.map((x) => x.summary as string);
  return { s, f, add, starts, out, drain, row, audits };
}

describe('Überwachungs-Agenten', () => {
  it('jeder Server mit geprüftem Zugang genau einmal, auch ohne „Server vorbereiten“; externe, archivierte, ungeprüfte und der eigene nie', async () => {
    const t = await setup();
    const scanner = await t.add('CMX · Scanner');
    const hosting = await t.add('kunde.ch · Hosting', { sshUser: 'root' });
    const never = [await t.add('Extern', { external: true }), await t.add('Archiv', { archived: true }), await t.add('Ungeprüft', { verified: false })];
    const own = await t.add('example.ch · ONE');
    await t.s.db.query('UPDATE server SET hostname = $2 WHERE id = $1', [own, new URL(t.s.config.publicOrigin).hostname]);
    expect(await t.drain()).toBe(2);
    expect((await t.row(scanner)).state).toBe('ok');
    expect((await t.row(hosting)).state).toBe('ok');
    for (const id of [...never, own]) expect(await t.row(id)).toBeUndefined();
    expect(await t.audits(scanner)).toEqual(['Überwachung eingerichtet: Beszel ok; Fleet ok']);
    // Lauf abgeschlossen, Server nicht blockiert; danach nichts mehr zu tun
    expect((await t.s.db.query("SELECT kind, state FROM hosting_run")).rows).toEqual([{ kind: 'agents', state: 'ok' }, { kind: 'agents', state: 'ok' }]);
    expect(await t.drain()).toBe(0);
    // neu geprüfter Zugang (Server neu aufgesetzt) = neue Einrichtung
    await t.s.db.query('UPDATE server SET access_verified_at = now() WHERE id = $1', [scanner]);
    expect(await t.drain()).toBe(1);
  });

  it('Anmeldedaten nur über die Standardeingabe, ohne NetBird und Notzugang', async () => {
    const t = await setup();
    await t.add('CMX · Scanner');
    await t.drain();
    const { cmd, stdin } = t.starts[0]!;
    expect(cmd).toContain('CMX · Scanner');
    const env = Buffer.from(stdin.split('\n')[0]!, 'base64').toString();
    expect(env).toBe(VALUES.join('\n') + '\n');
    expect(stdin.split('\n')[1]).toBe('#!/usr/bin/env bash');
    for (const v of ['beszel-geheim-1', 'fleet-geheim-1', 'A1B2C3D4', stdin.slice(0, 40)]) expect(cmd).not.toContain(v);
  });

  it('Fehler: im Verlauf nur einmal, Wiederholung erst nach einer Stunde, danach länger; neuer Dienst = sofort neu', async () => {
    const t = await setup();
    const id = await t.add('CMX · Scanner');
    t.out.lines[1] = line('fleet', 'warn', 'Fleet fehlgeschlagen (Anmeldung)');
    expect(await t.drain()).toBe(1);
    expect(await t.row(id)).toMatchObject({ state: 'fail', tries: 1 });
    await t.s.db.query("UPDATE server_agents SET retry_at = now() - interval '1 second'");
    expect(await t.drain()).toBe(1);
    const r = await t.row(id);
    expect((+new Date(r.retry_at) - +new Date(r.checked_at)) / 3600_000).toBeCloseTo(2, 1);
    expect(await t.audits(id)).toEqual(['Überwachung nicht vollständig: Fleet fehlgeschlagen (Anmeldung); Beszel ok']);
    t.out.lines[1] = line('fleet', 'ok', 'Fleet ok');
    t.s.config.hostingMonitor.push('PATCHMON_URL=https://patch.example.ch');
    expect(await t.drain()).toBe(1);
    expect(await t.row(id)).toMatchObject({ state: 'ok', tries: 0, retry_at: null });
  });

  it('ohne eingerichtete Tools passiert nichts', async () => {
    const t = await setup(['NETBIRD_URL=https://vpn.example.ch']);
    await t.add('CMX · Scanner');
    expect(await t.drain()).toBe(0);
    expect(t.starts).toHaveLength(0);
  });

  it('Server nicht erreichbar: verständlicher Grund, kein hängender Lauf', async () => {
    const t = await setup();
    const id = await t.add('CMX · Scanner');
    t.f.execHandler.fn = () => ({ stdout: '', stderr: 'sudo: a password is required', code: 1 });
    expect(await t.drain()).toBe(1);
    expect((await t.row(id)).result).toMatch(/sudo ohne Rückfrage/);
    expect((await t.s.db.query("SELECT 1 FROM hosting_run WHERE state = 'running'")).rowCount).toBe(0);
  });
});
