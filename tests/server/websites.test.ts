import { createHash, createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { buildHookMessage } from '@cmx/contracts';
import { KeyRing } from '../../apps/server/src/auth/keys';
import type { ForgejoConfig } from '../../apps/server/src/config';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { deployHooks, websiteDeployTick } from '../../apps/server/src/websites/deploy';
import { forgejoHooks } from '../../apps/server/src/websites/forgejo';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer, type TestServer } from './helpers';

/**
 * Modul „Websites“: Anlegen mit Repo aus der Vorlage (Forgejo-Ersatz), Einstellungen mit verschlüsselten Geheimnissen,
 * signierte Build-Meldung der CI, Auslieferung über das echte CMX-Plugin (Ausführung ersetzt), Zurücksetzen.
 */
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
const FORGEJO: ForgejoConfig = { url: 'https://git.example.ch', token: 'T'.repeat(40), template: 'cmx/astro-starter', deployToken: 'D'.repeat(40), packageToken: 'P'.repeat(40) };
const C1 = 'a'.repeat(40);
const C2 = 'b'.repeat(40);
deployHooks.pollMs = 5;
let fake: FakeTermix | null = null;
afterEach(async () => {
  await fake?.close();
  fake = null;
  forgejoHooks.fetch = undefined;
});
const fp = (hex: string) => 'SHA256:' + createHash('sha256').update(Buffer.from(hex, 'hex')).digest('base64').replace(/=+$/, '');

/** Forgejo-Ersatz: merkt sich Organisationen, Repos, Actions-Geheimnisse und -Variablen */
function fakeForgejo(opts: { failGenerate?: boolean } = {}) {
  const orgs = new Set<string>();
  const repos = new Set<string>();
  const secrets = new Map<string, string>();
  const vars = new Map<string, string>();
  const calls: string[] = [];
  forgejoHooks.fetch = (async (input: string, init?: RequestInit) => {
    const url = new URL(String(input));
    const p = url.pathname.replace(/^\/api\/v1/, '');
    const m = init?.method ?? 'GET';
    calls.push(`${m} ${p}`);
    expect((init?.headers as Record<string, string>).Authorization).toBe(`token ${FORGEJO.token}`);
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    const res = (status: number, data?: unknown) => new Response(data === undefined ? '' : JSON.stringify(data), { status });
    let x: RegExpExecArray | null;
    if ((x = /^\/orgs\/([^/]+)$/.exec(p)) && m === 'GET') return orgs.has(x[1]!) ? res(200, {}) : res(404, { message: 'not found' });
    if (p === '/orgs' && m === 'POST') return orgs.add(body.username), res(201, {});
    if ((x = /^\/repos\/([^/]+)\/([^/]+)$/.exec(p)) && m === 'GET') return repos.has(`${x[1]}/${x[2]}`) ? res(200, { html_url: `${FORGEJO.url}/${x[1]}/${x[2]}`, default_branch: 'main' }) : res(404, {});
    if (p === '/repos/cmx/astro-starter/generate' && m === 'POST') {
      if (opts.failGenerate) return res(500, { message: 'kaputt' });
      repos.add(`${body.owner}/${body.name}`);
      expect(body).toMatchObject({ private: true, git_content: true });
      return res(201, { html_url: `${FORGEJO.url}/${body.owner}/${body.name}`, default_branch: 'main' });
    }
    if ((x = /^\/repos\/([^/]+)\/([^/]+)\/actions\/secrets\/([^/]+)$/.exec(p)) && m === 'PUT') return secrets.set(`${x[1]}/${x[2]}:${x[3]}`, body.data), res(201);
    if ((x = /^\/repos\/([^/]+)\/([^/]+)\/actions\/variables\/([^/]+)$/.exec(p))) {
      const k = `${x[1]}/${x[2]}:${x[3]}`;
      if (m === 'POST' && vars.has(k)) return res(409, {});
      return vars.set(k, body.value), res(m === 'POST' ? 201 : 204);
    }
    return res(404, { message: `unbekannt ${m} ${p}` });
  }) as typeof fetch;
  return { orgs, repos, secrets, vars, calls };
}

