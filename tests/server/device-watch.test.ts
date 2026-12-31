import { sid } from '@cmx/fixtures';
import { afterEach, describe, expect, it } from 'vitest';
import { deviceTick } from '../../apps/server/src/device-watch/watch';
import { deviceHooks } from '../../apps/server/src/device-watch/wazuh';
import type { Db } from '../../apps/server/src/db/pool';
import { Client, startServer } from './helpers';

/** Regel 189: Linux-PC am Gerät im Inventar aufnehmen, per Klick trennen und wieder verbinden, eindeutige Angriffe sperren. */
const WAZUH = { url: 'https://wazuh.indexer:9200', user: 'cmx-reader', password: 'x', ca: null, api: { url: 'https://wazuh.manager:55000', user: 'cmx-reader', password: 'x' }, devices: { user: 'cmx-geraete', password: 'x' } };
const CUSTOMER = sid(3, 6);

type Order = { agent: string; text: string; ref: { index: string; id: string } };
/** Nachgebildetes Wazuh: Agenten, Meldungen der PCs, falsche Anmeldungen */
const fake = {
  agents: [] as { id: string; name: string; status: string; group: string[]; lastKeepAlive?: string }[],
  stands: [] as { agent: string; file: string; at: string }[],
  fails: [] as { agent: string; address: string; count: number }[],
  orders: [] as Order[],
  tokens: [] as string[],
  removed: [] as string[],
  down: false,
};
afterEach(() => {
  Object.assign(fake, { agents: [], stands: [], fails: [], orders: [], tokens: [], removed: [], down: false });
  deviceHooks.api = deviceHooks.search = deviceHooks.order = undefined;
});

async function setup(role: 'admin' | 'member' = 'admin') {
  deviceHooks.api = async (method, path, body) => {
    if (fake.down) throw new Error('aus');
    if (method === 'POST' && path === '/agents/enrollment-tokens') {
      const b = body as { address: string; max_uses: number };
      expect(b).toMatchObject({ address: 'secure.example.invalid', max_uses: 1 });
      const t = `token${fake.tokens.length}`.padEnd(60, 'x');
      fake.tokens.push(t);
      return { data: { token: t } };
    }
    if (method === 'DELETE') {
      const id = new URLSearchParams(path.split('?')[1]).get('agents_list')!;
      fake.removed.push(id);
      fake.agents = fake.agents.filter((a) => a.id !== id);
      return {};
    }
    return { data: { affected_items: fake.agents, total_affected_items: fake.agents.length } };
  };
  deviceHooks.search = async (_index, body) => {
    const b = body as { aggs?: unknown; collapse?: unknown; query: { bool: { filter: { term?: Record<string, string> }[] } } };
    if (b.aggs) return { aggregations: { agents: { buckets: fake.agents.map((a) => ({ key: a.name, from: { buckets: fake.fails.filter((f) => f.agent === a.name).map((f) => ({ key: f.address, doc_count: f.count })) } })) } } };
    if (b.collapse) return { hits: { hits: [...fake.stands].reverse().filter((s, i, all) => all.findIndex((x) => x.agent === s.agent) === i).map((s) => ({ _index: 'wazuh-events-v5-x', _id: s.file, _source: { '@timestamp': s.at, file: { path: `/var/lib/cmx-geraet/stand/${s.file}` }, wazuh: { agent: { name: s.agent } } } })) } };
    return { hits: { hits: [{ _index: 'wazuh-events-v5-x', _id: 'letztes' }] } };
  };
  deviceHooks.order = async (d) => {
    const x = d as { event: { index: string; doc_id: string }; wazuh: { active_response: { agent_id: string; extra_arguments: string; location: string; executable: string } } };
    expect(x.wazuh.active_response).toMatchObject({ location: 'defined-agent', executable: 'cmx-geraet' });
    fake.orders.push({ agent: x.wazuh.active_response.agent_id, text: x.wazuh.active_response.extra_arguments, ref: { index: x.event.index, id: x.event.doc_id } });
  };
  const s = await startServer({ monitoring: { beszel: null, uptimeKuma: null, wazuh: WAZUH, fleet: null }, serviceLinks: { security: 'https://secure.example.invalid' } });
  const c = new Client(s.url);
  await c.login(role);
  const item = (await s.db.query('SELECT id, inventory_number FROM inventory_item WHERE contact_id = $1 LIMIT 1', [CUSTOMER])).rows[0] as { id: string; inventory_number: string };
  const agent = `pc-${item.inventory_number.toLowerCase()}`;
  const tick = () => deviceTick(s.db, s.config);
  const says = (file: string) => fake.stands.push({ agent, file, at: new Date(Date.now() + fake.stands.length).toISOString() });
  return { s, c, api: c.api().deviceWatch, item, agent, tick, says };
}
const linkOf = (command: string) => new URL(/https?:\/\/\S+/.exec(command)![0]).pathname;

