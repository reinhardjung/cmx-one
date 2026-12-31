/**
 * KI-Zugang: MCP-Schnittstelle (Model Context Protocol, Streamable HTTP ohne SSE) unter /mcp.
 *
 * Grundsatz: CMX One hält die Wahrheit (Kunden, Server, Websites, Belege), die KI steuert. Jedes Werkzeug ruft
 * intern dieselben Routen wie die Web-Oberfläche auf – mit denselben Rechten, Prüfungen und Protokolleinträgen
 * wie der Benutzer, dem der Schlüssel gehört. Zusätzlich begrenzt der Schlüssel (read/write/deploy):
 * - read: lesen
 * - write: anlegen/ändern (Belege nur als Entwurf oder zur Prüfung, nie „versendet“)
 * - deploy: zusätzlich Website-Auslieferung nach Vorschau (Intent-Hash wie in der Oberfläche)
 * Nie erreichbar: Löschen, Tresor, Zugangsdaten, SSH-Schlüssel, Bank/Zahlungen, Terminal, Snippet-Ausführung.
 */
import { ApiError, type ApiKeyScope, type SessionUser } from '@cmx/contracts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import type { Db } from '../db/pool';
import { byResource } from '../entities';
import type { Col, ChildDef } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { needsStepUp, RawResponse, type Req, type Router } from '../http/http';
import { confirmationRequired } from '../auth/confirm';
import { apiKeyBlocked, authenticateApiKey, type ApiKeyAuth } from './api-keys';

export const MCP_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
const SERVER_VERSION = '1.0.0';

/** Lesbare Datensatzarten (Ressourcenname der API) */
export const MCP_READ = ['contacts', 'articles', 'receipts', 'projects', 'tasks', 'tickets', 'appointments', 'time-entries', 'servers', 'instances', 'inventory'] as const;
/** Anlegen/Ändern mit Schlüssel „write“ */
export const MCP_WRITE = ['contacts', 'articles', 'receipts', 'projects', 'tasks', 'tickets', 'appointments', 'time-entries', 'instances'] as const;
const RANK: Record<ApiKeyScope, number> = { read: 0, write: 1, deploy: 2 };
const RECEIPT_STATUS_OK = new Set(['draft', 'review']);

const RESOURCE_TEXT: Record<string, string> = {
  contacts: 'Kontakte (Kunden, Lieferanten, Personen)',
  articles: 'Artikel und Leistungen (Preise für Belegpositionen)',
  receipts: 'Belege: Offerten, Rechnungen, Gutschriften (Nummer, QR-Rechnung und Bankverbindung vergibt CMX)',
  projects: 'Projekte',
  tasks: 'Aufgaben',
  tickets: 'Tickets (Support)',
  appointments: 'Termine',
  'time-entries': 'Zeiterfassung (verrechenbare Tätigkeiten)',
  servers: 'Server (Hosting, VPS)',
  instances: 'Instanzen auf Servern (Anwendungen, Websites)',
  inventory: 'Inventar',
};

export interface Tool {
  name: string;
  title: string;
  description: string;
  scope: ApiKeyScope;
  inputSchema: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  run: (args: Record<string, unknown>, ctx: Ctx) => Promise<unknown>;
}

export interface Ctx {
  call: (method: string, path: string, opts?: { query?: Record<string, string>; body?: unknown; ifMatch?: number }) => Promise<unknown>;
  /** null = KI-Assistent in CMX One (Sitzung des Benutzers) */
  auth: ApiKeyAuth | null;
}

const str = (v: unknown, name: string, max = 200): string => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new ApiError('validation', `Parameter „${name}“ fehlt oder ist ungültig.`);
  return v.trim();
};
const uuid = (v: unknown, name: string) => {
  const s = str(v, name, 36);
  if (!UUID_RE.test(s)) throw new ApiError('validation', `Parameter „${name}“ muss eine UUID sein.`);
  return s.toLowerCase();
};
const resourceOf = (v: unknown, allowed: readonly string[]) => {
  const r = str(v, 'resource', 40);
  if (!allowed.includes(r)) throw new ApiError('validation', `Datensatzart „${r}“ ist hier nicht erlaubt. Erlaubt: ${allowed.join(', ')}.`);
  return r;
};

