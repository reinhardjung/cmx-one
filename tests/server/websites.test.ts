import { createHash, createHmac } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { buildHookMessage, buildHookMessageV2, DRAFT_BRANCH } from '@cmx/contracts';
import { KeyRing } from '../../apps/server/src/auth/keys';
import type { ForgejoConfig } from '../../apps/server/src/config';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { deployHooks, websiteDeployTick } from '../../apps/server/src/websites/deploy';
import { forgejoHooks } from '../../apps/server/src/websites/forgejo';
import { formHooks, resetFormLimits } from '../../apps/server/src/websites/forms';
import type { MailMessage, SmtpConfig } from '../../apps/server/src/mail/smtp';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer, type TestServer } from './helpers';

/**
 * Modul „Websites“: Anlegen mit Repo aus der Vorlage (Forgejo-Ersatz), Einstellungen mit verschlüsselten Geheimnissen,
 * signierte Build-Meldung der CI, Auslieferung über das echte CMX-Plugin (Ausführung ersetzt), Zurücksetzen.
 */
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
const FORGEJO: ForgejoConfig = { url: 'https://git.example.ch', token: 'T'.repeat(40), template: 'cmx/astro-starter', wordpressTemplate: 'cmx/wordpress-starter', deployToken: 'D'.repeat(40), packageToken: 'P'.repeat(40) };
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
  const server = await api.servers.save({ data: { name: 'Web 1', status: 'active', hostname: 'web1.example.ch', ipAddress: '', os: 'Debian', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: 'deploy' } });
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

/** Neue Fassung der Build-Meldung; `forge` ändert den Körper nach dem Signieren */
const hook2 = async (s: TestServer, repo: string, commit: string, secret: string, x: { result?: 'success' | 'failure'; branch?: string; log?: string; forge?: Record<string, unknown> } = {}) => {
  const ts = Math.floor(Date.now() / 1000);
  const { result = 'success', branch = 'main' } = x;
  const log = Buffer.from(x.log ?? '').toString('base64');
  const sig = createHmac('sha256', secret).update(buildHookMessageV2(repo, commit, ts, result, branch, createHash('sha256').update(log).digest('hex'))).digest('hex');
  const r = await fetch(`${s.url}/api/v1/websites/hooks/build`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repo, commit, ts, result, branch, log, sig, ...x.forge }) });
  return { status: r.status, body: await r.json() };
};