/** Befehl erstellen, am PC ausführen, Agent meldet sich */
async function enrolled(role: 'admin' = 'admin') {
  const x = await setup(role);
  const path = linkOf((await x.api.link(x.item.id)).command!);
  const r = await fetch(`${x.s.url}${path}/start`, { method: 'POST' });
  expect(r.status).toBe(200);
  fake.agents.push({ id: '007', name: x.agent, status: 'active', group: ['cmx-geraete'], lastKeepAlive: new Date().toISOString() });
  x.says('verbunden-0');
  await x.tick();
  return { ...x, path };
}
const late = (db: Db, column: string, interval: string) => db.query(`UPDATE device_watch SET ${column} = ${column} - interval '${interval}'`);

describe('Aufnehmen', () => {
  it('Befehl gilt einmal; der PC erhält Namen und Token, danach ist er online und verbunden', async () => {
    const { s, api, item, agent, tick, says } = await setup();
    expect(await api.get(item.id)).toMatchObject({ configured: true, state: 'off', command: null });
    const w = await api.link(item.id);
    expect(w.state).toBe('link');
    expect(w.command).toMatch(/^wget -qO- http:\/\/localhost:5173\/pc\/[0-9a-f-]{36} \| sudo bash$/);
    const path = linkOf(w.command!);
    const script = await (await fetch(`${s.url}${path}`)).text();
    expect(script).toContain('#!/usr/bin/env bash');
    expect(script).toContain(`http://localhost:5173${path}`);
    expect(script).not.toMatch(/@@[A-Z]+@@/);
    expect(script).not.toContain(item.id);
    // Ansehen verbraucht den Link nicht
    const start = await fetch(`${s.url}${path}/start`, { method: 'POST' });
    expect((await start.text()).split('\n')).toEqual([agent, fake.tokens[0], '']);
    expect((await fetch(`${s.url}${path}/start`, { method: 'POST' })).status).toBe(410);
    expect(await (await fetch(`${s.url}${path}`)).text()).toContain('gilt nicht mehr');
    expect(await api.get(item.id)).toMatchObject({ state: 'active', online: null, command: null });
    fake.agents.push({ id: '007', name: agent, status: 'active', group: ['cmx-geraete'], lastKeepAlive: new Date().toISOString() });
    says('verbunden-0');
    await tick();
    expect(await api.get(item.id)).toMatchObject({ state: 'active', online: true, net: 'connected', netFailed: false, blocked: [] });
    expect(fake.orders).toEqual([]);
  });

  it('abgelaufener und ersetzter Befehl gelten nicht; Wazuh aus: Der Link bleibt gültig', async () => {
    const { s, api, item } = await setup();
    const old = linkOf((await api.link(item.id)).command!);
    const path = linkOf((await api.link(item.id)).command!);
    expect((await fetch(`${s.url}${old}/start`, { method: 'POST' })).status).toBe(410);
    fake.down = true;
    expect((await fetch(`${s.url}${path}/start`, { method: 'POST' })).status).toBe(503);
    fake.down = false;
    await late(s.db, 'link_expires_at', '25 hours');
    expect((await fetch(`${s.url}${path}/start`, { method: 'POST' })).status).toBe(410);
    expect(await api.get(item.id)).toMatchObject({ state: 'off', command: null });
    expect(fake.tokens).toEqual([]);
  });

  it('neu aufgesetzter PC: alter Agent verschwindet, alte Meldungen zählen nicht', async () => {
    const { s, api, item, tick, says } = await enrolled();
    await api.separate(item.id, true);
    says('getrennt-1');
    await tick();
    await api.separate(item.id, false);
    says('verbunden-2');
    await tick();
    const path = linkOf((await api.link(item.id)).command!);
    expect((await fetch(`${s.url}${path}/start`, { method: 'POST' })).status).toBe(200);
    expect(fake.removed).toEqual(['007']);
    fake.stands = [{ ...fake.stands.at(-1)!, file: 'getrennt-1', at: new Date(Date.now() - 60_000).toISOString() }];
    await tick();
    expect(await api.get(item.id)).toMatchObject({ net: 'connected', online: null });
  });

  it('nur Administration', async () => {
    const { c, item } = await setup('member');
    for (const [m, p] of [['GET', ''], ['POST', '/link'], ['POST', '/network'], ['POST', '/end']] as const) expect((await c.req(m, `/api/v1/inventory/${item.id}/watch${p}`, m === 'POST' ? { separated: true } : undefined)).status).toBe(403);
  });
});

