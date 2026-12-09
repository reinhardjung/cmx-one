/**
 * Footer-Symbole: eingerichtete Dienste dieser Installation mit Adresse und Erreichbarkeit.
 * Nur Dienste mit CMX_*_HOST erscheinen; geprüft wird die öffentliche Adresse (ohne Weiterleitungen zu folgen,
 * eine Anmeldeweiterleitung der Schranke gilt als erreichbar). Ergebnisse 60 s zwischengespeichert.
 */
import { INTEGRATION_SERVICES, type ExternalServiceStatus } from '@cmx/contracts';
import type { ServerConfig } from '../config';

/** Testersatz */
export const footerHooks: { fetch?: typeof fetch; now?: () => number } = {};
const TIMEOUT_MS = 5_000;
const CACHE_MS = 60_000;
let cache: { at: number; key: string; items: ExternalServiceStatus[] } | null = null;

async function reachable(url: string): Promise<boolean> {
  try {
    const res = await (footerHooks.fetch ?? fetch)(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    await res.body?.cancel().catch(() => undefined);
    return res.status > 0 && res.status < 500;
  } catch {
    return false;
  }
}

export async function footerServices(config: Pick<ServerConfig, 'serviceLinks'>): Promise<ExternalServiceStatus[]> {
  const now = (footerHooks.now ?? Date.now)();
  const key = JSON.stringify(config.serviceLinks);
  if (cache && cache.key === key && now - cache.at < CACHE_MS) return cache.items;
  const items = await Promise.all(
    INTEGRATION_SERVICES.filter((s) => config.serviceLinks[s.key]).map(async (s): Promise<ExternalServiceStatus> => {
      const url = config.serviceLinks[s.key]!;
      const ok = await reachable(`${url}/`);
      return { ...s, url, state: ok ? 'connected' : 'unavailable', detail: ok ? 'Erreichbar' : 'Nicht erreichbar' };
    }),
  );
  cache = { at: now, key, items };
  return items;
}

/** Nur für Tests */
export function resetFooterCache(): void {
  cache = null;
}
