import { createHash } from 'node:crypto';
import type { ForgejoConfig } from '../../apps/server/src/config';
import { forgejoHooks } from '../../apps/server/src/websites/forgejo';

/**
 * Forgejo-Ersatz mit Dateien: Branches, Commits, Baum, Blobs, Sammel-Commit, Vergleich und Übernahme per Pull Request
 * (nur Fast-Forward). Kein echtes Forgejo – Pfade und Statuscodes nach der API-Beschreibung v1.
 */
const sha = (s: string | Buffer) => createHash('sha1').update(s).digest('hex');
interface Commit {
  parent: string | null;
  message: string;
  files: Map<string, { mode: string; data: Buffer }>;
}
export class FakeRepo {
  commits = new Map<string, Commit>();
  branches = new Map<string, string>();
  constructor(files: Record<string, string>) {
    this.add('main', 'Vorlage', new Map(Object.entries(files).map(([p, t]) => [p, { mode: '100644', data: Buffer.from(t) }])));
  }
  add(branch: string, message: string, files: Commit['files'], from = this.branches.get(branch) ?? null) {
    const id = sha(`${from}${message}${this.commits.size}`);
    this.commits.set(id, { parent: from, message, files });
    this.branches.set(branch, id);
    return id;
  }
  /** Commit von Hand auf einem Branch */
  edit(path: string, text: string, branch = 'main') {
    const files = new Map(this.commits.get(this.branches.get(branch)!)!.files);
    files.set(path, { mode: '100644', data: Buffer.from(text) });
    return this.add(branch, `Hand: ${path}`, files);
  }
  text(path: string, branch = 'main') {
    return this.commits.get(this.branches.get(branch)!)!.files.get(path)?.data.toString('utf8');
  }
}

export function fakeForgejoGit(cfg: ForgejoConfig, templates: Record<string, Record<string, string>>) {
  const repos = new Map<string, FakeRepo>();
  const secrets = new Map<string, string>();
  const calls: string[] = [];
  const hooks: { onCommit?: (repo: string, commit: string, branch: string) => void; merge405: number } = { merge405: 1 };
  const pulls: { repo: string; head: string; base: string; state: string }[] = [];
  forgejoHooks.fetch = (async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    const p = decodeURIComponent(url.pathname.replace(/^\/api\/v1/, ''));
    const m = init?.method ?? 'GET';
    calls.push(`${m} ${p}`);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const res = (status: number, data?: unknown) => new Response(status === 204 || data === undefined ? null : JSON.stringify(data), { status });
    if (/^\/orgs\//.test(p)) return res(200, {});
    let x = /^\/repos\/(cmx\/[^/]+)\/generate$/.exec(p);
    if (x) {
      repos.set(`${body.owner}/${body.name}`, new FakeRepo(templates[x[1]!]!));
      return res(201, { html_url: `${cfg.url}/${body.owner}/${body.name}`, default_branch: 'main' });
    }
    if ((x = /^\/repos\/(.+)\/actions\/secrets\/([^/]+)$/.exec(p))) return secrets.set(`${x[1]}:${x[2]}`, body.data), res(201);
    if (/\/actions\/variables\//.test(p)) return res(201);
    x = /^\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(p);
    const repo = x ? repos.get(x[1]!) : undefined;
    if (!x || !repo) return res(404, { message: `unbekannt ${m} ${p}` });
    const name = x[1]!;
    const sub = x[2] ?? '';
    if (!sub) return m === 'PATCH' ? res(200, {}) : res(200, { html_url: `${cfg.url}/${name}`, default_branch: 'main' });
    if ((x = /^\/branches\/(.+)$/.exec(sub))) {
      const h = repo.branches.get(x[1]!);
      if (m === 'DELETE') return repo.branches.delete(x[1]!) ? res(204) : res(404, {});
      return h ? res(200, { commit: { id: h } }) : res(404, {});
    }
    if ((x = /^\/git\/trees\/(.+)$/.exec(sub))) {
      const c = repo.commits.get(x[1]!)!;
      const all = [...c.files].map(([path, f]) => ({ path, mode: f.mode, type: 'blob', sha: sha(f.data), size: f.data.length }));
      // Seiten zu 5 Einträgen, damit das Blättern geprüft wird
      const page = Number(url.searchParams.get('page') ?? 1);
      return res(200, { tree: all.slice((page - 1) * 5, page * 5), truncated: page * 5 < all.length });
    }
    if ((x = /^\/git\/blobs\/(.+)$/.exec(sub))) {
      for (const c of repo.commits.values()) for (const f of c.files.values()) if (sha(f.data) === x[1]) return res(200, { content: f.data.toString('base64'), encoding: 'base64' });
      return res(404, {});
    }
    if (sub === '/contents' && m === 'POST') {
      const from = repo.branches.get(body.branch)!;
      if (body.new_branch && repo.branches.has(body.new_branch)) return res(409, { message: 'branch already exists' });
      const files = new Map(repo.commits.get(from)!.files);
      for (const f of body.files) {
        const old = files.get(f.path);
        if (f.operation === 'create' ? !!old : !old || sha(old.data) !== f.sha) return res(422, { message: `sha passt nicht: ${f.path}` });
        if (f.operation === 'delete') files.delete(f.path);
        else files.set(f.path, { mode: '100644', data: Buffer.from(f.content, 'base64') });
      }
      const branch = body.new_branch ?? body.branch;
      const id = repo.add(branch, body.message, files, from);
      hooks.onCommit?.(name, id, branch);
      return res(201, { commit: { sha: id } });
    }
    if ((x = /^\/compare\/(.+)\.\.\.(.+)$/.exec(sub))) {
      const out: { sha: string; commit: { message: string } }[] = [];
      for (let c: string | null = x[2]!; c && c !== x[1]; c = repo.commits.get(c)!.parent) out.push({ sha: c, commit: { message: repo.commits.get(c)!.message } });
      return res(200, { commits: out });
    }
    if (sub === '/pulls' && m === 'POST') return pulls.push({ repo: name, head: body.head, base: body.base, state: 'open' }), res(201, { number: pulls.length });
    if ((x = /^\/pulls\/(\d+)\/merge$/.exec(sub))) {
      if (hooks.merge405-- > 0) return res(405, { message: 'please try again later' });
      const pr = pulls[Number(x[1]) - 1]!;
      const head = repo.branches.get(pr.head)!;
      if (body.Do !== 'fast-forward-only' || body.head_commit_id !== head) return res(409, {});
      const base = repo.branches.get(pr.base)!;
      let c: string | null = head;
      while (c && c !== base) c = repo.commits.get(c)!.parent;
      if (!c || head === base) return res(405, { message: 'not fast forward' });
      repo.branches.set(pr.base, head);
      if (body.delete_branch_after_merge) repo.branches.delete(pr.head);
      pr.state = 'merged';
      return res(200);
    }
    if ((x = /^\/pulls\/(\d+)$/.exec(sub)) && m === 'PATCH') return (pulls[Number(x[1]) - 1]!.state = body.state), res(201, {});
    return res(404, { message: `unbekannt ${m} ${p}` });
  }) as typeof fetch;
  return { repos, secrets, calls, hooks, pulls };
}
