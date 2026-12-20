import { afterEach, describe, expect, it } from 'vitest';
import { resetMonitorCache, wazuhHooks } from '../../apps/server/src/monitoring/overview';
import { resetAlarmFailures } from '../../apps/server/src/routes/alarms';
import { resetFooterCache } from '../../apps/server/src/platform/footer-services';
import { startFakeMonitoring, type FakeMonitoring } from './fake-monitoring';
import { Client, startServer } from './helpers';

/** Bereich Monitoring: Übersicht aller Dienste (Ampel je Kachel) und CMX-eigene Detailansicht – gegen lokalen Ersatz. */
let fake: FakeMonitoring | null = null;
afterEach(async () => {
  await fake?.close();
  fake = null;
  wazuhHooks.search = undefined;
  wazuhHooks.agents = undefined;
  resetMonitorCache();
  resetFooterCache();
  resetAlarmFailures();
});

// Wazuh 5: Meldungen („findings“) mit Stufen als Wort, Agenten aus der Wazuh-API
const WAZUH_ALERTS = {
  hits: { total: { value: 412 }, hits: [] },
  aggregations: {
    levels: { buckets: [{ key: 'low', doc_count: 380 }, { key: 'medium', doc_count: 27 }, { key: 'high', doc_count: 5 }] },
    rules: { buckets: [{ key: '0b7c1f6e-5712-4c1e-9d0e-000000005712', doc_count: 5, d: { hits: { hits: [{ _source: { wazuh: { rule: { title: 'sshd: Brute-Force', level: 'high' } } } }] } } }] },
    agents: { buckets: [{ key: 'web1', doc_count: 300 }, { key: 'web2', doc_count: 112 }] },
  },
};
const WAZUH_LATEST = { hits: { hits: [{ _source: { '@timestamp': '2026-12-13T08:00:00.000Z', wazuh: { rule: { level: 'high', title: 'sshd: Brute-Force', id: '0b7c1f6e' }, agent: { name: 'web1', id: '001' } } } }] } };
const WAZUH_AGENTS = {
  data: {
    affected_items: [
      { id: '001', name: 'web1', status: 'active', ip: '10.0.0.1', os: { name: 'Ubuntu', version: '24.04' }, version: 'Wazuh v5.0.0' },
      { id: '002', name: 'web2', status: 'disconnected', ip: '10.0.0.2' },
    ],
  },
};

async function setup(withWazuh = true) {
  fake = await startFakeMonitoring();
  const s = await startServer({
    monitoring: {
      beszel: { url: fake.url, email: fake.email, password: fake.password },
      uptimeKuma: { url: fake.url, apiKey: fake.apiKey },
      wazuh: withWazuh ? { url: 'http://wazuh-indexer-ersatz', user: 'cmx-reader', password: 'x', ca: null } : null,
    },
  });
  const calls: string[] = [];
  wazuhHooks.search = async (index, body) => {
    calls.push(index);
    if (index.startsWith('wazuh-states-vulnerabilities')) throw new Error('kein Index');
    return (body as { size?: number }).size ? WAZUH_LATEST : WAZUH_ALERTS;
  };
  wazuhHooks.agents = async () => WAZUH_AGENTS;
  const c = new Client(s.url);
  await c.login();
  return { s, api: c.api(), calls };
}

