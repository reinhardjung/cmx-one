import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { selfCheckTick } from '../../apps/server/src/hostsec/self-check';
import { vpnIpOf } from '../../apps/server/src/routes/terminal';
import { Client, startServer } from './helpers';

/** System → VPN (Regel 181, 31.12.2026): Der Notzugang muss gerade dann gehen, wenn NetBird ausgefallen ist */
const env = { ...process.env };
const dirs: string[] = [];
afterEach(async () => {
  process.env = { ...env };
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});
const CODE = `CMXVPN1.${'Ab3-_'.repeat(30)}`;
const sec = () => Math.floor(Date.now() / 1000);

async function setup(state: Record<string, unknown> | null = {}, from = '198.51.100.7') {
  const dir = await mkdtemp(join(tmpdir(), 'cmx-vpn-'));
  dirs.push(dir);
  await mkdir(join(dir, 'inbox'));
  await writeFile(join(dir, 'host-ready'), 'x\n');
  const put = (x: Record<string, unknown>) =>
    writeFile(join(dir, 'vpn.json'), JSON.stringify({ at: sec(), mode: 'auto', locked: true, reason: '', ip: '100.92.1.1', connected: true, devices: 1, downSince: null, emergency: null, shared: false, confirmed: false, url: 'https://vpn.example.ch', publicIp: '203.0.113.5', ...x }));
  if (state) await put(state);
  process.env.CMX_REGISTRY = 'ghcr.io/reinhardjung/cmx-one/';
  process.env.CMX_VERSION = '1.0.83';
  const s = await startServer({ updateDir: dir, trustProxy: true });
  const c = new Client(s.url);
  const plain = c.fetch;
  c.fetch = (input, init = {}) => plain(input, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), 'X-Forwarded-For': from } });
  await c.login('admin');
  const request = () => readFile(join(dir, 'inbox', 'request'), 'utf8').catch(() => null);
  const site = async (name: string, version: string, vpnIp: string | null, net: string | null = null) => {
    const id = (await s.db.query("INSERT INTO server (id, name, status) VALUES (gen_random_uuid(), $1, 'active') RETURNING id", [name])).rows[0].id as string;
    await s.db.query("INSERT INTO server_hosting (server_id, state, bootstrap_version, vpn_ip, vpn_net) VALUES ($1, 'ready', $2, $3, $4)", [id, version, vpnIp, net]);
    return id;
  };
  return { dir, s, c, api: c.api(), put, request, site };
}

describe('Notzugang', () => {
  it('NetBird ist ausgefallen: Seite und Knopf gehen trotzdem, nur für die eigene Internet-Adresse', async () => {
    const { api, request, s } = await setup({ connected: false, ip: null, downSince: sec() - 1200 });
    const o = await api.systemVpn.overview();
    expect(o).toMatchObject({ installed: true, available: true, connected: false, locked: true, myIp: '198.51.100.7', emergency: null });
    const after = await api.systemVpn.emergency(true);
    expect(await request()).toBe('vpn notzugang 198.51.100.7\n');
    expect(after.run).toMatchObject({ state: 'requested', target: 'vpn', targetLabel: 'VPN' });
    // zweiter Auftrag erst, wenn der erste erledigt ist
    await expect(api.systemVpn.emergency(false)).rejects.toMatchObject({ code: 'conflict' });
    expect(JSON.stringify((await s.db.query('SELECT * FROM audit_log')).rows)).toContain('Notzugang für 30 Minuten geöffnet, Adresse 198.51.100.7');
  });
  it('offener Notzugang mit Ende, abgelaufener zählt nicht; Schliessen geht jederzeit', async () => {
    const { api, put, request } = await setup({ emergency: { ip: '198.51.100.7', until: sec() + 600 } });
    expect((await api.systemVpn.overview()).emergency?.ip).toBe('198.51.100.7');
    await put({ emergency: { ip: '198.51.100.7', until: sec() - 5 } });
    expect((await api.systemVpn.overview()).emergency).toBeNull();
    await api.systemVpn.emergency(false);
    expect(await request()).toBe('vpn notzugang zu\n');
  });
  it('ohne Sperre, ohne erkennbare Adresse, ohne VPN oder ohne Administration geht nichts', async () => {
    const a = await setup({ locked: false });
    await expect(a.api.systemVpn.emergency(true)).rejects.toMatchObject({ code: 'conflict' });
    const b = await setup({}, '100.92.3.4');
    expect((await b.api.systemVpn.overview()).myIp).toBeNull();
    await expect(b.api.systemVpn.emergency(true)).rejects.toMatchObject({ code: 'conflict' });
    const c = await setup(null);
    expect((await c.api.systemVpn.overview()).installed).toBe(false);
    await expect(c.api.systemVpn.emergency(true)).rejects.toMatchObject({ code: 'conflict' });
    const m = new Client(c.s.url);
    await m.login('member');
    await expect(m.api().systemVpn.overview()).rejects.toMatchObject({ code: 'forbidden' });
    for (const p of ['notzugang', 'beitreten', 'zurueck', 'website-server']) expect((await m.req('POST', `/api/v1/system/vpn/${p}`, { open: true, code: CODE })).status, p).toBe(403);
    expect([await a.request(), await b.request(), await c.request()]).toEqual([null, null, null]);
  });
});

