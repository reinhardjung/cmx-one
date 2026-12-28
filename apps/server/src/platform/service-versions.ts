/**
 * Footer-Symbole (17.12.2026): installierte Version je Dienst und neueste veröffentlichte Version.
 * - Installiert: aus CMX_SERVICE_IMAGES (deploy/cmx.sh schreibt vor jedem Start die Abbilder aus `compose config --images`).
 * - Neueste: GitHub „latest release“ des Projekts, 12 h zwischengespeichert; Fehler = unbekannt (nie blockierend).
 *   Vorabversionen (Beta, Alpha, RC) gelten nicht als Update und werden getrennt gemeldet (22.12.2026).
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
  [/(^|\/)stalwartlabs\/stalwart$/, 'mail'],
  [/(^|\/)bulwarkmail\/webmail$/, 'webmail'],
  [/(^|\/)listmonk\/listmonk$/, 'newsletter'],
  [/(^|\/)umamisoftware\/umami$/, 'visitors'],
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
  visitors: 'umami-software/umami',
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
/** stable = neueste fertige Version; preview = neuere Vorabversion (Beta, Alpha, RC) mit Zusatz, z. B. „7.0.0-beta.3“ */
export interface LatestVersions {
  stable: string | null;
  preview: string | null;
}
const latestCache = new Map<string, { at: number; v: LatestVersions }>();

interface Release {
  /** Text vor der Nummer („v“, „fleet-v“) – trennt mehrere Produkte im selben Projekt */
  prefix: string;
  version: string;
  /** Zusatz einer Vorabversion („-beta.3“), leer = fertige Version */
  suffix: string;
}

/** Vorab ist, was der Tag so nennt oder GitHub so kennzeichnet: Listmonk meldet Betas dort als normale Veröffentlichung. */
function releaseOf(x: unknown): Release | null {
  const r = x as { tag_name?: unknown; prerelease?: unknown; draft?: unknown } | null;
  if (typeof r?.tag_name !== 'string' || r.draft === true) return null;
  const m = /^(\D*)(\d+(?:\.\d+){0,3})([-.]?(?:alpha|beta|rc|preview|pre|dev|nightly)[\w.-]*)?/i.exec(r.tag_name);
  if (!m) return null;
  return { prefix: m[1]!, version: m[2]!, suffix: m[3] ?? (r.prerelease === true ? '-pre' : '') };
}

/** neueste zuerst; bei gleicher Nummer alpha < beta < rc und beta.9 < beta.10 */
const byNewest = (a: Release, b: Release) =>
  isNewer(a.version, b.version) ? -1 : isNewer(b.version, a.version) ? 1 : b.suffix.localeCompare(a.suffix, 'en', { numeric: true, sensitivity: 'base' });

async function github(path: string): Promise<unknown> {
  try {
    const res = await (versionHooks.fetch ?? fetch)(`https://api.github.com/repos/${path}`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'cmx-one' },
      signal: AbortSignal.timeout(5_000),
    });
    if (res.ok) return await res.json();
    await res.body?.cancel().catch(() => undefined);
  } catch {
    // Fehler = unbekannt
  }
  return null;
}

export async function latestVersions(key: IntegrationServiceKey): Promise<LatestVersions> {
  const repo = SERVICE_REPO[key];
  if (!repo) return { stable: null, preview: null };
  const now = (versionHooks.now ?? Date.now)();
  const c = latestCache.get(repo);
  if (c && now - c.at < LATEST_MS) return c.v;
  const [latestRaw, listRaw] = await Promise.all([github(`${repo}/releases/latest`), github(`${repo}/releases?per_page=50`)]);
  const v: LatestVersions = { stable: null, preview: null };
  const latest = releaseOf(latestRaw);
  if (latest) {
    const all = [latest, ...(Array.isArray(listRaw) ? listRaw.map(releaseOf) : [])].filter((r): r is Release => r?.prefix === latest.prefix).sort(byNewest);
    // „latest“ gilt wie bisher; nur wenn es selbst eine Vorabversion ist, zählt die neueste fertige aus der Liste
    v.stable = (latest.suffix ? all.find((r) => !r.suffix) : latest)?.version ?? null;
    const pre = all.find((r) => r.suffix);
    if (pre && (!v.stable || isNewer(pre.version, v.stable))) v.preview = `${pre.version}${pre.suffix}`;
  }
  latestCache.set(repo, { at: now, v });
  return v;
}

export function resetVersionCache(): void {
  latestCache.clear();
}
