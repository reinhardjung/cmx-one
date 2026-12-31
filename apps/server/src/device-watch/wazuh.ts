/**
 * Wazuh für Linux-PCs (Regel 189), Benutzer cmx-geraete. Wazuh 5 hat keinen Aufruf «Active Response jetzt auslösen»: Ein
 * Auftrag ist ein Dokument im Datenstrom wazuh-active-responses, der Manager holt es innert 30 Sekunden ab und gibt es dem
 * Agenten. Eine Quittung gibt es nicht; der PC meldet seinen Zustand über die Dateiüberwachung (deploy/hosting/cmx-geraet).
 */
import { ApiError } from '@cmx/contracts';
import { search as wazuhSearch, wazuhCall, type WazuhCfg } from '../monitoring/overview';

export type DevicesCfg = WazuhCfg & { api: NonNullable<WazuhCfg['api']>; devices: NonNullable<WazuhCfg['devices']> };
/** Gruppe der PCs in Wazuh: Nur ihre Agenten bekommen Aufträge */
export const GROUP = 'cmx-geraete';
const EVENTS = 'wazuh-events-v5-*';

/** Testersatz */
export const deviceHooks: {
  api?: (method: string, path: string, body?: unknown) => Promise<unknown>;
  search?: (index: string, body: unknown) => Promise<unknown>;
  order?: (doc: unknown) => Promise<void>;
} = {};

type Json = Record<string, unknown>;
const get = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((v, k) => (v && typeof v === 'object' ? (v as Json)[k] : undefined), o);
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const text = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

let login: { key: string; token: string; until: number } | null = null;

async function api(c: DevicesCfg, method: string, path: string, body?: unknown): Promise<unknown> {
  if (deviceHooks.api) return deviceHooks.api(method, path, body);
  const key = `${c.api.url} ${c.devices.password}`;
  if (login?.key !== key || login.until < Date.now()) {
    const r = await wazuhCall(c, new URL('/security/user/authenticate?raw=true', c.api.url), 'POST', { basic: `${c.devices.user}:${c.devices.password}` });
    login = { key, token: r.text.trim(), until: Date.now() + 5 * 60_000 };
  }
  try {
    return JSON.parse((await wazuhCall(c, new URL(path, c.api.url), method, { bearer: login.token }, body === undefined ? undefined : JSON.stringify(body))).text);
  } catch (e) {
    login = null; // z. B. Manager neu gestartet: beim nächsten Mal neu anmelden
    throw e;
  }
}
const search = (c: DevicesCfg, index: string, body: unknown) => (deviceHooks.search ? deviceHooks.search(index, body) : wazuhSearch(c, index, body));

export interface PcAgent {
  id: string;
  name: string;
  online: boolean;
  lastSeen: string | null;
}

/** Agenten der Gruppe cmx-geraete, sonst keine */
export async function pcAgents(c: DevicesCfg): Promise<PcAgent[]> {
  const out: PcAgent[] = [];
  for (let offset = 0; offset < 20_000; offset += 500) {
    const items = list(get(await api(c, 'GET', `/agents?select=id,name,status,group,lastKeepAlive&limit=500&offset=${offset}`), 'data.affected_items'));
    for (const a of items) {
      const id = text(a.id);
      if (!/^\d{1,8}$/.test(id) || !(Array.isArray(a.group) && a.group.includes(GROUP))) continue;
      const seen = text(a.lastKeepAlive);
      out.push({ id, name: text(a.name), online: a.status === 'active', lastSeen: seen && !seen.startsWith('9999') && Number.isFinite(Date.parse(seen)) ? new Date(seen).toISOString() : null });
    }
    if (items.length < 500) break;
  }
  return out;
}

/** Anmeldetoken für genau einen Agenten, eine Stunde gültig */
export async function enrollmentToken(c: DevicesCfg, address: string, name: string): Promise<string> {
  const t = text(get(await api(c, 'POST', '/agents/enrollment-tokens', { address, ttl: '1h', max_uses: 1, description: `CMX One ${name}` }), 'data.token'));
  if (!/^[A-Za-z0-9._-]{40,4000}$/.test(t)) throw new ApiError('unavailable', 'Wazuh hat keinen gültigen Anmeldetoken geliefert.');
  return t;
}

