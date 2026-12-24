import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { hostingHooks } from '../../apps/server/src/routes/hosting';
import { resetMonitorCache } from '../../apps/server/src/monitoring/overview';
import { siteBackupHooks, siteBackupTick } from '../../apps/server/src/site-backups/watch';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer } from './helpers';

/**
 * Backup-Überwachung der Hosting-Server (Reiny 20.12.2026): Stand der Website-Sicherungen über cmx-backup --status,
 * System-Ticket bei veralteter, fehlender oder fehlgeschlagener Sicherung (Regel S3), entstört, sobald wieder gesichert;
 * Monitor-Quelle und Abfrage je Server.
 */
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
hostingHooks.dir = resolve(__dirname, '../../deploy/hosting');

let fake: FakeTermix | null = null;
afterEach(async () => {
  await fake?.close();
  fake = null;
  siteBackupHooks.now = undefined;
  resetMonitorCache();
});
const fp = (hex: string) => 'SHA256:' + createHash('sha256').update(Buffer.from(hex, 'hex')).digest('base64').replace(/=+$/, '');
const stamp = (d: Date) => d.toISOString().replace(/[-:T]/g, '').slice(0, 14);
const json = async (r: Response) => {
  const t = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${t}`);
  return JSON.parse(t);
};

/** simulierter Hosting-Server: beantwortet Upload und „cmx-backup --status“ */
function vps(f: FakeTermix, st: { sites: unknown[]; fail?: boolean }) {
  const commands: string[] = [];
  f.execHandler.fn = (cmd) => {
    commands.push(cmd);
    const up = /printf %s '([A-Za-z0-9+/=]+)' \| base64 -d \| gzip -dc > \/tmp\/cmx-hosting\/[a-z.-]+\.new/.exec(cmd);
    if (up) return { stdout: createHash('sha256').update(gunzipSync(Buffer.from(up[1]!, 'base64'))).digest('hex') + '\n', code: 0 };
    if (cmd.includes('cmx-backup --status')) return st.fail ? { stdout: '', stderr: 'kaputt', code: 1 } : { stdout: JSON.stringify({ ok: true, now: stamp(new Date()), cron: true, sites: st.sites }) + '\n', code: 0 };
    return { stdout: '', stderr: 'unerwartet', code: 99 };
  };
  return commands;
}

async function setup() {
  fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
  const termix: TermixConfig = { url: fake.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: PUB };
  const s = await startServer({ termix });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const server = await api.servers.save({ data: { name: 'kunde.ch · Hosting', status: 'unknown', hostname: '', ipAddress: '203.0.113.10', os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: 'cloudmeister' } });
  await s.db.query('UPDATE server SET access_fingerprint = $2, access_verified_at = now() WHERE id = $1', [server.id, fp(fake.serverKey.hex)]);
  await s.db.query("INSERT INTO server_hosting (server_id, state, ready_at) VALUES ($1, 'ready', now())", [server.id]);
  const inst = await api.instances.save({ data: { name: 'Blog', status: 'unknown', serverId: server.id, domain: 'blog.kunde.ch', application: 'WordPress', appVersion: '', contactId: null, notes: [], responsibleUserId: null, installPath: '' } });
  return { s, c, server, inst, f: fake };
}

describe('Website-Sicherungen der Hosting-Server', () => {
  it('Stand lesen, Ticket bei alter, fehlgeschlagener und fehlender Sicherung, entstören, Monitor', async () => {
    const { s, c, server, inst, f } = await setup();
    const h = (n: number) => stamp(new Date(Date.now() - n * 3600_000));
    const old = Math.floor((Date.now() - 72 * 3600_000) / 1000);
    const st: { sites: unknown[]; fail?: boolean } = {
      sites: [
        { domain: 'blog.kunde.ch', type: 'wordpress', count: 14, latest: h(30), bytes: 96_000_000, since: old, last: { at: h(30), ok: true, error: null } },
        { domain: 'kunde.ch', type: 'astro', count: 14, latest: h(5), bytes: 2_000_000, since: old, last: { at: h(5), ok: true, error: null } },
        { domain: 'shop.kunde.ch', type: 'wordpress', count: 3, latest: h(29), bytes: 10, since: old, last: { at: h(5), ok: false, error: 'Datenbank-Sicherung fehlgeschlagen' } },
        { domain: 'neu.kunde.ch', type: 'astro', count: 0, latest: null, bytes: 0, since: Math.floor(Date.now() / 1000) - 3600, last: null },
        { domain: '../x', type: 'astro', count: 1, latest: h(1) },
      ],
    };
    const cmds = vps(f, st);
    expect(await siteBackupTick(s.db, s.config, () => undefined)).toBe(1);
    // cmx-backup wird vorher übertragen, Abfrage über den festen Auftrag
    expect(cmds.some((x) => x.includes('/tmp/cmx-hosting/cmx-backup.new'))).toBe(true);
    expect(cmds.some((x) => x.includes('/srv/cmx/bin/cmx-backup --status'))).toBe(true);
    // zweiter Lauf innerhalb einer Stunde fragt nicht erneut
    expect(await siteBackupTick(s.db, s.config, () => undefined)).toBe(0);

    const b = await json(await c.req('GET', `/api/v1/servers/${server.id}/site-backups`));
    expect(b).toMatchObject({ serverId: server.id, error: null, cron: true });
    expect(b.sites.map((x: { domain: string; health: string }) => [x.domain, x.health])).toEqual([
      ['shop.kunde.ch', 'critical'],
      ['blog.kunde.ch', 'warning'],
      ['kunde.ch', 'ok'],
      ['neu.kunde.ch', 'ok'],
    ]);
    expect(b.sites.find((x: { domain: string }) => x.domain === 'blog.kunde.ch')).toMatchObject({ instanceId: inst.id, instanceName: 'Blog', count: 14, bytes: 96_000_000, text: 'Gesichert vor 30 h' });
    expect(b.sites[0].text).toBe('Letzte Sicherung fehlgeschlagen: Datenbank-Sicherung fehlgeschlagen');

    const inc = async () =>
      (await s.db.query("SELECT i.incident_key, i.state, t.subject FROM alarm_incident i LEFT JOIN ticket t ON t.id = i.ticket_id WHERE i.source = 'system' AND i.incident_key LIKE 'sitebackup:%' ORDER BY i.incident_key")).rows;
    const first = await inc();
    expect(first.map((r) => [r.incident_key, r.state])).toEqual([
      [`sitebackup:${server.id}:blog.kunde.ch`, 'firing'],
      [`sitebackup:${server.id}:shop.kunde.ch`, 'firing'],
    ]);
    expect(first[0].subject).toContain('blog.kunde.ch');

    // Monitor-Quelle
    const tile = (await json(await c.req('GET', '/api/v1/monitor/overview'))).tiles.find((t: { key: string }) => t.key === 'site-backups');
    expect(tile).toMatchObject({ health: 'critical', figure: '2 / 4', headline: '2 von 4 nicht aktuell' });
    const detail = await json(await c.req('GET', '/api/v1/monitor/sources/site-backups'));
    expect(detail.tables[0].rows).toHaveLength(4);

    // wieder gesichert, eine Website entfernt → entstört
    st.sites = [
      { domain: 'blog.kunde.ch', type: 'wordpress', count: 14, latest: h(2), bytes: 96_000_000, since: old, last: { at: h(2), ok: true, error: null } },
      { domain: 'kunde.ch', type: 'astro', count: 14, latest: h(2), bytes: 2_000_000, since: old, last: { at: h(2), ok: true, error: null } },
    ];
    await s.db.query("UPDATE site_backup_check SET checked_at = now() - interval '2 hours'");
    expect(await siteBackupTick(s.db, s.config, () => undefined)).toBe(1);
    expect((await inc()).map((r) => r.state)).toEqual(['resolved', 'resolved']);
    expect((await json(await c.req('GET', `/api/v1/servers/${server.id}/site-backups`))).sites).toHaveLength(2);

    // Server nicht erreichbar: Fehler festhalten, kein Ticket
    st.fail = true;
    await s.db.query("UPDATE site_backup_check SET checked_at = now() - interval '2 hours'");
    await siteBackupTick(s.db, s.config, () => undefined);
    const e = await json(await c.req('GET', `/api/v1/servers/${server.id}/site-backups`));
    expect(e.error).toBeTruthy();
    expect(e.sites).toHaveLength(2);
    expect((await inc()).every((r) => r.state === 'resolved')).toBe(true);
  });

  it('Server ohne Hosting: leer; unbekannter Server: 404', async () => {
    const { c, s } = await setup();
    await s.db.query('DELETE FROM server_hosting');
    const other = await c.api().servers.save({ data: { name: 'andere', status: 'unknown', hostname: '', ipAddress: '203.0.113.11', os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: 'root' } });
    expect(await json(await c.req('GET', `/api/v1/servers/${other.id}/site-backups`))).toEqual({ serverId: other.id, checkedAt: null, error: null, cron: null, sites: [] });
    expect((await c.req('GET', '/api/v1/servers/00000000-0000-4000-8000-000000000000/site-backups')).status).toBe(404);
    expect(await siteBackupTick(s.db, s.config, () => undefined)).toBe(0);
  });
});
