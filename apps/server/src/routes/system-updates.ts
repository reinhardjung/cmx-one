import { ApiError, PACKAGE_KEYS, parsePackages, withRequired, type AiSize, type PackageKey, type SystemPackagesOverview, type SystemServiceUpdate, type SystemServiceVersion, type SystemUpdateOverview, type SystemUpdateRelease, type SystemUpdateRun } from '@cmx/contracts';
import { lstat, open, readFile, rename, statfs, writeFile } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import type { Actor } from '../engine/types';
import type { Router } from '../http/http';

/**
 * System → Updates (Entscheid 17.12.2026, nur Administration): veröffentlichte Versionen (GitHub Releases) anzeigen
 * und ein Update auf eine gewählte Version auslösen. Kein automatisches Ausrollen – jedes Update löst die
 * Administration selbst aus.
 *
 * Die App führt selbst nichts auf dem Server aus. Sie legt nur die Versionsnummer als Auftrag in
 * <updateDir>/inbox/request ab; der Update-Dienst des Servers (systemd cmx-update.path → deploy/cmx.sh update-run,
 * als root) prüft die Nummer, führt `deploy/cmx.sh update X.Y.Z` aus (Sicherung, Umstellung, bei Fehler zurück) und
 * schreibt Zustand (state) und Protokoll (update.log) in <updateDir>, das für die App nur lesbar ist.
 *
 * Zusatzdienste (Stalwart, Pocket ID, Wazuh …): Stand je Dienst schreibt der Server alle 5 Minuten nach
 * <updateDir>/services.json (deploy/update-services.py, Katalog deploy/update-catalog.json). Verfügbare Versionen liest
 * die App aus der Registry des Abbilds (Docker Hub, GHCR, Quay, Forgejo). Auftrag „svc <dienst> <tag>“ bzw.
 * „pakete <liste> <gross|klein>“ (System → Pakete, Regel 136), „vpn …“ (System → VPN, Regel 181, system-vpn.ts) bzw. „restore <dienst>“: Sicherung des Dienstes, neue Version, Prüfung, bei Absturz sofort zurück; Fallback nach 1 Stunde.
 */
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const RELEASES_URL = 'https://api.github.com/repos/reinhardjung/cmx-one/releases?per_page=50';
const CACHE_MS = 10 * 60_000;
/** Solange die Pakete einer Version noch fehlen, wird öfter nachgesehen */
const PENDING_MS = 60_000;
/** Abbilder einer Version (.github/workflows/release.yml lädt sie in dieser Reihenfolge hoch) */
const IMAGES = ['app', 'web', 'backup'];
const LOG_BYTES = 64 * 1024;
/** Ein Lauf ohne Abschluss nach so langer Zeit gilt als „Ergebnis unklar“ (z. B. Server neu gestartet) */
const STALE_MS = 3 * 3600_000;

const admin = (actor: Actor) => {
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur Administratoren dürfen Updates installieren.');
};

/** Versionsvergleich a < b */
export function older(a: string, b: string): boolean {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0);
  return false;
}

/**
 * GitHub-Releases → Versionen (neueste zuerst; Entwürfe und fremde Tags weg). Als „Pre-release“ markierte Releases mit
 * normaler Versionsnummer zählen mit (20.12.2026: 1.0.27–1.0.29 waren so markiert, die Seite zeigte 1.0.26 als neueste).
 */
export function parseReleases(json: unknown): SystemUpdateRelease[] {
  if (!Array.isArray(json)) return [];
  const out: SystemUpdateRelease[] = [];
  for (const r of json as Record<string, unknown>[]) {
    if (!r || r.draft) continue;
    const version = String(r.tag_name ?? '').replace(/^v/, '');
    if (!VERSION_RE.test(version)) continue;
    const notes = typeof r.body === 'string' ? r.body.trim() : '';
    out.push({
      version,
      publishedAt: typeof r.published_at === 'string' ? r.published_at : null,
      notes: notes.length > 4000 ? `${notes.slice(0, 4000)} …` : notes,
      url: typeof r.html_url === 'string' && r.html_url.startsWith('https://github.com/') ? r.html_url : `https://github.com/reinhardjung/cmx-one/releases/tag/v${version}`,
    });
  }
  return out.sort((a, b) => (older(a.version, b.version) ? 1 : older(b.version, a.version) ? -1 : 0));
}