describe('Gemeinsames VPN', () => {
  it('Beitrittscode nur als geschützte Datei, nie im Auftrag oder Protokoll', async () => {
    const { api, dir, request, s } = await setup();
    await expect(api.systemVpn.join('CMXVPN1.kurz')).rejects.toMatchObject({ code: 'validation' });
    await expect(api.systemVpn.leave()).rejects.toMatchObject({ code: 'conflict' });
    await api.systemVpn.join(`${CODE.slice(0, 60)}\n  ${CODE.slice(60)}\n`);
    expect(await request()).toBe('vpn beitreten\n');
    expect(await readFile(join(dir, 'inbox', 'vpn-code'), 'utf8')).toBe(`${CODE}\n`);
    expect((await stat(join(dir, 'inbox', 'vpn-code'))).mode & 0o777).toBe(0o600);
    expect((await readdir(join(dir, 'inbox'))).sort()).toEqual(['request', 'vpn-code']);
    expect(JSON.stringify(await api.systemVpn.overview())).not.toContain(CODE);
    expect(JSON.stringify((await s.db.query('SELECT * FROM audit_log')).rows)).not.toContain(CODE);
  });
  it('erst beitreten, wenn CMX One jeden Website-Server auch ohne altes VPN erreicht', async () => {
    const { api, site, s, request } = await setup();
    const alt = await site('alt.example.ch · Hosting', '1.4.0', '100.92.10.7');
    await site('neu.example.ch · Hosting', '1.5.0', '100.92.10.8');
    await site('offen.example.ch · Hosting', '1.4.0', null);
    expect((await api.systemVpn.overview()).websites.filter((w) => /^(alt|neu|offen)\./.test(w.name)).map((w) => w.state)).toEqual(['prepare', 'ok', 'ok']);
    await expect(api.systemVpn.join(CODE)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('alt.example.ch') });
    expect(await request()).toBeNull();
    await s.db.query("UPDATE server_hosting SET bootstrap_version = '1.5.0' WHERE server_id = $1", [alt]);
    await api.systemVpn.join(CODE);
    expect(await request()).toBe('vpn beitreten\n');
  });
  it('nach dem Wechsel gilt die alte VPN-Adresse nicht mehr, bis der Website-Server aufgenommen ist', async () => {
    const { api, site, s } = await setup({ shared: true, url: 'https://netz.example.ch' });
    const id = await site('web.example.ch · Hosting', '1.5.0', '100.92.10.7');
    expect(await vpnIpOf(s.db, id)).toBe('100.92.10.7');
    process.env.CMX_HOSTING_NETBIRD_SHARED = '1';
    process.env.CMX_HOSTING_NETBIRD_URL = 'https://netz.example.ch';
    expect(await vpnIpOf(s.db, id)).toBeNull();
    expect((await api.systemVpn.overview()).websites.find((w) => w.id === id)!.state).toBe('prepare');
    await s.db.query("UPDATE server_hosting SET vpn_net = 'https://netz.example.ch' WHERE server_id = $1", [id]);
    expect(await vpnIpOf(s.db, id)).toBe('100.92.10.7');
    expect((await api.systemVpn.overview()).websites.find((w) => w.id === id)!.state).toBe('ok');
  });
});

describe('Ticket bei Ausfall (S10)', () => {
  it('erst nach 15 Minuten, genau eines, schliesst sich selbst; veralteter Stand zählt nicht', async () => {
    const { put, s } = await setup({ connected: false, downSince: sec() - 300 });
    const vpn = async () => {
      await selfCheckTick(s.db, s.config);
      return (await s.db.query("SELECT subject, status, description FROM ticket WHERE subject LIKE '%VPN%'")).rows;
    };
    expect(await vpn()).toHaveLength(0);
    await put({ connected: false, downSince: sec() - 1200, at: sec() - 3600 });
    expect(await vpn()).toHaveLength(0);
    await put({ connected: false, downSince: sec() - 1200 });
    await vpn();
    const open = await vpn();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ subject: '[System] Das VPN ist ausgefallen', status: 'open' });
    expect(open[0].description).toContain('Notzugang öffnen');
    await put({});
    expect((await vpn())[0].status).toBe('closed');
  });
});
