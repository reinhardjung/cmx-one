import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { contactReportData, buildContactReportPdf } from '../../apps/server/src/reports/contact-report';
import { regionNumber, type ExternalServiceStatus } from '@cmx/contracts';
import { umamiTile } from '../../apps/server/src/monitoring/overview';
import { hostingHooks } from '../../apps/server/src/routes/hosting';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { hostingOps } from '../../apps/server/src/routes/hosting';
import { statsSpan, websiteStatsTick } from '../../apps/server/src/websites/stats';
import { umamiHooks } from '../../apps/server/src/websites/umami';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer } from './helpers';

/**
 * Besucher (Regel 153): CMX One zählt jede gehostete Website von selbst – in Umami anlegen, Zählskript auf dem
 * Hosting-Server hinterlegen. Zahlen je Zeitraum in der Kachel und im Kundenbericht, Link nach Umami.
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
  const st = { sites: new Set<string>(), calls: [] as string[], spans: [] as [number, number][], series: [] as string[], down: false, auth: '' };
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
    const m = /^\/api\/websites\/([^/]+)(?:\/(stats|metrics|pageviews|event-data\/values))?$/.exec(u.pathname);
    if (!m || !st.sites.has(m[1]!)) return json({ error: { message: 'Unauthorized' } }, 401);
    if (m[2] === 'stats') st.spans.push([Number(u.searchParams.get('startAt')), Number(u.searchParams.get('endAt'))]);
    if (m[2] === 'stats') return json({ pageviews: 3967, visitors: 1284, visits: 1500, bounces: 1, totaltime: 1, comparison: {} });
    const type = u.searchParams.get('type') ?? '';
    if (m[2] === 'metrics') return json({ path: [{ x: '/', y: 1012 }, { x: '/angebot', y: 431 }], domain: [{ x: 'google.com', y: 534 }, { x: '', y: 9 }, ...['a.ch', 'b.ch', 'c.ch', 'd.ch', 'e.ch'].map((x) => ({ x, y: 10 }))], event: [{ x: 'Link angeklickt', y: 12 }, { x: 'Formular abgeschickt', y: 3 }] }[type]);
    if (m[2] === 'event-data/values') return json(u.searchParams.get('propertyName') === 'link' ? [{ value: 'instagram.com/kunde', total: 9, grandTotal: 12 }, { value: '+41440000000', total: 3, grandTotal: 12 }] : []);
    if (m[2] === 'pageviews') {
      st.series.push(`${u.searchParams.get('unit')} ${u.searchParams.get('timezone')}`);
      // Umami lässt leere Tage weg und schreibt die Ortszeit mit „Z“
      const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich' }).format(new Date());
      return json({ pageviews: [{ x: `${day}T${u.searchParams.get('unit') === 'hour' ? '09' : '00'}:00:00Z`, y: 7 }], sessions: [{ x: `${day}T${u.searchParams.get('unit') === 'hour' ? '09' : '00'}:00:00Z`, y: 4 }] });
    }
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
  const tick = () => websiteStatsTick(s.db, s.config, hostingOps({ db: s.db, config: s.config }));
  const again = () => s.db.query("UPDATE website_stats SET checked_at = now() - interval '2 hours'");
  return { s, c, api, inst, contact, host, jobs, answer, tick, again };
}
const report = async (x: Awaited<ReturnType<typeof setup>>) => {
  const d = await contactReportData(x.s.db, x.s.config, x.contact, { start: '2026-11-25', end: '2026-12-25' }, ['websites']);
  return { d, pdf: buildContactReportPdf(d, new Date()) };
};

const creates = (u: ReturnType<typeof umami>) => u.calls.filter((e) => e === 'POST /api/websites').length;

describe('Besucher', () => {
  it('nur bei Websites auf einem Hosting-Server von CMX und nur mit eingerichtetem Umami', async () => {
    const x = await setup();
    umami();
    expect(await x.tick()).toBe(0);
    expect(await x.api.websites.stats(x.inst.id, '30d')).toEqual({ available: false, installed: false, live: true, numbers: null, error: null, url: null });
    await x.host();
    expect(await x.api.websites.stats(x.inst.id, '30d')).toMatchObject({ available: true, installed: false, url: null });
    x.s.config.umami = null;
    expect(await x.tick()).toBe(0);
    expect((await x.api.websites.stats(x.inst.id, '30d')).available).toBe(false);
    expect(x.jobs).toEqual([]);
  });

  it('zählt von selbst: in Umami anlegen, Skript hinterlegen, Zahlen zeigen; danach nur noch prüfen', async () => {
    const x = await setup();
    await x.host();
    const u = umami();
    expect(await x.tick()).toBe(1);
    expect(x.jobs).toHaveLength(1);
    expect(x.jobs[0]).toMatch(new RegExp(`^stats wordpress .*kunde\\.ch.* on .*https://stats\\.example\\.ch/script\\.js.* .*${SITE}`));
    expect(u.auth).toBe('Bearer umami_test');
    const st = await x.api.websites.stats(x.inst.id, '7d');
    expect(st).toMatchObject({ available: true, installed: true, live: true, error: null, numbers: { visitors: 1284, pageviews: 3967, pages: [{ name: '/', visitors: 1012 }, { name: '/angebot', visitors: 431 }], otherSources: 20, direct: 1284 - 584, links: [{ name: 'instagram.com/kunde', count: 9 }, { name: '+41440000000', count: 3 }], events: [{ name: 'Link angeklickt', count: 12 }, { name: 'Formular abgeschickt', count: 3 }] } });
    expect(st.numbers!.sources.map((e) => e.name)).toEqual(['google.com', 'a.ch', 'b.ch', 'c.ch']);
    // Verlauf ohne Lücken, auch für Tage und Stunden ohne Besucher
    expect(st.numbers!.series).toHaveLength(7);
    expect(st.numbers!.series.at(-1)).toMatchObject({ visitors: 4, pageviews: 7 });
    expect(st.numbers!.series[0]).toMatchObject({ visitors: 0, pageviews: 0 });
    // Umami öffnet genau denselben Zeitraum
    expect(u.series).toEqual(['day Europe/Zurich']);
    const [from, to] = u.spans.at(-1)!;
    expect(st.url).toBe(`https://stats.example.ch/websites/${SITE}?date=range:${from}:${to}`);
    // gleich nochmals: nichts fällig; eine Stunde später nur geprüft
    expect(await x.tick()).toBe(0);
    await x.again();
    expect(await x.tick()).toBe(1);
    expect(creates(u)).toBe(1);
    expect(x.jobs).toHaveLength(1);
    // Umami neu eingerichtet: Eintrag fehlt, neuer entsteht und das Skript wird erneuert
    u.sites.clear();
    expect(await x.api.websites.stats(x.inst.id, '30d')).toMatchObject({ installed: true, numbers: null, error: 'Umami lehnt den Zugang von CMX ab.' });
    await x.again();
    await x.tick();
    expect(creates(u)).toBe(2);
    expect(x.jobs).toHaveLength(2);
    const log = (await x.s.db.query("SELECT summary FROM audit_log WHERE entity_id = $1 AND summary LIKE 'Besucher%'", [x.inst.id])).rows.map((r) => r.summary);
    expect(log).toEqual(['Besucherstatistik eingebaut']);
  });

  it('Server und Kunde: alle gezählten Websites zusammen; ohne gezählte Website und ohne Recht nichts', async () => {
    const x = await setup();
    await x.host();
    const u = umami();
    const server = (await x.s.db.query('SELECT server_id FROM instance WHERE id = $1', [x.inst.id])).rows[0].server_id as string;
    expect(await x.api.websites.visitors({ serverId: server }, '30d')).toMatchObject({ available: false, sites: [] });
    await x.tick();
    // zweite Website desselben Servers, ohne Kunde
    const two = await x.api.instances.save({ data: { name: 'Zweite', status: 'unknown', serverId: server, domain: 'zwei.ch', application: 'WordPress', appVersion: '', contactId: null, notes: [], responsibleUserId: null, installPath: '' } });
    await x.s.db.query('INSERT INTO website_stats (instance_id, umami_website_id, installed) VALUES ($1, $2, true)', [two.id, SITE]);
    const all = await x.api.websites.visitors({ serverId: server }, 'today');
    expect(all).toMatchObject({ available: true, visitors: 2568, pageviews: 7934, error: null });
    expect(all.sites.map((e) => e.name).sort()).toEqual(['Website Kunde', 'Zweite']);
    expect(all.series).toHaveLength(24);
    expect(all.series[9]).toEqual({ at: '9', visitors: 8, pageviews: 14 });
    expect(u.series.at(-1)).toBe('hour Europe/Zurich');
    // Monitor → Umami: alle zusammen, je Website mit Link nach Umami
    const total = await x.api.websites.visitors({ all: true }, '7d');
    expect(total).toMatchObject({ visitors: 2568, pageviews: 7934 });
    const [from, to] = u.spans.at(-1)!;
    for (const e of total.sites) expect(e.url).toBe(`https://stats.example.ch/websites/${SITE}?date=range:${from}:${to}`);
    expect(total.sites.map((e) => e.domain).sort()).toEqual(['kunde.ch', 'zwei.ch']);
    const m = new Client(x.s.url);
    await m.login('member');
    expect((await m.api().websites.visitors({ all: true }, '7d')).sites.every((e) => e.url === null)).toBe(true);
    expect(await x.api.websites.visitors({ contactId: x.contact }, '30d')).toMatchObject({ visitors: 1284, sites: [{ instanceId: x.inst.id }] });
    u.down = true;
    expect(await x.api.websites.visitors({ serverId: server }, '30d')).toMatchObject({ available: true, visitors: 0, sites: [], error: 'Umami ist nicht erreichbar.' });
    expect((await x.c.req('GET', '/api/v1/website-visitors?server=x')).status).toBe(404);
    expect((await new Client(x.s.url).req('GET', `/api/v1/website-visitors?server=${server}`)).status).toBe(401);
  });

  it('Monitor: Kachel „Umami“ mit den Besuchern von heute; nicht eingerichtet und nicht erreichbar sind klar benannt', async () => {
    const x = await setup();
    await x.host();
    const u = umami();
    const status = [{ key: 'visitors', state: 'connected', url: 'https://stats.example.ch' }] as unknown as ExternalServiceStatus[];
    const tile = () => umamiTile(x.s.db, x.s.config, status).then((b) => b.tile);
    expect(await tile()).toMatchObject({ health: 'ok', figure: '0', caption: 'Noch keine Website', detail: true });
    await x.tick();
    expect(await tile()).toMatchObject({ key: 'umami', health: 'ok', figure: regionNumber(1284), caption: 'heute · 1 Website' });
    u.down = true;
    expect(await tile()).toMatchObject({ health: 'critical', note: 'Umami ist nicht erreichbar.' });
    x.s.config.umami = null;
    expect(await tile()).toMatchObject({ health: 'off' });
    expect((await x.api.monitor.overview()).tiles.find((t) => t.key === 'umami')).toMatchObject({ health: 'off' });
  });

  it('Zeiträume immer inklusive heute, in der Zeitzone der Installation, auch über die Zeitumstellung', async () => {
    const x = await setup();
    const now = new Date('2026-04-02T22:30:00Z'); // 3. April, 00:30 in Zürich
    const span = async (p: Parameters<typeof statsSpan>[1]) => {
      const r = await statsSpan(x.s.db, p, now);
      expect(r.to.toISOString()).toBe('2026-04-03T22:00:00.000Z');
      return r.from.toISOString();
    };
    expect(await span('today')).toBe('2026-04-02T22:00:00.000Z');
    expect(await span('7d')).toBe('2026-03-27T23:00:00.000Z');
    expect(await span('14d')).toBe('2026-03-20T23:00:00.000Z');
    expect(await span('30d')).toBe('2026-03-04T23:00:00.000Z');
    expect(await span('3m')).toBe('2026-01-02T23:00:00.000Z');
    expect((await x.c.req('GET', `/api/v1/websites/${x.inst.id}/stats?period=alles`)).status).toBe(422);
  });

  it('klappt der Einbau nicht oder antwortet Umami nicht: Grund in der Kachel, später nächster Versuch; nie neben einem laufenden Auftrag', async () => {
    const x = await setup();
    await x.host();
    const u = umami();
    u.down = true;
    await x.tick();
    expect(await x.api.websites.stats(x.inst.id, '30d')).toMatchObject({ installed: false, error: 'Umami ist nicht erreichbar.' });
    u.down = false;
    x.answer.ok = false;
    await x.again();
    await x.tick();
    expect(await x.api.websites.stats(x.inst.id, '30d')).toMatchObject({ installed: false, error: 'Instanz fehlt (zuerst create).' });
    x.answer.ok = true;
    await x.again();
    await x.s.db.query("UPDATE hosting_run SET state = 'ok'");
    const srv = (await x.s.db.query('SELECT server_id FROM hosting_run LIMIT 1')).rows[0].server_id;
    await x.s.db.query("INSERT INTO hosting_run (id, server_id, instance_id, kind, target, state) VALUES (gen_random_uuid(), $1, $2, 'deploy', 'kunde.ch', 'running')", [srv, x.inst.id]);
    expect(await x.tick()).toBe(0);
    await x.s.db.query("UPDATE hosting_run SET state = 'ok', finished_at = now() WHERE state = 'running'");
    await x.tick();
    expect(await x.api.websites.stats(x.inst.id, '30d')).toMatchObject({ installed: true, error: null });
    expect(creates(u)).toBe(1);
  });

  it('auf der Temp-Domain wird noch nicht gezählt; Link nach Umami nur mit Zugang zum Tool', async () => {
    const x = await setup();
    await x.host();
    umami();
    await x.s.db.query("INSERT INTO instance_stage (instance_id, stage_domain) VALUES ($1, 'kunde-ch.example.ch')", [x.inst.id]);
    await x.tick();
    expect((await x.api.websites.stats(x.inst.id, '30d')).live).toBe(false);
    await x.s.db.query('UPDATE instance_stage SET live_at = now()');
    expect((await x.api.websites.stats(x.inst.id, '30d')).live).toBe(true);
    const m = new Client(x.s.url);
    await m.login('member');
    const mine = async () => (await m.api().websites.stats(x.inst.id, '30d')).url;
    expect(await mine()).toBeNull();
    await x.s.db.query("UPDATE app_user SET oidc_groups = '{cmx_tool_visitors}' WHERE role = 'member'");
    expect(await mine()).toContain(SITE);
  });

  it('Kundenbericht: Zahlen des Zeitraums unter „Websites und Anwendungen“, nur wenn gezählt wird', async () => {
    const x = await setup();
    await x.host();
    const u = umami();
    expect((await report(x)).d.instances[0]!.visitors).toBeNull();
    await x.tick();
    const { d, pdf } = await report(x);
    expect(d.instances[0]!.visitors).toMatchObject({ visitors: 1284, pageviews: 3967 });
    const text = pdf.toString('latin1');
    for (const t of ['Seitenaufrufe', 'Beliebteste Seiten', '/angebot', 'google.com']) expect(text, t).toContain(t);
    u.down = true;
    expect((await report(x)).d.instances[0]!.visitors).toBe('error');
  });
});
