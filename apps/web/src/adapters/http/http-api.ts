/**
 * Produktiver HTTP-Adapter (Vertrag: packages/contracts/src/api.ts, REST-Abbildung dort dokumentiert).
 * Backend: apps/server (Phase 4). Anmeldung über Pocket ID/OIDC folgt in Phase 5.
 * Sicherheit: Cookies (HttpOnly, SameSite=Strict) für die Sitzung, CSRF-Token im Header, If-Match für Versionen.
 */
import { ApiError, type AiAnalysis, type ArticlePageCode, type ApiErrorCode, type BusinessCard, type CmxApi, type DeliveryRule, type FileRecord, type ListQuery, type ResourceService, type ServerPorts, type TicketPrep, base64ToBytes, bytesToBase64 } from '@cmx/contracts';

export interface HttpApiOptions {
  /** Basis-URL ohne /api/v1 (Browser: gleiche Herkunft → ''). */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** CSRF-Token (Browser: aus Cookie cmx_csrf). */
  csrf?: () => string;
  /** Weiterleitung (Browser: window.location.assign). */
  navigate?: (url: string) => void;
  /** Regel 182: Passkey nochmals verlangen; `check` fragt den Server, ob die Bestätigung vorliegt. false = abgebrochen */
  confirm?: (check: () => Promise<boolean>) => Promise<boolean>;
}

function cookieCsrf(): string {
  if (typeof document === 'undefined') return '';
  const m = document.cookie.match(/(?:^|; )cmx_csrf=([^;]+)/);
  return m ? decodeURIComponent(m[1]!) : '';
}

function errorFrom(status: number, data: { code?: ApiErrorCode; message?: string; fieldErrors?: { field: string; message: string }[] } | null): ApiError {
  const code: ApiErrorCode =
    data?.code ?? (status === 401 ? 'unauthenticated' : status === 403 ? 'forbidden' : status === 404 ? 'not_found' : status === 409 ? 'conflict' : status === 422 ? 'validation' : status === 503 ? 'unavailable' : 'internal');
  return new ApiError(code, data?.message ?? `Fehler ${status}`, data?.fieldErrors ?? []);
}

