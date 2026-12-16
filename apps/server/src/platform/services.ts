/**
 * 7.2 Verbundene Dienste der Installation: Liste und Prüfziele entstehen ausschliesslich aus der Konfiguration
 * (Umgebungsvariablen); Browser liefern nie Adressen oder Zugangsdaten. Jede Prüfung ist lesend, mit kurzer
 * Zeitgrenze, ohne Weiterleitungen und liefert nur feste Ergebniscodes (keine Fremdtexte).
 */
import { screenTinkerClient } from '../display/screentinker';
import { listmonkClient } from '../newsletter/listmonk';
import { frigateClient } from '../video/frigate';
import type { PlatformServiceKey, PlatformServiceState } from '@cmx/contracts';
import type { ServerConfig } from '../config';
import type { Queryable } from '../db/pool';
import { tcpOpen } from '../routes/remote-support';
import { fetchBeszel, fetchKuma } from '../monitoring/poller';

export interface CheckResult {
  state: Exclude<PlatformServiceState, 'stale' | 'disabled' | 'not_configured'>;
  version: string | null;
  code: string;
}

export interface ServiceDef {
  key: PlatformServiceKey;
  name: string;
  /** Anzeige des Ziels (ohne Zugangsdaten) */
  endpoint: string;
  check: () => Promise<CheckResult>;
}

/** Testersatz */
export const platformHooks: { fetch?: typeof fetch; tcp?: (host: string, port: number) => Promise<boolean> } = {};

const TIMEOUT_MS = 8_000;

async function probe(url: string, init: RequestInit = {}): Promise<{ status: number; text: string } | { error: 'timeout' | 'unreachable' }> {
  try {
    const res = await (platformHooks.fetch ?? fetch)(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    // Antwort begrenzt lesen
    const text = (await res.text()).slice(0, 65_536);
    return { status: res.status, text };
  } catch (e) {
    return { error: (e as Error).name === 'TimeoutError' ? 'timeout' : 'unreachable' };
  }
}

const failed = (r: { error: 'timeout' | 'unreachable' }): CheckResult => ({ state: r.error === 'timeout' ? 'degraded' : 'unknown', version: null, code: r.error });
const httpState = (status: number): CheckResult => ({ state: status === 401 || status === 403 ? 'denied' : 'degraded', version: null, code: status === 401 || status === 403 ? 'denied' : 'http_error' });
const VERSION_RE = /^[0-9A-Za-z.+_-]{1,40}$/;
const strip = (u: string) => u.replace(/\/+$/, '');
const display = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.protocol}//${x.host}`;
  } catch {
    return '';
  }
};