/** Zustandsdatei des Update-Dienstes (Zeilen key=value) */
export function parseState(text: string, log: string, now = Date.now()): SystemUpdateRun | null {
  const v: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) v[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  if (!v.state) return null;
  let state: SystemUpdateRun['state'] = v.state === 'running' ? 'running' : v.state === 'succeeded' ? 'succeeded' : v.state === 'watching' ? 'watching' : 'failed';
  const startedAt = v.started || null;
  if (state === 'running' && startedAt && now - Date.parse(startedAt) > STALE_MS) state = 'unclear';
  const target = v.target || 'cmx';
  return { state, target, targetLabel: target === 'cmx' ? 'CMX One' : target === 'pakete' ? 'Pakete' : target === 'vpn' ? 'VPN' : target, action: v.action === 'restore' ? 'restore' : 'update', version: v.version ?? '', from: v.from || null, startedAt, finishedAt: v.finished || null, log };
}

/** Auftrag in inbox/request (Format wie deploy/cmx.sh update-run) → wartender Lauf */
export function parseRequest(text: string, installed: string): SystemUpdateRun | null {
  const w = text.trim().split(/\s+/);
  const base = { state: 'requested' as const, startedAt: null, finishedAt: null, log: '' };
  if (w.length === 1 && VERSION_RE.test(w[0]!)) return { ...base, target: 'cmx', targetLabel: 'CMX One', action: 'update', version: w[0]!, from: installed };
  if (w[0] === 'cmx' && w.length === 2 && VERSION_RE.test(w[1]!)) return { ...base, target: 'cmx', targetLabel: 'CMX One', action: 'update', version: w[1]!, from: installed };
  if (w[0] === 'svc' && w.length === 3 && KEY_RE.test(w[1]!) && TAG_RE.test(w[2]!)) return { ...base, target: w[1]!, targetLabel: w[1]!, action: 'update', version: w[2]!, from: null };
  if (w[0] === 'pakete' && w.length === 3) return { ...base, target: 'pakete', targetLabel: 'Pakete', action: 'update', version: '', from: null };
  if (w[0] === 'vpn' && (w.length === 2 || w.length === 3)) return { ...base, target: 'vpn', targetLabel: 'VPN', action: 'update', version: '', from: null };
  if (w[0] === 'restore' && w.length === 2 && KEY_RE.test(w[1]!)) return { ...base, target: w[1]!, targetLabel: w[1]!, action: 'restore', version: '', from: null };
  return null;
}

// ---------------------------------------------------------------- Zusatzdienste: Versionen aus der Registry
const KEY_RE = /^[a-z0-9-]{1,32}$/;
/** Tag (1.2.3, v1.2.3) oder Digest für Abbilder ohne Versions-Tags (MiroTalk: nur „latest“) */
const TAG_RE = /^(?:[A-Za-z0-9][A-Za-z0-9._-]{0,63}|@sha256:[0-9a-f]{64})$/;
const DIGEST_RE = /^@sha256:[0-9a-f]{64}$/;
const SEMVER_TAG = /^(v?)(\d+)\.(\d+)\.(\d+)$/;
const TAGS_MS = 3600_000;
export const registryHooks: { fetch?: typeof fetch } = {};
export interface RegistryTag {
  name: string;
  digest?: string;
  updated?: string;
}
const tagCache = new Map<string, { at: number; tags: RegistryTag[]; error: string | null }>();
export const resetTagCache = () => tagCache.clear();

/** Abbild „stalwartlabs/stalwart“, „ghcr.io/x/y“ → Registry und Pfad */
export function registryOf(repo: string): { host: string; path: string } {
  const parts = repo.split('/');
  if (parts.length > 1 && /[.:]/.test(parts[0]!)) return { host: parts[0]!, path: parts.slice(1).join('/') };
  return { host: 'docker.io', path: parts.length === 1 ? `library/${parts[0]}` : repo };
}