export function createHttpApi(opts: HttpApiOptions = {}): CmxApi {
  const BASE = `${opts.baseUrl ?? ''}/api/v1`;
  const doFetch = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const csrfToken = opts.csrf ?? cookieCsrf;
  const navigate = opts.navigate ?? ((url: string) => window.location.assign(url));

  /** API-Schlüssel der Frontend-Dienste → Ressourcenname auf dem Server */
  const SERVER_RESOURCE: Record<string, string> = { bankAccounts: 'bank-accounts', devices: 'inventory-devices', handovers: 'inventory-handovers', sshKeys: 'ssh-keys', timeEntries: 'time-entries', workItems: 'work-items' };

  const isConfirmed = () => send<{ confirmed: boolean }>('GET', '/session/confirmation').then((r) => r.confirmed);
  async function askConfirmation(): Promise<void> {
    if (!(await opts.confirm!(isConfirmed))) throw new ApiError('confirmation_required', 'Nicht mit Passkey bestätigt. Es wurde nichts ausgeführt.');
  }
  /** Heikle Aktion (Regel 182): nach der Bestätigung dieselbe Anfrage nochmals; der Server hat die erste nicht ausgeführt */
  async function withConfirmation<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (e) {
      if (!opts.confirm || !(e instanceof ApiError) || e.code !== 'confirmation_required') throw e;
    }
    await askConfirmation();
    return run();
  }

  const call = <T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> => withConfirmation(() => send<T>(method, path, body, headers));

  async function send<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    let res: Response;
    try {
      res = await doFetch(`${BASE}${path}`, {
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
      const err = errorFrom(res.status, data);
      if (err.code === 'unauthenticated' && path !== '/session' && path !== '/session/logout') sessionExpired();
      throw err;
    }
    return data as T;
  }

  /** Sitzung abgelaufen (16.12.2026): einmal zur Anmeldung weiterleiten, danach zurück an dieselbe Stelle.
   *  Vorher blieb nur „Sitzung abgelaufen“ mit „Erneut versuchen“ stehen – ohne Weg zur Anmeldung. */
  let redirecting = false;
  function sessionExpired() {
    if (redirecting || opts.fetch) return; // in Tests mit eigenem fetch nicht umleiten
    redirecting = true;
    navigate(`${opts.baseUrl ?? ''}/auth/login${typeof location !== 'undefined' && location.hash ? `?returnTo=${encodeURIComponent(location.hash)}` : ''}`);
  }

  /** Datei laden (ZIP, XML); der Dateiname kommt vom Server */
  const zipDownload = (path: string, fallback: string, body?: unknown) => withConfirmation(() => fetchZip(path, fallback, body));
  async function fetchZip(path: string, fallback: string, body?: unknown): Promise<{ fileName: string; blob: Blob }> {
    let res: Response;
    try {
      res = await doFetch(`${BASE}${path}`, body === undefined ? { credentials: 'same-origin' } : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken() }, body: JSON.stringify(body) });
    } catch {
      throw new ApiError('unavailable', 'Der Server ist nicht erreichbar.');
    }
    if (!res.ok) throw errorFrom(res.status, await res.json().catch(() => null));
    return { fileName: /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallback, blob: await res.blob() };
  }

  /** Upload als Rohdaten-Stream: im Browser per XHR (Fortschritt + Abbruch), sonst per fetch. */
  async function upload(file: File, meta: { id?: string; area?: string; folderId?: string | null; tagIds?: string[]; links?: string[] }, onProgress?: (pct: number) => void, signal?: AbortSignal): Promise<FileRecord> {
    const p = new URLSearchParams();
    if (meta.id) p.set('id', meta.id);
    if (meta.area) p.set('area', meta.area);
    if (meta.folderId) p.set('folderId', meta.folderId);
    for (const t of meta.tagIds ?? []) p.append('tag', t);
    for (const l of meta.links ?? []) p.append('link', l);
    return rawUpload<FileRecord>(`${BASE}/files/upload?${p}`, file, onProgress, signal);
  }

  async function rawUpload<T>(url: string, file: File, onProgress?: (pct: number) => void, signal?: AbortSignal, extra: Record<string, string> = {}, method: 'POST' | 'PUT' = 'POST'): Promise<T> {
    const headers: Record<string, string> = { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name), 'X-CSRF-Token': csrfToken(), Accept: 'application/json', ...extra };
    if (!opts.fetch && typeof XMLHttpRequest !== 'undefined') {
      return new Promise<T>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open(method, url);
        xhr.withCredentials = true;
        for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
        xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
        xhr.onload = () => {
          let data: unknown = null;
          try {
            data = JSON.parse(xhr.responseText);
          } catch {
            /* leer */
          }
          if (xhr.status >= 200 && xhr.status < 300) resolve(data as T);
          else reject(errorFrom(xhr.status, data as never));
        };
        xhr.onerror = () => reject(new ApiError('unavailable', 'Der Server ist nicht erreichbar.'));
        xhr.onabort = () => reject(new ApiError('unavailable', 'Upload abgebrochen.'));
        signal?.addEventListener('abort', () => xhr.abort());
        onProgress?.(0);
        xhr.send(file);
      });
    }
    onProgress?.(0);
    let res: Response;
    try {
      res = await doFetch(url, { method, credentials: 'same-origin', headers, body: file, signal });
    } catch {
      throw new ApiError('unavailable', signal?.aborted ? 'Upload abgebrochen.' : 'Der Server ist nicht erreichbar.');
    }
    const data = await res.json().catch(() => null);
    if (!res.ok) throw errorFrom(res.status, data);
    onProgress?.(100);
    return data as T;
  }

  const qs = (q: ListQuery) => {
    const p = new URLSearchParams({ page: String(q.page), pageSize: String(q.pageSize) });
    if (q.sort) (p.set('sort', q.sort.field), p.set('dir', q.sort.direction));
    if (q.search) p.set('q', q.search);
    if (q.archivedOnly) p.set('archived', 'only');
    else if (q.includeArchived) p.set('archived', '1');
    for (const [k, v] of Object.entries(q.filters ?? {})) if (v) p.set(`f.${k}`, v);
    if (q.orFilters?.length) p.set('or', q.orFilters.join(','));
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
        navigate(`${opts.baseUrl ?? ''}/auth/login${typeof location !== 'undefined' && location.hash ? `?returnTo=${encodeURIComponent(location.hash)}` : ''}`);
        return new Promise(() => {});
      },
      logout: async () => {
        // Abgelaufene Sitzung: Abmelden scheitert am Server, trotzdem zur Anmeldung (sonst tut der Knopf nichts)
        // Laufende Abrufe bekommen nach dem Abmelden 401: keine Umleitung „Sitzung abgelaufen“ mehr (die meldete in
        // der Entwicklung sofort wieder an und liess den Abmelden-Knopf ab und zu wirkungslos erscheinen)
        redirecting = true;
        const r = await call<{ redirect?: string | null } | undefined>('POST', '/session/logout').catch(() => undefined);
        // Zentrale Abmeldung bei Pocket ID, falls angeboten; sonst zurück zur Anmeldung.
        // Danach nicht weiterlaufen: eine weitere Navigation der App würde die Abmeldung bei Pocket ID abbrechen.
        navigate(r?.redirect ?? `${opts.baseUrl ?? ''}/`);
        if (!opts.fetch) await new Promise(() => {});
      },
    },
    users: { list: () => call('GET', '/users') },
    contacts: {
      ...resource('contacts'),
      recordVideoConference: (id, startedAt, durationMinutes) => call('POST', `/contacts/${id}/video-conference`, { startedAt, durationMinutes }),
      duplicates: () => call('GET', '/contacts/duplicates'),
      people: (orgId) => call('GET', `/contacts/${orgId}/people`),
      setPeople: (orgId, personIds) => call('PUT', `/contacts/${orgId}/people`, { personIds }),
      merge: ({ keepId, expectedVersion, removeId, data, pendingLookups }) => call('POST', `/contacts/${keepId}/merge`, { removeId, expectedVersion, data, pendingLookups: pendingLookups ?? [] }),
      netscan: (id, file) => rawUpload(`${BASE}/contacts/${encodeURIComponent(id)}/netscan`, file),
      report: (id) => call('POST', `/contacts/${encodeURIComponent(id)}/report`, {}),
      reportSettings: (id) => call('GET', `/contacts/${encodeURIComponent(id)}/report-settings`),
      setReportSettings: (id, input) => call('PUT', `/contacts/${encodeURIComponent(id)}/report-settings`, input),
      sendReport: (id) => call('POST', `/contacts/${encodeURIComponent(id)}/report/send`, {}),
    },
    articles: resource('articles'),
    receipts: {
      ...resource('receipts'),
      duplicateAs: (id, types) => call('POST', `/receipts/${encodeURIComponent(id)}/duplicate-as`, { types }),
    },
    budgetItems: resource('budgetItems'),
    budgetBookings: { list: () => call('GET', '/budget-bookings'), save: (id, input) => call('PUT', `/budget-bookings/${encodeURIComponent(id)}`, input) },
    agreements: { ...resource('agreements'), invoiceNow: (id) => call('POST', `/agreement-billing/${encodeURIComponent(id)}/invoice`), invoices: (id) => call('GET', `/agreement-billing/${encodeURIComponent(id)}/invoices`) },
    handbooks: { list: () => call('GET', '/handbooks'), viewed: (id) => call('POST', `/handbooks/${encodeURIComponent(id)}/view`) },
    knowledge: { ...resource('knowledge'), info: () => call('GET', '/knowledge-info') },
    slaTimes: { list: () => call('GET', '/sla-times'), save: (id, times) => call('PUT', `/sla-times/${encodeURIComponent(id)}`, { times }) },
    slaCalendar: { get: () => call('GET', '/sla-calendar'), save: (c) => call('PUT', '/sla-calendar', c) },
    bankAccounts: resource('bank-accounts'),
    transactions: { ...resource('transactions'), imports: () => call('GET', '/transactions/imports'), importCamt: async (file) => call('POST', '/transactions/imports', { fileName: file.name, content: await file.text() }), previewCamt: async (file) => call('POST', '/transactions/imports/preview', { fileName: file.name, content: await file.text() }) },
    paymentOrders: {
      candidates: () => call('GET', '/payment-orders/candidates'),
      list: () => call('GET', '/payment-orders'),
      create: (input) => call('POST', '/payment-orders', input),
      file: (id) => zipDownload(`/payment-orders/${encodeURIComponent(id)}/file`, 'Zahlung.xml'),
      release: (id, receiptIds) => call('POST', `/payment-orders/${encodeURIComponent(id)}/release`, { receiptIds }),
    },
    bookkeeping: {
      yearZip: (year) => zipDownload(`/bookkeeping/${year}`, `Buchhaltung ${year}.zip`),
      settings: () => call('GET', '/accounting/settings'),
      saveSettings: (input) => call('PUT', '/accounting/settings', input),
      status: (year) => call('GET', `/accounting/status/${year}`),
      exportFile: (year, scope) => zipDownload(`/accounting/export/${year}`, `Buchhaltung ${year}.zip`, { scope }),
      bexioConnect: () => call('POST', '/accounting/bexio/connect', {}),
      bexioDisconnect: () => call('POST', '/accounting/bexio/disconnect', {}),
      bexioTransfer: (year) => call('POST', `/accounting/bexio/transfer/${year}`, {}),
    },
    receiptInboxes: {
      list: () => call('GET', '/receipt-inboxes'),
      defaults: () => call('GET', '/receipt-inboxes/defaults'),
      save: (id, input) => (id ? call('PUT', `/receipt-inboxes/${encodeURIComponent(id)}`, input) : call('POST', '/receipt-inboxes', input)),
      remove: async (id) => void (await call('DELETE', `/receipt-inboxes/${encodeURIComponent(id)}`)),
    },
    inventory: resource('inventory'),
    deviceWatch: {
      get: (id) => call('GET', `/inventory/${encodeURIComponent(id)}/watch`),
      link: (id) => call('POST', `/inventory/${encodeURIComponent(id)}/watch/link`),
      separate: (id, separated) => call('POST', `/inventory/${encodeURIComponent(id)}/watch/network`, { separated }),
      end: (id) => call('POST', `/inventory/${encodeURIComponent(id)}/watch/end`),
    },
    devices: resource('inventory-devices'),
    handovers: resource('inventory-handovers'),
    files: {
      ...resource('files'),
      upload: (file, meta, onProgress, signal) => upload(file, meta, onProgress, signal),
      move: (ids, folderId) => call('POST', '/files-move', { ids, folderId }),
      content: async (id) => {
        let res: Response;
        try {
          res = await doFetch(`${BASE}/files/${encodeURIComponent(id)}/content`, { credentials: 'same-origin' });
        } catch {
          throw new ApiError('unavailable', 'Der Server ist nicht erreichbar.');
        }
        if (!res.ok) throw errorFrom(res.status, await res.json().catch(() => null));
        return res.blob();
      },
      replaceContent: (id, file, expectedVersion, onProgress, signal) => rawUpload(`${BASE}/files/${encodeURIComponent(id)}/content`, file, onProgress, signal, { 'If-Match': String(expectedVersion) }, 'PUT'),
      revisions: (id) => call('GET', `/files/${encodeURIComponent(id)}/revisions`),
      revisionContent: async (id, revision) => {
        let res: Response;
        try {
          res = await doFetch(`${BASE}/files/${encodeURIComponent(id)}/revisions/${revision}/content`, { credentials: 'same-origin' });
        } catch {
          throw new ApiError('unavailable', 'Der Server ist nicht erreichbar.');
        }
        if (!res.ok) throw errorFrom(res.status, await res.json().catch(() => null));
        return res.blob();
      },
      restoreRevision: (id, revision, expectedVersion) => call('POST', `/files/${encodeURIComponent(id)}/revisions/${revision}/restore`, { expectedVersion }),
      processing: (id) => call('GET', `/files/${encodeURIComponent(id)}/processing`),
      releaseVirus: (id) => call('POST', `/files/${encodeURIComponent(id)}/release-virus`),
      reprocess: (id, forceOcr) => call('POST', `/files/${encodeURIComponent(id)}/processing`, { forceOcr: !!forceOcr }),
    },
    siteGeneration: {
      brief: (id) => call('GET', `/instances/${encodeURIComponent(id)}/site-brief`),
      saveBrief: (id, input) => call('PUT', `/instances/${encodeURIComponent(id)}/site-brief`, input),
      uploadImage: (id, file) => rawUpload(`${BASE}/instances/${encodeURIComponent(id)}/site-brief/images`, file),
      imageUrl: (id, image) => `${BASE}/instances/${encodeURIComponent(id)}/site-brief/images/${encodeURIComponent(image)}`,
      info: (id) => call('GET', `/instances/${encodeURIComponent(id)}/generation`),
      preview: (id) => call('GET', `/instances/${encodeURIComponent(id)}/generation/preview`),
      start: (id, input) => call('POST', `/instances/${encodeURIComponent(id)}/generation`, input),
      cancel: (id) => call('POST', `/instances/${encodeURIComponent(id)}/generation/cancel`, {}),
    },
    claude: {
      settings: () => call('GET', '/claude/settings'),
      saveSettings: (input) => call('PUT', '/claude/settings', input),
      check: () => call('POST', '/claude/check'),
    },
    netscan: { overview: () => call('GET', '/netscan') },
    sitescans: {
      ...resource('sitescans'),
      status: (id) => call('GET', `/sitescans/${encodeURIComponent(id)}/status`),
      start: (id) => call('POST', `/sitescans/${encodeURIComponent(id)}/start`),
      confirm: (id, x) => call('POST', `/sitescans/${encodeURIComponent(id)}/confirm`, x),
      send: (id, via, to) => call('POST', `/sitescans/${encodeURIComponent(id)}/send`, { via, to }),
      createReceipt: (id) => call('POST', `/sitescans/${encodeURIComponent(id)}/receipt`),
    },
    netscans: {
      ...resource('netscans'),
      status: (id) => call('GET', `/netscans/${encodeURIComponent(id)}/status`),
      targets: (contactId) => call('GET', `/netscan/targets/${encodeURIComponent(contactId)}`),
      send: (id, via, to) => call('POST', `/netscans/${encodeURIComponent(id)}/send`, { via, to }),
      newLink: (id) => call('POST', `/netscans/${encodeURIComponent(id)}/link`),
      upload: (id, file) => rawUpload(`${BASE}/netscans/${encodeURIComponent(id)}/result`, file),
      createReceipt: (id) => call('POST', `/netscans/${encodeURIComponent(id)}/receipt`),
    },
    scanConsents: { revoke: (id) => call('POST', `/scan-consents/${encodeURIComponent(id)}/revoke`) },
    mailscans: { ...resource('mailscans'), status: (id) => call('GET', `/mailscans/${encodeURIComponent(id)}/status`) },
    webscans: {
      ...resource('webscans'),
      status: (id) => call('GET', `/webscans/${encodeURIComponent(id)}/status`),
      check: (id) => call('POST', `/webscans/${encodeURIComponent(id)}/check`),
      sendConsent: (id, via, to) => call('POST', `/webscans/${encodeURIComponent(id)}/consent`, { via, to }),
      start: (id) => call('POST', `/webscans/${encodeURIComponent(id)}/start`),
      send: (id, via, to) => call('POST', `/webscans/${encodeURIComponent(id)}/send`, { via, to }),
      createReceipt: (id) => call('POST', `/webscans/${encodeURIComponent(id)}/receipt`),
      setup: () => call('GET', '/webscan/setup'),
      addScanner: (input) => call('POST', '/webscan/scanner', input),
    },
    sms: {
      settings: () => call('GET', '/sms/settings'),
      saveSettings: (input) => call('PUT', '/sms/settings', input),
      check: () => call('POST', '/sms/check'),
      send: (input) => call('POST', '/sms/send', input),
      outbox: () => call('GET', '/sms/outbox'),
    },
    shop: {
      settings: () => call('GET', '/shop-settings'),
      saveSettings: (input) => call('PUT', '/shop-settings', input),
      order: (id) => call('GET', `/receipts/${encodeURIComponent(id)}/shop-order`),
      setDelivered: (id, delivered) => call('PUT', `/receipts/${encodeURIComponent(id)}/shop-order`, { delivered }),
    },
    payrexx: {
      settings: () => call('GET', '/payrexx-settings'),
      saveSecret: (input) => call('PUT', '/payrexx-settings', input),
      saveLook: (input) => call('PUT', '/payrexx-settings/look', input),
      check: () => call('POST', '/payrexx-settings/check'),
      link: (receiptId) => call('GET', `/receipts/${encodeURIComponent(receiptId)}/payrexx-link`),
    },
    alarms: {
      settings: () => call('GET', '/alarms/settings'),
      saveSettings: (input) => call('PUT', '/alarms/settings', input),
      test: (channel) => call('POST', '/alarms/test', { channel }),
      keys: () => call('GET', '/alarms/keys'),
      createKey: (label, source) => call('POST', '/alarms/keys', { label, source }),
      revokeKey: (id) => call('DELETE', `/alarms/keys/${encodeURIComponent(id)}`),
      incidents: () => call('GET', '/alarms/incidents'),
    },
    remoteSupport: { info: () => call('GET', '/remote-support') },
    hostSecurity: {
      status: (id) => call('GET', `/servers/${encodeURIComponent(id)}/security`),
      refresh: (id) => call('POST', `/servers/${encodeURIComponent(id)}/security/refresh`),
      jobs: (id) => call('GET', `/servers/${encodeURIComponent(id)}/jobs`),
      job: (id) => call('GET', `/server-jobs/${encodeURIComponent(id)}`),
      cancel: (id) => call('POST', `/server-jobs/${encodeURIComponent(id)}/cancel`),
      containers: (id) => call('GET', `/servers/${encodeURIComponent(id)}/containers`),
      refreshContainers: (id) => call('POST', `/servers/${encodeURIComponent(id)}/containers/refresh`),
      previewRepair: (id, containerId) => call('POST', `/servers/${encodeURIComponent(id)}/repair/preview`, { containerId }),
      repair: (id, containerId, window, intentHash, requestKey) => call('POST', `/servers/${encodeURIComponent(id)}/repair`, { containerId, window, intentHash, requestKey }),
      site: (id) => call('GET', `/instances/${encodeURIComponent(id)}/security`),
      savePolicy: (id, policy, expectedVersion) => call('PUT', `/instances/${encodeURIComponent(id)}/security/policy`, { policy, expectedVersion }),
      previewPolicy: (id) => call('POST', `/instances/${encodeURIComponent(id)}/security/preview`),
      applyPolicy: (id, intentHash, requestKey) => call('POST', `/instances/${encodeURIComponent(id)}/security/apply`, { intentHash, requestKey }),
      actions: (id) => call('GET', `/servers/${encodeURIComponent(id)}/host-actions`),
      runAction: (id, action) => call('POST', `/servers/${encodeURIComponent(id)}/host-actions`, { action }),
      ports: (id) => call('GET', `/servers/${encodeURIComponent(id)}/ports`),
      decidePort: (id, port, allow) => call('POST', `/servers/${encodeURIComponent(id)}/ports`, { port, allow }),
      ticketPorts: async (id) => (await call<{ item: ServerPorts | null }>('GET', `/tickets/${encodeURIComponent(id)}/ports`)).item,
    },
    wordpress: {
      site: (id) => call('GET', `/instances/${encodeURIComponent(id)}/wordpress`),
      refresh: (id) => call('POST', `/instances/${encodeURIComponent(id)}/wordpress/refresh`),
      update: (id, input) => call('POST', `/instances/${encodeURIComponent(id)}/wordpress/update`, input),
      restore: (id, snapshot) => call('POST', `/instances/${encodeURIComponent(id)}/wordpress/restore`, { snapshot }),
      scan: (id) => call('POST', `/instances/${encodeURIComponent(id)}/wordpress/scan`),
      login: (id, renew) => call('POST', `/instances/${encodeURIComponent(id)}/wordpress/login`, { renew: renew === true }),
      setReportEmail: (id, email) => call('PUT', `/instances/${encodeURIComponent(id)}/wordpress/report-email`, { email }),
      report: (id, month) => call('POST', `/instances/${encodeURIComponent(id)}/wordpress/report`, month ? { month } : {}),
      overview: () => call('GET', '/wordpress/overview'),
      template: () => call('GET', '/wordpress/template'),
      saveTemplate: (t) => call('PUT', '/wordpress/template', t),
      searchPlugins: (q) => call('GET', `/wordpress/plugins?q=${encodeURIComponent(q)}`),
    },
    platform: {
      overview: () => call('GET', '/platform'),
      sync: () => call('POST', '/platform/sync'),
      preview: (id) => call('POST', `/platform/services/${encodeURIComponent(id)}/preview`),
      check: (id, intentHash, requestKey) => call('POST', `/platform/services/${encodeURIComponent(id)}/checks`, { intentHash, requestKey }),
      actions: () => call('GET', '/platform/actions'),
      cancel: (id) => call('POST', `/platform/actions/${encodeURIComponent(id)}/cancel`),
      previewRun: () => call('POST', '/platform/runs/preview'),
      startRun: (previewHash, serviceIds, requestKey) => call('POST', '/platform/runs', { previewHash, serviceIds, requestKey }),
      runs: () => call('GET', '/platform/runs'),
      resumeRun: (id) => call('POST', `/platform/runs/${encodeURIComponent(id)}/resume`),
      grants: () => call('GET', '/platform/support-grants'),
      createGrant: (input) => call('POST', '/platform/support-grants', input),
      revokeGrant: (id) => call('POST', `/platform/support-grants/${encodeURIComponent(id)}/revoke`),
      report: () => call('GET', '/platform/report'),
      reportCsv: () => call('GET', '/platform/report.csv'),
    },
    terminal: {
      status: () => call('GET', '/terminal/status'),
      open: (kind, id) => call('POST', `/terminal/${kind}/${encodeURIComponent(id)}/open`),
      snippets: (kind, id) => call('GET', `/terminal/${kind}/${encodeURIComponent(id)}/snippets`),
      execute: (kind, id, snippetId, contentSha256) => call('POST', `/terminal/${kind}/${encodeURIComponent(id)}/executions`, { snippetId, contentSha256 }),
      execution: (id) => call('GET', `/terminal/executions/${encodeURIComponent(id)}`),
      executions: (kind, id) => call('GET', `/terminal/${kind}/${encodeURIComponent(id)}/executions`),
    },
    appPasswords: {
      list: () => call('GET', '/me/app-passwords'),
      create: (label) => call('POST', '/me/app-passwords', { label }),
      revoke: (id) => call('DELETE', `/me/app-passwords/${encodeURIComponent(id)}`),
    },
    siteBackups: {
      server: (serverId) => call('GET', `/servers/${encodeURIComponent(serverId)}/site-backups`),
    },
    monitor: {
      overview: () => call('GET', '/monitor/overview'),
      detail: (key) => call('GET', `/monitor/sources/${encodeURIComponent(key)}`),
    },
    apiKeys: {
      list: () => call('GET', '/me/api-keys'),
      create: (input) => call('POST', '/me/api-keys', input),
      revoke: (id) => call('DELETE', `/me/api-keys/${encodeURIComponent(id)}`),
    },
    vault: {
      list: (ownerId) => call('GET', `/vault/items${ownerId ? `?owner=${encodeURIComponent(ownerId)}` : ''}`),
      getNote: (id) => call('GET', `/vault/notes/${encodeURIComponent(id)}`),
      saveNote: (cmd) =>
        cmd.id
          ? call('PUT', `/vault/notes/${encodeURIComponent(cmd.id)}`, { data: cmd.data }, cmd.expectedVersion !== undefined ? { 'If-Match': String(cmd.expectedVersion) } : {})
          : call('POST', '/vault/notes', { data: cmd.data }),
      upload: (file, onProgress, signal, o) => rawUpload(`${BASE}/vault/files`, file, onProgress, signal, o?.e2eTitle ? { 'X-Vault-E2E-Title': o.e2eTitle } : {}),
      download: async (id) => (await zipDownload(`/vault/files/${encodeURIComponent(id)}/content`, '')).blob,
      remove: (id, v) => call('DELETE', `/vault/items/${encodeURIComponent(id)}`, undefined, v !== undefined ? { 'If-Match': String(v) } : {}),
      folders: {
        list: (ownerId) => call('GET', `/vault/folders${ownerId ? `?owner=${encodeURIComponent(ownerId)}` : ''}`),
        save: (f) => call('POST', '/vault/folders', f),
        remove: async (id) => void (await call('DELETE', `/vault/folders/${encodeURIComponent(id)}`)),
        move: async (ids, folderId) => ((await call('POST', '/vault/move', { ids, folderId })) as { moved: number }).moved,
      },
      e2e: {
        get: () => call('GET', '/vault/e2e'),
        save: (setup, expectedVersion) => call('PUT', '/vault/e2e', { ...setup, ...(expectedVersion !== undefined ? { expectedVersion } : {}) }),
        reset: () => call('DELETE', '/vault/e2e'),
      },
    },
    credentials: { ...resource('credentials'), reveal: (id, purpose) => call('POST', `/credentials/${encodeURIComponent(id)}/reveal`, { purpose }) },
    projects: resource('projects'),
    tasks: resource('tasks'),
    tickets: { ...resource('tickets'), timing: (id) => call('GET', `/tickets/${id}/timing`), raw: async (id) => (await call<{ text: string | null }>('GET', `/tickets/${id}/raw`)).text },
    appointments: resource('appointments'),
    timeEntries: {
      ...resource('time-entries'),
      running: () => call('GET', '/time-tracking/running'),
      start: (target, description) => call('POST', '/time-tracking/start', { target, description }),
      stop: (id) => call('POST', `/time-tracking/${encodeURIComponent(id)}/stop`),
      bill: (ids, receiptId) => call('POST', '/time-tracking/bill', { ids, receiptId }),
    },
    workItems: resource('work-items'),
    services: {
      open: (query) => call('POST', '/services/open', query),
      invoice: (target, picks) => call('POST', '/services/invoice', { target, picks }),
    },
    servers: resource('servers'),
    instances: resource('instances'),
    snippets: resource('snippets'),
    sshKeys: resource('ssh-keys'),
    mail: {
      settings: () => call('GET', '/mail/settings'),
      saveSettings: (input) => call('PUT', '/mail/settings', input),
    },
    senders: {
      overview: () => call('GET', '/senders'),
      save: (id, input) => (id ? call('PUT', `/senders/${encodeURIComponent(id)}`, input) : call('POST', '/senders', input)),
      remove: async (id) => void (await call('DELETE', `/senders/${encodeURIComponent(id)}`)),
      test: (id, input) => call('POST', id ? `/senders/${encodeURIComponent(id)}/test` : '/senders/test', input),
      choose: (input) => call('PUT', '/senders/choice', input),
    },
    deliveries: {
      list: (receiptId) => call('GET', `/receipts/${encodeURIComponent(receiptId)}/deliveries`),
      send: (cmd) => call('POST', `/receipts/${encodeURIComponent(cmd.receiptId)}/deliveries`, cmd),
      cancel: (id) => call('POST', `/deliveries/${encodeURIComponent(id)}/cancel`, {}),
      rule: async (receiptId) => (await call<{ rule: DeliveryRule | null }>('GET', `/receipts/${encodeURIComponent(receiptId)}/delivery-rule`)).rule,
      saveRule: (receiptId, input) => call('PUT', `/receipts/${encodeURIComponent(receiptId)}/delivery-rule`, input),
      online: (receiptId) => call('GET', `/receipts/${encodeURIComponent(receiptId)}/online`),
    },
    ticketMail: {
      inboxes: () => call('GET', '/ticket-inboxes'),
      saveInbox: (id, input) => (id ? call('PUT', `/ticket-inboxes/${encodeURIComponent(id)}`, input) : call('POST', '/ticket-inboxes', input)),
      removeInbox: async (id) => void (await call('DELETE', `/ticket-inboxes/${encodeURIComponent(id)}`)),
      testInbox: (id) => call('POST', `/ticket-inboxes/${encodeURIComponent(id)}/test`, {}),
      poll: (id) => call('POST', `/ticket-inboxes/${encodeURIComponent(id)}/poll`, {}),
      inbound: (state) => call('GET', `/inbound-mails${state ? `?state=${state}` : ''}`),
      resolveInbound: (id, action) => call('POST', `/inbound-mails/${encodeURIComponent(id)}/resolve`, { action }),
      conversation: (ticketId) => call('GET', `/tickets/${encodeURIComponent(ticketId)}/mail`),
      reply: (ticketId, cmd) => call('POST', `/tickets/${encodeURIComponent(ticketId)}/mail/reply`, cmd),
    },
    signing: {
      status: () => call('GET', '/signing'),
      renew: () => call('POST', '/signing/certificate', {}),
      setEnabled: (enabled) => call('POST', '/signing/enabled', { enabled }),
      sign: async (pdf, info) => base64ToBytes((await call<{ pdf: string }>('POST', '/signing/sign', { pdf: bytesToBase64(pdf), ...info })).pdf),
    },
    grants: {
      list: (entity, id) => call('GET', `/grants/${entity}/${id}`),
      set: (entity, id, grants) => call('PUT', `/grants/${entity}/${id}`, { grants }),
    },
    groups: {
      members: (groupId) => call('GET', `/project-groups/${groupId}/members`),
      setMembers: (groupId, userIds) => call('PUT', `/project-groups/${groupId}/members`, { userIds }),
    },
    lookups: {
      list: (type) => call('GET', `/lookups?type=${encodeURIComponent(type)}`),
      all: () => call('GET', '/lookups'),
      create: (type, label, opts) => call('POST', '/lookups', { type, label, ...(opts?.category ? { category: opts.category } : {}) }),
      rename: (id, label) => call('PATCH', `/lookups/${id}`, { label }),
      update: (id, patch) => call('PATCH', `/lookups/${id}`, patch),
      usage: () => call('GET', '/lookups/usage'),
      remove: (id) => call('DELETE', `/lookups/${id}`),
    },
    customFields: { list: (m) => call('GET', `/custom-fields?module=${m}`), save: (d) => call(d.id ? 'PUT' : 'POST', d.id ? `/custom-fields/${d.id}` : '/custom-fields', d), remove: (id) => call('DELETE', `/custom-fields/${id}`) },
    settings: { get: () => call('GET', '/settings'), update: (p) => call('PATCH', '/settings', p) },
    preferences: { get: () => call('GET', '/me/preferences'), update: (p) => call('PATCH', '/me/preferences', p) },
    notifications: { list: () => call('GET', '/me/notifications'), markRead: (id) => call('POST', `/me/notifications/${id}/read`), tickets: (since) => call('GET', `/me/ticket-signals?since=${encodeURIComponent(since)}`), sla: (since) => call('GET', `/me/sla-signals?since=${encodeURIComponent(since)}`) },
    comments: {
      list: (entity, id) => call('GET', `/comments?entity=${entity}&id=${encodeURIComponent(id)}`),
      add: (entity, entityId, text) => call('POST', '/comments', { entity, entityId, text, visibility: 'public' }),
      edit: (id, text) => call('PATCH', `/comments/${id}`, { text }),
      remove: async (id) => void (await call('DELETE', `/comments/${id}`)),
    },
    notes: {
      save: (entity, id, notes, opts) =>
        call('PUT', `/notes/${entity}/${encodeURIComponent(id)}`, { notes, pendingLookups: opts?.pendingLookups ?? [] }, opts?.expectedVersion !== undefined ? { 'If-Match': String(opts.expectedVersion) } : {}),
    },
    search: (q, entity) => call('GET', `/search?q=${encodeURIComponent(q)}${entity ? `&entity=${encodeURIComponent(entity)}` : ''}`),
    audit: (entity, id) => call('GET', `/audit?${new URLSearchParams({ ...(entity ? { entity } : {}), ...(id ? { id } : {}) })}`),
    trash: { list: () => call('GET', '/trash'), restore: (e, id) => call('POST', `/trash/${e}/${id}/restore`), purge: (e, id) => call('DELETE', `/trash/${e}/${id}`), empty: () => call('DELETE', '/trash') },
    folders: {
      list: (area) => call('GET', `/folders?area=${encodeURIComponent(area)}`),
      save: (f) => call('POST', '/folders', f),
      remove: (id) => call('DELETE', `/folders/${id}`),
    },
    portability: {
      exportCsv: (r, scope) => call("POST", `/export/${SERVER_RESOURCE[r] ?? r}.csv`, scope ?? {}),
      existing: (r, ids) => call('POST', `/portability/${SERVER_RESOURCE[r] ?? r}/existing`, { ids }),
      importRecords: (r, records, mode, lookups, origin) => call('POST', `/portability/${SERVER_RESOURCE[r] ?? r}/import`, { records, mode, lookups, origin }),
      linkFiles: (files) => call('POST', '/portability/files/links', { files }),
      importCsv: (r, content) => call('POST', `/import/${r}.csv`, { content }) },
    systemData: {
      summary: () => call('GET', '/system/data/summary'),
      exportZip: () => zipDownload('/system/data/export', 'cmx-daten.zip'),
      deleteAll: (confirm) => call('POST', '/system/data/delete', { confirm }),
      // vor dem Hochladen fragen: der Server lehnt sonst ab, während die grosse Datei noch läuft
      importZip: async (file, mode, onProgress) => {
        if (opts.confirm && !(await isConfirmed())) await askConfirmation();
        return rawUpload(`${BASE}/system/data/import?mode=${mode}`, file, onProgress);
      },
    },
    systemUpdates: {
      overview: () => call('GET', '/system/updates'),
      start: (version) => call('POST', '/system/updates', { version }),
      startService: (key, version, restore) => call('POST', `/system/updates/services/${encodeURIComponent(key)}`, restore ? { restore: true } : { version }),
    },
    systemPackages: {
      overview: () => call('GET', '/system/packages'),
      change: (packages, ai, virus) => call('POST', '/system/packages', { packages, ai, virus }),
    },
    systemVpn: {
      overview: () => call('GET', '/system/vpn'),
      emergency: (open) => call('POST', '/system/vpn/notzugang', { open }),
      join: (code) => call('POST', '/system/vpn/beitreten', { code }),
      leave: () => call('POST', '/system/vpn/zurueck', {}),
      prepareWebsite: (serverId) => call('POST', '/system/vpn/website-server', { serverId }),
    },
    integrations: { status: () => call('GET', '/integrations/status') },
    securityNotices: { list: () => call('GET', '/security-notices') },
    weather: {
      get: () => call('GET', '/weather'),
      settings: () => call('GET', '/weather/settings'),
      saveSettings: (v) => call('PUT', '/weather/settings', v),
      searchPlaces: (q) => call('GET', `/weather/places?q=${encodeURIComponent(q)}`),
    },
    mailbox: {
      settings: () => call('GET', '/mailbox'),
      save: (input) => call('PUT', '/mailbox', input),
      test: () => call('POST', '/mailbox/test', {}),
      unread: (refresh) => call('GET', `/mailbox/unread${refresh ? '?refresh=1' : ''}`),
      overview: (refresh) => call('GET', `/mailbox/overview${refresh ? '?refresh=1' : ''}`),
      history: (address) => call('GET', `/mailbox/history?address=${encodeURIComponent(address)}`),
      password: () => call('GET', '/mailbox/password'),
      webmailLogin: () => call('GET', '/mailbox/webmail-login'),
    },
    systemStatus: () => call('GET', '/system/status'),
    websites: {
      list: () => call('GET', '/websites'),
      get: (id) => call('GET', `/websites/${encodeURIComponent(id)}`),
      create: (input, requestKey) => call('POST', '/websites', { input, requestKey }),
      repairRepo: (id) => call('POST', `/websites/${encodeURIComponent(id)}/repo`),
      settings: (id) => call('GET', `/websites/${encodeURIComponent(id)}/settings`),
      saveSettings: (id, input) => call('PUT', `/websites/${encodeURIComponent(id)}/settings`, input),
      forms: (id) => call('GET', `/websites/${encodeURIComponent(id)}/forms`),
      saveForms: (id, input) => call('PUT', `/websites/${encodeURIComponent(id)}/forms`, input),
      testForms: (id, input) => call('POST', `/websites/${encodeURIComponent(id)}/forms/test`, input ?? {}),
      stats: (id, period) => call('GET', `/websites/${encodeURIComponent(id)}/stats?period=${period}`),
      visitors: (scope, period) => call('GET', `/website-visitors?period=${period}${'serverId' in scope ? `&server=${encodeURIComponent(scope.serverId)}` : 'contactId' in scope ? `&contact=${encodeURIComponent(scope.contactId)}` : ''}`),
      deploys: (id) => call('GET', `/websites/${encodeURIComponent(id)}/deploys`),
      previewDeploy: (id, commit) => call('POST', `/websites/${encodeURIComponent(id)}/deploys/preview`, { commit }),
      deploy: (id, commit, intentHash, requestKey) => call('POST', `/websites/${encodeURIComponent(id)}/deploys`, { commit, intentHash, requestKey }),
      cancel: (id) => call('POST', `/website-deploys/${encodeURIComponent(id)}/cancel`),
    },
    hosting: {
      get: (serverId) => call('GET', `/servers/${encodeURIComponent(serverId)}/hosting`),
      prepare: (serverId, input) => call('POST', `/servers/${encodeURIComponent(serverId)}/hosting/prepare`, input),
      readyServers: (type) => call('GET', `/hosting/servers?type=${encodeURIComponent(type)}`),
      instance: (id) => call('GET', `/instances/${encodeURIComponent(id)}/hosting`),
      provision: (id, options) => call('POST', `/instances/${encodeURIComponent(id)}/hosting/create`, options ?? {}),
      promote: (id) => call('POST', `/instances/${encodeURIComponent(id)}/hosting/promote`, {}),
      rollback: (id, input) => call('POST', `/instances/${encodeURIComponent(id)}/hosting/rollback`, input ?? {}),
      dns: (id) => call('GET', `/instances/${encodeURIComponent(id)}/hosting/dns`),
      remove: (id, confirm) => call('POST', `/instances/${encodeURIComponent(id)}/hosting/remove`, { confirm }),
    },
    siteTransfer: {
      startExport: (instanceId, password) => call('POST', `/instances/${encodeURIComponent(instanceId)}/site-export`, { password }),
      getExport: (id) => call('GET', `/site-exports/${encodeURIComponent(id)}`),
      exportUrl: (id) => `${BASE}/site-exports/${encodeURIComponent(id)}/download`,
      upload: (file, onProgress) => rawUpload(`${BASE}/site-imports`, file, onProgress),
      importSite: (id, input) => call('POST', `/site-imports/${encodeURIComponent(id)}`, input),
    },
    serverAccess: {
      get: (serverId) => call('GET', `/servers/${encodeURIComponent(serverId)}/cmx-access`),
      verify: (serverId, fingerprint) => call('POST', `/servers/${encodeURIComponent(serverId)}/cmx-access/verify`, fingerprint ? { fingerprint } : {}),
    },
    meetings: {
      config: () => call('GET', '/meetings/config'),
      list: () => call('GET', '/meetings'),
      get: (id) => call('GET', `/meetings/${encodeURIComponent(id)}`),
      save: (id, input, expectedVersion) =>
        id ? call('PUT', `/meetings/${encodeURIComponent(id)}`, input, expectedVersion !== undefined ? { 'If-Match': String(expectedVersion) } : {}) : call('POST', '/meetings', input),
      start: (id) => call('POST', `/meetings/${encodeURIComponent(id)}/start`, {}),
      end: (id, notes, expectedVersion) => call('POST', `/meetings/${encodeURIComponent(id)}/end`, { notes, expectedVersion }),
      invite: (id, input) => call('POST', `/meetings/${encodeURIComponent(id)}/invite`, input),
      joinUrl: (id) => call('GET', `/meetings/${encodeURIComponent(id)}/join`),
      bill: (id, receiptId) => call('POST', `/meetings/${encodeURIComponent(id)}/bill`, { receiptId }),
      remove: (id) => call('DELETE', `/meetings/${encodeURIComponent(id)}`),
      setArchived: (id, archived) => call('POST', `/meetings/${encodeURIComponent(id)}/archive`, { archived }),
      duplicate: (id) => call('POST', `/meetings/${encodeURIComponent(id)}/duplicate`, {}),
    },
    ai: {
      config: () => call('GET', '/ai/config'),
      start: (task, targetId) => call('POST', '/ai/analyses', { task, targetId }),
      get: (id) => call('GET', `/ai/analyses/${encodeURIComponent(id)}`),
      latest: async (task, targetId) => (await call<{ item: AiAnalysis | null }>('GET', `/ai/analyses/latest?task=${encodeURIComponent(task)}&targetId=${encodeURIComponent(targetId)}`)).item,
    },
    spam: {
      status: () => call('GET', '/mailscan'),
      restore: (id) => call('POST', `/mailscan/items/${encodeURIComponent(id)}/restore`, {}),
      removeSender: (id) => call('DELETE', `/mailscan/senders/${encodeURIComponent(id)}`),
      overview: () => call('GET', '/mailscan/overview'),
      saveSettings: (input) => call('PUT', '/mailscan/settings', input),
      block: (value) => call('POST', '/mailscan/senders', { value }),
      candidates: () => call('GET', '/mailscan/candidates'),
    },
    employee: {
      info: () => call('GET', '/employee'),
      status: () => call('GET', '/employee/settings'),
      save: (input) => call('PUT', '/employee/settings', input),
      day: () => call('GET', '/employee/day'),
      ticket: async (id) => (await call<{ item: TicketPrep | null }>('GET', `/employee/tickets/${encodeURIComponent(id)}`)).item,
      prepare: (id) => call('POST', `/employee/tickets/${encodeURIComponent(id)}/prepare`, {}),
      used: (id, part) => call('POST', `/employee/tickets/${encodeURIComponent(id)}/used`, { part }),
      dashboard: () => call('GET', '/employee/dashboard'),
    },
    assistant: {
      list: () => call('GET', '/ai/chats'),
      get: (id) => call('GET', `/ai/chats/${encodeURIComponent(id)}`),
      send: (text, chatId) => call('POST', '/ai/chats', { text, chatId: chatId ?? null }),
      approve: (chatId, messageId) => call('POST', `/ai/chats/${encodeURIComponent(chatId)}/actions/${encodeURIComponent(messageId)}/approve`, {}),
      reject: (chatId, messageId) => call('POST', `/ai/chats/${encodeURIComponent(chatId)}/actions/${encodeURIComponent(messageId)}/reject`, {}),
    },
    calendarSync: {
      get: () => call('GET', '/calendar-sync'),
      save: (input) => call('PUT', '/calendar-sync', input),
      test: () => call('POST', '/calendar-sync/test', {}),
      run: () => call('POST', '/calendar-sync/run', {}),
      resolveConflict: (appointmentId, resolution) => call('POST', `/appointments/${encodeURIComponent(appointmentId)}/sync-resolve`, { resolution }),
    },
    booking: {
      settings: () => call('GET', '/booking/settings'),
      save: (input) => call('PUT', '/booking/settings', input),
      people: () => call('GET', '/booking/people'),
      saveSurcharges: (input) => call('PUT', '/booking/surcharges', input),
    },
    addressBooks: {
      list: () => call('GET', '/address-books'),
      save: (id, input, expectedVersion) =>
        id ? call('PUT', `/address-books/${encodeURIComponent(id)}`, input, expectedVersion !== undefined ? { 'If-Match': String(expectedVersion) } : {}) : call('POST', '/address-books', input),
      remove: (id, moveTo) => call('DELETE', `/address-books/${encodeURIComponent(id)}?moveTo=${encodeURIComponent(moveTo)}`),
      saveSync: (id, input) => call('PUT', `/address-books/${encodeURIComponent(id)}/sync`, input),
      testSync: (id) => call('POST', `/address-books/${encodeURIComponent(id)}/sync/test`, {}),
      runSync: (id) => call('POST', `/address-books/${encodeURIComponent(id)}/sync/run`, {}),
      resolveConflict: (contactId, resolution) => call('POST', `/contacts/${encodeURIComponent(contactId)}/sync-resolve`, { resolution }),
    },
    geo: {
      settings: () => call('GET', '/geo/settings'),
      saveSettings: (v) => call('PUT', '/geo/settings', v),
      directory: () => call('GET', '/geo/directory'),
      directories: () => call('GET', '/geo/directories'),
      importDirectory: (country) => call('POST', '/geo/directory/import', country ? { country } : {}),
      searchAddresses: (q, country) => call('GET', `/geo/addresses?q=${encodeURIComponent(q)}${country ? `&country=${encodeURIComponent(country)}` : ''}`),
      locate: (a) => call('GET', `/geo/locate?${new URLSearchParams({ street: a.street, houseNumber: a.houseNumber, postalCode: a.postalCode, city: a.city, countryCode: a.countryCode }).toString()}`),
      tileUrl: (z, x, y, source) => `${BASE}/geo/tiles/${z}/${x}/${y}${source === 'osm' ? '?map=osm' : ''}`,
    },
    monitoring: {
      server: (id) => call('GET', `/monitoring/servers/${encodeURIComponent(id)}`),
      instance: (id) => call('GET', `/monitoring/instances/${encodeURIComponent(id)}`),
      status: () => call('GET', '/monitoring/status'),
    },
    video: {
      config: () => call('GET', '/video/config'),
      cameras: () => call('GET', '/video/cameras'),
      snapshot: (id) => call('GET', `/video/cameras/${encodeURIComponent(id)}/snapshot`),
      setPublic: async (id, isPublic) => void (await call('PUT', `/video/cameras/${encodeURIComponent(id)}/public`, { isPublic })),
      events: (f = {}) => call('GET', `/video/events?${new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString()}`),
    },
    fleet: {
      contactHosts: (id) => call('GET', `/fleet/contacts/${encodeURIComponent(id)}/hosts`),
      assign: (hostId, contactId) => call('PUT', `/fleet/hosts/${encodeURIComponent(String(hostId))}/contact`, { contactId }),
    },
    newsletter: {
      overview: () => call('GET', '/newsletter/overview'),
      contact: (id) => call('GET', `/newsletter/contacts/${encodeURIComponent(id)}`),
      setContact: (id, input) => call('PUT', `/newsletter/contacts/${encodeURIComponent(id)}`, input),
    },
    displays: {
      list: () => call('GET', '/display-devices'),
      get: (id) => call('GET', `/display-devices/${encodeURIComponent(id)}`),
      claim: (input) => call('POST', '/display-devices', input),
      save: (id, input, version) => call('PUT', `/display-devices/${encodeURIComponent(id)}`, { ...input, version }),
      reload: (id) => call('POST', `/display-devices/${encodeURIComponent(id)}/reload`),
      remove: async (id) => void (await call('DELETE', `/display-devices/${encodeURIComponent(id)}`)),
    },
    articlePages: { codes: async (ids) => (await call<{ items: ArticlePageCode[] }>('POST', '/articles/page-codes', { ids })).items },
    businessCard: {
      get: async (contactId) => (await call<{ card: BusinessCard | null }>('GET', `/contacts/${encodeURIComponent(contactId)}/business-card`)).card,
      save: (contactId, input, version) => call('PUT', `/contacts/${encodeURIComponent(contactId)}/business-card`, { ...input, version }),
      send: async (contactId, to) => void (await call('POST', `/contacts/${encodeURIComponent(contactId)}/business-card/send`, { to })),
    },
    displayTiles: {
      sources: () => call('GET', '/display-tiles/sources'),
      list: () => call('GET', '/display-tiles'),
      get: (id) => call('GET', `/display-tiles/${encodeURIComponent(id)}`),
      save: (id, input, version) => (id ? call('PUT', `/display-tiles/${encodeURIComponent(id)}`, { ...input, version }) : call('POST', '/display-tiles', input)),
      duplicate: (id) => call('POST', `/display-tiles/${encodeURIComponent(id)}/duplicate`),
      remove: async (id) => void (await call('DELETE', `/display-tiles/${encodeURIComponent(id)}`)),
      preview: (input) => call('POST', '/display-tiles/preview', input),
      views: (ids, usage) => call('POST', '/display-tiles/views', { ids, usage }),
    },
    dashboardTiles: {
      list: () => call('GET', '/dashboard-tiles'),
      views: (ids) => call('POST', '/dashboard-tiles/views', { ids }),
    },
    displayTemplates: {
      list: () => call('GET', '/display-templates'),
      get: (id) => call('GET', `/display-templates/${encodeURIComponent(id)}`),
      save: (id, input, version) => (id ? call('PUT', `/display-templates/${encodeURIComponent(id)}`, { ...input, version }) : call('POST', '/display-templates', input)),
      duplicate: (id) => call('POST', `/display-templates/${encodeURIComponent(id)}/duplicate`),
      remove: async (id) => void (await call('DELETE', `/display-templates/${encodeURIComponent(id)}`)),
      copyReady: (key) => call('POST', `/display-templates/ready/${encodeURIComponent(key)}`),
    },
    backup: {
      overview: () => call('GET', '/backup'),
      runNow: () => call('POST', '/backup/run'),
      settings: () => call('GET', '/backup/settings'),
      saveSettings: (input) => call('PUT', '/backup/settings', input),
      connect: () => call('POST', '/backup/connect'),
      verify: () => call('POST', '/backup/verify'),
      restoreSite: (snapshotId) => call('POST', '/backup/sites/restore', { snapshotId }),
      browse: (snapshotId, from) => call('POST', '/backup/browse', { snapshotId, from }),
      browseStatus: (id) => call('GET', `/backup/browse/${encodeURIComponent(id)}`),
      extract: (requestId, name) => call('POST', '/backup/extract', { requestId, name }),
      extractStatus: (id) => call('GET', `/backup/extract/${encodeURIComponent(id)}`),
      download: async (id) => {
        let res: Response;
        try {
          res = await doFetch(`${BASE}/backup/extract/${encodeURIComponent(id)}/download`, { credentials: 'same-origin' });
        } catch {
          throw new ApiError('unavailable', 'Der Server ist nicht erreichbar.');
        }
        if (!res.ok) throw errorFrom(res.status, await res.json().catch(() => null));
        return res.blob();
      },
    },
  };
}
