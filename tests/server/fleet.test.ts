import { afterEach, describe, expect, it } from 'vitest';
import { sid } from '@cmx/fixtures';
import { syncFleet } from '../../apps/server/src/fleet/hosts';
import { resetMonitorCache } from '../../apps/server/src/monitoring/overview';
import { monitoringHooks } from '../../apps/server/src/monitoring/poller';
import { Client, startServer } from './helpers';

/**
 * Geräte-Überwachung pro Kunde (FleetDM, 20.12.2026): Abgleich gegen einen Fleet-Ersatz, Kunde über die Seriennummer im
 * Inventar (Testdaten: Notebook SN-T14-0001 bei Kontakt sid(3, 6)) oder von Hand, Liste „Nicht zugeordnet“ im Monitor.
 */
const FLEET = { url: 'http://fleet-ersatz:8080', token: 'fleet-test-token-0123456789' };
const CUSTOMER = sid(3, 6);
const OTHER = sid(3, 2);

type FakeHost = { id: number; display_name: string; hardware_serial: string; status: string; os_version?: string; seen_time?: string; issues?: { failing_policies_count: number } };
let hosts: FakeHost[] = [];
let denied = false;
const seen: string[] = [];

afterEach(() => {
  monitoringHooks.fetch = undefined;
  resetMonitorCache();
  hosts = [];
  denied = false;
  seen.length = 0;
});