async function getJson(url: string, headers: Record<string, string> = {}): Promise<{ res: Response; json: unknown }> {
  const res = await (registryHooks.fetch ?? fetch)(url, { headers: { Accept: 'application/json', 'User-Agent': 'cmx-one', ...headers }, signal: AbortSignal.timeout(10_000) });
  const json = res.ok ? await res.json().catch(() => null) : (await res.body?.cancel().catch(() => undefined), null);
  return { res, json };
}

/**
 * Tags eines Abbilds. Docker Hub: neueste 100 (mit Digest und Datum). Sonst OCI-Registry mit anonymem Token; die
 * Liste ist dort nicht nach Version sortiert (GHCR: Frigate hat über 22 000 Tags) → alle Seiten, höchstens 40 bzw. 45 s.
 */
export async function registryTags(repo: string): Promise<RegistryTag[]> {
  const { host, path } = registryOf(repo);
  if (host === 'docker.io') {
    const { res, json } = await getJson(`https://hub.docker.com/v2/repositories/${path}/tags?page_size=100&ordering=last_updated`);
    if (!res.ok) throw new Error(`Docker Hub antwortet mit ${res.status}`);
    return ((json as { results?: { name?: unknown; digest?: unknown; last_updated?: unknown }[] })?.results ?? []).map((r) => ({
      name: String(r.name ?? ''),
      ...(typeof r.digest === 'string' && /^sha256:[0-9a-f]{64}$/.test(r.digest) ? { digest: r.digest } : {}),
      ...(typeof r.last_updated === 'string' ? { updated: r.last_updated } : {}),
    }));
  }
  const until = Date.now() + 45_000;
  let url: string | null = `https://${host}/v2/${path}/tags/list?n=1000`;
  let auth: Record<string, string> = {};
  const tags: RegistryTag[] = [];
  for (let page = 0; url && page < 40 && Date.now() < until; page++) {
    let { res, json } = await getJson(url, auth);
    if (res.status === 401 && !auth.Authorization) {
      const ch = res.headers.get('www-authenticate') ?? '';
      const realm = /realm="([^"]+)"/.exec(ch)?.[1];
      if (!realm || !realm.startsWith('https://')) throw new Error(`${host}: Anmeldung nicht möglich`);
      const q = new URLSearchParams();
      const service = /service="([^"]+)"/.exec(ch)?.[1];
      if (service) q.set('service', service);
      q.set('scope', /scope="([^"]+)"/.exec(ch)?.[1] ?? `repository:${path}:pull`);
      const t = await getJson(`${realm}?${q}`);
      const token = (t.json as { token?: string; access_token?: string } | null)?.token ?? (t.json as { access_token?: string } | null)?.access_token;
      if (!token) throw new Error(`${host}: kein Zugangstoken`);
      auth = { Authorization: `Bearer ${token}` };
      ({ res, json } = await getJson(url, auth));
    }
    if (!res.ok) throw new Error(`${host} antwortet mit ${res.status}`);
    tags.push(...(((json as { tags?: unknown[] })?.tags ?? []) as unknown[]).map((name) => ({ name: String(name) })));
    const next = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') ?? '')?.[1];
    url = next ? new URL(next, `https://${host}`).toString() : null;
  }
  return tags;
}

/**
 * Nur Versionen, deren Pakete wirklich abrufbar sind (24.12.2026: 1.0.62 war veröffentlicht, der Bau der Pakete aber
 * fehlgeschlagen, das Update brach mit „not found“ ab). Geprüft werden nur neuere Versionen als die installierte. Ist die
 * Registry nicht lesbar (Störung, privates Abbild), bleibt die Liste vollständig.
 */
