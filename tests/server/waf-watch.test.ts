import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { withTx } from '../../apps/server/src/db/pool';
import type { WafHit, WafRead } from '../../apps/server/src/hostsec/parse';
import { selfCheckTick } from '../../apps/server/src/hostsec/self-check';
import { evaluateWaf, storeWaf, wafSince } from '../../apps/server/src/hostsec/waf-watch';
import { Client, startServer, type TestServer } from './helpers';

/** Web-Firewall auswerten, Sicherung und Instanzschlüssel als System-Ticket (Regel 179, Alarmregeln S5–S8) */
async function setup() {
  const s = await startServer({ hostsecDir: await mkdtemp(join(tmpdir(), 'cmx-waf-')) });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const server = await api.servers.save({ data: { name: 'Web 1', status: 'active', hostname: 'web1.example.ch', ipAddress: '', os: 'Debian', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: 'deploy' } });
  const site = (domain: string) => api.instances.save({ data: { name: domain, status: 'active', serverId: server.id, domain, application: 'Astro', appVersion: '', contactId: null, notes: [], responsibleUserId: null, installPath: '' } });
  await s.db.query('INSERT INTO host_security (server_id, checked_at) VALUES ($1, now())', [server.id]);
  return { s, api, server, a: await site('a.example.ch'), b: await site('b.example.ch') };
}
const hit = (tx: string, x: Partial<WafHit> = {}): WafHit => ({ tx, at: new Date(Date.now() - 60_000), client: '198.51.100.7', path: '/kontakt', rules: [942100], loggedIn: true, sameSite: true, blocked: false, paths: 1, ...x });
const read = (sites: Record<string, WafHit[] | null>, now = new Date()): WafRead => ({ now, sites: new Map(Object.entries(sites).map(([d, h]) => [d, { count: h?.length ?? null, hits: h ?? [] }])) });
const dom = (domain: string, wafMode = 'detection', imported = true) => ({ domain, wafMode, imported });
const tickets = async (s: TestServer) => (await s.db.query("SELECT id, subject, status, priority, description, (SELECT v.label FROM lookup_value v WHERE v.id = group_id) AS grp FROM ticket WHERE subject LIKE '[System]%' ORDER BY created_at, number")).rows;
const observed = (s: TestServer, days: number) => s.db.query('UPDATE waf_site SET since = now() - make_interval(days => $1)', [days]);

