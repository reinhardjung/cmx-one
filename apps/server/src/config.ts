/**
 * Serverkonfiguration ausschliesslich aus Umgebungsvariablen. Keine Zugangsdaten im Repository.
 * Produktionsmodus verbietet die Entwicklungsanmeldung hart (SECURITY.md: Mockauth nie als Produktions-Fallback).
 */
export interface ServerConfig {
  env: 'production' | 'development' | 'test';
  port: number;
  host: string;
  databaseUrl: string;
  /** Öffentliche Herkunft der Web-App (Origin-Prüfung für Mutationen), z. B. https://cmx.example.ch */
  publicOrigin: string;
  /** Sitzungsdauer in Stunden. */
  sessionHours: number;
  cookieSecure: boolean;
  /** Ablage hochgeladener Dateien (Objektschlüssel, nie Benutzerpfade). */
  storageDir: string;
  maxUploadBytes: number;
  maxJsonBytes: number;
  /** Nur Entwicklung/Test: Anmeldung ohne Identitätsanbieter. In Produktion verboten. */
  devLogin: boolean;
  /** Client-IP aus X-Forwarded-For übernehmen (nur hinter vertrauenswürdigem Reverse Proxy, z. B. Caddy). */
  trustProxy: boolean;
}

export class ConfigError extends Error {}

function bool(v: string | undefined, def: boolean): boolean {
  if (v === undefined || v === '') return def;
  if (/^(1|true|yes|on)$/i.test(v)) return true;
  if (/^(0|false|no|off)$/i.test(v)) return false;
  throw new ConfigError(`Ungültiger Wahrheitswert: ${v}`);
}

function int(v: string | undefined, def: number, name: string): number {
  if (v === undefined || v === '') return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw new ConfigError(`${name} muss eine positive Ganzzahl sein.`);
  return n;
}

export function loadConfig(e: NodeJS.ProcessEnv = process.env): ServerConfig {
  const env = (e.NODE_ENV === 'production' ? 'production' : e.NODE_ENV === 'test' ? 'test' : 'development') as ServerConfig['env'];
  const databaseUrl = e.CMX_DATABASE_URL ?? '';
  if (!databaseUrl) throw new ConfigError('CMX_DATABASE_URL fehlt.');
  const publicOrigin = (e.CMX_PUBLIC_ORIGIN ?? (env === 'production' ? '' : 'http://localhost:5173')).replace(/\/$/, '');
  if (!publicOrigin) throw new ConfigError('CMX_PUBLIC_ORIGIN fehlt.');
  const devLogin = bool(e.CMX_DEV_LOGIN, false);
  if (env === 'production' && devLogin) throw new ConfigError('CMX_DEV_LOGIN ist im Produktionsmodus verboten.');
  const cookieSecure = bool(e.CMX_COOKIE_SECURE, true);
  if (env === 'production' && !cookieSecure) throw new ConfigError('CMX_COOKIE_SECURE=false ist im Produktionsmodus verboten.');
  if (env === 'production' && !publicOrigin.startsWith('https://')) throw new ConfigError('CMX_PUBLIC_ORIGIN muss in Produktion https verwenden.');
  return {
    env,
    port: int(e.CMX_PORT, 8080, 'CMX_PORT'),
    host: e.CMX_HOST ?? '127.0.0.1',
    databaseUrl,
    publicOrigin,
    sessionHours: int(e.CMX_SESSION_HOURS, 8, 'CMX_SESSION_HOURS'),
    cookieSecure,
    storageDir: e.CMX_STORAGE_DIR ?? './var/storage',
    maxUploadBytes: int(e.CMX_MAX_UPLOAD_BYTES, 50 * 1024 * 1024, 'CMX_MAX_UPLOAD_BYTES'),
    maxJsonBytes: int(e.CMX_MAX_JSON_BYTES, 2 * 1024 * 1024, 'CMX_MAX_JSON_BYTES'),
    devLogin,
    trustProxy: bool(e.CMX_TRUST_PROXY, false),
  };
}