export async function withPackages(releases: SystemUpdateRelease[], installed: string, registry: string): Promise<{ releases: SystemUpdateRelease[]; pending: boolean }> {
  if (!registry || !releases.some((r) => older(installed, r.version))) return { releases, pending: false };
  try {
    const tags = await Promise.all(IMAGES.map(async (i) => new Set((await registryTags(`${registry}${i}`)).map((t) => t.name))));
    const ready = releases.filter((r) => !older(installed, r.version) || tags.every((t) => t.has(r.version)));
    return { releases: ready, pending: ready.length < releases.length };
  } catch {
    return { releases, pending: false };
  }
}

const semParts = (t: string) => SEMVER_TAG.exec(t)?.slice(2, 5).map(Number) ?? null;

/**
 * Versionen für die Auswahl: nur x.y.z (gleiche „v“-Schreibweise wie installiert), neueste zuerst, höchstens 15.
 * Abbild nur per Digest festgelegt (MiroTalk veröffentlicht nur „latest“): aktueller Stand von „latest“ als Digest.
 */
export function pickVersions(input: (string | RegistryTag)[], installed: string, tested: string): SystemServiceVersion[] {
  const all = input.map((t) => (typeof t === 'string' ? { name: t } : t));
  if (DIGEST_RE.test(installed) || DIGEST_RE.test(tested)) {
    const latest = all.find((t) => t.name === 'latest' && t.digest);
    const out: SystemServiceVersion[] = [];
    if (latest) out.push({ version: `@${latest.digest}`, label: 'latest', date: latest.updated ?? null, tested: `@${latest.digest}` === tested, major: false });
    for (const keep of [installed, tested]) if (DIGEST_RE.test(keep) && !out.some((x) => x.version === keep)) out.push({ version: keep, label: null, date: null, tested: keep === tested, major: false });
    return out;
  }
  const tags = all.map((t) => t.name);
  const ref = installed || tested;
  const prefix = SEMVER_TAG.exec(ref)?.[1] ?? (tags.some((t) => /^v\d/.test(t)) ? 'v' : '');
  const major = semParts(ref)?.[0];
  const list = [...new Set(tags)].filter((t) => SEMVER_TAG.test(t) && SEMVER_TAG.exec(t)![1] === prefix);
  list.sort((a, b) => {
    const pa = semParts(a)!;
    const pb = semParts(b)!;
    for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pb[i]! - pa[i]!;
    return 0;
  });
  const top = list.slice(0, 15);
  for (const keep of [tested, installed]) if (keep && SEMVER_TAG.test(keep) && !top.includes(keep) && list.includes(keep)) top.push(keep);
  return top.map((version) => ({ version, tested: version === tested, major: major !== undefined && semParts(version)![0] !== major }));
}

interface HostService {
  key: string;
  label: string;
  repo: string;
  tag: string;
  tested: string;
  override: boolean;
  health?: string;
  watchUntil?: string | null;
  history?: { at: string; from: string; to: string; state: string; backup?: string; backupOk?: boolean }[];
}

async function readTail(path: string, max: number): Promise<string> {
  let fh;
  try {
    fh = await open(path, 'r');
    const { size } = await fh.stat();
    const len = Math.min(size, max);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    const text = buf.toString('utf8');
    return size > max ? `…\n${text.slice(text.indexOf('\n') + 1)}` : text;
  } catch {
    return '';
  } finally {
    await fh?.close();
  }
}

const exists = (p: string) => lstat(p).then(() => true, () => false);

export const installedVersion = () => (process.env.CMX_VERSION?.trim() || String(__CMX_VERSION__)).replace(/^v/, '');

