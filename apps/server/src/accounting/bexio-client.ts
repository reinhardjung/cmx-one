/**
 * Verbindung zu bexio (Regel 135, Ausnahme in SECURITY.md): Anmeldung per OAuth 2 mit der eigenen App der Installation,
 * danach nur die Aufrufe, die für Kontakte, Rechnungen und Lieferantenrechnungen nötig sind. Tokens liegen verschlüsselt in
 * der Datenbank und gelangen nie in Meldungen oder Protokolle.
 */
import { ApiError } from '@cmx/contracts';
import { decField, encField, type KeyRing } from '../auth/keys';
import { withTx, type Db, type Queryable } from '../db/pool';

const AUTH = 'https://auth.bexio.com/realms/bexio/protocol/openid-connect';
const API = 'https://api.bexio.com';
export const BEXIO_SCOPES = 'openid profile offline_access company_profile accounting contact_edit kb_invoice_edit kb_bill_show file';
/** Testersatz: Tests rufen nie bexio auf */
export const bexioHooks: { auth?: string; api?: string } = {};
const TIMEOUT_MS = 30_000;

export const secretField = (column: 'client_secret' | 'refresh_token' | 'access_token') => ['accounting_bexio', column, '1'] as const;

export function bexioLoginUrl(clientId: string, redirectUri: string, state: string): string {
  const u = new URL(`${bexioHooks.auth ?? AUTH}/auth`);
  u.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: BEXIO_SCOPES, state }).toString();
  return u.toString();
}