describe('Modul „Websites“', () => {
  it('Anlegen: Instanz, Repo aus der Vorlage in cmx-websites, CI-Geheimnis und -Variablen; Domain eindeutig', async () => {
    const { api, server, fg } = await setup();
    const w = await api.websites.create({ name: 'Bäckerei Müller', contactId: null, serverId: server.id, domain: 'https://www.baeckerei.ch/' }, 'key-00000001');
    expect(w).toMatchObject({ name: 'Bäckerei Müller', domains: ['www.baeckerei.ch'], serverName: 'Web 1', repoError: null, repo: { owner: 'cmx-websites', name: 'www.baeckerei.ch', defaultBranch: 'main' } });
    expect(fg.repos.has('cmx-websites/www.baeckerei.ch')).toBe(true);
    expect(fg.secrets.get('cmx-websites/www.baeckerei.ch:CMX_HOOK_SECRET')).toMatch(/^[a-f0-9]{64}$/);
    expect(fg.secrets.get('cmx-websites/www.baeckerei.ch:CMX_PACKAGE_TOKEN')).toBe('P'.repeat(40));
    expect(fg.vars.get('cmx-websites/www.baeckerei.ch:CMX_HOOK_URL')).toMatch(/\/api\/v1\/websites\/hooks\/build$/);
    // immer statisch (20.12.2026): Variable bleibt für ältere Stände der Vorlage
    expect(fg.vars.get('cmx-websites/www.baeckerei.ch:CMX_SITE_TYPE')).toBe('static');
    expect(w).not.toHaveProperty('siteType');
    const inst = await api.instances.get(w.instanceId);
    expect(inst).toMatchObject({ application: 'Astro', domain: 'www.baeckerei.ch', url: 'https://www.baeckerei.ch' });
    await expect(api.websites.create({ name: 'Andere', contactId: null, serverId: server.id, domain: 'www.baeckerei.ch' }, 'key-00000002')).rejects.toMatchObject({ code: 'validation' });
    await api.websites.create({ name: 'Shop', contactId: null, serverId: server.id, domain: 'shop.example.ch' }, 'key-00000003');
    expect((await api.websites.list()).map((x) => x.name)).toEqual(['Bäckerei Müller', 'Shop']);
    // mit Kunde: trotzdem in der Organisation cmx-websites (nur dort läuft der Runner), Repo heisst wie die Domain
    const kunde = (await api.contacts.list({ page: 1, pageSize: 1, filters: {} } as never)).items[0]!;
    const wk = await api.websites.create({ name: 'Blog', contactId: kunde.id, serverId: server.id, domain: 'blog.example.ch' }, 'key-00000009');
    expect(wk.repo?.owner).toBe('cmx-websites');
    expect(wk.repo?.name).toBe('blog.example.ch');
    expect(fg.orgs.has('cmx-websites')).toBe(true);
    expect([...fg.orgs]).toEqual(['cmx-websites']);
  });

  it('Nachholen: gespeicherte Instanz ohne Website wird zur Website (gleiche Instanz, Notizen bleiben); kein zweites Mal', async () => {
    const { api, server } = await setup();
    const inst = await api.instances.save({ data: { name: 'Später', status: 'unknown', serverId: server.id, domain: 'spaeter.example.ch', application: 'Astro', appVersion: '', contactId: null, notes: [{ id: crypto.randomUUID(), subjectId: null, date: '2026-12-01', time: '', text: 'bleibt' }], responsibleUserId: null, installPath: '', url: '', tags: [] } });
    await expect(api.websites.get(inst.id)).rejects.toMatchObject({ code: 'not_found' });
    const w = await api.websites.create({ name: inst.name, contactId: null, serverId: server.id, domain: inst.domain, instanceId: inst.id }, 'key-00000021');
    expect(w.instanceId).toBe(inst.id);
    expect(await api.instances.get(inst.id)).toMatchObject({ notes: [{ text: 'bleibt' }], url: 'https://spaeter.example.ch', installPath: '/srv/cmx/astro/spaeter.example.ch' });
    await expect(api.websites.create({ name: inst.name, contactId: null, serverId: server.id, domain: 'anders.example.ch', instanceId: inst.id }, 'key-00000022')).rejects.toMatchObject({ code: 'validation' });
  });

  it('Forgejo-Fehler: Website bleibt, Repo-Fehler sichtbar, „Repo erneut einrichten“', async () => {
    const fg = fakeForgejo({ failGenerate: true });
    const { api, server } = await setup(fg);
    const w = await api.websites.create({ name: 'Kaputt', contactId: null, serverId: server.id, domain: 'kaputt.example.ch' }, 'key-00000004');
    expect(w.repo).toBeNull();
    expect(w.repoError).toContain('500');
    fakeForgejo();
    const ok = await api.websites.repairRepo(w.instanceId);
    expect(ok.repoError).toBeNull();
    expect(ok.repo?.name).toBe('kaputt.example.ch');
  });

  it('Einstellungen: Domains und Version', async () => {
    const { api, server } = await setup();
    const w = await api.websites.create({ name: 'Shop', contactId: null, serverId: server.id, domain: 'shop.example.ch' }, 'key-00000005');
    const s0 = await api.websites.settings(w.instanceId);
    expect(s0).toEqual({ domains: ['shop.example.ch'], version: s0.version });
    await expect(api.websites.saveSettings(w.instanceId, { domains: ['shop.example.ch', 'x'], expectedVersion: s0.version })).rejects.toMatchObject({ code: 'validation' });
    const s1 = await api.websites.saveSettings(w.instanceId, { domains: ['shop.example.ch', 'www.shop.example.ch'], expectedVersion: s0.version });
    expect(s1).toEqual({ domains: ['shop.example.ch', 'www.shop.example.ch'], version: s0.version + 1 });
    await expect(api.websites.saveSettings(w.instanceId, { ...s1, expectedVersion: s0.version })).rejects.toMatchObject({ code: 'conflict' });
  });

  it('Build-Meldung: nur mit gültiger Signatur und frischer Zeit; plant die Auslieferung; Auslieferung über das Plugin; Zurücksetzen', async () => {
    const { s, api, server, f, fg } = await setup();
    const w = await api.websites.create({ name: 'Atelier', contactId: null, serverId: server.id, domain: 'atelier.example.ch' }, 'key-00000006');
    const repo = 'cmx-websites/atelier.example.ch';
    const secret = fg.secrets.get(`${repo}:CMX_HOOK_SECRET`)!;
    expect((await hook(s, repo, C1, 'x'.repeat(64))).status).toBe(401);
    expect((await hook(s, repo, C1, secret, Math.floor(Date.now() / 1000) - 3600)).status).toBe(401);
    expect((await hook(s, 'fremd/repo', C1, secret)).status).toBe(401);
    const r1 = await hook(s, repo, C1, secret);
    expect(r1).toMatchObject({ status: 200, body: { state: 'queued' } });
    expect((await hook(s, repo, C1, secret)).body).toEqual({ state: 'known' });

    // Statisch nur auf einen vorbereiteten Hosting-Server (Entscheid 20.12.2026)
    expect(await websiteDeployTick(s.db, s.config)).toBe(true);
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
    await websiteDeployTick(s.db, s.config);
    first = (await api.websites.deploys(w.instanceId))[0]!;
    expect(first.error).toContain('Auf Server anlegen');

    created = true;
    await s.db.query("INSERT INTO website_deploy (id, instance_id, commit, trigger, state) VALUES (gen_random_uuid(), $1, $2, 'build', 'queued')", [w.instanceId, C1]);
    expect(await websiteDeployTick(s.db, s.config)).toBe(true);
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
    await websiteDeployTick(s.db, s.config);
    expect((await api.websites.get(w.instanceId)).liveCommit).toBe(C2);
    await expect(api.websites.previewDeploy(w.instanceId, 'c'.repeat(40))).rejects.toMatchObject({ code: 'validation' });
    const pv = await api.websites.previewDeploy(w.instanceId, C1);
    expect(pv.steps.join('\n')).toContain('/srv/cmx/astro/atelier.example.ch/releases');
    await expect(api.websites.deploy(w.instanceId, C1, 'f'.repeat(64), 'key-00000007')).rejects.toMatchObject({ code: 'conflict' });
    const d = await api.websites.deploy(w.instanceId, C1, pv.intentHash, 'key-00000008');
    expect(d).toMatchObject({ trigger: 'rollback', state: 'queued' });
    expect((await api.websites.deploy(w.instanceId, C1, pv.intentHash, 'key-00000008')).id).toBe(d.id);
    await websiteDeployTick(s.db, s.config);
    live = await api.websites.get(w.instanceId);
    expect(live).toMatchObject({ liveCommit: C1, lastDeploy: { state: 'succeeded', trigger: 'rollback' } });
    expect((await api.websites.deploys(w.instanceId)).map((x) => x.trigger)).toEqual(['rollback', 'build', 'build', 'build', 'build']);
  });

  it('Build-Meldung mit Ergebnis, Branch und Protokoll: Fehler sichtbar und nie ausgeliefert, Entwurf bleibt liegen, Fälschungen abgelehnt', async () => {
    const { s, api, server, fg } = await setup();
    const w = await api.websites.create({ name: 'Atelier', contactId: null, serverId: server.id, domain: 'atelier.example.ch' }, 'key-00000031');
    const repo = 'cmx-websites/atelier.example.ch';
    const secret = fg.secrets.get(`${repo}:CMX_HOOK_SECRET`)!;
    for (const forge of [{ result: 'success' }, { branch: 'main2' }, { log: Buffer.from('anders').toString('base64') }, { result: undefined, branch: undefined, log: undefined }])
      expect((await hook2(s, repo, C1, secret, { result: 'failure', log: 'x', forge })).status).toBe(401);
    expect((await hook2(s, repo, C1, secret, { result: 'failure', log: 'a'.repeat(9000) })).status).toBe(401); // mehr als 8 KB schickt die CI nie
    expect((await hook2(s, repo, C1, secret, { result: 'failure', log: `${'a'.repeat(8000)}\n\u001b[31mFehler\u001b[0m in index.astro` })).body).toEqual({ state: 'recorded' });
    let site = await api.websites.get(w.instanceId);
    expect(site.builds).toHaveLength(1);
    expect(site.builds[0]).toMatchObject({ commit: C1, result: 'failure' });
    expect(site.builds[0]!.log.length).toBeLessThanOrEqual(8192);
    expect(site.builds[0]!.log).toMatch(/\nFehler in index\.astro$/);
    await expect(api.websites.previewDeploy(w.instanceId, C1)).rejects.toMatchObject({ code: 'validation' });
    expect(await api.websites.deploys(w.instanceId)).toEqual([]);
    // Entwurf: aufgezeichnet, aber weder ausgeliefert noch in der Liste
    expect((await hook2(s, repo, C2, secret, { branch: DRAFT_BRANCH })).body).toEqual({ state: 'recorded' });
    expect((await api.websites.get(w.instanceId)).builds).toHaveLength(1);
    // wiederholter Lauf gelingt
    expect((await hook2(s, repo, C1, secret)).body).toMatchObject({ state: 'queued' });
    expect((await hook2(s, repo, C1, secret, { result: 'failure' })).body).toEqual({ state: 'known' });
    site = await api.websites.get(w.instanceId);
    expect(site.builds[0]).toMatchObject({ commit: C1, result: 'success', log: '' });
  });

  it('Warteschlange: neuer Build wartet, während auf dem Server schon etwas läuft; nur der neueste Commit geht hinaus; .tar.gz älterer CI', async () => {
    const { s, api, server, f, fg } = await setup();
    const w = await api.websites.create({ name: 'Atelier', contactId: null, serverId: server.id, domain: 'atelier.example.ch' }, 'key-00000032');
    const repo = 'cmx-websites/atelier.example.ch';
    const secret = fg.secrets.get(`${repo}:CMX_HOOK_SECRET`)!;
    await hostingReady(s, server.id);
    const commands: string[] = [];
    f.execHandler.fn = (cmd) => (commands.push(cmd), hostingDeployOk(cmd));
    // läuft gerade eine Auslieferung derselben Website: beide neuen Builds warten, der ältere wird ersetzt
    await s.db.query("INSERT INTO website_deploy (id, instance_id, commit, trigger, state, started_at, lease_until) VALUES (gen_random_uuid(), $1, $2, 'build', 'running', now(), now() + interval '5 minutes')", [w.instanceId, 'd'.repeat(40)]);
    expect((await hook2(s, repo, C1, secret)).body).toMatchObject({ state: 'queued' });
    expect((await hook2(s, repo, C2, secret)).body).toMatchObject({ state: 'queued' });
    expect(await websiteDeployTick(s.db, s.config)).toBe(false);
    await s.db.query("UPDATE website_deploy SET state = 'succeeded', finished_at = now() WHERE state = 'running'");
    // Archiv einer älteren CI-Datei
    const inner = forgejoHooks.fetch!;
    forgejoHooks.fetch = (async (u: string, i?: RequestInit) => (String(u).endsWith(`/${C2}/files`) ? new Response(JSON.stringify([{ name: 'site.tar.gz' }]), { status: 200 }) : inner(u, i))) as typeof fetch;
    expect(await websiteDeployTick(s.db, s.config)).toBe(true);
    expect(commands.join('\n')).toContain(`${C2}/site.tar.gz`);
    expect((await api.websites.deploys(w.instanceId)).map((d) => [d.commit, d.state])).toEqual([[C2, 'succeeded'], [C1, 'cancelled'], ['d'.repeat(40), 'succeeded']]);
    // anderer Auftrag auf demselben Server (hier verwaist nach einem Neustart: gilt als unterbrochen und blockiert nicht)
    await s.db.query("INSERT INTO hosting_run (id, server_id, instance_id, kind, target, state) VALUES (gen_random_uuid(), $1, $2, 'backup', 'x', 'running')", [server.id, w.instanceId]);
    await hook2(s, repo, 'e'.repeat(40), secret);
    expect(await websiteDeployTick(s.db, s.config)).toBe(true);
    expect((await s.db.query("SELECT state FROM hosting_run WHERE kind = 'backup'")).rows[0].state).toBe('interrupted');
  });

  it('KI-Zugang (MCP): Website anlegen, Vorschau, Auslieferung nur mit Recht „deploy“ und Intent-Hash', async () => {
    const { s, c, server, f, fg } = await setup();
    s.config.mcpExternal = true;
    const key = async (scope: string) => ((await (await c.req('POST', '/api/v1/me/api-keys', { label: scope, scope, expiresInDays: null })).json()) as { token: string }).token;
    const mcp = async (token: string, name: string, args: Record<string, unknown>) => {
      const r = await fetch(`${s.url}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) });
      const res = (await r.json()).result as { isError?: boolean; content: { text: string }[] };
      return { isError: res.isError === true, text: res.content[0]!.text, data: res.isError ? null : JSON.parse(res.content[0]!.text) };
    };
    const write = await key('write');
    const deploy = await key('deploy');
    const w = await mcp(write, 'create_website', { name: 'Galerie', domain: 'galerie.example.ch', serverId: server.id });
    expect(w.isError).toBe(false);
    expect(w.data).toMatchObject({ name: 'Galerie', serverName: 'Web 1', repo: { owner: 'cmx-websites', name: 'galerie.example.ch' } });
    expect((await mcp(write, 'list_websites', {})).data.map((x: { name: string }) => x.name)).toContain('Galerie');
    const secret = fg.secrets.get('cmx-websites/galerie.example.ch:CMX_HOOK_SECRET')!;
    await hostingReady(s, server.id);
    f.execHandler.fn = hostingDeployOk;
    await hook(s, 'cmx-websites/galerie.example.ch', C1, secret);
    await websiteDeployTick(s.db, s.config);
    await hook(s, 'cmx-websites/galerie.example.ch', C2, secret);
    await websiteDeployTick(s.db, s.config);
    const pv = await mcp(write, 'preview_website_deploy', { id: w.data.instanceId, commit: C1 });
    expect(pv.data.intentHash).toMatch(/^[a-f0-9]{64}$/);
    expect((await mcp(write, 'deploy_website', { id: w.data.instanceId, commit: C1, intentHash: pv.data.intentHash })).text).toContain('nur das Recht');
    expect((await mcp(deploy, 'deploy_website', { id: w.data.instanceId, commit: C1, intentHash: 'f'.repeat(64) })).isError).toBe(true);
    const d = await mcp(deploy, 'deploy_website', { id: w.data.instanceId, commit: C1, intentHash: pv.data.intentHash });
    expect(d.data).toMatchObject({ trigger: 'rollback', state: 'queued' });
    await websiteDeployTick(s.db, s.config);
    expect((await mcp(write, 'get_website', { id: w.data.instanceId })).data.website.liveCommit).toBe(C1);
  });
});

describe('Formulare auf Websites (Regel 90)', () => {
  const MAIL = { url: 'https://mail.example.ch', user: 'admin', password: 'x', domain: 'example.ch', imapHost: 'mail.example.ch', imapPort: 993, webmailUrl: 'https://webmail.example.ch', scheme: 'vorname' as const, adopt: {}, webmailSso: null };
  afterEach(() => {
    formHooks.transport = undefined;
    formHooks.mailProvision = undefined;
    formHooks.ensureMailbox = undefined;
    resetFormLimits();
  });
  async function formSite() {
    fakeForgejo();
    const s = await startServer({ forgejo: FORGEJO, formsOrigin: 'https://forms.example.ch', trustProxy: true });
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const sent: { cfg: SmtpConfig; msg: MailMessage }[] = [];
    formHooks.transport = async (cfg, msg) => void sent.push({ cfg, msg });
    formHooks.mailProvision = async () => MAIL;
    formHooks.ensureMailbox = async (local) => ({ address: `${local}@example.ch`, password: 'postfach-kennwort' });
    const w = await api.websites.create({ name: 'Bäckerei', contactId: null, serverId: null, domain: 'www.baeckerei.ch' }, 'key-00000101');
    return { s, api, w, sent };
  }
  const post = (s: TestServer, endpoint: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
    fetch(`${s.url}${new URL(endpoint).pathname.replace(/^\/f\//, '/api/v1/forms/')}`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://www.baeckerei.ch', Referer: 'https://www.baeckerei.ch/kontakt/', 'X-Forwarded-For': `203.0.113.${Math.floor(Math.random() * 200)}`, ...headers },
      body: new URLSearchParams(fields).toString(),
    });

  it('Einstellungen: Adresse, Absender-Postfach beim ersten Speichern, eigener SMTP mit verschlüsseltem Kennwort, Testmail', async () => {
    const { s, api, w, sent } = await formSite();
    const f0 = await api.websites.forms(w.instanceId);
    expect(f0).toMatchObject({ mode: 'stalwart', mailbox: null, mailServer: true, recipients: [] });
    expect(f0.endpoint).toMatch(/^https:\/\/forms\.example\.ch\/f\/[A-Za-z0-9_-]{20,64}$/);
    await expect(api.websites.saveForms(w.instanceId, { ...f0, recipients: [], expectedVersion: f0.version })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.websites.saveForms(w.instanceId, { ...f0, recipients: ['kein-mail'], expectedVersion: f0.version })).rejects.toMatchObject({ code: 'validation' });
    const f1 = await api.websites.saveForms(w.instanceId, { ...f0, recipients: ['info@baeckerei.ch'], expectedVersion: f0.version });
    expect(f1).toMatchObject({ mailbox: 'web-www-baeckerei-ch@example.ch', recipients: ['info@baeckerei.ch'], endpoint: f0.endpoint });
    expect(await api.websites.testForms(w.instanceId)).toEqual({ sentTo: ['info@baeckerei.ch'] });
    expect(sent[0]!.cfg).toMatchObject({ host: 'mail.example.ch', port: 465, tls: 'smtps', user: 'web-www-baeckerei-ch@example.ch', password: 'postfach-kennwort' });
    expect(sent[0]!.msg.from).toEqual({ address: 'web-www-baeckerei-ch@example.ch', name: 'Bäckerei' });
    await expect(api.websites.saveForms(w.instanceId, { ...f1, fromName: 'x'.repeat(101), expectedVersion: f1.version })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.websites.saveForms(w.instanceId, { ...f1, expectedVersion: f0.version })).rejects.toMatchObject({ code: 'conflict' });
    await expect(api.websites.saveForms(w.instanceId, { ...f1, mode: 'custom', smtpHost: '', expectedVersion: f1.version })).rejects.toMatchObject({ code: 'validation' });
    const f2 = await api.websites.saveForms(w.instanceId, { ...f1, mode: 'custom', smtpHost: 'smtp.example.net', smtpPort: 587, smtpTls: 'starttls', smtpUser: 'formular', password: 'geheim-123', fromAddress: 'web@baeckerei.ch', expectedVersion: f1.version });
    expect(f2).toMatchObject({ mode: 'custom', passwordConfigured: true, smtpHost: 'smtp.example.net' });
    expect(JSON.stringify(f2)).not.toContain('geheim-123');
    const row = (await s.db.query('SELECT smtp_password FROM website_form WHERE instance_id = $1', [w.instanceId])).rows[0];
    expect(Buffer.from(row.smtp_password).toString('utf8')).not.toContain('geheim-123');
    // Kennwort leer = behalten
    const f3 = await api.websites.saveForms(w.instanceId, { ...f2, password: '', expectedVersion: f2.version });
    await api.websites.testForms(w.instanceId);
    expect(sent.at(-1)!.cfg).toMatchObject({ host: 'smtp.example.net', port: 587, tls: 'starttls', user: 'formular', password: 'geheim-123' });
    expect(sent.at(-1)!.msg.from).toEqual({ address: 'web@baeckerei.ch', name: 'Bäckerei' });
    const f4 = await api.websites.saveForms(w.instanceId, { ...f3, fromName: 'Bäckerei Müller AG', expectedVersion: f3.version });
    expect(f4.fromName).toBe('Bäckerei Müller AG');
    await api.websites.testForms(w.instanceId);
    expect(sent.at(-1)!.msg.from).toEqual({ address: 'web@baeckerei.ch', name: 'Bäckerei Müller AG' });
    expect(f3.version).toBe(f2.version + 1);
    // Testmail mit den eingegebenen, noch nicht gespeicherten Werten (Regel 91); leeres Kennwort = gespeichertes
    const { expectedVersion: _v, ...entered } = { ...f4, smtpHost: 'smtp.neu.example', smtpUser: 'neu', password: '', recipients: ['test@baeckerei.ch'], expectedVersion: 0 };
    expect(await api.websites.testForms(w.instanceId, entered)).toEqual({ sentTo: ['test@baeckerei.ch'] });
    expect(sent.at(-1)!.cfg).toMatchObject({ host: 'smtp.neu.example', user: 'neu', password: 'geheim-123' });
    await api.websites.testForms(w.instanceId, { ...entered, password: 'anders-456' });
    expect(sent.at(-1)!.cfg).toMatchObject({ password: 'anders-456' });
    await expect(api.websites.testForms(w.instanceId, { ...entered, smtpHost: '' })).rejects.toMatchObject({ code: 'validation' });
    expect((await api.websites.forms(w.instanceId)).smtpHost).toBe('smtp.example.net');
  });

  it('Annahme: nur eigene Domains, Spamschutz (Falle, Mindestzeit, 5 je IP), Mail mit Antwortadresse, Weiterleitung und JSON', async () => {
    const { s, api, w, sent } = await formSite();
    const f0 = await api.websites.forms(w.instanceId);
    const f = await api.websites.saveForms(w.instanceId, { ...f0, recipients: ['info@baeckerei.ch', 'chef@baeckerei.ch'], expectedVersion: f0.version });
    const ok = { Name: 'Anna Muster', email: 'anna@example.org', Nachricht: 'Hallo\r\nzwei Zeilen', _t: '8000', _falle: '' };
    // fremde Herkunft
    const foreign = await post(s, f.endpoint!, ok, { Origin: 'https://boese.example', Referer: 'https://boese.example/' });
    expect(foreign.status).toBe(403);
    expect(sent).toHaveLength(0);
    // unbekannter Schlüssel
    expect((await fetch(`${s.url}/api/v1/forms/${'x'.repeat(24)}`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://www.baeckerei.ch' }, body: 'a=b' })).status).toBe(404);
    // Falle und zu schnell: wie Erfolg, aber nichts gesendet
    expect((await post(s, f.endpoint!, { ...ok, _falle: 'spam' })).status).toBe(200);
    expect((await post(s, f.endpoint!, { ...ok, _t: '500' })).status).toBe(200);
    const noT: Record<string, string> = { ...ok };
    delete noT._t;
    expect((await post(s, f.endpoint!, noT)).status).toBe(200);
    expect(sent).toHaveLength(0);
    // gültig: an beide Empfänger, Antwortadresse, Felder ohne „_“
    const res = await post(s, f.endpoint!, { ...ok, _betreff: 'Kontaktanfrage' });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Vielen Dank');
    expect(sent.map((x) => x.msg.to)).toEqual(['info@baeckerei.ch', 'chef@baeckerei.ch']);
    const m = sent[0]!.msg;
    expect(m.subject).toBe('Kontaktanfrage (www.baeckerei.ch)');
    expect(m.headers).toEqual({ 'Reply-To': 'anna@example.org' });
    expect(m.text).toContain('Eingegangen über das Formular auf www.baeckerei.ch/kontakt/');
    expect(m.text).toContain('Name: Anna Muster');
    expect(m.text).toContain('Nachricht:\nHallo\nzwei Zeilen');
    expect(m.text).not.toContain('_t');
    // Weiterleitung nur auf die eigene Website, JSON mit CORS für fetch()
    const red = await post(s, f.endpoint!, { ...ok, _weiter: 'https://www.baeckerei.ch/danke' });
    expect(red.status).toBe(303);
    expect(red.headers.get('location')).toBe('https://www.baeckerei.ch/danke');
    const evil = await post(s, f.endpoint!, { ...ok, _weiter: 'https://boese.example/' });
    expect(evil.status).toBe(200);
    const js = await post(s, f.endpoint!, ok, { Accept: 'application/json' });
    expect(js.headers.get('access-control-allow-origin')).toBe('https://www.baeckerei.ch');
    expect(await js.json()).toMatchObject({ ok: true });
    // höchstens 5 je IP in 10 Minuten
    const ip = { 'X-Forwarded-For': '198.51.100.7' };
    for (let i = 0; i < 5; i++) expect((await post(s, f.endpoint!, ok, ip)).status).toBe(200);
    expect((await post(s, f.endpoint!, ok, ip)).status).toBe(429);
    // nur Formular-Kodierung, keine JSON-Körper
    expect((await post(s, f.endpoint!, ok, { 'Content-Type': 'application/json' })).status).toBe(415);
  });

  it('Annahme ohne eingerichteten Versandweg: verständliche Absage, nichts gesendet', async () => {
    const { s, api, w, sent } = await formSite();
    const f = await api.websites.forms(w.instanceId);
    const res = await post(s, f.endpoint!, { Name: 'X', _t: '9000' });
    expect(res.status).toBe(503);
    expect(sent).toHaveLength(0);
  });
});