/** Update-Dienst des Servers: Zustand lesen, Auftrag ablegen (System → Updates, Pakete, VPN) */
export function hostOrders(config: Pick<ServerConfig, 'updateDir'>) {
  const installed = installedVersion;
  /** Stand des Update-Dienstes: eingerichtet, laufender bzw. letzter Lauf */
  async function hostRun(): Promise<Pick<SystemUpdateOverview, 'available' | 'unavailableReason' | 'run'>> {
    const dir = config.updateDir;
    let available = false;
    let unavailableReason: string | null = null;
    let run: SystemUpdateRun | null = null;
    if (!process.env.CMX_REGISTRY?.trim()) unavailableReason = 'Diese Installation läuft nicht im Release-Betrieb – Updates hier mit git pull und deploy/cmx.sh up.';
    else if (!dir || !(await exists(join(dir, 'host-ready')))) unavailableReason = 'Der Update-Dienst ist auf diesem Server noch nicht eingerichtet. Er richtet sich beim nächsten Update auf der Kommandozeile selbst ein (sudo deploy/cmx.sh update X.Y.Z).';
    else available = true;
    if (dir) {
      const state = await readFile(join(dir, 'state'), 'utf8').catch(() => '');
      run = parseState(state, state ? await readTail(join(dir, 'update.log'), LOG_BYTES) : '');
      const req = parseRequest(await readFile(join(dir, 'inbox', 'request'), 'utf8').catch(() => ''), installed());
      if (req && run?.state !== 'running') run = req;
    }
    return { available, unavailableReason, run };
  }

  /** Auftrag für den Update-Dienst ablegen (atomar), nur wenn nichts läuft */
  async function request(cur: Pick<SystemUpdateOverview, 'available' | 'unavailableReason' | 'run'>, line: string, before?: (inbox: string) => Promise<void>) {
    if (!cur.available || !config.updateDir) throw new ApiError('conflict', cur.unavailableReason ?? 'Updates sind auf diesem Server nicht eingerichtet.');
    if (cur.run && (cur.run.state === 'requested' || cur.run.state === 'running')) throw new ApiError('conflict', `Es läuft bereits ein Auftrag (${cur.run.targetLabel}).`);
    const inbox = join(config.updateDir, 'inbox');
    await before?.(inbox);
    const tmp = join(inbox, `.request-${process.pid}`);
    await writeFile(tmp, `${line}\n`, { mode: 0o600 });
    await rename(tmp, join(inbox, 'request'));
  }
  return { hostRun, request };
}