async function setup(fg = fakeForgejo()) {
  fake = await startFakeTermix({ connector: CONNECTOR, installation: 'one.example.ch' });
  const termix: TermixConfig = { url: fake.url, publicUrl: 'https://term.example.ch', username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: 'one.example.ch', credentialId: 5, publicKey: PUB };
  const s = await startServer({ termix, forgejo: FORGEJO });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const server = await api.servers.save({ data: { name: 'Web 1', status: 'active', hostname: 'web1.example.ch', ipAddress: '', os: 'Debian', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: '', responsibleUserId: null, sshPort: 22, sshUser: 'deploy' } });
  await api.serverAccess.verify(server.id);
  await api.serverAccess.verify(server.id, fp(fake.serverKey.hex));
  return { s, c, api, server, f: fake, fg, ring: new KeyRing(s.config.instanceKey) };
}

/** Server als vorbereiteten Hosting-Server mit Astro markieren; Ersatz für cmx-instance deploy (losgelöster Auftrag) */
async function hostingReady(s: TestServer, serverId: string) {
  await s.db.query("INSERT INTO server_hosting (server_id, state) VALUES ($1, 'ready') ON CONFLICT (server_id) DO UPDATE SET state = 'ready'", [serverId]);
  await s.db.query("INSERT INTO server_capability (server_id, capability) VALUES ($1, 'astro') ON CONFLICT DO NOTHING", [serverId]);
}
const hostingDeployOk = (cmd: string) => {
  if (cmd.includes('CMX_JOB_STARTED')) return { stdout: 'CMX_JOB_STARTED\n', code: 0 };
  if (cmd.includes('@@STATE')) return { stdout: `@@STATE done 0\n${JSON.stringify({ ok: true, release: '20261220000000-abc' })}\n`, code: 0 };
  return { stdout: '', stderr: 'unerwartet', code: 99 };
};

const hook = async (s: TestServer, repo: string, commit: string, secret: string, ts = Math.floor(Date.now() / 1000)) => {
  const sig = createHmac('sha256', secret).update(buildHookMessage(repo, commit, ts)).digest('hex');
  const r = await fetch(`${s.url}/api/v1/websites/hooks/build`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repo, commit, ts, sig }) });
  return { status: r.status, body: await r.json() };
};