export interface BexioTokens {
  access: string;
  refresh: string;
  /** Sekunden */
  lifetime: number;
  /** Firma laut Anmeldung (Scope company_profile) */
  company: { id: string; name: string } | null;
}
/** Angaben im ID-Token; es kommt direkt von bexio, darum ohne Prüfung der Unterschrift */
function companyOf(idToken: string | undefined): BexioTokens['company'] {
  try {
    const c = JSON.parse(Buffer.from((idToken ?? '').split('.')[1] ?? '', 'base64url').toString('utf8')) as Record<string, unknown>;
    return c.company_id ? { id: String(c.company_id), name: typeof c.company_name === 'string' ? c.company_name : '' } : null;
  } catch {
    return null;
  }
}
/** null = bexio lehnt Code oder Zugang ab */
async function token(clientId: string, secret: string, params: Record<string, string>): Promise<BexioTokens | null> {
  let res: Response;
  try {
    res = await fetch(`${bexioHooks.auth ?? AUTH}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({ ...params, client_id: clientId, client_secret: secret }).toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ApiError('unavailable', 'bexio ist nicht erreichbar. Bitte später erneut versuchen.');
  }
  if (res.status >= 500 || res.status === 429) throw new ApiError('unavailable', 'bexio hat gerade eine Störung. Bitte später erneut versuchen.');
  const b = (await res.json().catch(() => null)) as { access_token?: string; refresh_token?: string; id_token?: string; expires_in?: number } | null;
  if (!res.ok || !b?.access_token) return null;
  return { access: b.access_token, refresh: b.refresh_token ?? params.refresh_token ?? '', lifetime: Number(b.expires_in) || 3600, company: companyOf(b.id_token) };
}
export const exchangeBexioCode = (clientId: string, secret: string, code: string, redirectUri: string) => token(clientId, secret, { grant_type: 'authorization_code', code, redirect_uri: redirectUri });

export async function storeBexioTokens(q: Queryable, keys: KeyRing, t: BexioTokens): Promise<void> {
  const key = keys.sharedKey();
  await q.query("UPDATE accounting_bexio SET access_token = $1, refresh_token = $2, access_until = now() + make_interval(secs => $3) WHERE id = 1", [encField(key, ...secretField('access_token'), t.access), encField(key, ...secretField('refresh_token'), t.refresh), t.lifetime]);
}
const EXPIRED = 'Die Verbindung zu bexio ist abgelaufen. Bitte unter Einstellungen → Buchhaltung neu verbinden.';
export async function forgetBexioTokens(q: Queryable): Promise<void> {
  await q.query('UPDATE accounting_bexio SET access_token = NULL, refresh_token = NULL, access_until = NULL, company = NULL WHERE id = 1');
}
/** Gültiges Zugriffstoken; erneuert es unter Sperre, weil bexio den alten Schlüssel dabei entwerten kann */
async function accessToken(db: Db, keys: KeyRing, renew: string | null): Promise<string> {
  const t = await withTx(db, async (tx) => {
    const r = (await tx.query('SELECT *, access_until > now() + interval \'2 minutes\' AS fresh FROM accounting_bexio WHERE id = 1 FOR UPDATE')).rows[0];
    if (!r.refresh_token || !r.client_secret) return null;
    const read = (c: Parameters<typeof secretField>[0]) => decField(keys.sharedKey(), ...secretField(c), r[c]);
    const current = read('access_token');
    if (r.fresh && current && current !== renew) return current;
    const next = await token(r.client_id, read('client_secret'), { grant_type: 'refresh_token', refresh_token: read('refresh_token') });
    if (next) await storeBexioTokens(tx, keys, next);
    else await forgetBexioTokens(tx);
    return next?.access ?? null;
  });
  if (!t) throw new ApiError('unavailable', EXPIRED);
  return t;
}

/** bexio hat eine Anfrage abgelehnt; `detail` ist die gekürzte Begründung */
export class BexioRejected extends Error {
  constructor(
    readonly status: number,
    readonly detail: string,
  ) {
    super(`bexio ${status}`);
  }
}
const reason = (v: unknown): string => {
  const b = v as { message?: unknown; detail?: unknown; title?: unknown; errors?: unknown } | null;
  const list = Array.isArray(b?.errors) ? b.errors.filter((x) => typeof x === 'string') : [];
  return [...list, b?.message, b?.detail, b?.title].filter((x): x is string => typeof x === 'string' && !!x).slice(0, 2).join(' ').replace(/[\u0000-\u001f]+/g, ' ').slice(0, 200);
};

export class Bexio {
  constructor(
    private readonly tokenFor: (rejected: string | null) => Promise<string>,
    private readonly wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}
  static stored = (db: Db, keys: KeyRing) => new Bexio((rejected) => accessToken(db, keys, rejected));

  async call<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown | FormData): Promise<T> {
    let rejected: string | null = null;
    for (let attempt = 0; ; attempt++) {
      const access = await this.tokenFor(rejected);
      let res: Response;
      try {
        res = await fetch(`${bexioHooks.api ?? API}${path}`, {
          method,
          headers: { Authorization: `Bearer ${access}`, Accept: 'application/json', ...(body === undefined || body instanceof FormData ? {} : { 'Content-Type': 'application/json' }) },
          body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
          redirect: 'error',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        throw new ApiError('unavailable', 'bexio ist nicht erreichbar. Bitte später erneut versuchen.');
      }
      if (res.status === 401 && !rejected) {
        rejected = access;
        continue;
      }
      if (res.status === 401) throw new ApiError('unavailable', EXPIRED);
      if (res.status === 429 && attempt < 5) {
        await this.wait(Math.min(60, Math.max(1, Number(res.headers.get('RateLimit-Reset')) || 5)) * 1000);
        continue;
      }
      if (res.status === 429 || res.status >= 500) throw new ApiError('unavailable', 'bexio hat gerade eine Störung. Bitte später erneut versuchen.');
      const data = (await res.json().catch(() => null)) as T;
      if (!res.ok) throw new BexioRejected(res.status, reason(data));
      return data;
    }
  }
  get = <T>(path: string, query: Record<string, string | number> = {}) => this.call<T>('GET', `${path}${Object.keys(query).length ? `?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))}` : ''}`);
  post = <T>(path: string, body?: unknown) => this.call<T>('POST', path, body);

  /** Seitenweise Listen der Versionen 2.0 und 3.0 */
  async all<T>(path: string, query: Record<string, string | number> = {}): Promise<T[]> {
    const out: T[] = [];
    for (let offset = 0; ; offset += 500) {
      const page = await this.get<T[]>(path, { ...query, limit: 500, offset });
      out.push(...page);
      if (page.length < 500) return out;
    }
  }
}
