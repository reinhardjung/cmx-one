/**
 * 7.1 Termix-Anbindung wie Altversion (Integration/Termix.php): eigener, nicht administrativer Connector-Benutzer.
 * CMX überträgt nie private SSH-Schlüssel oder Passwörter; Anmeldung, Schlüssel und Hostschlüsselprüfung bleiben in
 * Termix. Interne API nur über den festen internen Ursprung, ohne Weiterleitungen.
 */
import { ApiError } from '@cmx/contracts';
import { readFileSync } from 'node:fs';

export interface TermixConfig {
  /** interner Ursprung, z. B. http://termix:8080 */
  url: string;
  /** öffentliche Adresse für den Browser, z. B. https://term.example.ch */
  publicUrl: string;
  username: string;
  password: string;
  userId: string;
  shareRoleId: number;
  installation: string;
  /** 7.3 CMX-Zugang: Termix-Zugangsdaten (SSH-Schlüssel) des Connectors und öffentlicher Teil */
  credentialId?: number;
  publicKey?: string;
}

const ORIGIN = /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i;

/** Connector-Konfiguration aus CMX_TERMIX_CONFIG_FILE (von deploy/cmx.sh termix-setup geschrieben); null = nicht eingerichtet */
export function loadTermixConfig(env: NodeJS.ProcessEnv = process.env): TermixConfig | null {
  const file = env.CMX_TERMIX_CONFIG_FILE?.trim();
  if (!file) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  const c = raw as Partial<TermixConfig>;
  const ok =
    typeof c.url === 'string' &&
    ORIGIN.test(c.url) &&
    typeof c.publicUrl === 'string' &&
    /^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(c.publicUrl) &&
    typeof c.username === 'string' &&
    !!c.username &&
    typeof c.password === 'string' &&
    c.password.length >= 16 &&
    typeof c.userId === 'string' &&
    !!c.userId &&
    Number.isInteger(c.shareRoleId) &&
    (c.shareRoleId as number) > 0 &&
    typeof c.installation === 'string' &&
    /^[a-z0-9.-]{1,253}$/i.test(c.installation) &&
    (c.credentialId === undefined || (Number.isSafeInteger(c.credentialId) && c.credentialId > 0)) &&
    (c.publicKey === undefined || (typeof c.publicKey === 'string' && /^ssh-ed25519 [A-Za-z0-9+/]+={0,2}( [^\x00-\x1f\x7f]*)?$/.test(c.publicKey)));
  return ok ? (c as TermixConfig) : null;
}

export interface TermixHost {
  id: number;
  name?: string;
  ip?: string;
  port?: number;
  username?: string;
  notes?: string;
  userId?: string;
  [k: string]: unknown;
}

/** Testersatz */
export const termixHooks: { fetch?: typeof fetch } = {};

const UNAVAILABLE = 'Termix ist nicht erreichbar. Der Server bleibt gespeichert.';
/** Regel 164: Termix läuft, aber das CMX-Plugin ist aus; deploy/cmx.sh termix_plugin_ensure schaltet es wieder ein */
export const PLUGIN_OFF = 'Die CMX-Erweiterung in Termix läuft gerade nicht. CMX One schaltet sie in wenigen Minuten selbst wieder ein.';

/**
 * Connector-Sitzung, über Vorgänge hinweg wiederverwendet. Termix 26.12 begrenzt Anmeldungen auf 10 pro Minute und
 * Konto (429); früher meldete sich jeder Vorgang neu an, und das Abfragen langer Aufträge (alle 2 s) lief in die
 * Sperre. Jetzt: einmal anmelden, Cookie behalten, bei 401/403 einmal neu anmelden; bei 429 kurz warten.
 */
export type TermixApi = <R = unknown>(method: string, path: string, body?: unknown, timeoutMs?: number) => Promise<R>;