describe('Trennen und wieder verbinden', () => {
  it('Auftrag geht nur an diesen PC und wird wiederholt, bis er bestätigt', async () => {
    const { s, api, item, agent, tick, says } = await enrolled();
    expect(await api.separate(item.id, true)).toMatchObject({ net: 'separating', netBy: expect.any(String) });
    expect(fake.orders).toEqual([{ agent: '007', text: `${agent} trennen 1`, ref: { index: 'wazuh-events-v5-x', id: 'letztes' } }]);
    await tick();
    expect(fake.orders).toHaveLength(1);
    await late(s.db, 'sent_at', '4 minutes');
    await tick();
    expect(fake.orders.map((o) => o.text)).toEqual([`${agent} trennen 1`, `${agent} trennen 1`]);
    says('getrennt-1');
    await late(s.db, 'sent_at', '4 minutes');
    await tick();
    expect(await api.get(item.id)).toMatchObject({ net: 'separated' });
    expect(fake.orders).toHaveLength(2);
    expect(await api.separate(item.id, false)).toMatchObject({ net: 'reconnecting' });
    expect(fake.orders.at(-1)!.text).toBe(`${agent} verbinden 2`);
    says('verbunden-2');
    await tick();
    expect(await api.get(item.id)).toMatchObject({ net: 'connected' });
    const log = (await s.db.query("SELECT summary FROM audit_log WHERE entity = 'inventory' AND entity_id = $1 ORDER BY id", [item.id])).rows.map((r) => r.summary as string).join('\n');
    expect(log).toMatch(/Vom Netz getrennt[\s\S]*Wieder mit dem Netz verbunden/);
  });

  it('ältere Datensicherung eingespielt: Der getrennte PC lässt sich trotzdem wieder verbinden', async () => {
    const { s, api, item, tick, says } = await enrolled();
    await api.separate(item.id, true);
    says('getrennt-5');
    await s.db.query("UPDATE device_watch SET wanted = 'verbinden', wanted_nr = 0, reported = 'verbunden', reported_nr = 0");
    await tick();
    expect(await api.get(item.id)).toMatchObject({ net: 'separated', netBy: null });
    await api.separate(item.id, false);
    expect(fake.orders.at(-1)!.text).toMatch(/ verbinden 6$/);
  });

  it('ausgeschalteter PC: erst wieder senden, wenn er da ist', async () => {
    const { s, api, item, tick } = await enrolled();
    fake.agents[0]!.status = 'disconnected';
    await api.separate(item.id, true);
    await late(s.db, 'sent_at', '4 minutes');
    await tick();
    expect(fake.orders).toHaveLength(1);
    fake.agents[0]!.status = 'active';
    await tick();
    expect(fake.orders).toHaveLength(2);
  });

  it('Fehler am PC wird angezeigt und weiter versucht; vor Ort aufgehoben gilt als verbunden', async () => {
    const { s, api, item, tick, says } = await enrolled();
    await api.separate(item.id, true);
    says('fehler-1');
    await tick();
    expect(await api.get(item.id)).toMatchObject({ net: 'separating', netFailed: true });
    await late(s.db, 'sent_at', '4 minutes');
    await tick();
    expect(fake.orders).toHaveLength(2);
    says('getrennt-1');
    await tick();
    expect(await api.get(item.id)).toMatchObject({ net: 'separated', netFailed: false });
    says('verbunden-1');
    await tick();
    expect(await api.get(item.id)).toMatchObject({ net: 'connected', netBy: null });
    await late(s.db, 'sent_at', '4 minutes');
    await tick();
    expect(fake.orders).toHaveLength(2);
  });

  it('nie an einen Server: gleichnamiger Agent ohne die Gruppe der PCs bekommt keinen Auftrag', async () => {
    const { s, api, item, tick } = await setup();
    const path = linkOf((await api.link(item.id)).command!);
    await fetch(`${s.url}${path}/start`, { method: 'POST' });
    fake.agents.push({ id: '003', name: `pc-${item.inventory_number.toLowerCase()}`, status: 'active', group: ['default'] });
    await tick();
    await expect(api.separate(item.id, true)).rejects.toMatchObject({ code: 'conflict' });
    expect(fake.orders).toEqual([]);
  });

  it('nicht überwacht oder schon getrennt: kein Auftrag', async () => {
    const { api, item, tick, says } = await enrolled();
    await api.separate(item.id, true);
    says('getrennt-1');
    await tick();
    await api.separate(item.id, true);
    expect(fake.orders).toHaveLength(1);
    await expect(api.separate(sid(1, 1), true)).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('Überwachung beenden', () => {
  it('erst nach «Wieder verbinden»; der PC räumt auf, dann verschwindet der Agent', async () => {
    const { api, item, agent, tick, says } = await enrolled();
    await api.separate(item.id, true);
    await expect(api.end(item.id)).rejects.toMatchObject({ code: 'conflict' });
    await api.separate(item.id, false);
    says('verbunden-2');
    await tick();
    expect(await api.end(item.id)).toMatchObject({ state: 'ending' });
    expect(fake.orders.at(-1)!.text).toBe(`${agent} entfernen 3`);
    says('entfernt-3');
    await tick();
    expect(await api.get(item.id)).toMatchObject({ state: 'off' });
    expect(fake.removed).toEqual(['007']);
  });

  it('PC antwortet nicht: nach sieben Tagen trotzdem weg; noch nie aufgenommen: sofort', async () => {
    const { s, api, item, tick } = await enrolled();
    fake.agents[0]!.status = 'disconnected';
    await api.end(item.id);
    await tick();
    expect(await api.get(item.id)).toMatchObject({ state: 'ending' });
    await late(s.db, 'wanted_at', '8 days');
    await tick();
    expect(await api.get(item.id)).toMatchObject({ state: 'off' });
    await api.link(item.id);
    expect(await api.end(item.id)).toMatchObject({ state: 'off' });
  });

  it('PC neu aufgesetzt, während die Überwachung endet: neuer Befehl bleibt gültig', async () => {
    const { s, api, item, tick, says } = await enrolled();
    await api.end(item.id);
    const path = linkOf((await api.link(item.id)).command!);
    says('entfernt-1');
    await tick();
    expect(await api.get(item.id)).toMatchObject({ state: 'link' });
    expect((await fetch(`${s.url}${path}/start`, { method: 'POST' })).status).toBe(200);
  });
});

describe('Automatische Sperre', () => {
  it('ab 10 falschen Anmeldungen derselben Adresse, höchstens einmal je Stunde; getrennt wird nie von selbst', async () => {
    const { s, api, item, agent, tick } = await enrolled();
    fake.fails = [{ agent, address: '203.0.113.9', count: 10 }, { agent, address: '203.0.113.10', count: 9 }];
    await tick();
    await tick();
    expect(fake.orders.map((o) => o.text)).toEqual([`${agent} sperren 203.0.113.9`]);
    expect((await api.get(item.id)).blocked).toMatchObject([{ address: '203.0.113.9' }]);
    await s.db.query("UPDATE device_block SET blocked_at = now() - interval '61 minutes'");
    expect((await api.get(item.id)).blocked).toEqual([]);
    await tick();
    expect(fake.orders).toHaveLength(2);
    expect(fake.orders.some((o) => o.text.includes('trennen'))).toBe(false);
  });
});

describe('Tickets', () => {
  it('Wazuh fragt mit seinem Schlüssel nach den PCs; das Ticket gehört dem Kunden und führt zum Gerät', async () => {
    const { s, c, item, agent } = await enrolled();
    const { key } = await c.api().alarms.createKey('Wazuh', 'wazuh');
    const url = `${s.url}/api/v1/monitoring/wazuh`;
    expect((await fetch(`${url}/devices`)).status).toBe(401);
    const { pcs } = await (await fetch(`${url}/devices`, { headers: { Authorization: `Bearer ${key}` } })).json();
    expect(Object.keys(pcs)).toEqual([agent]);
    expect(pcs[agent]).toMatchObject({ item: item.id, contact: CUSTOMER, label: expect.stringContaining(item.inventory_number) });
    const ev = { schema: 1, event_id: 'w1', incident_key: `pc:${agent}:critical`, resource: agent, summary: 'Verdacht auf Schadsoftware', what: 'Etwas gefunden.', todo: 'Prüfen.', state: 'firing', severity: 'critical', item_id: item.id, contact_id: CUSTOMER };
    const r = await (await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(ev) })).json();
    const t = (await s.db.query('SELECT contact_id, description FROM ticket WHERE id = $1', [r.ticket_id])).rows[0];
    expect(t.contact_id).toBe(CUSTOMER);
    expect(t.description).toContain(`#/inventory/${item.id}?module=inventory`);
  });
});