const describeCol = (c: Col) => ({
  field: c.f,
  type: c.t === 'textnull' ? 'text' : c.t === 'uuid' ? 'id' : c.t,
  ...(c.nullable ? { nullable: true } : {}),
  ...(c.readOnly ? { readOnly: true } : {}),
  ...(c.createOnly ? { createOnly: true } : {}),
  ...(c.oneOf ? { values: c.oneOf } : {}),
  ...(c.lookup ? { lookup: c.lookup } : {}),
});
const describeChild = (ch: ChildDef): Record<string, unknown> => ({ field: ch.f, type: 'list', items: ch.cols.map(describeCol), ...(ch.children ? { children: ch.children.map(describeChild) } : {}) });

const RESOURCE_PROP = (list: readonly string[]) => ({ type: 'string', enum: [...list], description: 'Datensatzart' });

export const TOOLS: Tool[] = [
  {
    name: 'describe_resource',
    title: 'Felder einer Datensatzart',
    description: 'Zeigt die Felder einer Datensatzart (Name, Typ, erlaubte Werte, Unterlisten wie Belegpositionen oder Adressen). Vor dem Anlegen oder Ändern aufrufen.',
    scope: 'read',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: { resource: RESOURCE_PROP(MCP_READ) }, required: ['resource'], additionalProperties: false },
    run: async (a) => {
      const r = resourceOf(a.resource, MCP_READ);
      const def = byResource.get(r)!;
      return {
        resource: r,
        description: RESOURCE_TEXT[r],
        writable: (MCP_WRITE as readonly string[]).includes(r),
        fields: def.cols.map(describeCol),
        lists: (def.children ?? []).map(describeChild),
        sets: (def.sets ?? []).map((s) => ({ field: s.f, type: s.t === 'uuid' ? 'id[]' : 'text[]', ...(s.lookup ? { lookup: s.lookup } : {}) })),
        ...(r === 'receipts' ? { hint: 'Über MCP nur status „draft“ oder „review“. Nummer, QR-Teil und Versand erledigt CMX bzw. der Mensch in der Oberfläche.' } : {}),
        ...(r === 'articles' ? { hint: 'Jeder Artikel hat mindestens eine Variante; Nummer, Einheit, Preise, Status und Stückliste (parts: articleId, variantId, quantity) gehören zur Variante. structure „parts“ = Artikel mit Stückliste, genau eine Variante. Leere Nummern vergibt CMX.' } : {}),
      };
    },
  },
  {
    name: 'list_records',
    title: 'Datensätze suchen',
    description: 'Listet Datensätze einer Art, optional mit Volltextsuche (z. B. Kundenname) und Filtern (Feld → Wert). Liefert höchstens 100 je Seite.',
    scope: 'read',
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: 'object',
      properties: {
        resource: RESOURCE_PROP(MCP_READ),
        search: { type: 'string', description: 'Suchtext' },
        filters: { type: 'object', additionalProperties: { type: 'string' }, description: 'Filter, z. B. { "contactId": "…", "status": "draft" }' },
        sort: { type: 'string' },
        direction: { type: 'string', enum: ['asc', 'desc'] },
        page: { type: 'integer', minimum: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 100 },
        includeArchived: { type: 'boolean' },
      },
      required: ['resource'],
      additionalProperties: false,
    },
    run: async (a, { call }) => {
      const r = resourceOf(a.resource, MCP_READ);
      const query: Record<string, string> = { page: String(Number(a.page) > 0 ? Number(a.page) : 1), pageSize: String(Math.min(100, Number(a.pageSize) > 0 ? Number(a.pageSize) : 25)) };
      if (typeof a.search === 'string' && a.search.trim()) query.q = a.search.trim().slice(0, 200);
      // KI verwechselt oft Feld und Richtung („sort: asc“) – dann nur die Richtung übernehmen
      if (typeof a.sort === 'string' && /^(asc|desc)$/i.test(a.sort)) {
        /* ohne Sortierfeld: Standardsortierung */
      } else if (typeof a.sort === 'string' && /^[a-zA-Z0-9_]{1,40}$/.test(a.sort)) {
        query.sort = a.sort;
        query.dir = a.direction === 'desc' ? 'desc' : 'asc';
      }
      if (a.includeArchived === true) query.archived = '1';
      if (isRecord(a.filters)) for (const [k, v] of Object.entries(a.filters).slice(0, 20)) if (/^[a-zA-Z0-9_]{1,40}$/.test(k) && typeof v === 'string') query[`f.${k}`] = v.slice(0, 200);
      try {
        return await call('GET', `/api/v1/${r}`, { query });
      } catch (e) {
        // unbekanntes Sortierfeld: ohne Sortierung erneut
        if (!query.sort) throw e;
        delete query.sort;
        delete query.dir;
        return call('GET', `/api/v1/${r}`, { query });
      }
    },
  },
  {
    name: 'get_record',
    title: 'Datensatz lesen',
    description: 'Liest einen Datensatz vollständig (inkl. version, die zum Ändern gebraucht wird).',
    scope: 'read',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: { resource: RESOURCE_PROP(MCP_READ), id: { type: 'string' } }, required: ['resource', 'id'], additionalProperties: false },
    run: async (a, { call }) => call('GET', `/api/v1/${resourceOf(a.resource, MCP_READ)}/${uuid(a.id, 'id')}`),
  },
  {
    name: 'create_record',
    title: 'Datensatz anlegen',
    description:
      'Legt einen Datensatz an (Felder siehe describe_resource). Rechnung: resource „receipts“, type „invoice“, area „sales“, contactId, positions (Artikel, Server und Instanzen nur mit ihrer ID, kein freier Text); status „draft“. Nummer, Bankverbindung-Standard und QR-Rechnung ergänzt CMX.',
    scope: 'write',
    inputSchema: { type: 'object', properties: { resource: RESOURCE_PROP(MCP_WRITE), data: { type: 'object' } }, required: ['resource', 'data'], additionalProperties: false },
    run: async (a, { call }) => {
      const r = resourceOf(a.resource, MCP_WRITE);
      if (!isRecord(a.data)) throw new ApiError('validation', 'Parameter „data“ muss ein Objekt sein.');
      const data = { ...a.data };
      if (r === 'receipts') {
        if (data.status === undefined) data.status = 'draft';
        if (!RECEIPT_STATUS_OK.has(String(data.status))) throw new ApiError('forbidden', 'Belege über den KI-Zugang nur als Entwurf oder zur Prüfung. Versenden bitte in CMX One.');
      }
      return call('POST', `/api/v1/${r}`, { body: { data, pendingLookups: [] } });
    },
  },
  {
    name: 'update_record',
    title: 'Datensatz ändern',
    description: 'Ändert einen Datensatz. Vorher get_record aufrufen und data vollständig mit den Änderungen sowie version übergeben (optimistische Sperre).',
    scope: 'write',
    inputSchema: {
      type: 'object',
      properties: { resource: RESOURCE_PROP(MCP_WRITE), id: { type: 'string' }, version: { type: 'integer', minimum: 1 }, data: { type: 'object' } },
      required: ['resource', 'id', 'version', 'data'],
      additionalProperties: false,
    },
    run: async (a, { call }) => {
      const r = resourceOf(a.resource, MCP_WRITE);
      const id = uuid(a.id, 'id');
      const version = Number(a.version);
      if (!Number.isInteger(version) || version < 1) throw new ApiError('validation', 'Parameter „version“ fehlt.');
      if (!isRecord(a.data)) throw new ApiError('validation', 'Parameter „data“ muss ein Objekt sein.');
      if (r === 'receipts') {
        const cur = (await call('GET', `/api/v1/receipts/${id}`)) as { status?: string };
        if (!RECEIPT_STATUS_OK.has(String(cur.status)) || (a.data.status !== undefined && !RECEIPT_STATUS_OK.has(String(a.data.status))))
          throw new ApiError('forbidden', 'Über den KI-Zugang lassen sich nur Belege im Entwurf oder zur Prüfung ändern.');
      }
      return call('PUT', `/api/v1/${r}/${id}`, { body: { data: a.data, pendingLookups: [] }, ifMatch: version });
    },
  },
  {
    name: 'list_websites',
    title: 'Websites',
    description: 'Alle Astro-Websites mit Kunde, Server, Domains, Repo und letzter Auslieferung. Nützlich, um zu sehen, auf welchem Server Platz ist.',
    scope: 'read',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: async (_a, { call }) => call('GET', '/api/v1/websites'),
  },
  {
    name: 'get_website',
    title: 'Website mit Auslieferungen',
    description: 'Eine Website mit Einstellungen (ohne Geheimnis-Werte) und den letzten Auslieferungen.',
    scope: 'read',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
    run: async (a, { call }) => {
      const id = uuid(a.id, 'id');
      const [website, settings, deploys] = await Promise.all([call('GET', `/api/v1/websites/${id}`), call('GET', `/api/v1/websites/${id}/settings`), call('GET', `/api/v1/websites/${id}/deploys`)]);
      return { website, settings, deploys };
    },
  },
  {
    name: 'create_website',
    title: 'Website anlegen',
    description:
      'Legt eine neue Astro-Website an: Instanz in CMX, Repo aus der Starter-Vorlage in Forgejo (Organisation je Kunde), CI-Geheimnis. Astro-Websites sind immer statisch. Vorher mit list_records (contacts, servers) Kunde und Server bestimmen.',
    scope: 'write',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Name, wird zum Repo-Namen' },
        domain: { type: 'string', description: 'Hauptdomain, z. B. www.beispiel.ch' },
        contactId: { type: 'string', description: 'Kunde (Kontakt-ID)' },
        serverId: { type: 'string', description: 'Hosting-Server (Server-ID)' },
      },
      required: ['name', 'domain'],
      additionalProperties: false,
    },
    run: async (a, { call }) =>
      call('POST', '/api/v1/websites', {
        body: {
          requestKey: `mcp-${randomUUID()}`,
          input: { name: str(a.name, 'name', 120), domain: str(a.domain, 'domain', 253), contactId: a.contactId ? uuid(a.contactId, 'contactId') : null, serverId: a.serverId ? uuid(a.serverId, 'serverId') : null },
        },
      }),
  },
  {
    name: 'preview_website_deploy',
    title: 'Auslieferung prüfen',
    description: 'Zeigt, was eine Auslieferung eines Commits bewirkt (Server, Domains, Art, Rücknahme) und liefert intentHash. Dem Menschen zeigen und Freigabe einholen, erst dann deploy_website.',
    scope: 'write',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, commit: { type: 'string' } }, required: ['id', 'commit'], additionalProperties: false },
    run: async (a, { call }) => call('POST', `/api/v1/websites/${uuid(a.id, 'id')}/deploys/preview`, { body: { commit: str(a.commit, 'commit', 64) } }),
  },
  {
    name: 'deploy_website',
    title: 'Website ausliefern',
    description: 'Liefert einen Commit aus (auch Rücknahme auf älteren Build). Nur nach preview_website_deploy und ausdrücklicher Freigabe durch den Menschen; intentHash aus der Vorschau übergeben.',
    scope: 'deploy',
    annotations: { destructiveHint: true },
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, commit: { type: 'string' }, intentHash: { type: 'string' } }, required: ['id', 'commit', 'intentHash'], additionalProperties: false },
    run: async (a, { call }) =>
      call('POST', `/api/v1/websites/${uuid(a.id, 'id')}/deploys`, { body: { commit: str(a.commit, 'commit', 64), intentHash: str(a.intentHash, 'intentHash', 128), requestKey: `mcp-${randomUUID()}` } }),
  },
  /* Hosting-Server (16.12.2026): vorbereiten, Instanzen anlegen, ausliefern, Rollback, Status; Entfernen nur anfragen */
  {
    name: 'prepare_server',
    title: 'Server vorbereiten (fortsetzen)',
    description:
      'Startet cmx-host-bootstrap.sh erneut bzw. setzt einen abgebrochenen Lauf fort. Nur für Server, deren Erstanmeldung bereits in CMX One erfolgt ist (das Kennwort gibt nur ein Mensch in der Oberfläche ein). Fortschritt mit server_hosting_status abfragen.',
    scope: 'deploy',
    annotations: { destructiveHint: false, idempotentHint: true },
    inputSchema: { type: 'object', properties: { serverId: { type: 'string' } }, required: ['serverId'], additionalProperties: false },
    run: async (a, { call }) => {
      const id = uuid(a.serverId, 'serverId');
      const h = (await call('GET', `/api/v1/servers/${id}/hosting`)) as { ipv6: string };
      const s = (await call('GET', `/api/v1/servers/${id}`)) as { sshUser: string };
      return call('POST', `/api/v1/servers/${id}/hosting/prepare`, { body: { ipv6: h.ipv6, username: s.sshUser || 'root', publicKeys: '' } });
    },
  },
  {
    name: 'server_hosting_status',
    title: 'Hosting-Status eines Servers',
    description: 'Zustand (none/running/ready/failed), capabilities und Schritte des letzten Vorbereitungslaufs.',
    scope: 'read',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: { serverId: { type: 'string' } }, required: ['serverId'], additionalProperties: false },
    run: async (a, { call }) => call('GET', `/api/v1/servers/${uuid(a.serverId, 'serverId')}/hosting`),
  },
  {
    name: 'create_instance_on_server',
    title: 'Instanz auf dem Server anlegen',
    description: 'Legt die Instanz (Typ Astro oder WordPress, Domain und Server am Datensatz) mit cmx-instance create an. Vorher zeigt die Domain per DNS auf den Server. Fortschritt mit instance_hosting_status.',
    scope: 'deploy',
    annotations: { idempotentHint: true },
    inputSchema: {
      type: 'object',
      properties: { instanceId: { type: 'string' }, aliases: { type: 'array', items: { type: 'string' }, maxItems: 10 }, php: { type: 'string', description: 'nur WordPress, z. B. 8.3' } },
      required: ['instanceId'],
      additionalProperties: false,
    },
    run: async (a, { call }) =>
      call('POST', `/api/v1/instances/${uuid(a.instanceId, 'instanceId')}/hosting/create`, { body: { ...(Array.isArray(a.aliases) ? { aliases: a.aliases.map((x) => str(x, 'aliases', 253)) } : {}), ...(a.php !== undefined ? { php: str(a.php, 'php', 5) } : {}) } }),
  },
  {
    name: 'deploy_instance',
    title: 'Astro-Instanz ausliefern',
    description: 'Holt das Build-Artefakt (.tar.zst aus der Forgejo-Registry) und liefert es mit cmx-instance deploy ohne Ausfall aus. Nur nach Freigabe durch den Menschen.',
    scope: 'deploy',
    annotations: { destructiveHint: true },
    inputSchema: { type: 'object', properties: { instanceId: { type: 'string' }, artifact: { type: 'string' } }, required: ['instanceId', 'artifact'], additionalProperties: false },
    run: async (a, { call }) => call('POST', `/api/v1/instances/${uuid(a.instanceId, 'instanceId')}/hosting/deploy`, { body: { artifact: str(a.artifact, 'artifact', 2048) } }),
  },
  {
    name: 'rollback_instance',
    title: 'Astro- oder WordPress-Instanz zurücksetzen',
    description: 'Schaltet auf das vorherige der letzten 5 Releases zurück (cmx-instance rollback). WordPress: nur das Theme, Inhalte der Seiten bleiben. Nur nach Freigabe durch den Menschen.',
    scope: 'deploy',
    annotations: { destructiveHint: true },
    inputSchema: { type: 'object', properties: { instanceId: { type: 'string' } }, required: ['instanceId'], additionalProperties: false },
    run: async (a, { call }) => call('POST', `/api/v1/instances/${uuid(a.instanceId, 'instanceId')}/hosting/rollback`, { body: {} }),
  },
  {
    name: 'instance_hosting_status',
    title: 'Status einer Instanz auf dem Server',
    description: 'Letzter Auftrag (Anlegen, Ausliefern, Rollback, Entfernen) mit Schritten; mit live=true zusätzlich cmx-instance status vom Server.',
    scope: 'read',
    annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: { instanceId: { type: 'string' }, live: { type: 'boolean' } }, required: ['instanceId'], additionalProperties: false },
    run: async (a, { call }) => {
      const id = uuid(a.instanceId, 'instanceId');
      const run = await call('GET', `/api/v1/instances/${id}/hosting`);
      return a.live === true ? { run, server: await call('GET', `/api/v1/instances/${id}/hosting/status`) } : run;
    },
  },
  {
    name: 'request_instance_removal',
    title: 'Entfernen einer Instanz anfragen',
    description: 'Entfernt NICHT selbst: legt eine Anfrage an, die ein Mensch in CMX One bestätigen muss (Backup, dann Entfernen).',
    scope: 'write',
    inputSchema: { type: 'object', properties: { instanceId: { type: 'string' } }, required: ['instanceId'], additionalProperties: false },
    run: async (a, { call }) => call('POST', `/api/v1/instances/${uuid(a.instanceId, 'instanceId')}/hosting/remove-request`, { body: {} }),
  }
];