const SESSION_MAX_MS = 30 * 60_000;
const sessions = new Map<string, { cookie: string; at: number }>();
const logins = new Map<string, Promise<string>>();
const sessionKey = (cfg: TermixConfig) => `${cfg.url}\n${cfg.username}\n${cfg.password}`;
/** Testersatz: zwischengespeicherte Sitzungen verwerfen */
export function resetTermixSessions(): void {
  sessions.clear();
  logins.clear();
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Raw = { status: number; text: string; cookie: string | null; retryAfter: number | null };
async function request(cfg: TermixConfig, method: string, path: string, body: unknown, timeoutMs: number, cookie: string): Promise<Raw> {
  let res: Response;
  try {
    res = await (termixHooks.fetch ?? fetch)(cfg.url.replace(/\/$/, '') + path, {
      method,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new ApiError('unavailable', UNAVAILABLE);
  }
  const set = res.headers.getSetCookie?.() ?? [];
  const jwt = set.map((v) => v.split(';')[0]!).find((v) => v.startsWith('jwt='));
  const after = Number(res.headers.get('retry-after'));
  return { status: res.status, text: await res.text(), cookie: jwt ?? null, retryAfter: Number.isFinite(after) && after > 0 ? after : null };
}
/** wie request, aber bei 429 bis zu dreimal warten (Retry-After, höchstens 20 s) */
async function patient(cfg: TermixConfig, method: string, path: string, body: unknown, timeoutMs: number, cookie: string): Promise<Raw> {
  for (let attempt = 0; ; attempt++) {
    const r = await request(cfg, method, path, body, timeoutMs, cookie);
    if (r.status !== 429 || attempt >= 3) return r;
    await wait(Math.min(20, r.retryAfter ?? 2 * (attempt + 1)) * 1000);
  }
}
function failure(r: Raw): ApiError {
  let reason = '';
  let off = false;
  try {
    const body = JSON.parse(r.text) as { reason?: string; pluginId?: string };
    reason = String(body.reason ?? '');
    off = r.status === 503 && !reason && body.pluginId === 'cmx-one';
  } catch {
    /* kein JSON */
  }
  const e = new ApiError(r.status === 409 ? 'conflict' : 'unavailable', reason ? `Termix: ${reason}` : off ? PLUGIN_OFF : `Termix antwortet mit ${r.status}.`);
  (e as ApiError & { status?: number; reason?: string }).status = r.status;
  (e as ApiError & { reason?: string }).reason = reason;
  return e;
}
async function login(cfg: TermixConfig, fresh: boolean): Promise<string> {
  const key = sessionKey(cfg);
  const cached = sessions.get(key);
  if (!fresh && cached && Date.now() - cached.at < SESSION_MAX_MS) return cached.cookie;
  const running = logins.get(key);
  if (running) return running;
  const p = (async () => {
    const r = await patient(cfg, 'POST', '/users/auth/password/verify', { username: cfg.username, password: cfg.password }, 15_000, '');
    if (r.status !== 200 && r.status !== 201) throw failure(r);
    if (!r.cookie) throw new ApiError('unavailable', 'Termix-Anmeldung des Connectors fehlgeschlagen.');
    sessions.set(key, { cookie: r.cookie, at: Date.now() });
    return r.cookie;
  })();
  logins.set(key, p);
  try {
    return await p;
  } finally {
    logins.delete(key);
  }
}

export async function withTermix<T>(cfg: TermixConfig, run: (api: TermixApi) => Promise<T>): Promise<T> {
  let cookie = await login(cfg, false);
  const api = async <R,>(method: string, path: string, body?: unknown, timeoutMs = 15_000): Promise<R> => {
    let r = await patient(cfg, method, path, body, timeoutMs, cookie);
    // abgelaufene oder von Termix verworfene Sitzung: einmal neu anmelden
    if (r.status === 401) {
      sessions.delete(sessionKey(cfg));
      cookie = await login(cfg, true);
      r = await patient(cfg, method, path, body, timeoutMs, cookie);
    }
    if (r.cookie) {
      cookie = r.cookie;
      sessions.set(sessionKey(cfg), { cookie, at: sessions.get(sessionKey(cfg))?.at ?? Date.now() });
    }
    if (r.status !== 200 && r.status !== 201) throw failure(r);
    try {
      return (r.text ? JSON.parse(r.text) : {}) as R;
    } catch {
      throw new ApiError('unavailable', 'Termix-Antwort nicht lesbar.');
    }
  };
  return run(api);
}

/** Kennzeichen eines von CMX angelegten Termix-Eintrags (unveränderlich, für Wiederfinden nach Abbruch) */
export const termixMarker = (cfg: TermixConfig, serverId: string) => `CMX One ${cfg.installation}/${serverId}`;
