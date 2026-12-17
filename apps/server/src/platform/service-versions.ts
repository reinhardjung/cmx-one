/**
 * Footer-Symbole (17.12.2026): installierte Version je Dienst und neueste veröffentlichte Version.
 * - Installiert: aus CMX_SERVICE_IMAGES (deploy/cmx.sh schreibt vor jedem Start die Abbilder aus `compose config --images`).
 * - Neueste: GitHub „latest release“ des Projekts, 12 h zwischengespeichert; Fehler = unbekannt (nie blockierend).
 */
import type { IntegrationServiceKey } from '@cmx/contracts';

/** Abbild-Name (ohne Registry/Tag) → Dienst */
const IMAGE_SERVICE: [RegExp, IntegrationServiceKey][] = [
  [/(^|\/)louislam\/uptime-kuma$/, 'uptime'],
  [/(^|\/)henrygd\/beszel$/, 'servers'],
  [/(^|\/)patchmon\/patchmon-server$/, 'patch'],
  [/(^|\/)wazuh\/wazuh-dashboard$/, 'security'],
  [/(^|\/)fleetdm\/fleet$/, 'devices'],
  [/(^|\/)termix-ssh\/termix$/, 'terminal'],
  [/(^|\/)mirotalk\/sfu$/, 'meet'],
  [/(^|\/)blakeblackshear\/frigate$/, 'video'],
  [/(^|\/)screentinker\/screentinker$/, 'display'],
  [/(^|\/)stalwartlabs\/stalwart$/, 'mail'],
  [/(^|\/)bulwarkmail\/webmail$/, 'webmail'],
  [/(^|\/)listmonk\/listmonk$/, 'newsletter'],
];

/** GitHub-Projekt je Dienst (für „Update verfügbar“) */
export const SERVICE_REPO: Partial<Record<IntegrationServiceKey, string>> = {
  uptime: 'louislam/uptime-kuma',
  servers: 'henrygd/beszel',
  patch: 'PatchMon/PatchMon',
  security: 'wazuh/wazuh',
  devices: 'fleetdm/fleet',
  terminal: 'Termix-SSH/Termix',
  video: 'blakeblackshear/frigate',
  mail: 'stalwartlabs/stalwart',
  webmail: 'bulwarkmail/webmail',
  newsletter: 'knadh/listmonk',
};

/** Versionsnummer aus einem Tag: „v1.2.4“, „fleet-v4.89.0“, „26.10.5@sha256:…“ → „1.2.4“ usw.; Digest allein → null */
export function versionOf(tag: string): string | null {
  const m = /(\d+(?:\.\d+){0,3})/.exec(tag.split('@')[0] ?? '');
  return m ? m[1]! : null;
}

/** CMX_SERVICE_IMAGES („a/b:1.2 c/d:3“) → installierte Version je Dienst */
export function installedVersions(images: string | undefined): Partial<Record<IntegrationServiceKey, string>> {
  const out: Partial<Record<IntegrationServiceKey, string>> = {};
  for (const ref of (images ?? '').replace(/^"|"$/g, '').split(/\s+/).filter(Boolean)) {
    const noDigest = ref.split('@')[0]!;
    const colon = noDigest.lastIndexOf(':');
    const name = colon > noDigest.lastIndexOf('/') ? noDigest.slice(0, colon) : noDigest;
    const tag = colon > noDigest.lastIndexOf('/') ? noDigest.slice(colon + 1) : '';
    const hit = IMAGE_SERVICE.find(([re]) => re.test(name.toLowerCase()));
    const v = tag ? versionOf(tag) : null;
    if (hit && v && !out[hit[1]]) out[hit[1]] = v;
  }
  return out;
}

/** a neuer als b (numerisch, Teil für Teil) */
export function isNewer(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

export const versionHooks: { fetch?: typeof fetch; now?: () => number } = {};
const LATEST_MS = 12 * 3600_000;
const latestCache = new Map<string, { at: number; v: string | null }>();

export async function latestVersion(key: IntegrationServiceKey): Promise<string | null> {
  const repo = SERVICE_REPO[key];
  if (!repo) return null;
  const now = (versionHooks.now ?? Date.now)();
  const c = latestCache.get(repo);
  if (c && now - c.at < LATEST_MS) return c.v;
  let v: string | null = null;
  try {
    const res = await (versionHooks.fetch ?? fetch)(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'cmx-one' },
      signal: AbortSignal.timeout(5_000),
    });
    if (res.ok) {
      const j = (await res.json()) as { tag_name?: unknown };
      v = typeof j.tag_name === 'string' ? versionOf(j.tag_name) : null;
    } else await res.body?.cancel().catch(() => undefined);
  } catch {
    v = null;
  }
  latestCache.set(repo, { at: now, v });
  return v;
}

export function resetVersionCache(): void {
  latestCache.clear();
}
