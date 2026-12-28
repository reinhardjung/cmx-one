import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { contactReportData, buildContactReportPdf } from '../../apps/server/src/reports/contact-report';
import { hostingHooks } from '../../apps/server/src/routes/hosting';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { umamiHooks } from '../../apps/server/src/websites/umami';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer } from './helpers';

/**
 * Besucher zählen (Regel 153): Schalter je Website, am Anfang aus. Einschalten legt die Website in Umami an und baut das
 * Zählskript auf dem Hosting-Server ein; Zahlen in der Kachel und im Kundenbericht. Nur für Websites, die CMX One hostet.
 */
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const SITE = '11111111-2222-4333-8444-555555555555';
hostingHooks.pollMs = 5;
hostingHooks.dir = resolve(__dirname, '../../deploy/hosting');

let fake: FakeTermix | null = null;
afterEach(async () => {
  umamiHooks.fetch = undefined;
  await fake?.close();
  fake = null;
});

/** nachgestelltes Umami: Antworten wie Version 3.5.1 (unbekannte Website = 401) */
function umami() {
  const st = { sites: new Set<string>(), calls: [] as string[], down: false, auth: '' };
  umamiHooks.fetch = async (url, init) => {
    if (st.down) throw new Error('ECONNREFUSED');
    const u = new URL(String(url));
    st.calls.push(`${init?.method} ${u.pathname}`);
    st.auth = (init?.headers as Record<string, string>).Authorization!;
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (init?.method === 'POST' && u.pathname === '/api/websites') {
      st.sites.add(SITE);
      return json({ id: SITE, ...(JSON.parse(String(init.body)) as object) });
    }
    const m = /^\/api\/websites\/([^/]+)(?:\/(stats|metrics))?$/.exec(u.pathname);
    if (!m || !st.sites.has(m[1]!)) return json({ error: { message: 'Unauthorized' } }, 401);
    if (m[2] === 'stats') return json({ pageviews: 3967, visitors: 1284, visits: 1500, bounces: 1, totaltime: 1, comparison: {} });
    if (m[2] === 'metrics') return json(u.searchParams.get('type') === 'path' ? [{ x: '/', y: 1012 }, { x: '/angebot', y: 431 }] : [{ x: 'google.com', y: 534 }, { x: '', y: 9 }]);
    return json({ id: m[1] });
  };
  return st;
}

