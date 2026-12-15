import { sid } from '@cmx/fixtures';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig, serviceOrigin } from '../../apps/server/src/config';
import { parseKumaMetrics, pollMonitoring } from '../../apps/server/src/monitoring/poller';
import { installationServices } from '../../apps/server/src/platform/services';
import { KUMA_METRICS, startFakeMonitoring, type FakeMonitoring } from './fake-monitoring';
import { Client, startServer } from './helpers';

/** Phase 6: Anbindung Beszel (Server) und Uptime Kuma (Instanzen) gegen lokalen Ersatz – lesend, ohne Netz. */
const STAGING = sid(7, 5);
let fake: FakeMonitoring | null = null;
afterEach(async () => {
  await fake?.close();
  fake = null;
});

async function setup() {
  fake = await startFakeMonitoring();
  const s = await startServer({ monitoring: { beszel: { url: fake.url, email: fake.email, password: fake.password }, uptimeKuma: { url: fake.url, apiKey: fake.apiKey } } });
  const c = new Client(s.url);
  await c.login();
  return { s, api: c.api(), fake };
}

describe('Konfiguration', () => {
  it('nur Ursprünge; http nur ausserhalb Produktion oder für interne Dienstnamen', () => {
    expect(serviceOrigin('https://beszel.example.ch/', true)).toBe('https://beszel.example.ch');
    expect(serviceOrigin('http://beszel:8090', true)).toBe('http://beszel:8090');
    expect(serviceOrigin('http://beszel.example.ch', true)).toBeNull();
    expect(serviceOrigin('http://beszel.example.ch', false)).toBe('http://beszel.example.ch');
    for (const bad of ['https://u:p@x.ch', 'https://x.ch/pfad', 'https://x.ch/?a=1', 'ftp://x.ch', 'kein url']) expect(serviceOrigin(bad, true)).toBeNull();
    const base = { CMX_DATABASE_URL: 'postgres://unused', NODE_ENV: 'test', CMX_PUBLIC_ORIGIN: 'http://localhost:5174' };
    expect(() => loadConfig({ ...base, CMX_BESZEL_URL: 'https://b.example.ch' })).toThrow(/CMX_BESZEL_EMAIL/);
    expect(() => loadConfig({ ...base, CMX_UPTIME_KUMA_URL: 'https://k.example.ch' })).toThrow(/CMX_UPTIME_KUMA_API_KEY/);
    expect(loadConfig({ ...base, CMX_UPTIME_KUMA_URL: 'https://k.example.ch', CMX_UPTIME_KUMA_API_KEY: 'k' }).monitoring.uptimeKuma).toEqual({ url: 'https://k.example.ch', apiKey: 'k' });
  });
  it('Prometheus-Text von Uptime Kuma', () => {
    const m = parseKumaMetrics(KUMA_METRICS + 'monitor_status{monitor_name="Mit \\"Quote\\"",monitor_url=""} 2\n');
    expect(m.find((x) => x.name === 'Bergwerk Shop')).toEqual({ id: null, name: 'Bergwerk Shop', url: 'https://projekt-2.example.invalid/shop', hostname: '', state: 'up', responseMs: 187 });
    expect(m.find((x) => x.name === 'Staging')?.state).toBe('down');
    expect(m.find((x) => x.name === 'Mit "Quote"')?.state).toBe('unknown');
  });
});