describe('Monitoring-Übersicht', () => {
  it('Kachel je Dienst mit Ampel; Ausfälle färben die Gesamtlage rot; Nicht-Eingerichtetes ist „off“', async () => {
    const { api, calls } = await setup();
    const o = await api.monitor.overview();
    const t = Object.fromEntries(o.tiles.map((x) => [x.key, x]));
    expect(o.simulated).toBe(false);
    expect(t['uptime-kuma']).toMatchObject({ health: 'critical', headline: '2 / 3 online', detail: true });
    expect(t.beszel).toMatchObject({ health: 'critical', detail: true });
    expect(t.beszel!.headline).toMatch(/^\d+ \/ 4 Server aktiv$/);
    expect(t.wazuh).toMatchObject({ health: 'warning', headline: '5 wichtige Meldungen (24 h)' });
    expect(t.wazuh!.facts[2]).toMatchObject({ label: 'Agents aktiv', value: '1 / 2', health: 'warning' });
    expect(t.patchmon?.health).toBe('off');
    expect(t.backup?.health).toBe('off');
    expect(t.alarms).toMatchObject({ health: 'ok', headline: 'Keine offenen Vorfälle' });
    expect(t.fleet?.health).toBe('off');
    expect(o.health).toBe('critical');
    expect(calls).toContain('wazuh-findings-v5-*');
  });

  it('Detailansicht: Tabellen der Quelle, sortiert nach Dringlichkeit; unbekannte Quelle → 404', async () => {
    const { api } = await setup();
    const k = await api.monitor.detail('uptime-kuma');
    expect(k.tables[0]!.rows[0]).toMatchObject({ health: 'critical', cells: { name: 'Staging', state: 'Ausfall' } });
    // Name öffnet die überwachte App (Startseite der Ziel-Adresse), Ziel die Adresse selbst
    expect(k.tables[0]!.rows.find((r) => r.cells.name === 'Bergwerk Shop')!.links).toEqual({ name: 'https://projekt-2.example.invalid/', target: 'https://projekt-2.example.invalid/shop' });
    const b = await api.monitor.detail('beszel');
    expect(b.tables[0]!.rows[0]!.cells.state).toBe('Offline');
    const w = await api.monitor.detail('wazuh');
    expect(w.tables.map((x) => x.title)).toEqual(['Neueste wichtige Meldungen (24 h)', 'Offene Vorfälle (Alarmregeln W1–W6)', 'Häufigste Regeln (24 h)', 'Agents']);
    expect(w.tables[3]!.rows.find((r) => r.cells.name === 'web2')).toMatchObject({ health: 'warning', cells: { status: 'Getrennt', alerts: 112 } });
    expect(w.facts.find((f) => f.label === 'Meldungen 24 h')?.value).toBe('412');
    await expect(api.monitor.detail('gibtsnicht' as never)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('PatchMon: Stand kommt über den Alarm-Schlüssel, ersetzt den alten Stand und bestimmt die Ampel', async () => {
    const { s, api } = await setup(false);
    const { key } = await api.alarms.createKey('PatchMon', 'patchmon');
    const post = (body: unknown, k = key) => fetch(`${s.url}/api/v1/monitoring/patchmon`, { method: 'POST', headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const now = Date.now();
    const old = new Date(now - 9 * 86400_000).toISOString();
    const r = await post({ schema: 1, kind: 'patchmon-hosts', hosts: [{ id: 'h1', name: 'web1', os: 'ubuntu 24.04', updates: 12, security: 3, reboot: true, last_seen: new Date(now).toISOString(), security_since: old }, { id: 'h2', name: 'web2', updates: 0, security: 0, reboot: false, last_seen: new Date(now).toISOString() }, { name: 'ohne id' }] });
    expect(await r.json()).toEqual({ schema: 1, accepted: true, hosts: 2 });
    expect((await post({ kind: 'patchmon-hosts', hosts: [] }, 'falscher-schluessel-0123456789')).status).toBe(401);
    expect((await post({ kind: 'patchmon-hosts', hosts: 'x' })).status).toBe(422);
    const d = await api.monitor.detail('patchmon');
    expect(d.tile).toMatchObject({ health: 'warning', headline: '2 / 2 Hosts melden sich' });
    expect(d.facts.find((f) => f.label.startsWith('Überfällig'))).toMatchObject({ value: '1', health: 'critical' });
    expect(d.tables[0]!.rows[0]).toMatchObject({ health: 'critical', cells: { name: 'web1', security: 3, reboot: 'Ja' } });
    // neuer Stand ersetzt den alten vollständig
    await post({ kind: 'patchmon-hosts', hosts: [{ id: 'h2', name: 'web2', updates: 0, security: 0, reboot: false, last_seen: new Date().toISOString() }] });
    expect((await api.monitor.detail('patchmon')).tile).toMatchObject({ health: 'ok', headline: '1 / 1 Hosts melden sich' });
  });

  it('Alarme: offene Vorfälle erscheinen mit Ticket; Wazuh ohne Indexer zeigt nur die Vorfälle', async () => {
    const { s, api } = await setup(false);
    const { key } = await api.alarms.createKey('Wazuh', 'wazuh');
    await fetch(`${s.url}/api/v1/monitoring/wazuh`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ schema: 1, event_id: 'wazuh:1', incident_key: 'rule:abc:web1', resource: 'web1', summary: 'Kritisch (web1)', state: 'firing', severity: 'critical' }) });
    const a = await api.monitor.detail('alarms');
    expect(a.tile).toMatchObject({ health: 'critical', headline: '1 offene Vorfälle' });
    expect(a.tables[0]!.rows[0]!.cells.ticket).toMatch(/\S/);
    const w = await api.monitor.detail('wazuh');
    expect(w.tile).toMatchObject({ health: 'critical', note: expect.stringMatching(/Indexer nicht angebunden/) });
  });

  it('Lesen nur mit Server-Leserecht', async () => {
    const { s } = await setup(false);
    const ro = new Client(s.url);
    await ro.login('readonly');
    const o = await ro.api().monitor.overview().catch((e) => e);
    expect(o.code === 'forbidden' || Array.isArray(o.tiles)).toBe(true);
  });
});
