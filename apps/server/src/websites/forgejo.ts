/**
 * Modul „Websites“: schlanker Forgejo-Client (REST v1). Nur die Aufrufe, die CMX braucht: Organisation je Kunde,
 * Repo aus der Vorlage, Actions-Geheimnis und -Variable für die Build-Meldung, Repo-Daten.
 */
import type { ForgejoConfig } from '../config';

export class ForgejoError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Testersatz für fetch */
export const forgejoHooks: { fetch?: typeof fetch } = {};

async function call<T>(cfg: ForgejoConfig, method: string, path: string, body?: unknown, timeoutMs = 20_000): Promise<{ status: number; data: T | null }> {
  const f = forgejoHooks.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(`${cfg.url}/api/v1${path}`, {
      method,
      headers: { Authorization: `token ${cfg.token}`, Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new ForgejoError(`Forgejo nicht erreichbar (${(e as Error).message}).`, 503);
  }
  const text = await res.text();
  let data: T | null = null;
  try {
    data = text ? (JSON.parse(text) as T) : null;
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

const fail = (what: string, status: number, data: unknown) => {
  const msg = (data as { message?: string } | null)?.message;
  if (status === 401 || status === 403) return new ForgejoError(`${what}: Forgejo lehnt das Token ab (Rechte prüfen).`, status);
  return new ForgejoError(`${what}: Forgejo antwortet ${status}${msg ? ` – ${String(msg).slice(0, 200)}` : ''}.`, status);
};

export async function ensureOrg(cfg: ForgejoConfig, org: string, fullName: string): Promise<void> {
  const got = await call(cfg, 'GET', `/orgs/${encodeURIComponent(org)}`);
  if (got.status === 200) return;
  if (got.status !== 404) throw fail('Organisation lesen', got.status, got.data);
  const made = await call(cfg, 'POST', '/orgs', { username: org, full_name: fullName.slice(0, 100), visibility: 'private' });
  if (made.status !== 201 && made.status !== 422) throw fail('Organisation anlegen', made.status, made.data);
}

export interface RepoInfo {
  htmlUrl: string;
  defaultBranch: string;
}

export async function getRepo(cfg: ForgejoConfig, owner: string, name: string): Promise<RepoInfo | null> {
  const r = await call<{ html_url: string; default_branch: string }>(cfg, 'GET', `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`);
  if (r.status === 404) return null;
  if (r.status !== 200 || !r.data) throw fail('Repo lesen', r.status, r.data);
  return { htmlUrl: r.data.html_url, defaultBranch: r.data.default_branch || 'main' };
}

export async function generateRepo(cfg: ForgejoConfig, owner: string, name: string, description: string, template = cfg.template): Promise<RepoInfo> {
  const existing = await getRepo(cfg, owner, name);
  if (existing) return existing;
  const [tOwner, tRepo] = template.split('/') as [string, string];
  const r = await call<{ html_url: string; default_branch: string }>(cfg, 'POST', `/repos/${encodeURIComponent(tOwner)}/${encodeURIComponent(tRepo)}/generate`, {
    owner,
    name,
    description: description.slice(0, 250),
    private: true,
    git_content: true,
    topics: true,
    labels: true,
    webhooks: false,
  });
  if (r.status !== 201 || !r.data) throw fail(`Repo aus Vorlage ${template} anlegen`, r.status, r.data);
  return { htmlUrl: r.data.html_url, defaultBranch: r.data.default_branch || 'main' };
}

export async function setActionsSecret(cfg: ForgejoConfig, owner: string, repo: string, key: string, value: string): Promise<void> {
  const r = await call(cfg, 'PUT', `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/secrets/${encodeURIComponent(key)}`, { data: value });
  if (r.status !== 201 && r.status !== 204) throw fail(`Actions-Geheimnis ${key} setzen`, r.status, r.data);
}

export async function setActionsVariable(cfg: ForgejoConfig, owner: string, repo: string, key: string, value: string): Promise<void> {
  const path = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/variables/${encodeURIComponent(key)}`;
  const made = await call(cfg, 'POST', path, { value });
  if (made.status === 201 || made.status === 204) return;
  if (made.status !== 409 && made.status !== 400) throw fail(`Actions-Variable ${key} anlegen`, made.status, made.data);
  const upd = await call(cfg, 'PUT', path, { name: key, value });
  if (upd.status !== 201 && upd.status !== 204) throw fail(`Actions-Variable ${key} setzen`, upd.status, upd.data);
}

/** Adressen in der Forgejo-Registry, wie die CI der Vorlage sie veröffentlicht */
export const registryHost = (cfg: ForgejoConfig) => new URL(cfg.url).host;
export const staticArtifactUrl = (cfg: ForgejoConfig, owner: string, repo: string, commit: string, ext: 'zst' | 'gz' = 'zst') =>
  `${cfg.url}/api/packages/${encodeURIComponent(owner)}/generic/${encodeURIComponent(repo)}/${commit}/site.tar.${ext}`;

/** Archiv eines Builds: ältere CI-Dateien laden site.tar.gz hoch; ohne klare Antwort der Registry gilt site.tar.zst */
export async function findArtifact(cfg: ForgejoConfig, owner: string, repo: string, commit: string): Promise<string> {
  const r = await call<{ name?: string }[]>(cfg, 'GET', `/packages/${encodeURIComponent(owner)}/generic/${encodeURIComponent(repo)}/${commit}/files`).catch(() => null);
  const names = r?.status === 200 && Array.isArray(r.data) ? r.data.map((f) => f.name) : [];
  return staticArtifactUrl(cfg, owner, repo, commit, names.includes('site.tar.gz') && !names.includes('site.tar.zst') ? 'gz' : 'zst');
}

/* ------------------------------------------------------------ Dateien und Branches (generierte Websites) */
const repoPath = (owner: string, repo: string) => `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

/** Commit, auf den ein Branch zeigt; null = Branch fehlt */
export async function branchHead(cfg: ForgejoConfig, owner: string, repo: string, branch: string): Promise<string | null> {
  const r = await call<{ commit?: { id?: string } }>(cfg, 'GET', `${repoPath(owner, repo)}/branches/${encodeURIComponent(branch)}`);
  if (r.status === 404) return null;
  if (r.status !== 200 || !r.data?.commit?.id) throw fail(`Branch ${branch} lesen`, r.status, r.data);
  return r.data.commit.id;
}

export interface RepoEntry {
  path: string;
  /** 120000 = Symlink, 160000 = Submodul */
  mode: string;
  sha: string;
  size: number;
}
/** alle Dateien eines Commits (ohne Ordner) */
export async function repoTree(cfg: ForgejoConfig, owner: string, repo: string, commit: string): Promise<RepoEntry[]> {
  const out: RepoEntry[] = [];
  for (let page = 1; page <= 20; page++) {
    const r = await call<{ tree?: (RepoEntry & { type: string })[]; truncated?: boolean }>(cfg, 'GET', `${repoPath(owner, repo)}/git/trees/${commit}?recursive=true&per_page=1000&page=${page}`);
    if (r.status !== 200 || !Array.isArray(r.data?.tree)) throw fail('Dateien des Repos lesen', r.status, r.data);
    out.push(...r.data.tree.filter((e) => e.type !== 'tree').map((e) => ({ path: e.path, mode: e.mode, sha: e.sha, size: Number(e.size) || 0 })));
    if (!r.data.truncated || !r.data.tree.length) return out;
  }
  throw new ForgejoError('Das Repo hat zu viele Dateien.', 422);
}

export async function readBlob(cfg: ForgejoConfig, owner: string, repo: string, sha: string): Promise<Buffer> {
  const r = await call<{ content?: string }>(cfg, 'GET', `${repoPath(owner, repo)}/git/blobs/${sha}`);
  if (r.status !== 200 || typeof r.data?.content !== 'string') throw fail('Datei aus dem Repo lesen', r.status, r.data);
  return Buffer.from(r.data.content, 'base64');
}

export interface FileChange {
  operation: 'create' | 'update' | 'delete';
  path: string;
  /** nur create/update */
  content?: Buffer;
  /** Blob-SHA der bisherigen Datei (update, delete): hat sie sich inzwischen geändert, lehnt Forgejo ab */
  sha?: string;
}
/** Mehrere Dateien in genau einem Commit schreiben; mit `newBranch` auf einem neuen Branch ab `branch`. Nie Force-Push. */
export async function commitFiles(cfg: ForgejoConfig, owner: string, repo: string, x: { branch: string; newBranch?: string; message: string; files: FileChange[] }): Promise<string> {
  const r = await call<{ commit?: { sha?: string } }>(
    cfg,
    'POST',
    `${repoPath(owner, repo)}/contents`,
    {
      branch: x.branch,
      ...(x.newBranch ? { new_branch: x.newBranch } : {}),
      message: x.message,
      files: x.files.map((f) => ({ operation: f.operation, path: f.path, ...(f.content ? { content: f.content.toString('base64') } : {}), ...(f.sha ? { sha: f.sha } : {}) })),
    },
    120_000,
  );
  if (r.status !== 201 || !r.data?.commit?.sha) throw fail('Dateien speichern', r.status, r.data);
  return r.data.commit.sha;
}

export async function deleteBranch(cfg: ForgejoConfig, owner: string, repo: string, branch: string): Promise<void> {
  const r = await call(cfg, 'DELETE', `${repoPath(owner, repo)}/branches/${encodeURIComponent(branch)}`);
  if (r.status !== 204 && r.status !== 404) throw fail(`Branch ${branch} löschen`, r.status, r.data);
}

/** Commits nach `from` bis `to`; null = `from` ist im Repo nicht (mehr) bekannt */
export async function commitsBetween(cfg: ForgejoConfig, owner: string, repo: string, from: string, to: string): Promise<{ sha: string; message: string }[] | null> {
  const r = await call<{ commits?: { sha: string; commit?: { message?: string } }[] }>(cfg, 'GET', `${repoPath(owner, repo)}/compare/${from}...${to}`);
  if (r.status === 404) return null;
  if (r.status !== 200) throw fail('Commits vergleichen', r.status, r.data);
  return (r.data?.commits ?? []).map((c) => ({ sha: c.sha, message: c.commit?.message ?? '' }));
}

/** Pausen beim Zusammenführen (Tests kürzer) */
export const mergeHooks = { pauseMs: 1500 };
/**
 * `from` ohne Merge-Commit nach `into` übernehmen (nur Fast-Forward, nie Force-Push). Forgejo kann das nur über einen
 * Pull Request; scheitert es, wird er wieder geschlossen und `into` bleibt unverändert.
 */
export async function fastForward(cfg: ForgejoConfig, owner: string, repo: string, x: { from: string; into: string; commit: string; title: string }): Promise<void> {
  const base = repoPath(owner, repo);
  const set = await call(cfg, 'PATCH', base, { has_pull_requests: true, allow_fast_forward_only_merge: true });
  if (set.status !== 200) throw fail('Repo für die Übernahme einstellen', set.status, set.data);
  const pr = await call<{ number?: number }>(cfg, 'POST', `${base}/pulls`, { head: x.from, base: x.into, title: x.title });
  if (pr.status !== 201 || !pr.data?.number) throw fail('Übernahme vorbereiten', pr.status, pr.data);
  let last: { status: number; data: unknown } = { status: 0, data: null };
  // Forgejo prüft neue Pull Requests im Hintergrund; bis dahin antwortet es mit 405
  for (let n = 0; n < 10; n++) {
    last = await call(cfg, 'POST', `${base}/pulls/${pr.data.number}/merge`, { Do: 'fast-forward-only', head_commit_id: x.commit, delete_branch_after_merge: true });
    if (last.status === 200) return;
    if (last.status !== 405) break;
    await new Promise((r) => setTimeout(r, mergeHooks.pauseMs));
  }
  await call(cfg, 'PATCH', `${base}/pulls/${pr.data.number}`, { state: 'closed' }).catch(() => undefined);
  throw fail(`Übernahme nach ${x.into}`, last.status, last.data);
}
