import { afterEach, describe, expect, it } from 'vitest';
import type { PlatformService } from '@cmx/contracts';
import { platformHooks } from '../../apps/server/src/platform/services';
import { platformTick } from '../../apps/server/src/platform/worker';
import { Client, startServer, type TestServer } from './helpers';

/**
 * 7.2 Plattformdienste wie Altversion: Dienste nur aus der Konfiguration, lesende Prüfaufträge (Vorschau, Idempotenz,
 * Worker, unklares Ergebnis), Prüfabläufe, begrenzter Supportzugang, Plattformnachweise. Fremddienste sind ersetzt.
 */
const DIGEST = 'a'.repeat(64);
let responses: Record<string, { status: number; body?: unknown } | 'down'> = {};
let tcp = { id: true, relay: true };
afterEach(() => {
  platformHooks.fetch = undefined;
  platformHooks.tcp = undefined;
  responses = {};
  tcp = { id: true, relay: true };
});

async function setup() {
  platformHooks.fetch = (async (input: RequestInfo | URL) => {
    const r = responses[String(input)];
    if (!r || r === 'down') throw new TypeError('fetch failed');
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status });
  }) as typeof fetch;
  platformHooks.tcp = async (_h, port) => (port === 21116 ? tcp.id : tcp.relay);
  responses = {
    'http://termix.test/health': { status: 200, body: { status: 'ok' } },
    'http://ollama.test/api/version': { status: 200, body: { version: '0.40.8' } },
    'http://ollama.test/api/tags': { status: 200, body: { models: [{ name: 'qwen2.5:1.5b', digest: DIGEST }] } },
    'https://meet.example.ch/': { status: 200 },
  };
  const s = await startServer({
    termix: { url: 'http://termix.test', publicUrl: 'https://term.example.ch', username: 'c', password: 'p'.repeat(20), userId: 'u', shareRoleId: 1, installation: 'x' },
    ai: { url: 'http://ollama.test', model: 'qwen2.5:1.5b', digest: DIGEST, token: '' },
    meetUrl: 'https://meet.example.ch',
    rustdesk: { host: 'remote.example.ch', keyFile: '/nonexistent', internal: 'rustdesk-hbbs' },
    kopia: true,
  });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  await api.platform.sync();
  return { s, c, api };
}
const byKey = (list: PlatformService[], key: string) => list.find((x) => x.key === key)!;
const drain = async (s: TestServer) => {
  while (await platformTick(s.db, s.config));
};

