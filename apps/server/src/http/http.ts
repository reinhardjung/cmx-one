import { ApiError, type ApiErrorCode, type SessionUser } from '@cmx/contracts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { mapDbError } from '../db/pool';

export const STATUS: Record<ApiErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  confirmation_required: 403,
  not_found: 404,
  validation: 422,
  conflict: 409,
  duplicate: 409,
  unavailable: 503,
  internal: 500,
};

export interface Req {
  raw: IncomingMessage;
  method: string;
  path: string;
  query: URLSearchParams;
  params: Record<string, string>;
  cookies: Record<string, string>;
  ip: string | null;
  user: SessionUser | null;
  sessionId: string | null;
  sessionKind: 'oidc' | 'dev' | null;
  sessionExpiresAt: string | null;
  /** Regel 182: Passkey in den letzten 10 Minuten bestätigt */
  confirmed: () => Promise<boolean>;
  body: () => Promise<unknown>;
  keys: import('../auth/keys').KeyRing;
}

/** Spezialantworten (CSV-Download, Datei-Stream, Weiterleitung). Alles andere wird als JSON gesendet. */
export class RawResponse {
  constructor(
    readonly status: number,
    readonly headers: Record<string, string | string[]>,
    readonly body: Buffer | string | NodeJS.ReadableStream | null,
  ) {}
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k || k in out) continue;
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      /* ungültige Kodierung ignorieren */
    }
  }
  return out;
}

export async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const len = Number(req.headers['content-length'] ?? 0);
  if (len > limit) throw new ApiError('validation', 'Anfrage ist zu gross.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new ApiError('validation', 'Anfrage ist zu gross.');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

export async function readJson(req: IncomingMessage, limit: number): Promise<unknown> {
  const ct = String(req.headers['content-type'] ?? '');
  const buf = await readBody(req, limit);
  if (!buf.length) return undefined;
  if (!ct.startsWith('application/json')) throw new ApiError('validation', 'JSON erwartet (Content-Type application/json).');
  try {
    return JSON.parse(buf.toString('utf8'));
  } catch {
    throw new ApiError('validation', 'Ungültiges JSON.');
  }
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Cache-Control': 'no-store',
};

export function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string | string[]> = {}): void {
  for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...headers })) res.setHeader(k, v);
  if (body === undefined || status === 204) {
    res.statusCode = status === 200 ? 204 : status;
    res.end();
    return;
  }
  const json = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(json));
  res.end(json);
}

export function sendRaw(res: ServerResponse, r: RawResponse): void {
  for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...r.headers })) res.setHeader(k, v);
  res.statusCode = r.status;
  if (r.body === null) return void res.end();
  if (typeof r.body === 'string' || Buffer.isBuffer(r.body)) return void res.end(r.body);
  (r.body as NodeJS.ReadableStream).pipe(res);
}

/** Fehler → einheitliches Fehlermodell. Interne Details werden nur protokolliert, nie ausgeliefert. */
export function toApiError(e: unknown, log: (m: string) => void): ApiError {
  if (e instanceof ApiError) return e;
  const mapped = mapDbError(e);
  if (mapped) {
    log(`[db] ${(e as Error).message}`);
    return mapped;
  }
  log(`[intern] ${(e as Error)?.stack ?? String(e)}`);
  return new ApiError('internal', 'Interner Fehler. Bitte später erneut versuchen.');
}

export function sendError(res: ServerResponse, err: ApiError): void {
  send(res, STATUS[err.code], { code: err.code, message: err.message, fieldErrors: err.fieldErrors });
}

/* ------------------------------------------------------------------ Router */
export type Handler = (req: Req) => Promise<unknown>;
export interface RouteOpts {
  /** Ohne Sitzung erreichbar */
  public?: boolean;
  /** Mutation ohne CSRF-Token (nur Anmeldung, Origin wird trotzdem geprüft) */
  noCsrf?: boolean;
  /** Heikle Aktion (Regel 182): verlangt den Passkey nochmals. Als Funktion, wenn es von der Adresse abhängt */
  stepUp?: boolean | ((params: Record<string, string>) => boolean);
}
interface Route {
  method: string;
  parts: string[];
  handler: Handler;
  opts: RouteOpts;
}
export const needsStepUp = (o: RouteOpts, params: Record<string, string>) => (typeof o.stepUp === 'function' ? o.stepUp(params) : !!o.stepUp);

export class Router {
  private routes: Route[] = [];
  add(method: string, pattern: string, handler: Handler, opts: RouteOpts = {}): this {
    this.routes.push({ method, parts: pattern.split('/').filter(Boolean), handler, opts });
    return this;
  }
  /** Alle Routen mit ihrer Einordnung (Prüfung in tests/server/step-up.test.ts) */
  list = () => this.routes.map((r) => ({ method: r.method, pattern: `/${r.parts.join('/')}`, stepUp: r.opts.stepUp }));
  get = (p: string, h: Handler, o?: RouteOpts) => this.add('GET', p, h, o);
  post = (p: string, h: Handler, o?: RouteOpts) => this.add('POST', p, h, o);
  put = (p: string, h: Handler, o?: RouteOpts) => this.add('PUT', p, h, o);
  patch = (p: string, h: Handler, o?: RouteOpts) => this.add('PATCH', p, h, o);
  delete = (p: string, h: Handler, o?: RouteOpts) => this.add('DELETE', p, h, o);

  match(method: string, path: string): { route: Route; params: Record<string, string> } | 'method' | null {
    const parts = path.split('/').filter(Boolean);
    let methodMismatch = false;
    for (const r of this.routes) {
      if (r.parts.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        const rp = r.parts[i]!;
        if (rp.startsWith(':')) {
          try {
            params[rp.slice(1)] = decodeURIComponent(parts[i]!);
          } catch {
            ok = false;
          }
        } else if (rp !== parts[i]) ok = false;
        if (!ok) break;
      }
      if (!ok) continue;
      if (r.method !== method && !(method === 'HEAD' && r.method === 'GET')) {
        methodMismatch = true;
        continue;
      }
      return { route: r, params };
    }
    return methodMismatch ? 'method' : null;
  }
}