export function registerSystemUpdateRoutes(r: Router, { db, config }: AppDeps): void {
  let cache: { at: number; releases: SystemUpdateRelease[]; pending: boolean; error: string | null } | null = null;
  const installed = installedVersion;
  const { hostRun, request } = hostOrders(config);

  async function releases() {
    if (cache && Date.now() - cache.at < (cache.pending ? PENDING_MS : CACHE_MS) && !cache.error) return cache;
    try {
      const res = await fetch(process.env.CMX_RELEASES_URL?.trim() || RELEASES_URL, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'cmx-one' }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`GitHub antwortet mit ${res.status}`);
      cache = { at: Date.now(), ...(await withPackages(parseReleases(await res.json()), installed(), process.env.CMX_REGISTRY?.trim() ?? '')), error: null };
    } catch (e) {
      cache = { at: Date.now(), releases: cache?.releases ?? [], pending: false, error: `Versionen nicht abrufbar (${e instanceof Error ? e.message : 'unbekannt'}).` };
    }
    return cache;
  }

  async function tagsOf(repo: string) {
    const c = tagCache.get(repo);
    if (c && Date.now() - c.at < (c.error ? 5 * 60_000 : TAGS_MS)) return c;
    let v: { at: number; tags: RegistryTag[]; error: string | null };
    try {
      v = { at: Date.now(), tags: await registryTags(repo), error: null };
    } catch (e) {
      v = { at: Date.now(), tags: c?.tags ?? [], error: `Versionen nicht abrufbar (${e instanceof Error ? e.message : 'unbekannt'}).` };
    }
    tagCache.set(repo, v);
    return v;
  }

  async function hostServices(): Promise<HostService[]> {
    if (!config.updateDir) return [];
    try {
      const j = JSON.parse(await readFile(join(config.updateDir, 'services.json'), 'utf8')) as { services?: HostService[] };
      return (j.services ?? []).filter((x) => x && KEY_RE.test(String(x.key)));
    } catch {
      return [];
    }
  }

  async function services(): Promise<SystemServiceUpdate[]> {
    const list = await hostServices();
    return Promise.all(
      list.map(async (h) => {
        const t = h.repo ? await tagsOf(h.repo) : { tags: [], error: 'Abbild unbekannt.' };
        const health = (['healthy', 'starting', 'crashed', 'stopped'] as const).find((x) => x === h.health) ?? 'stopped';
        const history = (h.history ?? []).map((x) => ({ at: String(x.at), from: String(x.from ?? ''), to: String(x.to ?? ''), state: (['ok', 'running', 'watching', 'rolled_back', 'restored'] as const).find((s) => s === x.state) ?? 'ok', backup: x.backupOk ? String(x.backup ?? '') || null : null }));
        return {
          key: h.key,
          label: String(h.label ?? h.key),
          repo: String(h.repo ?? ''),
          installed: String(h.tag ?? ''),
          tested: String(h.tested ?? ''),
          override: !!h.override,
          health,
          versions: pickVersions(t.tags, String(h.tag ?? ''), String(h.tested ?? '')),
          versionsError: t.error,
          watchUntil: h.watchUntil ?? null,
          history,
          // nur das letzte Update, solange es nicht schon zurückgesetzt wurde (wie deploy/update-services.py restore)
          canRestore: !!history[0]?.backup && (history[0].state === 'ok' || history[0].state === 'watching'),
        };
      }),
    );
  }

  async function overview(): Promise<SystemUpdateOverview> {
    const rel = await releases();
    const { available, unavailableReason, run } = await hostRun();
    const svc = available ? await services() : [];
    if (run && !['cmx', 'pakete', 'vpn'].includes(run.target)) {
      const s = svc.find((x) => x.key === run!.target);
      run.targetLabel = s?.label ?? run.target;
      // Überwachung beendet (update-watch): Ergebnis steht im Verlauf des Dienstes, nicht mehr in update/state
      if (run.state === 'watching' && s && !s.watchUntil && s.history[0]) run.state = s.history[0].state === 'ok' ? 'succeeded' : 'failed';
    }
    return { installed: installed(), latest: rel.releases[0]?.version ?? null, releases: rel.releases, releasesError: rel.error, available, unavailableReason, run, services: svc };
  }

  r.get('/api/v1/system/updates', async (req) => {
    admin(actorOf(req));
    return overview();
  });

  r.post('/api/v1/system/updates', async (req) => {
    const actor = actorOf(req);
    admin(actor);
    const b = (await req.body()) as { version?: unknown } | null;
    const version = typeof b?.version === 'string' ? b.version.trim().replace(/^v/, '') : '';
    if (!VERSION_RE.test(version)) throw new ApiError('validation', 'Ungültige Version (erwartet z. B. 1.2.0).');
    const cur = await overview();
    if (cur.available && version === cur.installed) throw new ApiError('conflict', `Version ${version} ist bereits installiert.`);
    if (cur.available && !cur.releases.some((x) => x.version === version)) throw new ApiError('validation', `Version ${version} ist nicht veröffentlicht oder ihre Pakete stehen noch nicht bereit.`);
    await request(cur, `cmx ${version}`);
    await audit(db, actor, 'settings', 'system', 'update', `Update von CMX One ${cur.installed} auf ${version} ausgelöst`);
    return overview();
  }, { stepUp: true });

  r.post('/api/v1/system/updates/services/:key', async (req) => {
    const actor = actorOf(req);
    admin(actor);
    const key = String(req.params.key ?? '');
    const b = (await req.body()) as { version?: unknown; restore?: unknown } | null;
    const cur = await overview();
    const svc = KEY_RE.test(key) ? cur.services.find((x) => x.key === key) : undefined;
    if (!svc) throw new ApiError(cur.available ? 'not_found' : 'conflict', cur.available ? 'Dienst nicht gefunden.' : (cur.unavailableReason ?? 'Updates sind auf diesem Server nicht eingerichtet.'));
    if (b?.restore === true) {
      if (!svc.canRestore) throw new ApiError('conflict', `Für ${svc.label} gibt es keine Sicherung vom letzten Update.`);
      await request(cur, `restore ${key}`);
      await audit(db, actor, 'settings', 'system', 'update', `${svc.label}: Programm und Daten auf den Stand vor dem letzten Update zurückgesetzt`);
      return overview();
    }
    const v = typeof b?.version === 'string' ? b.version.trim() : '';
    const tested = v === 'tested' || (!!svc.tested && v === svc.tested);
    if (!tested && !svc.versions.some((x) => x.version === v)) throw new ApiError('validation', `Version ${v || '–'} ist für ${svc.label} nicht verfügbar.`);
    if (v === svc.installed && !(tested && svc.override)) throw new ApiError('conflict', `${svc.label} ${v} ist bereits installiert.`);
    await request(cur, `svc ${key} ${tested ? 'tested' : v}`);
    await audit(db, actor, 'settings', 'system', 'update', `Update von ${svc.label} ${svc.installed || '–'} auf ${tested ? svc.tested || 'getestete Version' : v} ausgelöst`);
    return overview();
  }, { stepUp: true });

  /* ------------------------------------------------------------ System → Pakete (Regel 136) */
  function aiSize(): AiSize | null {
    const wanted = process.env.CMX_KI?.trim();
    if (process.env.CMX_AI_URL?.trim() && process.env.CMX_AI_URL.trim() !== 'http://ollama:11434') return null;
    if (wanted === 'gross' || wanted === 'klein') return wanted;
    const model = process.env.CMX_AI_MODEL?.trim();
    return !model ? null : model.endsWith(':1.5b') ? 'klein' : 'gross';
  }

  async function packages(): Promise<SystemPackagesOverview> {
    const host = await hostRun();
    const running = host.run?.state === 'requested' || host.run?.state === 'running';
    const fs = config.updateDir ? await statfs(config.updateDir).catch(() => null) : null;
    return {
      packages: parsePackages(process.env.CMX_PACKAGES) ?? PACKAGE_KEYS,
      ai: aiSize(),
      virus: !!config.clamav,
      available: host.available,
      unavailableReason: host.unavailableReason,
      server: { memMb: Math.round(totalmem() / 1024 / 1024), cpus: cpus().length, diskFreeGb: fs ? Math.floor((fs.bavail * fs.bsize) / 1024 ** 3) : null },
      run: host.run?.target === 'pakete' || running ? host.run : null,
    };
  }

  r.get('/api/v1/system/packages', async (req) => {
    admin(actorOf(req));
    return packages();
  });

  r.post('/api/v1/system/packages', async (req) => {
    const actor = actorOf(req);
    admin(actor);
    const b = (await req.body()) as { packages?: unknown; ai?: unknown; virus?: unknown } | null;
    if (!Array.isArray(b?.packages) || !b.packages.every((k) => PACKAGE_KEYS.includes(k as PackageKey))) throw new ApiError('validation', 'Unbekanntes Paket.');
    if (b.ai !== 'gross' && b.ai !== 'klein') throw new ApiError('validation', 'KI: gross oder klein.');
    if (typeof b.virus !== 'boolean') throw new ApiError('validation', 'Virenschutz: an oder aus.');
    const list = withRequired(b.packages as PackageKey[]);
    const cur = await packages();
    if (list.length === cur.packages.length && list.every((k) => cur.packages.includes(k)) && b.ai === (cur.ai ?? b.ai) && b.virus === cur.virus && cur.run?.state !== 'failed' && cur.run?.state !== 'unclear') throw new ApiError('conflict', 'Diese Auswahl ist bereits eingerichtet.');
    // Nur feste Wörter: Der Server prüft die Liste nochmals (deploy/cmx.sh update-run)
    const names = list.length === PACKAGE_KEYS.length ? 'alles' : ['kern', ...list].join(',');
    await request(cur, `pakete ${names} ${b.ai}${b.virus === cur.virus ? '' : b.virus ? ' an' : ' aus'}`);
    await audit(db, actor, 'settings', 'system', 'update', `Pakete geändert: ${names}, KI ${b.ai}, Virenschutz ${b.virus ? 'an' : 'aus'}`);
    return packages();
  }, { stepUp: true });
}