async function setup(connected = true) {
  fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
  const f = fake;
  const termix: TermixConfig = { url: f.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test' };
  const s = await startServer({ termix, umami: connected ? { url: 'http://umami:3000', apiKey: 'umami_test', publicOrigin: 'https://stats.example.ch' } : null });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const jobs: string[] = [];
  const answer = { ok: true };
  f.execHandler.fn = (cmd) => {
    const up = /printf %s '([A-Za-z0-9+/=]+)' \| base64 -d \| gzip -dc/.exec(cmd);
    if (up) return { stdout: createHash('sha256').update(gunzipSync(Buffer.from(up[1]!, 'base64'))).digest('hex') + '\n', code: 0 };
    if (cmd.includes('CMX_HELPERS_OK')) return { stdout: 'CMX_HELPERS_OK 0\n', code: 0 };
    if (cmd.includes('cmx-instance stats')) {
      jobs.push(/cmx-instance (stats .*?)(?:'\s*)?$/.exec(cmd)![1]!.replaceAll("'\\''", ''));
      return answer.ok ? { stdout: '{"ok":true,"live":true}\n', code: 0 } : { stdout: '{"ok":false,"error":"Instanz fehlt (zuerst create)."}\n', code: 1 };
    }
    return { stdout: '', stderr: 'unerwartet', code: 99 };
  };
  const contact = (await s.db.query("INSERT INTO contact (id, kind, display_name) VALUES (gen_random_uuid(), 'organization', 'Kunde AG') RETURNING id")).rows[0].id as string;
  const server = await api.servers.save({ data: { name: 'example.ch · Hosting', status: 'unknown', hostname: '', ipAddress: '203.0.113.10', os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: 'cloudmeister' } });
  const inst = await api.instances.save({ data: { name: 'Website Kunde', status: 'unknown', serverId: server.id, domain: 'kunde.ch', application: 'WordPress', appVersion: '', contactId: contact, notes: [], responsibleUserId: null, installPath: '' } });
  const host = async () => {
    const fp = 'SHA256:' + createHash('sha256').update(Buffer.from(f.serverKey.hex, 'hex')).digest('base64').replace(/=+$/, '');
    await s.db.query('UPDATE server SET access_fingerprint = $2, access_verified_at = now() WHERE id = $1', [server.id, fp]);
    await s.db.query("INSERT INTO server_hosting (server_id, state) VALUES ($1, 'ready')", [server.id]);
    await s.db.query("INSERT INTO server_capability (server_id, capability) VALUES ($1, 'wordpress')", [server.id]);
    await s.db.query("INSERT INTO hosting_run (id, server_id, instance_id, kind, target, state, finished_at) VALUES (gen_random_uuid(), $1, $2, 'create', 'kunde.ch', 'ok', now())", [server.id, inst.id]);
  };
  return { s, c, api, inst, contact, host, jobs, answer };
}
const report = async (x: Awaited<ReturnType<typeof setup>>) => {
  const d = await contactReportData(x.s.db, x.s.config, x.contact, { start: '2026-11-25', end: '2026-12-25' }, ['websites']);
  return { d, pdf: buildContactReportPdf(d, new Date()) };
};

describe('Besucher zählen', () => {
  it('nur bei Websites auf einem Hosting-Server von CMX und nur mit eingerichtetem Umami', async () => {
    const x = await setup();
    umami();
    expect(await x.api.websites.stats(x.inst.id)).toEqual({ available: false, enabled: false, live: true, numbers: null, error: null });
    await expect(x.api.websites.saveStats(x.inst.id, true)).rejects.toMatchObject({ code: 'validation' });
    await x.host();
    expect((await x.api.websites.stats(x.inst.id)).available).toBe(true);
    x.s.config.umami = null;
    expect((await x.api.websites.stats(x.inst.id)).available).toBe(false);
    await expect(x.api.websites.saveStats(x.inst.id, true)).rejects.toMatchObject({ code: 'unavailable' });
    expect(x.jobs).toEqual([]);
  });

  it('einschalten: in Umami anlegen, Skript einbauen, Zahlen zeigen; ausschalten behält den Eintrag', async () => {
    const x = await setup();
    await x.host();
    const u = umami();
    const on = await x.api.websites.saveStats(x.inst.id, true);
    expect(on).toEqual({ available: true, enabled: true, live: true, error: null, numbers: { visitors: 1284, pageviews: 3967, pages: [{ name: '/', visitors: 1012 }, { name: '/angebot', visitors: 431 }], sources: [{ name: 'google.com', visitors: 534 }] } });
    expect(x.jobs).toHaveLength(1);
    expect(x.jobs[0]).toMatch(new RegExp(`^stats wordpress .*kunde\\.ch.* on .*https://stats\\.example\\.ch/script\\.js.* .*${SITE}`));
    expect(u.auth).toBe('Bearer umami_test');
    expect((await x.api.websites.saveStats(x.inst.id, false))).toMatchObject({ enabled: false, numbers: null });
    expect(x.jobs[1]).toMatch(/ off/);
    // wieder ein: gleicher Eintrag
    await x.api.websites.saveStats(x.inst.id, true);
    expect(u.calls.filter((e) => e === 'POST /api/websites')).toHaveLength(1);
    // Umami neu eingerichtet: Eintrag fehlt, neuer entsteht
    u.sites.clear();
    expect(await x.api.websites.stats(x.inst.id)).toMatchObject({ enabled: true, numbers: null, error: 'Umami lehnt den Zugang von CMX ab.' });
    await x.api.websites.saveStats(x.inst.id, true);
    expect(u.calls.filter((e) => e === 'POST /api/websites')).toHaveLength(2);
    const log = (await x.s.db.query("SELECT summary FROM audit_log WHERE entity_id = $1 AND summary LIKE 'Besucher%' ORDER BY id", [x.inst.id])).rows.map((r) => r.summary);
    expect(log).toEqual(['Besucher zählen eingeschaltet', 'Besucher zählen ausgeschaltet', 'Besucher zählen eingeschaltet']);
  });

  it('klappt der Einbau nicht oder antwortet Umami nicht, bleibt der Schalter, wie er war', async () => {
    const x = await setup();
    await x.host();
    const u = umami();
    u.down = true;
    await expect(x.api.websites.saveStats(x.inst.id, true)).rejects.toMatchObject({ message: 'Umami ist nicht erreichbar.' });
    u.down = false;
    x.answer.ok = false;
    await expect(x.api.websites.saveStats(x.inst.id, true)).rejects.toMatchObject({ message: 'Instanz fehlt (zuerst create).' });
    expect((await x.api.websites.stats(x.inst.id)).enabled).toBe(false);
    x.answer.ok = true;
    await x.api.websites.saveStats(x.inst.id, true);
    expect(u.calls.filter((e) => e === 'POST /api/websites')).toHaveLength(1);
  });

  it('auf der Temp-Domain wird noch nicht gezählt', async () => {
    const x = await setup();
    await x.host();
    umami();
    await x.s.db.query("INSERT INTO instance_stage (instance_id, stage_domain) VALUES ($1, 'kunde-ch.example.ch')", [x.inst.id]);
    expect((await x.api.websites.stats(x.inst.id)).live).toBe(false);
    await x.s.db.query('UPDATE instance_stage SET live_at = now()');
    expect((await x.api.websites.stats(x.inst.id)).live).toBe(true);
  });

  it('Rechte: ohne Administration nur lesen', async () => {
    const x = await setup();
    await x.host();
    umami();
    const m = new Client(x.s.url);
    await m.login('member');
    const r = await m.req('PUT', `/api/v1/websites/${x.inst.id}/stats`, { enabled: true });
    expect(r.status).toBe(403);
    expect(x.jobs).toEqual([]);
  });

  it('Kundenbericht: Zahlen des Zeitraums unter „Websites und Anwendungen“, nur wenn gezählt wird', async () => {
    const x = await setup();
    await x.host();
    const u = umami();
    expect((await report(x)).d.instances[0]!.visitors).toBeNull();
    await x.api.websites.saveStats(x.inst.id, true);
    const { d, pdf } = await report(x);
    expect(d.instances[0]!.visitors).toMatchObject({ visitors: 1284, pageviews: 3967 });
    const text = pdf.toString('latin1');
    for (const t of ['Seitenaufrufe', 'Beliebteste Seiten', '/angebot', 'google.com']) expect(text, t).toContain(t);
    u.down = true;
    expect((await report(x)).d.instances[0]!.visitors).toBe('error');
  });
});
