/**
 * Produktiver HTTP-Adapter (Vertrag: packages/contracts/src/api.ts, REST-Abbildung dort dokumentiert).
 * Backend folgt in Phase 4, Pocket ID/OIDC in Phase 5. Bis dahin liefert jeder Aufruf `unavailable`.
 * Sicherheit: Cookies (HttpOnly, SameSite=Strict) für die Sitzung, CSRF-Token im Header, If-Match für Versionen.
 */
import { ApiError, type ApiErrorCode, type CmxApi, type ListQuery, type ResourceService } from '@cmx/contracts';

const BASE = '/api/v1';

function csrfToken(): string {
  const m = document.cookie.match(/(?:^|; )cmx_csrf=([^;]+)/);
  return m ? decodeURIComponent(m[1]!) : '';
}

async function call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'X-CSRF-Token': csrfToken() } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError('unavailable', 'Der Server ist nicht erreichbar.');
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as { code?: ApiErrorCode; message?: string; fieldErrors?: { field: string; message: string }[] } | null;
  if (!res.ok) {
    const code: ApiErrorCode =
      data?.code ?? (res.status === 401 ? 'unauthenticated' : res.status === 403 ? 'forbidden' : res.status === 404 ? 'not_found' : res.status === 409 ? 'conflict' : res.status === 422 ? 'validation' : res.status >= 500 ? 'internal' : 'internal');
    throw new ApiError(code, data?.message ?? `Fehler ${res.status}`, data?.fieldErrors ?? []);
  }
  return data as T;
}

const qs = (q: ListQuery) => {
  const p = new URLSearchParams({ page: String(q.page), pageSize: String(q.pageSize) });
  if (q.sort) (p.set('sort', q.sort.field), p.set('dir', q.sort.direction));
  if (q.search) p.set('q', q.search);
  if (q.includeArchived) p.set('archived', '1');
  for (const [k, v] of Object.entries(q.filters ?? {})) if (v) p.set(`f.${k}`, v);
  return p.toString();
};

function resource<T, I>(name: string): ResourceService<T, I> {
  return {
    list: (q) => call('GET', `/${name}?${qs(q)}`),
    get: (id) => call('GET', `/${name}/${encodeURIComponent(id)}`),
    save: (cmd) =>
      cmd.id
        ? call('PUT', `/${name}/${encodeURIComponent(cmd.id)}`, { data: cmd.data, pendingLookups: cmd.pendingLookups ?? [] }, cmd.expectedVersion !== undefined ? { 'If-Match': String(cmd.expectedVersion) } : {})
        : call('POST', `/${name}`, { data: cmd.data, pendingLookups: cmd.pendingLookups ?? [] }),
    remove: (id, v) => call('DELETE', `/${name}/${encodeURIComponent(id)}`, undefined, v !== undefined ? { 'If-Match': String(v) } : {}),
    restore: (id) => call('POST', `/${name}/${encodeURIComponent(id)}/restore`),
    setArchived: (id, archived) => call('POST', `/${name}/${encodeURIComponent(id)}/archive`, { archived }),
    duplicate: (id) => call('POST', `/${name}/${encodeURIComponent(id)}/duplicate`),
  };
}

export function createHttpApi(): CmxApi {
  return {
    kind: 'http',
    auth: {
      session: async () => {
        try {
          return await call('GET', '/session');
        } catch (e) {
          if (e instanceof ApiError && e.code === 'unauthenticated') return null;
          throw e;
        }
      },
      login: async () => {
        // OIDC Authorization Code + PKCE läuft serverseitig (Phase 5). Kein clientseitiger Fallback.
        window.location.assign('/auth/login');
        return new Promise(() => {});
      },
      logout: async () => {
        await call('POST', '/session/logout');
        window.location.assign('/');
      },
    },
    users: { list: () => call('GET', '/users') },
    contacts: { ...resource('contacts'), recordVideoConference: (id, startedAt, durationMinutes) => call('POST', `/contacts/${id}/video-conference`, { startedAt, durationMinutes }) },
    articles: resource('articles'),
    receipts: resource('receipts'),
    bankAccounts: resource('bank-accounts'),
    transactions: { ...resource('transactions'), imports: () => call('GET', '/transactions/imports'), importCamt: (fileName) => call('POST', '/transactions/imports', { fileName }) },
    inventory: resource('inventory'),
    devices: resource('inventory-devices'),
    handovers: resource('inventory-handovers'),
    files: {
      ...resource('files'),
      upload: async () => {
        throw new ApiError('unavailable', 'Datei-Upload wird mit dem Backend (Phase 4) bereitgestellt.');
      },
    },
    vault: { state: () => call('GET', '/vault'), setup: (p) => call('POST', '/vault/setup', { passphrase: p }), unlock: (p) => call('POST', '/vault/unlock', { passphrase: p }), lock: () => call('POST', '/vault/lock') },
    projects: resource('projects'),
    tasks: resource('tasks'),
    tickets: resource('tickets'),
    servers: resource('servers'),
    instances: resource('instances'),
    snippets: resource('snippets'),
    sshKeys: resource('ssh-keys'),
    lookups: {
      list: (type) => call('GET', `/lookups?type=${encodeURIComponent(type)}`),
      all: () => call('GET', '/lookups'),
      create: (type, label) => call('POST', '/lookups', { type, label }),
      rename: (id, label) => call('PATCH', `/lookups/${id}`, { label }),
      remove: (id) => call('DELETE', `/lookups/${id}`),
    },
    customFields: { list: (m) => call('GET', `/custom-fields?module=${m}`), save: (d) => call(d.id ? 'PUT' : 'POST', d.id ? `/custom-fields/${d.id}` : '/custom-fields', d), remove: (id) => call('DELETE', `/custom-fields/${id}`) },
    settings: { get: () => call('GET', '/settings'), update: (p) => call('PATCH', '/settings', p) },
    preferences: { get: () => call('GET', '/me/preferences'), update: (p) => call('PATCH', '/me/preferences', p) },
    notifications: { list: () => call('GET', '/me/notifications'), markRead: (id) => call('POST', `/me/notifications/${id}/read`) },
    search: (q) => call('GET', `/search?q=${encodeURIComponent(q)}`),
    audit: (entity, id) => call('GET', `/audit?${new URLSearchParams({ ...(entity ? { entity } : {}), ...(id ? { id } : {}) })}`),
    trash: { list: () => call('GET', '/trash'), restore: (e, id) => call('POST', `/trash/${e}/${id}/restore`), purge: (e, id) => call('DELETE', `/trash/${e}/${id}`) },
    portability: { exportCsv: (r) => call('GET', `/export/${r}.csv`), importCsv: (r, content) => call('POST', `/import/${r}.csv`, { content }) },
    integrations: { status: () => call('GET', '/integrations/status') },
    backup: { overview: () => call('GET', '/backup'), runNow: () => call('POST', '/backup/run') },
  };
}
