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

async function call<T>(cfg: ForgejoConfig, method: string, path: string, body?: unknown): Promise<{ status: number; data: T | null }> {
  const f = forgejoHooks.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(`${cfg.url}/api/v1${path}`, {
      method,
      headers: { Authorization: `token ${cfg.token}`, Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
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

export async function generateRepo(cfg: ForgejoConfig, owner: string, name: string, description: string): Promise<RepoInfo> {
  const existing = await getRepo(cfg, owner, name);
  if (existing) return existing;
  const [tOwner, tRepo] = cfg.template.split('/') as [string, string];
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
  if (r.status !== 201 || !r.data) throw fail(`Repo aus Vorlage ${cfg.template} anlegen`, r.status, r.data);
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
export const staticArtifactUrl = (cfg: ForgejoConfig, owner: string, repo: string, commit: string) =>
  `${cfg.url}/api/packages/${encodeURIComponent(owner)}/generic/${encodeURIComponent(repo)}/${commit}/site.tar.zst`;
export const serverImageRef = (cfg: ForgejoConfig, owner: string, repo: string, commit: string) => `${registryHost(cfg)}/${owner}/${repo}:${commit}`;
