import { ApiError, type SystemUpdateOverview, type SystemUpdateRelease, type SystemUpdateRun } from '@cmx/contracts';
import { lstat, open, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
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
 */
const VERSION_RE = /^\d+\.\d+\.\d+$/;
const RELEASES_URL = 'https://api.github.com/repos/reinhardjung/cmx-one/releases?per_page=50';
const CACHE_MS = 10 * 60_000;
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

/** GitHub-Releases → Versionen (neueste zuerst; Entwürfe, Vorabversionen und fremde Tags weg) */
export function parseReleases(json: unknown): SystemUpdateRelease[] {
  if (!Array.isArray(json)) return [];
  const out: SystemUpdateRelease[] = [];
  for (const r of json as Record<string, unknown>[]) {
    if (!r || r.draft || r.prerelease) continue;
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
  let state: SystemUpdateRun['state'] = v.state === 'running' ? 'running' : v.state === 'succeeded' ? 'succeeded' : 'failed';
  const startedAt = v.started || null;
  if (state === 'running' && startedAt && now - Date.parse(startedAt) > STALE_MS) state = 'unclear';
  return { state, version: v.version ?? '', from: v.from || null, startedAt, finishedAt: v.finished || null, log };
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

export function registerSystemUpdateRoutes(r: Router, { db, config }: AppDeps): void {
  let cache: { at: number; releases: SystemUpdateRelease[]; error: string | null } | null = null;
  const installed = () => (process.env.CMX_VERSION?.trim() || String(__CMX_VERSION__)).replace(/^v/, '');

  async function releases() {
    if (cache && Date.now() - cache.at < CACHE_MS && !cache.error) return cache;
    try {
      const res = await fetch(process.env.CMX_RELEASES_URL?.trim() || RELEASES_URL, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'cmx-one' }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error(`GitHub antwortet mit ${res.status}`);
      cache = { at: Date.now(), releases: parseReleases(await res.json()), error: null };
    } catch (e) {
      cache = { at: Date.now(), releases: cache?.releases ?? [], error: `Versionen nicht abrufbar (${e instanceof Error ? e.message : 'unbekannt'}).` };
    }
    return cache;
  }

  async function overview(): Promise<SystemUpdateOverview> {
    const rel = await releases();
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
      const req = (await readFile(join(dir, 'inbox', 'request'), 'utf8').catch(() => '')).trim();
      if (VERSION_RE.test(req) && run?.state !== 'running') run = { state: 'requested', version: req, from: installed(), startedAt: null, finishedAt: null, log: '' };
    }
    return { installed: installed(), latest: rel.releases[0]?.version ?? null, releases: rel.releases, releasesError: rel.error, available, unavailableReason, run };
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
    if (!cur.available || !config.updateDir) throw new ApiError('conflict', cur.unavailableReason ?? 'Updates sind auf diesem Server nicht eingerichtet.');
    if (version === cur.installed) throw new ApiError('conflict', `Version ${version} ist bereits installiert.`);
    if (!cur.releases.some((x) => x.version === version)) throw new ApiError('validation', `Version ${version} ist nicht veröffentlicht.`);
    if (cur.run && (cur.run.state === 'requested' || cur.run.state === 'running')) throw new ApiError('conflict', `Es läuft bereits ein Update auf ${cur.run.version}.`);
    const inbox = join(config.updateDir, 'inbox');
    const tmp = join(inbox, `.request-${process.pid}`);
    await writeFile(tmp, `${version}\n`, { mode: 0o600 });
    await rename(tmp, join(inbox, 'request'));
    await audit(db, actor, 'settings', 'system', 'update', `Update von CMX One ${cur.installed} auf ${version} ausgelöst`);
    return overview();
  });
}
