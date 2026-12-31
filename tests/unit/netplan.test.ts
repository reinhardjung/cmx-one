// @vitest-environment jsdom
import { PACKAGE_KEYS } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { drawioXml, firewallKeys, firewallRules, isAddress, planEdges, planNodes, PLAN_SIZE, traces, type NetplanData } from '../../apps/web/src/modules/system/netplan';

/** Netzplan (Regel 187): erfundene Server aus den Adressbereichen für Beispiele */
const base: NetplanData = {
  domain: 'example.ch', cmxIp: '203.0.113.10', officeIp: '', packages: [], shared: false, ownVpn: true, vpnHost: 'vpn.example.ch', webs: [], scanner: null, status: {},
};
const web = (i: number) => ({ name: `Web ${i}`, ip: `203.0.113.${20 + i}` });
const full: NetplanData = { ...base, packages: [...PACKAGE_KEYS], shared: true, ownVpn: false, vpnHost: 'netz.example.ch', webs: [1, 2, 3, 4, 5, 6].map(web), scanner: { name: 'Scanner', ip: '203.0.113.30' } };
const cases: [string, NetplanData][] = [['nur Kern', base], ['ein Website-Server', { ...base, packages: ['web'], webs: [web(1)] }], ['alles', full]];

describe('Netzplan', () => {
  it('nennt nur die Ports der eingeschalteten Pakete', () => {
    expect(firewallRules(base, 'cmx').map((r) => `${r[0]} ${r[1]}`)).toEqual(['TCP 80, 443', 'UDP 443', 'UDP 3478', 'TCP 22']);
    expect(firewallRules({ ...base, packages: ['mail'] }, 'cmx').map((r) => r[1])).toContain('465, 993');
    const all = firewallRules(full, 'cmx').map((r) => `${r[0]} ${r[1]}`);
    expect(all).toEqual(expect.arrayContaining(['UDP 40000-40100', 'TCP 21115-21117', 'TCP 1514, 1517']));
    expect(all).not.toContain('UDP 3478');
  });

  it('SSH ist nie für alle offen, Website-Server und Scanner nur für den CMX-Server', () => {
    for (const [, d] of cases) for (const k of firewallKeys(d)) for (const r of firewallRules(d, k)) if (r[1] === '22') expect(r[2], k).not.toBe('alle');
    for (const k of ['web', 'scan'] as const) expect(firewallRules(full, k).find((r) => r[1] === '22')![2]).toBe('203.0.113.10');
    expect(firewallRules({ ...base, officeIp: '198.51.100.5' }, 'cmx').find((r) => r[1] === '22')![2]).toBe('198.51.100.5');
  });

  it.each(cases)('%s: Kästchen liegen im Plan, sind eindeutig, jede Linie und jeder Schritt trifft ein Kästchen', (_, d) => {
    const nodes = planNodes(d);
    const ids = nodes.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const n of nodes) expect(n.x >= 0 && n.y >= 0 && n.x + n.w <= PLAN_SIZE.w && n.y + n.h <= PLAN_SIZE.h, n.id).toBe(true);
    const plain = nodes.filter((n) => n.kind !== 'frame');
    for (const a of plain) for (const b of plain) if (a.id < b.id) expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `${a.id}/${b.id}`).toBe(false);
    for (const e of planEdges(d)) expect(ids, e.id).toEqual(expect.arrayContaining([e.from, e.to]));
    for (const t of traces(d)) for (const s of t.steps) expect(ids, t.key).toContain(s.node);
  });

  it.each(cases)('%s: die draw.io-Datei ist gültiges XML mit Plan und Regeln', (_, d) => {
    const doc = new DOMParser().parseFromString(drawioXml(d), 'application/xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    const [plan, rules] = [...doc.querySelectorAll('diagram')];
    expect(plan!.querySelectorAll('mxCell[vertex]').length).toBe(planNodes(d).length);
    expect(plan!.querySelectorAll('mxCell[edge]').length).toBe(planEdges(d).length);
    expect(rules!.querySelectorAll('mxCell[vertex]').length).toBe(firewallKeys(d).length);
  });

  it('Namen der Server können in der Datei nichts einschleusen', () => {
    const doc = new DOMParser().parseFromString(drawioXml({ ...full, webs: [{ name: '"><img src=x onerror=alert(1)> \u0001&', ip: '' }, web(2)] }), 'application/xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    expect(doc.querySelector('UserObject[id="web_0"]')!.getAttribute('label')).toContain('&#60;img');
  });

  it('mehr als vier Website-Server: der Rest steht als Zahl', () => {
    expect(planNodes(full).find((n) => n.id === 'web_rest')?.title).toBe('und 3 weitere');
    expect(planNodes({ ...full, webs: full.webs.slice(0, 4) }).some((n) => n.id === 'web_rest')).toBe(false);
  });

  it('prüft die Adresse des Büros', () => {
    for (const v of ['198.51.100.5', '198.51.100.0/24', '2001:db8::1', '2001:db8::/48', '::1']) expect(isAddress(v), v).toBe(true);
    for (const v of ['', 'büro', '256.1.1.1', '198.51.100', '198.51.100.5/33', '1:2:3', '2001:db8::1::2', '1.2.3.4/8/9']) expect(isAddress(v), v).toBe(false);
  });
});
