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

/** Eine Connector-Sitzung je Vorgang: anmelden → Aufrufe → abmelden */
export type TermixApi = <R = unknown>(method: string, path: string, body?: unknown, timeoutMs?: number) => Promise<R>;

export async function withTermix<T>(cfg: TermixConfig, run: (api: TermixApi) => Promise<T>): Promise<T> {
  let cookie = '';
  const api = async <R,>(method: string, path: string, body?: unknown, timeoutMs = 15_000): Promise<R> => {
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
    if (jwt) cookie = jwt;
    const text = await res.text();
    if (res.status !== 200 && res.status !== 201) {
      let reason = '';
      try {
        reason = String((JSON.parse(text) as { reason?: string }).reason ?? '');
      } catch {
        /* kein JSON */
      }
      const e = new ApiError(res.status === 409 ? 'conflict' : 'unavailable', reason ? `Termix: ${reason}` : `Termix antwortet mit ${res.status}.`);
      (e as ApiError & { status?: number; reason?: string }).status = res.status;
      (e as ApiError & { reason?: string }).reason = reason;
      throw e;
    }
    try {
      return (text ? JSON.parse(text) : {}) as R;
    } catch {
      throw new ApiError('unavailable', 'Termix-Antwort nicht lesbar.');
    }
  };
  await api('POST', '/users/auth/password/verify', { username: cfg.username, password: cfg.password });
  if (!cookie) throw new ApiError('unavailable', 'Termix-Anmeldung des Connectors fehlgeschlagen.');
  try {
    return await run(api);
  } finally {
    await api('POST', '/users/logout', {}).catch(() => undefined);
  }
}

/** Kennzeichen eines von CMX angelegten Termix-Eintrags (unveränderlich, für Wiederfinden nach Abbruch) */
export const termixMarker = (cfg: TermixConfig, serverId: string) => `CMX One ${cfg.installation}/${serverId}`;