export const INSTRUCTIONS =
  'CMX One ist die Verwaltung von Cloudmeister: Kontakte (Kunden), Belege (Offerten, Rechnungen mit Schweizer QR-Rechnung), Projekte, Tickets, Zeiterfassung, Server, Instanzen und Astro-Websites. ' +
  'Vor dem Anlegen die Felder mit describe_resource prüfen und Kunden/Server mit list_records suchen statt IDs zu raten. ' +
  'Rechnungen nur als Entwurf anlegen; Nummer, Bankverbindung und QR-Teil ergänzt CMX, versendet wird in CMX One. ' +
  'Auslieferungen nur nach preview_website_deploy und Freigabe des Menschen. Löschen ist über diese Schnittstelle nicht möglich; Instanzen vom Server entfernen nur per request_instance_removal (ein Mensch bestätigt). ' +
  'Das Kennwort der Erstanmeldung eines Servers gibt nur ein Mensch in CMX One ein.';

/* ------------------------------------------------------------------ JSON-RPC */
type Json = Record<string, unknown>;
const rpcResult = (id: unknown, result: unknown) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

function sendJson(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  const s = body === undefined ? '' : JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(s);
}

async function readBody(raw: IncomingMessage, max: number): Promise<string> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of raw) {
    n += (c as Buffer).length;
    if (n > max) throw new ApiError('validation', 'Anfrage zu gross.');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Interner Aufruf einer API-Route mit einem Benutzer (ohne Cookies/CSRF, gleiche Rechteprüfung wie die Oberfläche).
 * Genutzt vom KI-Zugang (MCP) und vom KI-Assistenten.
 * confirmed (Regel 182): heikle Aktionen nur, wenn die Person ihren Passkey bestätigt hat. Beim MCP-Zugang gilt der
 * API-Schlüssel mit Recht „deploy“ als Freigabe; einen Schlüssel zu erstellen verlangt den Passkey.
 */
export function internalCall(router: Router, keys: KeyRing, user: SessionUser, ip: string | null, confirmed: boolean): Ctx['call'] {
  return async (method, path, opts = {}) => {
    const m = router.match(method, path);
    if (!m || m === 'method' || m.route.opts.public) throw new ApiError('not_found', 'Unbekannte Adresse.');
    if (!confirmed && needsStepUp(m.route.opts, m.params)) throw confirmationRequired();
    const raw = { headers: opts.ifMatch !== undefined ? { 'if-match': String(opts.ifMatch) } : {}, socket: {} } as unknown as IncomingMessage;
    const req: Req = {
      raw,
      method,
      path,
      query: new URLSearchParams(opts.query ?? {}),
      params: m.params,
      cookies: {},
      ip,
      user,
      sessionId: null,
      sessionKind: null,
      sessionExpiresAt: null,
      confirmed: async () => confirmed,
      body: async () => structuredClone(opts.body),
      keys,
    };
    const out = await m.route.handler(req);
    if (out instanceof RawResponse) throw new ApiError('validation', 'Diese Antwort ist über den KI-Zugang nicht verfügbar.');
    return out;
  };
}

export interface McpDeps {
  db: Db;
  config: ServerConfig;
  router: Router;
  keys: KeyRing;
  log: (m: string) => void;
}

export function createMcpHandler({ db, config, router, keys, log }: McpDeps) {
  const makeCall = (auth: ApiKeyAuth, ip: string | null): Ctx['call'] => internalCall(router, keys, auth.user, ip, true);

  async function dispatch(msg: Json, auth: ApiKeyAuth, ip: string | null): Promise<Json | null> {
    const id = msg.id;
    const isNotification = id === undefined;
    const method = msg.method;
    if (msg.jsonrpc !== '2.0' || typeof method !== 'string') return isNotification ? null : rpcError(id, -32600, 'Ungültige Anfrage.');
    const params = isRecord(msg.params) ? msg.params : {};
    switch (method) {
      case 'initialize': {
        const asked = String(params.protocolVersion ?? '');
        const protocolVersion = (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(asked) ? asked : MCP_PROTOCOL_VERSIONS[0];
        return rpcResult(id, { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'cmx-one', title: 'CMX One', version: SERVER_VERSION }, instructions: INSTRUCTIONS });
      }
      case 'ping':
        return isNotification ? null : rpcResult(id, {});
      case 'tools/list':
        return rpcResult(id, {
          tools: TOOLS.filter((t) => RANK[auth.scope] >= RANK[t.scope]).map((t) => ({ name: t.name, title: t.title, description: t.description, inputSchema: t.inputSchema, ...(t.annotations ? { annotations: t.annotations } : {}) })),
        });
      case 'tools/call': {
        const tool = TOOLS.find((t) => t.name === params.name);
        if (!tool) return rpcError(id, -32602, `Unbekanntes Werkzeug: ${String(params.name)}`);
        if (RANK[auth.scope] < RANK[tool.scope]) return rpcResult(id, { isError: true, content: [{ type: 'text', text: `Der API-Schlüssel hat nur das Recht „${auth.scope}“; „${tool.name}“ braucht „${tool.scope}“.` }] });
        try {
          const out = await tool.run(isRecord(params.arguments) ? params.arguments : {}, { call: makeCall(auth, ip), auth });
          return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(out ?? { ok: true }) }], structuredContent: isRecord(out) ? out : { result: out ?? null } });
        } catch (e) {
          const err = e instanceof ApiError ? e : null;
          if (!err) log(`MCP ${tool.name}: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
          const text = err ? [err.message, ...(err.fieldErrors ?? []).map((f) => `${f.field}: ${f.message}`)].join('\n') : 'Interner Fehler.';
          return rpcResult(id, { isError: true, content: [{ type: 'text', text }] });
        }
      }
      default:
        if (method.startsWith('notifications/')) return null;
        return isNotification ? null : rpcError(id, -32601, `Methode nicht unterstützt: ${method}`);
    }
  }

  return async function handleMcp(raw: IncomingMessage, res: ServerResponse, ip: string | null): Promise<void> {
    const method = (raw.method ?? 'GET').toUpperCase();
    if (method !== 'POST') return sendJson(res, 405, rpcError(null, -32000, 'Nur POST (Streamable HTTP ohne SSE).'), { Allow: 'POST' });
    // Browser-Herkunft nie zulassen: MCP-Clients senden keinen Origin; Webseiten schon (DNS-Rebinding/CSRF)
    const origin = raw.headers.origin;
    if (origin && origin !== config.publicOrigin) return sendJson(res, 403, rpcError(null, -32000, 'Fremde Herkunft abgelehnt.'));
    if (apiKeyBlocked(ip)) return sendJson(res, 429, rpcError(null, -32000, 'Zu viele Fehlversuche. Bitte später erneut versuchen.'), { 'Retry-After': '900' });
    const h = String(raw.headers.authorization ?? '');
    const auth = h.startsWith('Bearer ') ? await authenticateApiKey(db, h.slice(7), ip) : null;
    if (!auth) return sendJson(res, 401, rpcError(null, -32001, 'API-Schlüssel fehlt oder ist ungültig.'), { 'WWW-Authenticate': 'Bearer realm="cmx-one"' });
    let msg: unknown;
    try {
      msg = JSON.parse(await readBody(raw, config.maxJsonBytes));
    } catch {
      return sendJson(res, 400, rpcError(null, -32700, 'JSON ungültig oder zu gross.'));
    }
    if (Array.isArray(msg)) return sendJson(res, 400, rpcError(null, -32600, 'Stapelanfragen werden nicht unterstützt.'));
    if (!isRecord(msg)) return sendJson(res, 400, rpcError(null, -32600, 'Ungültige Anfrage.'));
    const out = await dispatch(msg, auth, ip);
    if (out === null) {
      res.writeHead(202, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    sendJson(res, 200, out, { 'Mcp-Protocol-Version': MCP_PROTOCOL_VERSIONS[0] });
  };
}