describe('7.2 Plattformdienste', () => {
  it('Dienste kommen aus der Installation; nicht mehr eingerichtete werden deaktiviert', async () => {
    const { s, api } = await setup();
    const ov = await api.platform.overview();
    expect(ov.services.map((x) => x.key).sort()).toEqual(['backup', 'cmx-one', 'mirotalk', 'ollama', 'rustdesk', 'termix']);
    expect(ov.services.every((x) => x.state === 'not_configured')).toBe(true);
    expect(byKey(ov.services, 'termix').endpoint).toBe('https://term.example.ch');
    expect(ov.canManage).toBe(true);
    s.config.termix = null;
    const after = await api.platform.sync();
    expect(byKey(after.services, 'termix').state).toBe('disabled');
    await expect(api.platform.preview(byKey(after.services, 'termix').id)).rejects.toMatchObject({ code: 'validation' });
  });

  it('Newsletter (Listmonk) als verbundener Dienst lässt sich übernehmen (Schlüssel in der erlaubten Liste, Migration 0118)', async () => {
    const { s, api } = await setup();
    s.config.listmonk = { url: 'http://listmonk.test', user: 'cmx', token: 't'.repeat(20), publicUrl: 'https://news.example.ch' };
    const after = await api.platform.sync();
    expect(after.services.map((x) => x.key)).toContain('listmonk');
  });

  it('Prüfung: Vorschau, Einplanen (idempotent), Worker bestätigt Zustand und Version', async () => {
    const { s, api } = await setup();
    const ollama = byKey((await api.platform.overview()).services, 'ollama');
    const intent = await api.platform.preview(ollama.id);
    expect(intent.effects).toContain('Es wird nichts verändert');
    const a = await api.platform.check(ollama.id, intent.intentHash, 'req-0001-abcdef');
    expect(a.state).toBe('queued');
    expect((await api.platform.check(ollama.id, intent.intentHash, 'req-0001-abcdef')).id).toBe(a.id);
    await expect(api.platform.check(ollama.id, 'b'.repeat(64), 'req-0002-abcdef')).rejects.toMatchObject({ code: 'conflict' });
    await drain(s);
    const svc = byKey((await api.platform.overview()).services, 'ollama');
    expect(svc).toMatchObject({ state: 'authorized', observedVersion: '0.40.8', resultCode: 'model_approved' });
    expect((await api.platform.actions())[0]).toMatchObject({ id: a.id, state: 'succeeded', resultCode: 'model_approved' });
    expect((await api.platform.overview()).workerSeenAt).toBeTruthy();
  });

  it('Prüfergebnisse je Dienst: gestört, verweigert, unerreichbar, Relay fehlt, Modell fehlt, Lebenszeichen', async () => {
    const { s, api } = await setup();
    responses['http://termix.test/health'] = { status: 500, body: {} };
    responses['https://meet.example.ch/'] = { status: 401 };
    responses['http://ollama.test/api/tags'] = { status: 200, body: { models: [{ name: 'qwen2.5:1.5b', digest: 'c'.repeat(64) }] } };
    tcp.relay = false;
    await s.db.query("INSERT INTO backup_worker (id, seen_at) VALUES (1, now() - interval '1 hour') ON CONFLICT (id) DO UPDATE SET seen_at = excluded.seen_at");
    const run = await api.platform.previewRun();
    await api.platform.startRun(run.previewHash, run.serviceIds, 'run-0001-abcdef');
    await drain(s);
    const list = (await api.platform.overview()).services;
    expect(byKey(list, 'cmx-one')).toMatchObject({ state: 'reachable', resultCode: 'ok' });
    expect(byKey(list, 'termix')).toMatchObject({ state: 'degraded', resultCode: 'http_error' });
    expect(byKey(list, 'mirotalk')).toMatchObject({ state: 'denied', resultCode: 'denied' });
    expect(byKey(list, 'ollama')).toMatchObject({ state: 'incompatible', resultCode: 'model_missing' });
    expect(byKey(list, 'rustdesk')).toMatchObject({ state: 'degraded', resultCode: 'relay_missing' });
    expect(byKey(list, 'backup')).toMatchObject({ state: 'degraded', resultCode: 'heartbeat_old' });
    responses['http://termix.test/health'] = 'down';
    const t = byKey(list, 'termix');
    await api.platform.check(t.id, (await api.platform.preview(t.id)).intentHash, 'req-down-abcdef');
    await drain(s);
    expect(byKey((await api.platform.overview()).services, 'termix')).toMatchObject({ state: 'unknown', resultCode: 'unreachable' });
  });

  it('Prüfabläufe: Zähler, nur Fehlgeschlagenes erneut prüfen; Vorschau gilt nur für den bestätigten Stand', async () => {
    const { s, api } = await setup();
    const p = await api.platform.previewRun();
    expect(p.serviceIds).toHaveLength(6);
    const run = await api.platform.startRun(p.previewHash, p.serviceIds, 'run-0002-abcdef');
    expect(run).toMatchObject({ pending: 6, completed: 0 });
    expect((await api.platform.startRun(p.previewHash, p.serviceIds, 'run-0002-abcdef')).id).toBe(run.id);
    // ein Schritt bleibt unbestätigt (Worker-Abbruch) → „Ergebnis unklar“, nicht still wiederholt
    await s.db.query("UPDATE platform_action SET state = 'running', lease_until = now() - interval '1 second' WHERE id = (SELECT id FROM platform_action WHERE run_id = $1 ORDER BY created_at LIMIT 1)", [run.id]);
    await drain(s);
    const [r] = await api.platform.runs();
    expect(r).toMatchObject({ completed: 5, failed: 1, pending: 0, canResume: true });
    expect((await api.platform.actions()).some((a) => a.state === 'unknown_result' && a.resultCode === 'lease_expired')).toBe(true);
    const resumed = await api.platform.resumeRun(run.id);
    expect(resumed.pending).toBe(1);
    await drain(s);
    expect((await api.platform.runs())[0]).toMatchObject({ completed: 6, failed: 0, canResume: false });
    s.config.meetUrl = '';
    await api.platform.sync();
    await expect(api.platform.startRun(p.previewHash, p.serviceIds, 'run-0003-abcdef')).rejects.toMatchObject({ code: 'conflict' });
  });

  it('Auftrag abbrechen nur solange eingeplant', async () => {
    const { s, api } = await setup();
    const c = byKey((await api.platform.overview()).services, 'cmx-one');
    const a = await api.platform.check(c.id, (await api.platform.preview(c.id)).intentHash, 'req-cancel-abcdef');
    expect((await api.platform.cancel(a.id)).state).toBe('cancelled');
    await expect(api.platform.cancel(a.id)).rejects.toMatchObject({ code: 'conflict' });
    await drain(s);
    expect((await api.platform.actions())[0].state).toBe('cancelled');
  });

  it('Supportzugang: 30 Minuten, nur lesend, Schlüssel einmal, Origin gebunden, widerrufbar', async () => {
    const { s, c, api } = await setup();
    const t = byKey((await api.platform.overview()).services, 'termix');
    await expect(api.platform.createGrant({ managerId: 'x y', managerOrigin: 'http://a.ch', managerSubject: '', serviceId: t.id, requestKey: 'grant-0001-abc' })).rejects.toMatchObject({ code: 'validation' });
    const g = await api.platform.createGrant({ managerId: 'partner-1', managerOrigin: 'https://support.example.ch/', managerSubject: 'Max Muster', serviceId: t.id, requestKey: 'grant-0002-abc' });
    expect(g.token).toMatch(/^[a-f0-9]{64}$/);
    expect(g.grant).toMatchObject({ managerOrigin: 'https://support.example.ch', state: 'active', serviceName: 'Termix (Terminal)' });
    expect(Date.parse(g.grant.expiresAt) - Date.parse(g.grant.createdAt)).toBeCloseTo(30 * 60_000, -4);
    expect((await api.platform.createGrant({ managerId: 'partner-1', managerOrigin: 'https://support.example.ch', managerSubject: 'Max Muster', serviceId: t.id, requestKey: 'grant-0002-abc' })).token).toBeNull();
    const call = (method: string, path: string, token: string | null, origin?: string) =>
      fetch(`${s.url}${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(origin ? { Origin: origin } : {}) } });
    const st = await call('GET', '/api/v1/platform/support/status', g.token);
    expect(st.status).toBe(200);
    expect(await st.json()).toMatchObject({ service: { name: 'Termix (Terminal)', state: 'not_configured' } });
    expect((await call('GET', '/api/v1/platform/support/status', 'f'.repeat(64))).status).toBe(401);
    expect((await call('GET', '/api/v1/platform/support/status', g.token, 'https://evil.example.ch')).status).toBe(401);
    // Server-zu-Server ohne Origin; Browseraufrufe fremder Herkunft weist die API für Änderungen ab
    expect((await call('POST', '/api/v1/platform/support/checks', g.token, 'https://support.example.ch')).status).toBe(403);
    const q = await call('POST', '/api/v1/platform/support/checks', g.token);
    expect(q.status).toBe(200);
    const job = (await q.json()) as { id: string };
    await drain(s);
    expect(await (await call('GET', `/api/v1/platform/support/checks/${job.id}`, g.token)).json()).toMatchObject({ state: 'succeeded', resultCode: 'ok' });
    // Admin sieht den Auftrag mit Herkunft
    expect((await api.platform.actions()).find((a) => a.id === job.id)?.origin).toBe('Supportzugang partner-1');
    // Gegenstelle kann nichts anderes: übrige API verlangt eine Sitzung
    expect((await call('GET', '/api/v1/platform', g.token)).status).toBe(401);
    await api.platform.revokeGrant(g.grant.id);
    expect((await call('GET', '/api/v1/platform/support/status', g.token)).status).toBe(401);
    // Ablauf
    const g2 = await api.platform.createGrant({ managerId: 'partner-2', managerOrigin: 'https://s2.example.ch', managerSubject: 'Eva', serviceId: t.id, requestKey: 'grant-0003-abc' });
    await s.db.query("UPDATE platform_support_grant SET expires_at = now() - interval '1 second' WHERE id = $1", [g2.grant.id]);
    expect((await call('GET', '/api/v1/platform/support/status', g2.token)).status).toBe(401);
    expect((await api.platform.grants()).map((x) => x.state).sort()).toEqual(['expired', 'revoked']);
    // nur Administration
    await c.login('member');
    await expect(c.api().platform.grants()).rejects.toMatchObject({ code: 'forbidden' });
    await expect(c.api().platform.sync()).rejects.toMatchObject({ code: 'forbidden' });
    await expect(c.api().platform.report()).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('Plattformnachweise und CSV (nur gespeicherte Aufträge der letzten 24 Stunden)', async () => {
    const { s, api } = await setup();
    const p = await api.platform.previewRun();
    await api.platform.startRun(p.previewHash, p.serviceIds, 'run-0004-abcdef');
    await drain(s);
    const rep = await api.platform.report();
    expect(rep.interpretation).toContain('nicht gemessen');
    expect(rep.items.find((i) => i.serviceName === 'CMX One')).toMatchObject({ actions: 1, succeeded: 1, failed: 0 });
    const csv = await api.platform.reportCsv();
    expect(csv.filename).toBe('cmx-plattformnachweise.csv');
    expect(csv.content).toContain('"CMX One";"Erreichbar";"1";"1"');
  });

  it('Leserolle sieht Dienste und darf lesend prüfen, aber nicht verwalten', async () => {
    const { c, api } = await setup();
    const id = byKey((await api.platform.overview()).services, 'cmx-one').id;
    await c.login('readonly');
    const ro = c.api();
    expect((await ro.platform.overview()).canManage).toBe(false);
    expect((await ro.platform.check(id, (await ro.platform.preview(id)).intentHash, 'req-ro-abcdefg')).state).toBe('queued');
  });
});
