import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import type { SiteExport } from '@cmx/contracts';
import type { ForgejoConfig } from '../../apps/server/src/config';
import { hostingHooks } from '../../apps/server/src/routes/hosting';
import type { TermixConfig } from '../../apps/server/src/termix/client';
import { forgejoHooks, mergeHooks } from '../../apps/server/src/websites/forgejo';
import { sweepTransfers, transferHooks } from '../../apps/server/src/websites/site-transfer';
import { CI_PATH } from '../../apps/server/src/websites/template-files';
import { fakeForgejoGit } from './fake-forgejo-git';
import { startFakeTermix, type FakeTermix } from './fake-termix';
import { Client, startServer } from './helpers';

/**
 * Website exportieren und auf einem anderen CMX One importieren (Regel 134): zwei getrennte Installationen, nachgestellte
 * Hosting-Server und Forgejo, echtes Termix-Plugin. Das Packen selbst prüft tests/unit/site-transfer.test.ts.
 */
const CONNECTOR = { username: 'cmx-connector', password: 'p'.repeat(32), userId: 'connector-1' };
const PUB = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIK0wmN/Cr3JXqmLW7u+g9pTh+wyqDHpSQEIQczXkVx9q cmx-one@test';
const PW = 'ein langes Kennwort';
const BATCH = transferHooks.batchBytes;
const PACKET = Buffer.alloc(2_500_000, 'wordpress-paket ');
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
hostingHooks.pollMs = 5;
hostingHooks.dir = resolve(__dirname, '../../deploy/hosting');
mergeHooks.pauseMs = 5;

const starter = (dir: string) => {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const n of readdirSync(join(dir, d))) statSync(join(dir, d, n)).isDirectory() ? walk(join(d, n)) : (out[join(d, n)] = readFileSync(join(dir, d, n), 'utf8'));
  };
  walk('');
  return out;
};
const ASTRO = starter('deploy/services/git/astro-starter');
const WORDPRESS = starter('deploy/services/git/wordpress-starter');