describe('Web-Firewall auswerten', () => {
  it('nach 14 ruhigen Tagen ein Ticket je Server in der Gruppe System; nach dem Umstellen schliesst es sich', async () => {
    const { s, server, a } = await setup();
    const store = (d: ReturnType<typeof dom>[], r: WafRead) => withTx(s.db, (tx) => storeWaf(tx, s.config, server.id, d, r));
    const both = [dom('a.example.ch'), dom('b.example.ch'), dom('ohne-instanz.example.ch'), dom('stage.example.ch', 'detection', false)];
    const attack = hit('t1', { sameSite: false, loggedIn: false, client: '203.0.113.9' });
    await store(both, read({ 'a.example.ch': [attack], 'b.example.ch': [], 'ohne-instanz.example.ch': [], 'stage.example.ch': [] }));
    await evaluateWaf(s.db, s.config, server.id);
    expect(await tickets(s)).toEqual([]);
    // Besucher nie im Klartext gespeichert
    const row = (await s.db.query("SELECT encode(client, 'escape') AS c, w.* FROM waf_hit w")).rows;
    expect(row).toHaveLength(1);
    expect(JSON.stringify(row)).not.toContain('203.0.113.9');
    await observed(s, 15);
    await evaluateWaf(s.db, s.config, server.id);
    await evaluateWaf(s.db, s.config, server.id);
    const t = await tickets(s);
    expect(t.map((x) => [x.subject, x.status, x.priority, x.grp])).toEqual([['[System] Web-Firewall kann jetzt blockieren (Web 1)', 'open', 'normal', 'System']]);
    expect(t[0].description).toContain('auf a.example.ch und b.example.ch 14 Tage lang nur beobachtet');
    expect(t[0].description).toContain(`#/instances/${a.id}?module=server`);
    expect(t[0].description).not.toMatch(/ohne-instanz|stage\.|203\.0\.113/);
    // umgestellt: Beobachtung beginnt neu, Ticket zu
    await store([dom('a.example.ch', 'blocking'), dom('b.example.ch', 'blocking')], read({ 'a.example.ch': [], 'b.example.ch': [] }));
    await evaluateWaf(s.db, s.config, server.id);
    expect((await tickets(s)).map((x) => x.status)).toEqual(['closed']);
    expect((await s.db.query("SELECT count(*)::int AS n FROM waf_site WHERE since > now() - interval '1 minute'")).rows[0].n).toBe(2);
    // blockiert danach einen Angemeldeten: dringenderes Ticket mit Weg zurück; zurückgestellt schliesst es sich
    await store([dom('a.example.ch', 'blocking')], read({ 'a.example.ch': [hit('t2', { blocked: true, at: new Date(Date.now() + 1000) })] }));
    await evaluateWaf(s.db, s.config, server.id);
    const b = (await tickets(s))[1];
    expect([b.subject, b.priority]).toEqual(['[System] Web-Firewall weist wahrscheinlich echte Besucher ab (Web 1)', 'high']);
    expect(b.description).toContain('Erkennungsmodus (nur protokollieren)');
    expect(b.description).toContain('Genauer Pfad /kontakt, CRS-Regel 942100');
    await store([dom('a.example.ch')], read({ 'a.example.ch': [] }));
    await evaluateWaf(s.db, s.config, server.id);
    const after = await tickets(s);
    expect(after.map((x) => [x.subject, x.status])).toEqual([
      ['[System] Web-Firewall kann jetzt blockieren (Web 1)', 'closed'],
      ['[System] Web-Firewall weist wahrscheinlich echte Besucher ab (Web 1)', 'closed'],
      ['[System] Web-Firewall: Fehlalarm prüfen (Web 1)', 'open'],
    ]);
  });

  it('Fehlalarm: geschlossenes Ticket kommt nur bei einem neuen Fall wieder; offenes wird ergänzt', async () => {
    const { s, server } = await setup();
    const go = async (hits: WafHit[]) => {
      await withTx(s.db, (tx) => storeWaf(tx, s.config, server.id, [dom('a.example.ch')], read({ 'a.example.ch': hits })));
      await evaluateWaf(s.db, s.config, server.id);
    };
    await go([hit('t1')]);
    await go([hit('t1')]);
    await go([hit('t2', { path: '/shop' })]);
    let t = await tickets(s);
    expect(t.map((x) => x.subject)).toEqual(['[System] Web-Firewall: Fehlalarm prüfen (Web 1)']);
    expect(t[0].description).toContain('a.example.ch/shop');
    const notes = async () => (await s.db.query("SELECT text FROM record_comment WHERE entity = 'ticket' ORDER BY created_at")).rows.map((r) => r.text);
    expect(await notes()).toEqual([expect.stringContaining('Neu: Wahrscheinlich ein Fehlalarm auf a.example.ch/shop.')]);
    await s.db.query("UPDATE ticket SET status = 'closed'");
    await go([hit('t3', { client: '192.0.2.1' })]);
    expect(await tickets(s)).toHaveLength(1);
    await go([hit('t4', { path: '/neu' })]);
    t = await tickets(s);
    expect(t.map((x) => x.status)).toEqual(['closed', 'open']);
  });

  it('gespeicherte, nicht angewendete Richtlinie und unlesbares Protokoll', async () => {
    const { s, server, a } = await setup();
    await withTx(s.db, (tx) => storeWaf(tx, s.config, server.id, [dom('a.example.ch'), dom('b.example.ch')], read({ 'a.example.ch': [], 'b.example.ch': null })));
    await observed(s, 20);
    await s.db.query("INSERT INTO instance_security_policy (instance_id, waf_mode, version, updated_at) VALUES ($1, 'blocking', 1, now())", [a.id]);
    await evaluateWaf(s.db, s.config, server.id);
    expect(await tickets(s)).toEqual([]);
    await s.db.query("UPDATE instance_security_policy SET updated_at = now() - interval '2 days'");
    await s.db.query("UPDATE waf_site SET unread_since = now() - interval '4 days' WHERE domain = 'b.example.ch'");
    await evaluateWaf(s.db, s.config, server.id);
    const t = await tickets(s);
    expect(t).toHaveLength(1);
    expect(t[0].description).toMatch(/Noch nicht aktiv: Für a\.example\.ch/);
    expect(t[0].description).toMatch(/Nicht lesbar: .*b\.example\.ch/);
  });

  it('liest ab dem letzten Stand, höchstens 7 Tage zurück; nach einer Lücke beginnt die Beobachtung neu', async () => {
    const { s, server } = await setup();
    const now = Math.floor(Date.now() / 1000);
    expect(Math.abs((await wafSince(s.db, server.id)) - (now - 7 * 86_400))).toBeLessThan(10);
    const store = () => withTx(s.db, (tx) => storeWaf(tx, s.config, server.id, [dom('a.example.ch')], read({ 'a.example.ch': [] })));
    await store();
    expect(Math.abs((await wafSince(s.db, server.id)) - now)).toBeLessThan(10);
    const fresh = async () => (await s.db.query("SELECT since > now() - interval '1 hour' AS f FROM waf_site")).rows[0].f;
    await observed(s, 10);
    await store();
    expect(await fresh()).toBe(false);
    await s.db.query("UPDATE host_security SET waf_read_at = now() - interval '8 days'");
    await store();
    expect(await fresh()).toBe(true);
  });
});