export async function removeAgent(c: DevicesCfg, id: string): Promise<void> {
  await api(c, 'DELETE', `/agents?agents_list=${encodeURIComponent(id)}&status=all&older_than=0s&purge=true`);
}

export interface PcReport {
  agent: string;
  state: 'verbunden' | 'getrennt' | 'fehler' | 'entfernt';
  nr: number;
  at: string;
}

/** Letzte Meldung jedes PCs: die Datei <Zustand>-<Nummer>, die cmx-geraet anlegt */
export async function pcReports(c: DevicesCfg, names: string[]): Promise<PcReport[]> {
  const r = await search(c, EVENTS, {
    size: 1000,
    sort: [{ '@timestamp': 'desc' }],
    collapse: { field: 'wazuh.agent.name' },
    _source: ['@timestamp', 'file.path', 'wazuh.agent.name'],
    query: { bool: { filter: [{ terms: { 'wazuh.agent.name': names } }, { term: { 'event.dataset': 'wazuh.fim' } }, { prefix: { 'file.path': '/var/lib/cmx-geraet/stand/' } }], must_not: [{ term: { 'event.action': 'deleted' } }] } },
  });
  return list(get(r, 'hits.hits')).flatMap((h): PcReport[] => {
    const m = /\/stand\/(verbunden|getrennt|fehler|entfernt)-(\d{1,9})$/.exec(text(get(h, '_source.file.path')));
    const at = Date.parse(text((get(h, '_source') as Json | undefined)?.['@timestamp']));
    return m && Number.isFinite(at) ? [{ agent: text(get(h, '_source.wazuh.agent.name')), state: m[1] as PcReport['state'], nr: Number(m[2]), at: new Date(at).toISOString() }] : [];
  });
}

/** Falsche Anmeldungen je PC und Absender in den letzten Minuten */
export async function failedLogins(c: DevicesCfg, names: string[], minutes: number, min: number): Promise<{ agent: string; address: string }[]> {
  const r = await search(c, EVENTS, {
    size: 0,
    query: { bool: { filter: [{ terms: { 'wazuh.agent.name': names } }, { term: { 'event.dataset': 'system-auth' } }, { term: { 'event.action': 'authentication-failure' } }, { exists: { field: 'source.ip' } }, { range: { '@timestamp': { gte: `now-${minutes}m` } } }] } },
    aggs: { agents: { terms: { field: 'wazuh.agent.name', size: 1000 }, aggs: { from: { terms: { field: 'source.ip', size: 20, min_doc_count: min } } } } },
  });
  return list(get(r, 'aggregations.agents.buckets')).flatMap((a) => list(get(a, 'from.buckets')).filter((b) => Number(b.doc_count) >= min).map((b) => ({ agent: text(a.key), address: text(b.key) })));
}

/**
 * Auftrag an genau einen PC. Wazuh verlangt dazu ein vorhandenes Ereignis dieses Agenten; eines mit Absenderadresse taugt
 * nicht, weil der Agent Aufträge zu gewissen Adressen (eigene, Server) verwirft.
 */
export async function sendOrder(c: DevicesCfg, agentId: string, agentName: string, order: string): Promise<void> {
  const r = await search(c, EVENTS, { size: 1, sort: [{ '@timestamp': 'desc' }], _source: false, query: { bool: { filter: [{ term: { 'wazuh.agent.name': agentName } }], must_not: [{ exists: { field: 'source.ip' } }] } } });
  const ref = list(get(r, 'hits.hits'))[0];
  if (!ref) throw new ApiError('unavailable', 'Der PC hat sich bei Wazuh noch nicht gemeldet.');
  const doc = {
    '@timestamp': new Date().toISOString(),
    event: { index: text(ref._index), doc_id: text(ref._id) },
    wazuh: {
      agent: { id: agentId },
      active_response: { name: 'cmx-geraet', executable: 'cmx-geraet', extra_arguments: `${agentName} ${order}`, type: 'stateless', stateful_timeout: null, location: 'defined-agent', agent_id: agentId },
    },
  };
  if (deviceHooks.order) return deviceHooks.order(doc);
  await wazuhCall(c, new URL('/wazuh-active-responses/_doc?op_type=create', c.url), 'POST', { basic: `${c.devices.user}:${c.devices.password}` }, JSON.stringify(doc));
}