const fakes: FakeTermix[] = [];
afterEach(async () => {
  for (const f of fakes.splice(0)) await f.close();
  forgejoHooks.fetch = undefined;
  transferHooks.batchBytes = BATCH;
});
const until = async <T,>(load: () => Promise<T>, ok: (v: T) => boolean) => {
  for (let i = 0; i < 2000; i++) {
    const v = await load();
    if (ok(v)) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('Zeitüberschreitung');
};
const line = (step: string, state: string, msg: string) => JSON.stringify({ step, state, msg });

/** Eine CMX-Installation mit einem Hosting-Server. `vps.put` = Paket, das der Server beim Export schickt */
async function installation(name: string) {
  const origin = `https://${name}`;
  const fg: ForgejoConfig = { url: `https://git.${name}`, token: 'T'.repeat(40), template: 'cmx/astro-starter', wordpressTemplate: 'cmx/wordpress-starter', deployToken: 'D'.repeat(40), packageToken: 'P'.repeat(40) };
  const fake = await startFakeTermix({ connector: CONNECTOR, installation: name });
  fakes.push(fake);
  const termix: TermixConfig = { url: fake.url, publicUrl: `https://term.${name}`, username: CONNECTOR.username, password: CONNECTOR.password, userId: CONNECTOR.userId, shareRoleId: 7, installation: name, credentialId: 5, publicKey: PUB };
  const s = await startServer({ termix, forgejo: fg, publicOrigin: origin, formsOrigin: `https://forms.${name}` });
  const c = new Client(s.url, origin);
  await c.login();
  const api = c.api();
  const server = await api.servers.save({ data: { name: `${name} · Hosting`, status: 'active', hostname: '', ipAddress: '203.0.113.10', os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: 'deploy' } });
  await s.db.query('UPDATE server SET access_fingerprint = $2, access_verified_at = now() WHERE id = $1', [server.id, 'SHA256:' + createHash('sha256').update(Buffer.from(fake.serverKey.hex, 'hex')).digest('base64').replace(/=+$/, '')]);
  await s.db.query("INSERT INTO server_hosting (server_id, state, ready_at) VALUES ($1, 'ready', now())", [server.id]);
  await s.db.query("INSERT INTO server_capability (server_id, capability) VALUES ($1, 'wordpress'), ($1, 'astro')", [server.id]);

  const vps = { commands: [] as string[], stdin: [] as string[], put: PACKET, sum: '', got: null as Buffer | null, status: 0, dnsWait: false, hold: false, fail: '', token: '', finish: () => undefined as void };
  let state = '@@STATE running\n';
  const transfer = async (stdin: string, way: 'PUT' | 'GET') => {
    const env = Object.fromEntries(stdin.trim().split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
    expect(env.TRANSFER_URL).toBe(`${origin}/api/v1/websites/hooks/transfer`);
    vps.token = env.TRANSFER_TOKEN!;
    const r = await fetch(`${s.url}/api/v1/websites/hooks/transfer`, { method: way, headers: { Authorization: `Bearer ${env.TRANSFER_TOKEN}`, ...(way === 'PUT' ? { 'X-CMX-SHA256': vps.sum || sha256(vps.put) } : {}) }, ...(way === 'PUT' ? { body: new Uint8Array(vps.put) } : {}) });
    vps.status = r.status;
    if (way === 'GET' && r.ok) {
      vps.got = Buffer.from(await r.arrayBuffer());
      expect([String(vps.got.length), sha256(vps.got)]).toEqual([env.TRANSFER_SIZE, env.TRANSFER_SHA256]);
    }
    return r.ok;
  };
  const end = (steps: string[], error = '') => (state = `@@STATE done ${error ? 1 : 0}\n${[...steps, JSON.stringify(error ? { ok: false, error } : { ok: true })].join('\n')}\n`);
  vps.finish = () => void end([line('proxy', 'ok', 'HTTPS')]);
  fake.execHandler.fn = (cmd, stdin) => {
    vps.commands.push(cmd);
    const up = /printf %s '([A-Za-z0-9+/=]+)' \| base64 -d \| gzip -dc > \/tmp\/cmx-hosting\/[a-z.-]+\.new/.exec(cmd);
    if (up) return { stdout: createHash('sha256').update(gunzipSync(Buffer.from(up[1]!, 'base64'))).digest('hex') + '\n', code: 0 };
    if (cmd.includes('@@STATE')) return { stdout: state, code: 0 };
    if (!cmd.includes('CMX_JOB_STARTED')) return { stdout: '', code: 0 };
    vps.stdin.push(stdin ?? '');
    state = '@@STATE running\n';
    if (vps.hold) state = '@@STATE running\n';
    else if (vps.fail) end([], vps.fail);
    else if (vps.dnsWait) end([line('dns', 'wait', 'Zeigt noch nicht auf den Server')], 'Wartet auf DNS.');
    else if (cmd.includes('cmx-instance export')) void transfer(stdin!, 'PUT').then((ok) => end([line('send', ok ? 'ok' : 'fail', 'x')], ok ? '' : 'Übertragung fehlgeschlagen'));
    else if (cmd.includes(' --import ')) void transfer(stdin!, 'GET').then((ok) => end([line('fetch', 'ok', '3 MB'), line('db', 'ok', 'x')], ok ? '' : 'Nicht geholt'));
    else end([line('proxy', 'ok', 'HTTPS')]);
    return { stdout: 'CMX_JOB_STARTED\n', code: 0 };
  };
  const exported = async (id: string): Promise<SiteExport & { file: File }> => {
    const x = await until(() => api.siteTransfer.getExport(id), (v) => v.state !== 'running');
    const r = x.state === 'ready' ? await c.fetch(api.siteTransfer.exportUrl(id)) : null;
    return { ...x, file: new File([r ? await r.arrayBuffer() : ''], x.fileName) };
  };
  const run = (id: string) => until(() => api.hosting.instance(id), (h) => !!h.run && h.run.state !== 'running');
  return { name, s, c, api, server, vps, fg, forgejo: () => fakeForgejoGit(fg, { 'cmx/astro-starter': ASTRO, 'cmx/wordpress-starter': WORDPRESS }), exported, run };
}
type Inst = Awaited<ReturnType<typeof installation>>;
const cred = (instanceId: string, password: string) => ({ title: 'Buchungssystem', serverId: null, instanceId, username: 'anna', address: 'https://buchung.kunde.ch', port: 8443, notes: 'nur intern', sharedWithUserIds: [], password });
const creds = async (x: Inst, id: string) => {
  const items = (await x.api.credentials.list({ page: 1, pageSize: 50 })).items.filter((c) => c.instanceId === id);
  return Promise.all(items.map(async (c) => ({ title: c.title, username: c.username, address: c.address, port: c.port, password: (await x.api.credentials.reveal(c.id, 'show')).password })));
};
const files = (x: Inst) => (existsSync(join(x.s.config.storageDir, 'site-transfer')) ? readdirSync(join(x.s.config.storageDir, 'site-transfer')) : []);

describe('Astro', () => {
  it('Quellcode, Domains, Versandweg und Zugangsdaten kommen auf dem anderen CMX One an; Formulare zeigen dorthin', async () => {
    const a = await installation('alt.example.ch');
    const ga = a.forgejo();
    const { instanceId } = await a.api.websites.create({ name: 'Kunde AG', contactId: null, serverId: a.server.id, domain: 'kunde.ch' }, 'schluessel-0001');
    await a.s.db.query("INSERT INTO website_domain (instance_id, position, domain) VALUES ($1, 1, 'www.kunde.ch')", [instanceId]);
    await a.api.credentials.save({ data: cred(instanceId, 'Geheim-Buchung-1') });
    const f = await a.api.websites.forms(instanceId);
    await a.api.websites.saveForms(instanceId, { mode: 'custom', smtpHost: 'smtp.kunde.ch', smtpPort: 587, smtpTls: 'starttls', smtpUser: 'web', password: 'Geheim-Smtp-1', fromAddress: 'web@kunde.ch', fromName: 'Kunde', recipients: ['info@kunde.ch'], expectedVersion: f.version });
    const ra = ga.repos.get('cmx-websites/kunde.ch')!;
    const endpoint = (await a.api.websites.forms(instanceId)).endpoint!;
    ra.edit('src/pages/kontakt.astro', `<form action="${endpoint}"></form>`);
    ra.edit('public/gross.txt', 'x'.repeat(3000));
    ra.edit('public/umlaut ä.txt', 'Grüezi');
    ra.edit('public/leer.txt', '');
    const first = [...ra.commits.get(ra.branches.get('main')!)!.files.keys()].find((p) => p.endsWith('404.astro') || p.endsWith('robots.txt') || p === 'README.md')!;
    ra.commits.get(ra.branches.get('main')!)!.files.delete(first);

    const x = await a.exported((await a.api.siteTransfer.startExport(instanceId, PW)).id);
    expect(x).toMatchObject({ state: 'ready', error: null, step: '' });
    expect(x.fileName).toMatch(/^kunde\.ch \d{4}-\d\d-\d\d\.cmxsite$/);
    const raw = Buffer.from(await x.file.arrayBuffer());
    expect(raw.length).toBe(x.bytes);
    for (const t of ['Geheim', 'kunde.ch', 'Grüezi']) expect(raw.includes(t)).toBe(false);

    // anderes CMX One, eigenes Forgejo; kleine Pakete erzwingen den Zwischen-Branch
    const b = await installation('neu.example.ch');
    const gb = b.forgejo();
    const pushes: string[] = [];
    gb.hooks.onCommit = (_r, _c, branch) => pushes.push(branch);
    transferHooks.batchBytes = 2000;
    const up = await b.api.siteTransfer.upload(x.file);
    await expect(b.api.siteTransfer.importSite(up.id, { password: 'falsches Kennwort', serverId: b.server.id })).rejects.toMatchObject({ code: 'validation', fieldErrors: [{ field: 'password' }] });
    const { instanceId: neu } = await b.api.siteTransfer.importSite(up.id, { password: PW, serverId: b.server.id });
    const h = await b.run(neu);
    expect(h.run).toMatchObject({ state: 'ok', kind: 'create', error: null });
    expect(h.run!.steps.at(-1)).toMatchObject({ step: 'repo', state: 'ok' });
    expect(h.stageDomain).toBe('kunde-ch.neu.example.ch');
    expect(await b.api.instances.get(neu)).toMatchObject({ name: 'Kunde AG', domain: 'kunde.ch', application: 'Astro', serverId: b.server.id });
    expect((await b.s.db.query('SELECT domain FROM website_domain WHERE instance_id = $1 ORDER BY position', [neu])).rows.map((r) => r.domain)).toEqual(expect.arrayContaining(['www.kunde.ch']));
    const rb = gb.repos.get('cmx-websites/kunde.ch')!;
    const list = (r: typeof ra) => new Map([...r.commits.get(r.branches.get('main')!)!.files].map(([p, v]) => [p, v.data.toString('utf8')]));
    const endpointB = (await b.api.websites.forms(neu)).endpoint!;
    expect(endpointB).toMatch(/^https:\/\/forms\.neu\.example\.ch\/f\//);
    const want = list(ra);
    want.set('src/pages/kontakt.astro', `<form action="${endpointB}"></form>`);
    expect(new Map([...list(rb)].sort())).toEqual(new Map([...want].sort()));
    expect(rb.text(CI_PATH)).toBe(ASTRO[CI_PATH]);
    // nur der Zwischen-Branch bekam Teil-Commits, der Haupt-Branch genau eine Übernahme; danach aufgeräumt
    expect(new Set(pushes)).toEqual(new Set(['cmx-import']));
    expect(pushes.length).toBeGreaterThan(1);
    expect([...rb.branches.keys()]).toEqual(['main']);
    expect(await creds(b, neu)).toEqual([{ title: 'Buchungssystem', username: 'anna', address: 'https://buchung.kunde.ch', port: 8443, password: 'Geheim-Buchung-1' }]);
    expect(await b.api.websites.forms(neu)).toMatchObject({ mode: 'custom', smtpHost: 'smtp.kunde.ch', fromAddress: 'web@kunde.ch', recipients: ['info@kunde.ch'], passwordConfigured: true });
    // fertig: Datei und Schlüssel sind weg, dieselbe Domain geht kein zweites Mal
    expect(files(b)).toEqual([]);
    expect((await b.s.db.query('SELECT state, file_key FROM site_transfer')).rows).toEqual([{ state: 'done', file_key: null }]);
    const again = await b.api.siteTransfer.upload(x.file);
    await expect(b.api.siteTransfer.importSite(again.id, { password: PW, serverId: b.server.id })).rejects.toMatchObject({ code: 'validation', fieldErrors: [{ field: 'file' }] });
    expect((await b.s.db.query("SELECT count(*)::int AS n FROM instance WHERE domain = 'kunde.ch'")).rows[0].n).toBe(1);
    // Kennwörter nie im Protokoll
    for (const i of [a, b]) expect(JSON.stringify((await i.s.db.query('SELECT * FROM audit_log')).rows)).not.toMatch(/Geheim-|langes Kennwort/);
  });
});

describe('WordPress', () => {
  const place = async (a: Inst, domain = 'blog.ch') => {
    const i = await a.api.instances.save({ data: { name: 'Blog', status: 'unknown', serverId: a.server.id, domain, application: 'WordPress', appVersion: '', contactId: null, notes: [], responsibleUserId: null, installPath: '' } });
    const c = await a.api.credentials.save({ data: { ...cred(i.id, 'WpAdminGeheim0123456789'), title: `WordPress ${domain}`, username: 'cmx-1a2b3c4d', address: `https://${domain}/wp-login.php`, port: null } });
    await a.s.db.query('INSERT INTO wp_site (instance_id, admin_credential_id, admin_confirmed) VALUES ($1, $2, true)', [i.id, c.id]);
    return i.id;
  };

  it('Paket kommt unverändert an, Administrator bleibt, Schlüssel gilt nur für einen Auftrag', async () => {
    const a = await installation('alt.example.ch');
    a.forgejo();
    const id = await place(a);
    const x = await a.exported((await a.api.siteTransfer.startExport(id, PW)).id);
    expect(x).toMatchObject({ state: 'ready', error: null });
    expect(a.vps.commands.some((c) => /cmx-instance export wordpress \S*blog\.ch\S* \S+\.in/.test(c))).toBe(true);
    expect(a.vps.commands.join('\n')).not.toContain(a.vps.token);
    expect(JSON.stringify((await a.s.db.query('SELECT * FROM hosting_run')).rows)).not.toContain(a.vps.token);
    // nach dem Auftrag ist der Schlüssel wertlos
    for (const m of ['PUT', 'GET']) expect((await fetch(`${a.s.url}/api/v1/websites/hooks/transfer`, { method: m, headers: { Authorization: `Bearer ${a.vps.token}` }, ...(m === 'PUT' ? { body: 'x' } : {}) })).status).toBe(403);

    const b = await installation('neu.example.ch');
    b.forgejo();
    const up = await b.api.siteTransfer.upload(x.file);
    // zuerst fehlt der DNS-Eintrag: Import bleibt offen und läuft beim nächsten Versuch vollständig
    b.vps.dnsWait = true;
    const { instanceId } = await b.api.siteTransfer.importSite(up.id, { password: PW, serverId: b.server.id });
    expect((await b.run(instanceId)).run!.state).not.toBe('ok');
    expect(b.vps.got).toBeNull();
    expect(files(b)).toEqual([up.id]);
    const open = (await b.s.db.query('SELECT state, file_key FROM site_transfer WHERE id = $1', [up.id])).rows[0];
    expect(open.state).toBe('pending');
    b.vps.dnsWait = false;
    await b.api.hosting.provision(instanceId);
    const h = await until(() => b.api.hosting.instance(instanceId), (v) => v.run?.state === 'ok');
    expect(h.run!.steps.some((s) => s.step === 'fetch' && s.state === 'ok')).toBe(true);
    expect(b.vps.got!.equals(PACKET)).toBe(true);
    const env = b.vps.stdin.at(-1)!;
    expect(env).toContain('ADMIN_USER=cmx-1a2b3c4d\n');
    expect(env).toContain('ADMIN_PASSWORD=WpAdminGeheim0123456789\n');
    expect(await creds(b, instanceId)).toEqual([{ title: 'WordPress blog.ch', username: 'cmx-1a2b3c4d', address: 'https://blog-ch.neu.example.ch/wp-login.php', port: null, password: 'WpAdminGeheim0123456789' }]);
    expect(files(b)).toEqual([]);
    // ein späteres Anlegen ist wieder ein gewöhnliches
    b.vps.commands.length = 0;
    await b.api.hosting.provision(instanceId);
    await b.run(instanceId);
    expect(b.vps.commands.join('\n')).not.toContain('--import');
  });

  it('abgebrochene oder falsche Übertragung ergibt nie eine Export-Datei', async () => {
    const a = await installation('alt.example.ch');
    a.forgejo();
    const id = await place(a);
    a.vps.sum = 'a'.repeat(64);
    expect(await a.exported((await a.api.siteTransfer.startExport(id, PW)).id)).toMatchObject({ state: 'failed', bytes: 0 });
    expect(files(a)).toEqual([]);
    a.vps.fail = 'Zu wenig freier Speicher auf dem Server.';
    const x = await a.exported((await a.api.siteTransfer.startExport(id, PW)).id);
    expect(x).toMatchObject({ state: 'failed', error: 'Zu wenig freier Speicher auf dem Server.' });
    expect((await a.c.req('GET', `/api/v1/site-exports/${x.id}/download`)).status).toBe(404);
  });

  it('läuft auf dem Server schon etwas, bleibt nichts Halbes zurück und die Datei brauchbar', async () => {
    const a = await installation('alt.example.ch');
    a.forgejo();
    const x = await a.exported((await a.api.siteTransfer.startExport(await place(a), PW)).id);
    const b = await installation('neu.example.ch');
    b.forgejo();
    const up = await b.api.siteTransfer.upload(x.file);
    b.vps.hold = true;
    const other = await place(b, 'andere.ch');
    await b.api.hosting.provision(other);
    const count = async () => (await b.s.db.query("SELECT (SELECT count(*) FROM instance)::int AS i, (SELECT count(*) FROM credential)::int AS c")).rows[0];
    const before = await count();
    await expect(b.api.siteTransfer.importSite(up.id, { password: PW, serverId: b.server.id })).rejects.toMatchObject({ code: 'conflict' });
    expect(await count()).toEqual(before);
    b.vps.hold = false;
    b.vps.finish();
    await b.run(other);
    const { instanceId } = await b.api.siteTransfer.importSite(up.id, { password: PW, serverId: b.server.id });
    expect((await b.run(instanceId)).run!.state).toBe('ok');
  });
});

describe('Rechte und Aufräumen', () => {
  it('nur Administration in einer Browser-Sitzung; schwaches Kennwort, fremde Datei und unbekannter Schlüssel werden abgelehnt', async () => {
    const a = await installation('alt.example.ch');
    a.forgejo();
    const { instanceId } = await a.api.websites.create({ name: 'K', contactId: null, serverId: a.server.id, domain: 'kunde.ch' }, 'schluessel-0001');
    await expect(a.api.siteTransfer.startExport(instanceId, 'kurz')).rejects.toMatchObject({ code: 'validation', fieldErrors: [{ field: 'password' }] });
    await expect(a.api.siteTransfer.upload(new File(['PK irgendein Zip, lang genug für den Kopf der Datei'], 'x.zip'))).rejects.toMatchObject({ code: 'validation' });
    expect(files(a)).toEqual([]);
    expect((await fetch(`${a.s.url}/api/v1/websites/hooks/transfer`, { headers: { Authorization: `Bearer ${'a'.repeat(48)}` } })).status).toBe(403);
    const { id } = await a.api.siteTransfer.startExport(instanceId, PW);
    await a.exported(id);
    for (const role of ['member', 'readonly'] as const) {
      const c = new Client(a.s.url, a.s.config.publicOrigin);
      await c.login(role);
      expect((await c.req('POST', `/api/v1/instances/${instanceId}/site-export`, { password: PW })).status).toBe(403);
      expect((await c.req('GET', `/api/v1/site-exports/${id}/download`)).status).toBe(403);
      expect((await c.req('POST', '/api/v1/site-imports', {})).status).toBe(403);
    }
    expect((await fetch(`${a.s.url}/api/v1/site-exports/${id}/download`)).status).toBe(401);
  });

  it('abgelaufene Dateien verschwinden; ein abgelaufener Import legt nie still eine leere Website an', async () => {
    const a = await installation('alt.example.ch');
    a.forgejo();
    const { instanceId } = await a.api.websites.create({ name: 'K', contactId: null, serverId: a.server.id, domain: 'kunde.ch' }, 'schluessel-0001');
    const x = await a.exported((await a.api.siteTransfer.startExport(instanceId, PW)).id);
    await a.s.db.query("UPDATE site_transfer SET expires_at = now() - interval '1 minute'");
    await sweepTransfers(a.s);
    await expect(a.api.siteTransfer.getExport(x.id)).rejects.toMatchObject({ code: 'not_found' });

    const b = await installation('neu.example.ch');
    b.forgejo();
    b.vps.dnsWait = true;
    const up = await b.api.siteTransfer.upload(x.file);
    const n = await b.api.siteTransfer.importSite(up.id, { password: PW, serverId: b.server.id });
    await b.run(n.instanceId);
    await b.s.db.query("UPDATE site_transfer SET expires_at = now() - interval '1 minute'");
    await sweepTransfers(b.s);
    b.vps.dnsWait = false;
    await expect(b.api.hosting.provision(n.instanceId)).rejects.toMatchObject({ code: 'validation' });
  });
});