describe('Eigene Aufgaben der Installation', () => {
  it('Instanzschlüssel: genau ein Ticket, auch nach dem Schliessen und Löschen', async () => {
    const { s } = await setup();
    await selfCheckTick(s.db, s.config);
    const key = async () => (await tickets(s)).filter((t) => t.subject.includes('Instanzschlüssel'));
    expect((await key())[0]).toMatchObject({ status: 'open', priority: 'high', grp: 'System' });
    await s.db.query("UPDATE ticket SET status = 'closed'");
    await selfCheckTick(s.db, s.config);
    expect(await key()).toHaveLength(1);
    await s.db.query("DELETE FROM ticket WHERE subject LIKE '[System]%'");
    await selfCheckTick(s.db, s.config);
    expect(await key()).toHaveLength(0);
  });

  it('Sicherung: keine, gescheitert, zu alt, wieder in Ordnung – ein Ticket', async () => {
    const { s } = await setup();
    const now = async () => {
      await selfCheckTick(s.db, s.config);
      return (await tickets(s)).filter((t) => /Sicherung/.test(t.subject)).map((t) => [t.subject, t.status]);
    };
    const job = (state: string, hours: number) => s.db.query("INSERT INTO backup_job (id, kind, state, finished_at, error) VALUES (gen_random_uuid(), 'backup', $1, now() - make_interval(hours => $2), 'S3 lehnt ab')", [state, hours]);
    expect(await now()).toEqual([['[System] Es gibt keine Sicherung ausserhalb des Servers', 'open']]);
    expect((await tickets(s))[0].description).toContain('ZIP herunterladen');
    // eben eingerichtet, erste Sicherung steht noch aus
    await s.db.query('UPDATE backup_settings SET connected = true, updated_at = now()');
    expect(await now()).toEqual([['[System] Es gibt keine Sicherung ausserhalb des Servers', 'closed']]);
    await job('succeeded', 40);
    expect((await now()).at(-1)).toEqual(['[System] Die letzte Sicherung ist zu alt', 'open']);
    await job('failed', 3);
    expect((await now()).at(-1)).toEqual(['[System] Die letzte Sicherung ist fehlgeschlagen', 'open']);
    await job('succeeded', 1);
    expect((await now()).at(-1)![1]).toBe('closed');
    expect(await now()).toHaveLength(2);
    // Regel 183: Probe des Zurückspielens gescheitert, danach bestanden, danach zu lange her
    const verify = (state: string, hours: number) => s.db.query("INSERT INTO backup_job (id, kind, state, finished_at, error) VALUES (gen_random_uuid(), 'verify', $1, now() - make_interval(hours => $2), 'Datei beschädigt')", [state, hours]);
    await verify('failed', 2);
    expect((await now()).at(-1)).toEqual(['[System] Die Sicherung lässt sich nicht zurückspielen', 'open']);
    await verify('succeeded', 1);
    expect((await now()).at(-1)![1]).toBe('closed');
    await s.db.query("UPDATE backup_job SET finished_at = now() - interval '11 days' WHERE kind = 'verify'");
    expect((await now()).at(-1)).toEqual(['[System] Das Zurückspielen der Sicherung wurde lange nicht geprobt', 'open']);
  });
});