function fakeFleet() {
  monitoringHooks.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    seen.push(`${url.pathname}${url.search}`);
    const auth = new Headers(init?.headers).get('Authorization');
    if (denied || auth !== `Bearer ${FLEET.token}`) return new Response('{}', { status: 401 });
    if (url.pathname === '/api/v1/fleet/hosts') {
      const page = Number(url.searchParams.get('page'));
      return Response.json({ hosts: page === 0 ? hosts : [] });
    }
    const m = /^\/api\/v1\/fleet\/hosts\/(\d+)\/software$/.exec(url.pathname);
    if (m && url.searchParams.get('vulnerable') === 'true') {
      const n = Number(m[1]);
      // Gerät 1: zwei Programme, drei verschiedene CVE (eine doppelt)
      const software =
        n === 1
          ? [
              { name: 'openssl', installed_versions: [{ version: '3.0.2', vulnerabilities: ['CVE-2024-0001', 'CVE-2024-0002'] }] },
              { name: 'curl', installed_versions: [{ version: '8.0', vulnerabilities: ['CVE-2024-0002', 'cve-2024-1234'] }] },
            ]
          : [];
      return Response.json({ count: software.length, software });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
}

async function setup(role: 'admin' | 'member' | 'readonly' = 'admin') {
  const s = await startServer({ monitoring: { beszel: null, uptimeKuma: null, wazuh: null, fleet: FLEET }, serviceLinks: { devices: 'https://fleet.example.invalid' } });
  const c = new Client(s.url);
  await c.login(role);
  return { s, c, api: c.api() };
}

const H1: FakeHost = { id: 1, display_name: 'Toni ThinkPad', hardware_serial: ' sn-t14-0001 ', status: 'online', os_version: 'Ubuntu 24.04.1 LTS', issues: { failing_policies_count: 2 } };
const H2: FakeHost = { id: 2, display_name: 'MacBook Empfang', hardware_serial: 'C02ZK1ABMD6M', status: 'offline', os_version: 'macOS 15.2', seen_time: '2026-12-19T08:00:00Z' };

describe('Abgleich mit FleetDM', () => {
  it('übernimmt Geräte mit Schwachstellen und Richtlinien, entfernt verschwundene Geräte', async () => {
    const { s } = await setup();
    fakeFleet();
    hosts = [H1, H2];
    expect(await syncFleet(s.db, FLEET)).toEqual({ total: 2 });
    const rows = (await s.db.query('SELECT fleet_id::int AS id, name, status, failing_policies, vulnerabilities, seen_at FROM fleet_host ORDER BY fleet_id')).rows;
    expect(rows).toMatchObject([
      { id: 1, name: 'Toni ThinkPad', status: 'online', failing_policies: 2, vulnerabilities: 3 },
      { id: 2, name: 'MacBook Empfang', status: 'offline', failing_policies: 0, vulnerabilities: 0 },
    ]);
    expect(seen.some((p) => p.startsWith('/api/v1/fleet/hosts?page=0&per_page=500'))).toBe(true);

    hosts = [H1];
    await syncFleet(s.db, FLEET);
    expect((await s.db.query('SELECT fleet_id::int AS id FROM fleet_host')).rows).toEqual([{ id: 1 }]);
  });

  it('falsches Token: Fehler wird festgehalten, bisherige Geräte bleiben', async () => {
    const { s } = await setup();
    fakeFleet();
    hosts = [H1];
    await syncFleet(s.db, FLEET);
    denied = true;
    expect(await syncFleet(s.db, FLEET)).toBe('denied');
    expect((await s.db.query('SELECT error FROM fleet_sync')).rows[0].error).toBe('denied');
    expect((await s.db.query('SELECT count(*)::int AS n FROM fleet_host')).rows[0].n).toBe(1);
  });
});

describe('Geräte pro Kunde', () => {
  it('Seriennummer im Inventar ordnet das Gerät dem Kunden zu (ohne Gross-/Kleinschreibung, Leerzeichen)', async () => {
    const { s, api } = await setup();
    fakeFleet();
    hosts = [H1, H2];
    await syncFleet(s.db, FLEET);
    const r = await api.fleet.contactHosts(CUSTOMER);
    expect(r.configured).toBe(true);
    expect(r.syncedAt).not.toBeNull();
    expect(r.hosts).toHaveLength(1);
    expect(r.hosts[0]).toMatchObject({ id: 1, name: 'Toni ThinkPad', status: 'online', assignment: 'serial', contactId: CUSTOMER, vulnerabilities: 3, failingPolicies: 2, url: 'https://fleet.example.invalid/hosts/1' });
    expect((await api.fleet.contactHosts(OTHER)).hosts).toEqual([]);
  });

  it('Nicht zugeordnet im Monitor, Zuweisung von Hand, Entfernen der Zuweisung', async () => {
    const { s, api } = await setup();
    fakeFleet();
    hosts = [H1, H2];
    await syncFleet(s.db, FLEET);
    const d = await api.monitor.detail('fleet');
    expect(d.tile).toMatchObject({ detail: true, figure: '1 / 2', caption: 'online · 1 nicht zugeordnet' });
    const open = d.tables.find((t) => t.title === 'Nicht zugeordnet')!;
    expect(open.rows.map((r) => [r.cells.name, r.assign])).toEqual([['MacBook Empfang', { kind: 'fleet-host', id: 2 }]]);

    await api.fleet.assign(2, OTHER);
    expect((await api.fleet.contactHosts(OTHER)).hosts.map((h) => [h.id, h.assignment])).toEqual([[2, 'manual']]);
    expect((await api.monitor.detail('fleet')).tables[0]!.rows).toEqual([]);
    // von Hand geht der Seriennummer vor
    await api.fleet.assign(1, OTHER);
    expect((await api.fleet.contactHosts(CUSTOMER)).hosts).toEqual([]);
    await api.fleet.assign(1, null);
    expect((await api.fleet.contactHosts(CUSTOMER)).hosts.map((h) => h.assignment)).toEqual(['serial']);
    const log = (await s.db.query("SELECT summary FROM audit_log WHERE summary LIKE 'FleetDM:%' ORDER BY id")).rows.map((r) => r.summary);
    expect(log).toEqual(['FleetDM: Gerät „MacBook Empfang“ zugewiesen', 'FleetDM: Gerät „Toni ThinkPad“ zugewiesen', 'FleetDM: Zuweisung von Gerät „Toni ThinkPad“ entfernt']);
  });

  it('Zuweisen nur mit Schreibrecht auf Server; unbekanntes Gerät → 404', async () => {
    const { s, c } = await setup('readonly');
    fakeFleet();
    hosts = [H2];
    await syncFleet(s.db, FLEET);
    expect((await c.req('PUT', '/api/v1/fleet/hosts/2/contact', { contactId: OTHER })).status).toBe(403);
    await c.login('admin');
    expect((await c.req('PUT', '/api/v1/fleet/hosts/99/contact', { contactId: OTHER })).status).toBe(404);
    expect((await c.req('PUT', '/api/v1/fleet/hosts/2/contact', { contactId: 'kein-uuid' })).status).toBe(422);
  });

  it('ohne Anbindung: Karte meldet „nicht angebunden“, Monitor zeigt nur die Erreichbarkeit', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login('admin');
    expect(await c.api().fleet.contactHosts(CUSTOMER)).toEqual({ configured: false, simulated: false, syncedAt: null, hosts: [] });
    expect((await c.api().monitor.detail('fleet')).tile.detail).toBe(false);
  });
});