describe('Modul „Websites“', () => {
  it('Anlegen: Instanz, Repo aus der Vorlage in cmx-websites, CI-Geheimnis und -Variablen; Domain eindeutig', async () => {
    const { api, server, fg } = await setup();
    const w = await api.websites.create({ name: 'Bäckerei Müller', contactId: null, serverId: server.id, domain: 'https://www.baeckerei.ch/', siteType: 'static' }, 'key-00000001');
    expect(w).toMatchObject({ name: 'Bäckerei Müller', siteType: 'static', domains: ['www.baeckerei.ch'], serverName: 'Web 1', repoError: null, repo: { owner: 'cmx-websites', name: 'www.baeckerei.ch', defaultBranch: 'main' } });
    expect(fg.repos.has('cmx-websites/www.baeckerei.ch')).toBe(true);
    expect(fg.secrets.get('cmx-websites/www.baeckerei.ch:CMX_HOOK_SECRET')).toMatch(/^[a-f0-9]{64}$/);
    expect(fg.secrets.get('cmx-websites/www.baeckerei.ch:CMX_PACKAGE_TOKEN')).toBe('P'.repeat(40));
    expect(fg.vars.get('cmx-websites/www.baeckerei.ch:CMX_HOOK_URL')).toMatch(/\/api\/v1\/websites\/hooks\/build$/);
    const inst = await api.instances.get(w.instanceId);
    expect(inst).toMatchObject({ application: 'Astro', domain: 'www.baeckerei.ch', url: 'https://www.baeckerei.ch' });
    await expect(api.websites.create({ name: 'Andere', contactId: null, serverId: server.id, domain: 'www.baeckerei.ch', siteType: 'static' }, 'key-00000002')).rejects.toMatchObject({ code: 'validation' });
    // Website mit Server bekommt einen eigenen Port
    const n = await api.websites.create({ name: 'Shop', contactId: null, serverId: server.id, domain: 'shop.example.ch', siteType: 'server' }, 'key-00000003');
    expect(n.port).toBe(20000);
    expect((await api.websites.list()).map((x) => x.name)).toEqual(['Bäckerei Müller', 'Shop']);
    // mit Kunde: trotzdem in der Organisation cmx-websites (nur dort läuft der Runner), Repo heisst wie die Domain
    const kunde = (await api.contacts.list({ page: 1, pageSize: 1, filters: {} } as never)).items[0]!;
    const wk = await api.websites.create({ name: 'Blog', contactId: kunde.id, serverId: server.id, domain: 'blog.example.ch', siteType: 'static' }, 'key-00000009');
    expect(wk.repo?.owner).toBe('cmx-websites');
    expect(wk.repo?.name).toBe('blog.example.ch');
    expect(fg.orgs.has('cmx-websites')).toBe(true);
    expect([...fg.orgs]).toEqual(['cmx-websites']);
  });

  it('Nachholen: gespeicherte Instanz ohne Website wird zur Website (gleiche Instanz, Notizen bleiben); kein zweites Mal', async () => {
    const { api, server } = await setup();
    const inst = await api.instances.save({ data: { name: 'Später', status: 'unknown', serverId: server.id, domain: 'spaeter.example.ch', application: 'Astro', appVersion: '', contactId: null, notes: 'bleibt', responsibleUserId: null, installPath: '', url: '', tags: [] } });
    await expect(api.websites.get(inst.id)).rejects.toMatchObject({ code: 'not_found' });
    const w = await api.websites.create({ name: inst.name, contactId: null, serverId: server.id, domain: inst.domain, siteType: 'static', instanceId: inst.id }, 'key-00000021');
    expect(w.instanceId).toBe(inst.id);
    expect(await api.instances.get(inst.id)).toMatchObject({ notes: 'bleibt', url: 'https://spaeter.example.ch', installPath: '/srv/cmx/astro/spaeter.example.ch' });
    await expect(api.websites.create({ name: inst.name, contactId: null, serverId: server.id, domain: 'anders.example.ch', siteType: 'static', instanceId: inst.id }, 'key-00000022')).rejects.toMatchObject({ code: 'validation' });
  });

  it('Forgejo-Fehler: Website bleibt, Repo-Fehler sichtbar, „Repo erneut einrichten“', async () => {
    const fg = fakeForgejo({ failGenerate: true });
    const { api, server } = await setup(fg);
    const w = await api.websites.create({ name: 'Kaputt', contactId: null, serverId: server.id, domain: 'kaputt.example.ch', siteType: 'static' }, 'key-00000004');
    expect(w.repo).toBeNull();
    expect(w.repoError).toContain('500');
    fakeForgejo();
    const ok = await api.websites.repairRepo(w.instanceId);
    expect(ok.repoError).toBeNull();
    expect(ok.repo?.name).toBe('kaputt.example.ch');
  });

  it('Einstellungen: Domains, Variablen, Geheimnisse verschlüsselt und nie zurückgegeben; Version', async () => {
    const { s, api, server } = await setup();
    const w = await api.websites.create({ name: 'Shop', contactId: null, serverId: server.id, domain: 'shop.example.ch', siteType: 'server' }, 'key-00000005');
    const s0 = await api.websites.settings(w.instanceId);
    await expect(api.websites.saveSettings(w.instanceId, { domains: ['shop.example.ch'], env: [{ name: 'PORT', value: '1' }], secrets: [], expectedVersion: s0.version })).rejects.toMatchObject({ code: 'validation' });
    const s1 = await api.websites.saveSettings(w.instanceId, {
      domains: ['shop.example.ch', 'www.shop.example.ch'],
      env: [{ name: 'SHOP_CURRENCY', value: 'CHF' }],
      secrets: [{ name: 'PAYREXX_SECRET', value: 'ganz-geheim-123' }],
      expectedVersion: s0.version,
    });
    expect(s1).toMatchObject({ domains: ['shop.example.ch', 'www.shop.example.ch'], env: [{ name: 'SHOP_CURRENCY', value: 'CHF' }], secrets: [{ name: 'PAYREXX_SECRET' }] });
    expect(JSON.stringify(s1)).not.toContain('ganz-geheim');
    const raw = (await s.db.query('SELECT value FROM website_secret')).rows[0].value as Buffer;
    expect(raw.toString('utf8')).not.toContain('ganz-geheim');
    await expect(api.websites.saveSettings(w.instanceId, { ...s1, secrets: [], expectedVersion: s0.version })).rejects.toMatchObject({ code: 'conflict' });
    // ohne Wert bleibt das Geheimnis, „remove“ entfernt es
    const s2 = await api.websites.saveSettings(w.instanceId, { domains: s1.domains, env: s1.env, secrets: [{ name: 'PAYREXX_SECRET' }], expectedVersion: s1.version });
    expect(s2.secrets.map((x) => x.name)).toEqual(['PAYREXX_SECRET']);
    const s3 = await api.websites.saveSettings(w.instanceId, { domains: s1.domains, env: s1.env, secrets: [{ name: 'PAYREXX_SECRET', remove: true }], expectedVersion: s2.version });
    expect(s3.secrets).toEqual([]);
  });

  it('Build-Meldung: nur mit gültiger Signatur und frischer Zeit; plant die Auslieferung; Auslieferung über das Plugin; Zurücksetzen', async () => {
    const { s, api, server, f, fg, ring } = await setup();
    const w = await api.websites.create({ name: 'Atelier', contactId: null, serverId: server.id, domain: 'atelier.example.ch', siteType: 'static' }, 'key-00000006');
    const repo = 'cmx-websites/atelier.example.ch';
    const secret = fg.secrets.get(`${repo}:CMX_HOOK_SECRET`)!;
    expect((await hook(s, repo, C1, 'x'.repeat(64))).status).toBe(401);
    expect((await hook(s, repo, C1, secret, Math.floor(Date.now() / 1000) - 3600)).status).toBe(401);
    expect((await hook(s, 'fremd/repo', C1, secret)).status).toBe(401);
    const r1 = await hook(s, repo, C1, secret);
    expect(r1).toMatchObject({ status: 200, body: { state: 'queued' } });
    expect((await hook(s, repo, C1, secret)).body).toEqual({ state: 'known' });

    // Statisch nur auf einen vorbereiteten Hosting-Server (Entscheid 20.12.2026)
    expect(await websiteDeployTick(s.db, s.config, ring)).toBe(true);
    let first = (await api.websites.deploys(w.instanceId))[0]!;
    expect(first).toMatchObject({ state: 'failed' });
    expect(first.error).toContain('Server vorbereiten');
    await hostingReady(s, server.id);

    // noch nicht auf dem Server angelegt: cmx-instance lehnt ab, Meldung zeigt den Weg
    const commands: string[] = [];
    let created = false;
    f.execHandler.fn = (cmd) => {
      commands.push(cmd);
      if (cmd.includes('CMX_JOB_STARTED')) return { stdout: 'CMX_JOB_STARTED\n', code: 0 };
      if (cmd.includes('@@STATE')) {
        const res = created ? { ok: true, domain: 'atelier.example.ch', release: '20261220000000-abc' } : { ok: false, error: 'Astro-Instanz atelier.example.ch fehlt (zuerst create).' };
        return { stdout: `@@STATE done ${created ? 0 : 1}\n${JSON.stringify({ step: 'unpack', state: 'ok', msg: 'Release' })}\n${JSON.stringify(res)}\n`, code: 0 };
      }
      return { stdout: '', stderr: 'unerwartet', code: 99 };
    };
    await s.db.query("INSERT INTO website_deploy (id, instance_id, commit, trigger, state) VALUES (gen_random_uuid(), $1, $2, 'build', 'queued')", [w.instanceId, C1]);
    await websiteDeployTick(s.db, s.config, ring);
    first = (await api.websites.deploys(w.instanceId))[0]!;
    expect(first.error).toContain('Auf Server anlegen');

    created = true;
    await s.db.query("INSERT INTO website_deploy (id, instance_id, commit, trigger, state) VALUES (gen_random_uuid(), $1, $2, 'build', 'queued')", [w.instanceId, C1]);
    expect(await websiteDeployTick(s.db, s.config, ring)).toBe(true);
    const cmd = commands.find((x) => x.includes('CMX_JOB_STARTED'))!;
    expect(cmd).toContain(`${FORGEJO.url}/api/packages/cmx-websites/generic/atelier.example.ch/${C1}/site.tar.zst`);
    expect(cmd).toContain('curl -fsSL --proto =https');
    expect(cmd).toContain('/srv/cmx/bin/cmx-instance deploy astro');
    expect(cmd).toContain('atelier.example.ch');
    // nur lesendes Token, nie als curl-Argument
    expect(cmd).toContain(FORGEJO.deployToken);
    expect(cmd).not.toContain(FORGEJO.packageToken);
    expect(cmd).not.toMatch(new RegExp(`curl[^\\n]*${FORGEJO.deployToken}`));
    let live = await api.websites.get(w.instanceId);
    expect(live).toMatchObject({ liveCommit: C1, lastDeploy: { state: 'succeeded', trigger: 'build' } });
    expect((await api.instances.get(w.instanceId)).appVersion).toBe(C1.slice(0, 8));

    // zweiter Build, dann zurücksetzen auf C1 (nur nach Freigabe mit passender Vorschau)
    await hook(s, repo, C2, secret);
    await websiteDeployTick(s.db, s.config, ring);
    expect((await api.websites.get(w.instanceId)).liveCommit).toBe(C2);
    await expect(api.websites.previewDeploy(w.instanceId, 'c'.repeat(40))).rejects.toMatchObject({ code: 'validation' });
    const pv = await api.websites.previewDeploy(w.instanceId, C1);
    expect(pv.steps.join('\n')).toContain('/srv/cmx/astro/atelier.example.ch/releases');
    await expect(api.websites.deploy(w.instanceId, C1, 'f'.repeat(64), 'key-00000007')).rejects.toMatchObject({ code: 'conflict' });
    const d = await api.websites.deploy(w.instanceId, C1, pv.intentHash, 'key-00000008');
    expect(d).toMatchObject({ trigger: 'rollback', state: 'queued' });
    expect((await api.websites.deploy(w.instanceId, C1, pv.intentHash, 'key-00000008')).id).toBe(d.id);
    await websiteDeployTick(s.db, s.config, ring);
    live = await api.websites.get(w.instanceId);
    expect(live).toMatchObject({ liveCommit: C1, lastDeploy: { state: 'succeeded', trigger: 'rollback' } });
    expect((await api.websites.deploys(w.instanceId)).map((x) => x.trigger)).toEqual(['rollback', 'build', 'build', 'build', 'build']);
  });

  it('Auslieferung mit Server: Variablen und Geheimnisse nur an das Plugin, Fehlercodes verständlich', async () => {
    const { s, api, server, f, fg, ring } = await setup();
    const w = await api.websites.create({ name: 'Shop', contactId: null, serverId: server.id, domain: 'shop.example.ch', siteType: 'server' }, 'key-00000009');
    const st = await api.websites.settings(w.instanceId);
    await api.websites.saveSettings(w.instanceId, { domains: st.domains, env: [{ name: 'SHOP_CURRENCY', value: 'CHF' }], secrets: [{ name: 'PAYREXX_SECRET', value: 'ganz-geheim-123' }], expectedVersion: st.version });
    const secret = fg.secrets.get('cmx-websites/shop.example.ch:CMX_HOOK_SECRET')!;
    await hook(s, 'cmx-websites/shop.example.ch', C1, secret);
    const commands: string[] = [];
    f.execHandler.fn = (cmd) => (commands.push(cmd), { stdout: 'Gesundheitsprüfung fehlgeschlagen', code: 156 });
    await websiteDeployTick(s.db, s.config, ring);
    const cmd = commands.at(-1)!;
    expect(cmd).toContain(`git.example.ch/cmx-websites/shop.example.ch:${C1}`);
    expect(cmd).toContain('PublishPort=127.0.0.1:20000:4321');
    expect(cmd).toContain('--password-stdin');
    const envB64 = /printf %s '([A-Za-z0-9+/=]+)' \| base64 -d > "\$e\/\$n\.env\.new"/.exec(cmd)?.[1];
    expect(Buffer.from(envB64!, 'base64').toString()).toBe('SHOP_CURRENCY=CHF\nPAYREXX_SECRET=ganz-geheim-123\n');
    const d = (await api.websites.deploys(w.instanceId))[0]!;
    expect(d).toMatchObject({ state: 'failed', exitCode: 156 });
    expect(d.error).toContain('Gesundheitsprüfung');
    expect((await api.instances.get(w.instanceId)).status).toBe('error');
  });

  it('KI-Zugang (MCP): Website anlegen, Vorschau, Auslieferung nur mit Recht „deploy“ und Intent-Hash', async () => {
    const { s, c, server, f, fg, ring } = await setup();
    s.config.mcpExternal = true;
    const key = async (scope: string) => ((await (await c.req('POST', '/api/v1/me/api-keys', { label: scope, scope, expiresInDays: null })).json()) as { token: string }).token;
    const mcp = async (token: string, name: string, args: Record<string, unknown>) => {
      const r = await fetch(`${s.url}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
      const res = (await r.json()).result as { isError?: boolean; content: { text: string }[] };
      return { isError: res.isError === true, text: res.content[0]!.text, data: res.isError ? null : JSON.parse(res.content[0]!.text) };
    };
    const write = await key('write');
    const deploy = await key('deploy');
    const w = await mcp(write, 'create_website', { name: 'Galerie', domain: 'galerie.example.ch', siteType: 'static', serverId: server.id });
    expect(w.isError).toBe(false);
    expect(w.data).toMatchObject({ name: 'Galerie', serverName: 'Web 1', repo: { owner: 'cmx-websites', name: 'galerie.example.ch' } });
    expect((await mcp(write, 'list_websites', {})).data.map((x: { name: string }) => x.name)).toContain('Galerie');
    const secret = fg.secrets.get('cmx-websites/galerie.example.ch:CMX_HOOK_SECRET')!;
    await hostingReady(s, server.id);
    f.execHandler.fn = hostingDeployOk;
    await hook(s, 'cmx-websites/galerie.example.ch', C1, secret);
    await websiteDeployTick(s.db, s.config, ring);
    await hook(s, 'cmx-websites/galerie.example.ch', C2, secret);
    await websiteDeployTick(s.db, s.config, ring);
    const pv = await mcp(write, 'preview_website_deploy', { id: w.data.instanceId, commit: C1 });
    expect(pv.data.intentHash).toMatch(/^[a-f0-9]{64}$/);
    expect((await mcp(write, 'deploy_website', { id: w.data.instanceId, commit: C1, intentHash: pv.data.intentHash })).text).toContain('nur das Recht');
    expect((await mcp(deploy, 'deploy_website', { id: w.data.instanceId, commit: C1, intentHash: 'f'.repeat(64) })).isError).toBe(true);
    const d = await mcp(deploy, 'deploy_website', { id: w.data.instanceId, commit: C1, intentHash: pv.data.intentHash });
    expect(d.data).toMatchObject({ trigger: 'rollback', state: 'queued' });
    await websiteDeployTick(s.db, s.config, ring);
    expect((await mcp(write, 'get_website', { id: w.data.instanceId })).data.website.liveCommit).toBe(C1);
  });
});