describe('Abfrage und Anzeige', () => {
  it('Beszel: Werte je Server (Hostname, IP oder Name), Auslastung in die Stammdaten ohne Versionswechsel', async () => {
    const { s, api } = await setup();
    const before = await api.servers.get(STAGING);
    await pollMonitoring(s.db, s.config.monitoring);
    const m = await api.monitoring.server(STAGING);
    expect(m).toEqual({ source: 'beszel', simulated: false, connected: true, matched: true, cpuPercent: 71.3, ramPercent: 93.8, diskPercent: 91.5, uptimeSeconds: 180_000, reportedAt: '2026-11-26T08:59:30.000Z' });
    const after = await api.servers.get(STAGING);
    expect([after.ramUsagePercent, after.diskUsagePercent, after.version]).toEqual([94, 92, before.version]);
    // Name „Atelier Web“ (Host passt nicht), „archiv-alt“ über die IP, aber offline → ohne Werte
    expect((await api.monitoring.server(sid(7, 1))).cpuPercent).toBe(12.5);
    expect(await api.monitoring.server(sid(7, 6))).toMatchObject({ matched: true, cpuPercent: null, uptimeSeconds: null });
    expect(await api.monitoring.server(sid(7, 3))).toMatchObject({ connected: true, matched: false, cpuPercent: null });
    const st = await api.monitoring.status();
    expect(st.beszel).toMatchObject({ configured: true, errorCode: null, matched: 3, total: 4 });
    expect(st.simulated).toBe(false);
  });
  it('Uptime Kuma: Erreichbarkeit je Instanz über die Domain', async () => {
    const { s, api } = await setup();
    await pollMonitoring(s.db, s.config.monitoring);
    const list = (await api.instances.list({ page: 1, pageSize: 50 })).items;
    const staging = list.find((i) => i.domain === 'projekt-5.example.invalid')!;
    const shop = list.find((i) => i.domain === 'projekt-2.example.invalid')!;
    expect(await api.monitoring.instance(staging.id)).toMatchObject({ simulated: false, connected: true, matched: true, state: 'down', responseMs: null });
    expect(await api.monitoring.instance(shop.id)).toMatchObject({ state: 'up', responseMs: 187 });
    expect((await api.monitoring.status()).uptimeKuma).toMatchObject({ matched: 2, total: 3, errorCode: null });
  });
  it('Fehler nur als feste Codes, keine Geheimnisse; letzte gute Werte bleiben datiert', async () => {
    const { s, api, fake } = await setup();
    await pollMonitoring(s.db, s.config.monitoring);
    const okAt = (await api.monitoring.status()).beszel.lastOkAt;
    fake.password = 'geändert';
    fake.apiKey = 'anderer';
    await pollMonitoring(s.db, s.config.monitoring);
    let st = await api.monitoring.status();
    expect([st.beszel.errorCode, st.uptimeKuma.errorCode]).toEqual(['denied', 'denied']);
    expect(st.beszel.lastOkAt).toBe(okAt);
    expect(JSON.stringify(st)).not.toMatch(/beszel-lesepasswort|uk1_testschluessel|pb-token/);
    fake.mode = 'down';
    await pollMonitoring(s.db, s.config.monitoring);
    st = await api.monitoring.status();
    expect(st.beszel.errorCode).toBe('unreachable');
    fake.mode = 'garbage';
    await pollMonitoring(s.db, s.config.monitoring);
    expect((await api.monitoring.status()).uptimeKuma.errorCode).toBe('invalid_response');
    // Anfragen nur lesend und nur an die konfigurierten Pfade
    expect(new Set(fake.requests.map((r) => r.split(' ').slice(0, 2).join(' ').replace(/\?.*/, '')))).toEqual(new Set(['POST /api/collections/users/auth-with-password', 'GET /api/collections/systems/records', 'GET /metrics']));
  });
  it('Verbundene Dienste (7.2): Prüfung meldet angemeldet bzw. abgelehnt', async () => {
    const { s, fake } = await setup();
    const svc = installationServices(s.config, s.db);
    const b = svc.find((x) => x.key === 'beszel')!;
    const k = svc.find((x) => x.key === 'uptime-kuma')!;
    expect(await b.check()).toMatchObject({ state: 'authorized', code: 'ok' });
    expect(await k.check()).toMatchObject({ state: 'authorized', code: 'ok' });
    fake.password = 'falsch';
    expect(await b.check()).toMatchObject({ state: 'denied' });
  });
  it('ohne Anbindung: Simulation nur ausserhalb der Produktion, gekennzeichnet', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    expect(await c.api().monitoring.server(STAGING)).toMatchObject({ simulated: true, connected: false });
    expect((await c.api().monitoring.status()).beszel.configured).toBe(false);
  });
});