/** Dienste gemäss aktueller Konfiguration */
export function installationServices(config: ServerConfig, db: Queryable): ServiceDef[] {
  const out: ServiceDef[] = [
    {
      key: 'cmx-one',
      name: 'CMX One',
      endpoint: config.publicOrigin,
      check: async () => {
        try {
          await db.query('SELECT 1');
          return { state: 'reachable', version: __CMX_VERSION__, code: 'ok' };
        } catch {
          return { state: 'degraded', version: __CMX_VERSION__, code: 'database_error' };
        }
      },
    },
  ];
  const oidc = config.oidc;
  if (oidc) {
    const base = strip(oidc.internalUrl ?? oidc.issuer);
    out.push({
      key: 'pocket-id',
      name: 'Pocket ID (Anmeldung)',
      endpoint: oidc.issuer,
      check: async () => {
        // eingebettetes Pocket ID: /healthz; externer Anbieter: OIDC-Discovery mit passendem Aussteller
        const h = await probe(`${base}/healthz`);
        if (!('error' in h) && (h.status === 200 || h.status === 204)) return { state: 'reachable', version: null, code: 'ok' };
        const d = await probe(`${base}/.well-known/openid-configuration`);
        if ('error' in d) return failed(d);
        if (d.status !== 200) return httpState(d.status);
        try {
          const issuer = (JSON.parse(d.text) as { issuer?: string }).issuer;
          return issuer && strip(issuer) === strip(oidc.issuer) ? { state: 'reachable', version: null, code: 'ok' } : { state: 'incompatible', version: null, code: 'http_error' };
        } catch {
          return { state: 'incompatible', version: null, code: 'http_error' };
        }
      },
    });
  }
  const termix = config.termix;
  if (termix) {
    out.push({
      key: 'termix',
      name: 'Termix (Terminal)',
      endpoint: termix.publicUrl,
      check: async () => {
        const r = await probe(`${strip(termix.url)}/health`);
        if ('error' in r) return failed(r);
        return r.status === 200 ? { state: 'reachable', version: null, code: 'ok' } : httpState(r.status);
      },
    });
  }
  const ai = config.ai;
  if (ai) {
    out.push({
      key: 'ollama',
      name: 'KI (Ollama)',
      endpoint: display(ai.url),
      check: async () => {
        const headers = ai.token ? { Authorization: `Bearer ${ai.token}` } : undefined;
        const v = await probe(`${strip(ai.url)}/api/version`, { headers });
        if ('error' in v) return failed(v);
        if (v.status !== 200) return httpState(v.status);
        let version: string | null = null;
        try {
          const x = String((JSON.parse(v.text) as { version?: string }).version ?? '');
          version = VERSION_RE.test(x) ? x : null;
        } catch {
          /* ohne Version */
        }
        // freigegebenes Modell (Name + Digest) muss vorhanden sein
        const t = await probe(`${strip(ai.url)}/api/tags`, { headers });
        if ('error' in t || t.status !== 200) return { state: 'reachable', version, code: 'ok' };
        try {
          const models = (JSON.parse(t.text) as { models?: { name?: string; model?: string; digest?: string }[] }).models ?? [];
          const ok = models.some((m) => (m.name === ai.model || m.model === ai.model) && String(m.digest ?? '').replace(/^sha256:/, '') === ai.digest);
          return ok ? { state: 'authorized', version, code: 'model_approved' } : { state: 'incompatible', version, code: 'model_missing' };
        } catch {
          return { state: 'reachable', version, code: 'ok' };
        }
      },
    });
  }
  const rd = config.rustdesk;
  if (rd) {
    out.push({
      key: 'rustdesk',
      name: 'RustDesk (Fernwartung)',
      endpoint: rd.host,
      check: async () => {
        const tcp = platformHooks.tcp ?? ((h: string, p: number) => tcpOpen(h, p, 3000));
        const [id, relay] = await Promise.all([tcp(rd.internal, 21116), tcp(rd.internal.replace(/hbbs/, 'hbbr'), 21117)]);
        if (id && relay) return { state: 'reachable', version: null, code: 'ok' };
        return id ? { state: 'degraded', version: null, code: 'relay_missing' } : { state: 'unknown', version: null, code: 'unreachable' };
      },
    });
  }
  if (config.kopia) {
    out.push({
      key: 'backup',
      name: 'Sicherungsdienst (Kopia)',
      endpoint: 'Dienst „backup“ (ohne Port)',
      check: async () => {
        const w = (await db.query('SELECT seen_at FROM backup_worker WHERE id = 1')).rows[0];
        if (!w) return { state: 'unknown', version: null, code: 'heartbeat_missing' };
        const age = Date.now() - new Date(w.seen_at).getTime();
        return age < 5 * 60_000 ? { state: 'reachable', version: null, code: 'heartbeat_recent' } : { state: 'degraded', version: null, code: 'heartbeat_old' };
      },
    });
  }
  if (config.meetUrl) {
    out.push({
      key: 'mirotalk',
      name: 'MiroTalk (Meetings)',
      endpoint: config.meetUrl,
      check: async () => {
        const r = await probe(`${strip(config.meetUrl)}/`);
        if ('error' in r) return failed(r);
        return r.status >= 200 && r.status < 400 ? { state: 'reachable', version: null, code: 'ok' } : httpState(r.status);
      },
    });
  }
  // Phase 6: Überwachung – Prüfung mit derselben lesenden Abfrage wie der Poller (Anmeldung bzw. /metrics)
  const fromSource = async (f: () => Promise<unknown[]>): Promise<CheckResult> => {
    try {
      const items = await f();
      return { state: 'authorized', version: null, code: items.length ? 'ok' : 'empty' };
    } catch (e) {
      const code = (e as { code?: string }).code ?? 'invalid_response';
      return { state: code === 'denied' ? 'denied' : code === 'unreachable' ? 'unknown' : code === 'invalid_response' ? 'incompatible' : 'degraded', version: null, code };
    }
  };
  const mon = config.monitoring;
  if (mon.beszel) out.push({ key: 'beszel', name: 'Beszel (Server-Überwachung)', endpoint: mon.beszel.url, check: () => fromSource(() => fetchBeszel(mon.beszel!)) });
  if (mon.uptimeKuma) out.push({ key: 'uptime-kuma', name: 'Uptime Kuma (Erreichbarkeit)', endpoint: mon.uptimeKuma.url, check: () => fromSource(() => fetchKuma(mon.uptimeKuma!)) });
  // Phase 6: Frigate – Anmeldung (falls eingerichtet) und Kameraliste, nur lesend
  if (config.frigate) out.push({ key: 'frigate', name: 'Frigate (Video)', endpoint: config.frigate.url, check: () => fromSource(() => frigateClient(config.frigate!).cameraConfig(true)) });
  // Phase 6: ScreenTinker – Geräteliste mit dem API-Token, nur lesend
  if (config.screenTinker) out.push({ key: 'screentinker', name: 'ScreenTinker (Display)', endpoint: config.screenTinker.url, check: () => fromSource(() => screenTinkerClient(config.screenTinker!).devices()) });
  // Newsletter: Listmonk – Listen mit dem API-Benutzer, nur lesend
  if (config.listmonk) out.push({ key: 'listmonk', name: 'Listmonk (Newsletter)', endpoint: config.listmonk.url, check: () => fromSource(() => listmonkClient(config.listmonk!).lists()) });
  return out;
}
