/**
 * Footer-Symbole: eingerichtete Dienste dieser Installation mit Adresse und Erreichbarkeit.
 * Nur Dienste mit CMX_*_HOST erscheinen; geprüft wird die öffentliche Adresse (ohne Weiterleitungen zu folgen,
 * eine Anmeldeweiterleitung der Schranke gilt als erreichbar). Ergebnisse 60 s zwischengespeichert.
 */
import { INTEGRATION_SERVICES, TOOL_GROUPS, type ExternalServiceStatus } from '@cmx/contracts';
import type { IntegrationServiceKey } from '@cmx/contracts';
import type { ServerConfig } from '../config';
import { isNewer, latestVersions, versionOf } from './service-versions';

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

/** Anbindung an CMX One eingerichtet? (nur Dienste, die CMX selbst abfragt; übrige gelten als eingerichtet) */
function configuredOf(key: IntegrationServiceKey, c: Partial<ServerConfig>): boolean {
  switch (key) {
    case 'uptime':
      return !!c.monitoring?.uptimeKuma;
    case 'servers':
      return !!c.monitoring?.beszel;
    case 'security':
      return !!c.monitoring?.wazuh;
    case 'terminal':
      return !!c.termix;
    case 'meet':
      return !!c.meetUrl;
    case 'video':
      return !!c.frigate;
    case 'mail':
      return !!c.mailProvisionFile;
    case 'newsletter':
      return !!c.listmonk;
    case 'visitors':
      return !!c.umami;
    default:
      return true;
  }
}

/**
 * Footer-Liste (17.12.2026): alle Dienste, auch nicht eingerichtete (grau), mit Version, neuester Version und
 * ob die Anbindung an CMX eingerichtet ist. Farben setzt die Oberfläche (Regel 71).
 */
export async function footerServiceList(config: Pick<ServerConfig, 'serviceLinks'> & Partial<ServerConfig>): Promise<ExternalServiceStatus[]> {
  const live = await footerServices(config);
  return Promise.all(
    INTEGRATION_SERVICES.map(async (s): Promise<ExternalServiceStatus> => {
      const hit = live.find((x) => x.key === s.key);
      if (!hit) return { ...s, url: null, state: 'not_installed', detail: 'Nicht installiert', version: null, latestVersion: null, latestPreview: null, configured: false };
      const version = config.serviceVersions?.[s.key] ?? null;
      const { stable, preview } = version ? await latestVersions(s.key) : { stable: null, preview: null };
      // Vorabversion nur nennen, wenn sie neuer ist als die installierte Version
      const latestPreview = version && preview && isNewer(versionOf(preview)!, version) ? preview : null;
      return { ...hit, version, latestVersion: stable, latestPreview, configured: configuredOf(s.key, config) };
    }),
  );
}

/**
 * Gruppe je Tool (21.12.2026, Reiny, Regel 97): Administratoren sehen alle Tools. Wer nicht Administrator ist, sieht nur die
 * Tools seiner Tool-Gruppen aus Pocket ID (bei der letzten Anmeldung gemerkt), und nur installierte. Webmail gehört zum
 * Mail-Symbol und kommt mit, wenn „mail“ erlaubt ist.
 */
export function visibleFor(items: ExternalServiceStatus[], role: string, groups: readonly string[]): ExternalServiceStatus[] {
  if (role === 'admin') return items;
  const mine = new Set(groups);
  const allowed = (key: string) => {
    const g = TOOL_GROUPS[(key === 'webmail' ? 'mail' : key) as keyof typeof TOOL_GROUPS];
    return !!g && mine.has(g);
  };
  return items.filter((s) => s.state !== 'not_installed' && allowed(s.key));
}
