import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseReleases, parseRequest, parseState, pickVersions, registryHooks, registryOf, registryTags, resetTagCache, withPackages } from '../../apps/server/src/routes/system-updates';
import { Client, startServer } from './helpers';

/** System → Updates (17.12.2026): Versionen von GitHub, Auftrag an den Update-Dienst des Servers */
const RELEASES = [
  { tag_name: 'v1.0.24', draft: false, prerelease: false, published_at: '2026-12-20T10:00:00Z', body: 'Neu: Updates', html_url: 'https://github.com/reinhardjung/cmx-one/releases/tag/v1.0.24' },
  { tag_name: 'v1.0.25-rc1', draft: false, prerelease: true, published_at: null, body: '' },
  { tag_name: 'v1.0.26', draft: true, prerelease: false, published_at: null, body: '' },
  { tag_name: 'v1.0.22', draft: false, prerelease: false, published_at: '2026-12-17T10:00:00Z', body: '', html_url: 'https://evil.example/x' },
  { tag_name: 'v1.0.23', draft: false, prerelease: false, published_at: '2026-12-18T10:00:00Z', body: 'Wazuh', html_url: 'https://github.com/reinhardjung/cmx-one/releases/tag/v1.0.23' },
];

const env = { ...process.env };
const dirs: string[] = [];
afterEach(async () => {
  process.env = { ...env };
  delete registryHooks.fetch;
  resetTagCache();
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

async function fakeGitHub(): Promise<string> {
  const s = createServer((_req, res) => (res.writeHead(200, { 'Content-Type': 'application/json' }), res.end(JSON.stringify(RELEASES))));
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  afterEach(() => new Promise<void>((r) => s.close(() => r())));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}/releases`;
}

/** Registry mit den Paketen von CMX One: je Abbild die vorhandenen Versionen */
function cmxPackages(tags: Record<string, string[]>) {
  registryHooks.fetch = (async (input: string | URL | Request) => {
    const image = /cmx-one\/(\w+)\/tags/.exec(String(input))?.[1] ?? '';
    return new Response(JSON.stringify({ tags: tags[image] ?? [] }), { status: 200 });
  }) as typeof fetch;
}
const ALL = ['1.0.22', '1.0.23', '1.0.24'];

async function setup(ready = true) {
  if (!registryHooks.fetch) cmxPackages({ app: ALL, web: ALL, backup: ALL });
  const dir = await mkdtemp(join(tmpdir(), 'cmx-update-'));
  dirs.push(dir);
  await mkdir(join(dir, 'inbox'));
  if (ready) await writeFile(join(dir, 'host-ready'), '2026-12-17T20:00:00Z\n');
  process.env.CMX_RELEASES_URL = await fakeGitHub();
  process.env.CMX_REGISTRY = 'ghcr.io/reinhardjung/cmx-one/';
  process.env.CMX_VERSION = '1.0.23';
  const srv = await startServer({ updateDir: dir });
  const admin = new Client(srv.url);
  await admin.login('admin');
  return { dir, srv, admin };
}

describe('System → Pakete (Regel 136)', () => {
  it('zeigt die Auswahl und legt nur feste Wörter als Auftrag ab', async () => {
    process.env.CMX_PACKAGES = 'kern business';
    process.env.CMX_KI = 'gross';
    process.env.CMX_AI_URL = '';
    const { dir, admin } = await setup();
    const api = admin.api();
    const o = await api.systemPackages.overview();
    expect(o).toMatchObject({ packages: ['business'], ai: 'gross', available: true, run: null });
    expect(o.server.memMb).toBeGreaterThan(0);
    expect(o.server.diskFreeGb).not.toBeNull();
    expect((await api.settings.get()).packages).toEqual(['business']);
    await expect(api.systemPackages.change(['business'], 'gross', false)).rejects.toMatchObject({ code: 'conflict' });
    // nach einem gescheiterten Lauf geht dieselbe Auswahl nochmals
    await writeFile(join(dir, 'state'), 'state=failed\ntarget=pakete\naction=update\n');
    expect((await api.systemPackages.change(['business'], 'gross', false)).run?.state).toBe('requested');
    await rm(join(dir, 'inbox', 'request'));
    await expect(api.systemPackages.change(['x; id'] as never, 'gross', false)).rejects.toMatchObject({ code: 'validation' });
    await expect(api.systemPackages.change(['mail'], 'mittel' as never, false)).rejects.toMatchObject({ code: 'validation' });
    // der Shop nimmt Business mit
    expect((await api.systemPackages.change(['shop', 'web'], 'klein', false)).run).toMatchObject({ state: 'requested', target: 'pakete', targetLabel: 'Pakete' });
    expect(await readFile(join(dir, 'inbox', 'request'), 'utf8')).toBe('pakete kern,business,shop,web klein\n');
    await expect(api.systemPackages.change(['mail'], 'klein', false)).rejects.toMatchObject({ code: 'conflict' });
    await expect(api.systemUpdates.start('1.0.24')).rejects.toMatchObject({ code: 'conflict' });
    expect((await api.systemUpdates.overview()).run).toMatchObject({ targetLabel: 'Pakete' });
  });

  it('ohne CMX_PACKAGES läuft alles; Kern allein ist erlaubt; nur für die Administration', async () => {
    delete process.env.CMX_PACKAGES;
    delete process.env.CMX_KI;
    process.env.CMX_AI_URL = '';
    process.env.CMX_AI_MODEL = 'qwen2.5:1.5b';
    const { dir, srv, admin } = await setup();
    const o = await admin.api().systemPackages.overview();
    expect(o.packages).toHaveLength(7);
    expect(o.ai).toBe('klein');
    expect((await admin.api().settings.get()).packages).toBeNull();
    await admin.api().systemPackages.change([], 'klein', false);
    expect(await readFile(join(dir, 'inbox', 'request'), 'utf8')).toBe('pakete kern klein\n');
    const member = new Client(srv.url);
    await member.login('member');
    await expect(member.api().systemPackages.overview()).rejects.toMatchObject({ code: 'forbidden' });
    await expect(member.api().systemPackages.change([], 'klein', false)).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('System → Updates', () => {
  it('liest nur veröffentlichte Versionen, neueste zuerst, Links nur auf GitHub', () => {
    const r = parseReleases(RELEASES);
    expect(r.map((x) => x.version)).toEqual(['1.0.24', '1.0.23', '1.0.22']);
    expect(r[2]!.url).toBe('https://github.com/reinhardjung/cmx-one/releases/tag/v1.0.22');
    expect(parseReleases({ message: 'rate limit' })).toEqual([]);
  });

  it('als „Pre-release“ markierte Releases mit normaler Versionsnummer zählen mit (20.12.2026)', () => {
    const r = parseReleases([...RELEASES, { tag_name: 'v1.0.29', draft: false, prerelease: true, published_at: '2026-12-20T11:26:52Z', body: '' }]);
    expect(r.map((x) => x.version)).toEqual(['1.0.29', '1.0.24', '1.0.23', '1.0.22']);
  });

  it('Zustand des Dienstes: laufend, fertig, hängengeblieben', () => {
    const now = Date.parse('2026-12-17T21:00:00Z');
    expect(parseState('state=running\nversion=1.0.24\nfrom=1.0.23\nstarted=2026-12-17T20:55:00Z\n', 'log', now)).toMatchObject({ state: 'running', version: '1.0.24', from: '1.0.23', log: 'log' });
    expect(parseState('state=running\nversion=1.0.24\nstarted=2026-12-17T10:00:00Z\n', '', now)?.state).toBe('unclear');
    expect(parseState('state=failed\nversion=1.0.24\nfinished=2026-12-17T20:59:00Z\nexit=1\n', '', now)).toMatchObject({ state: 'failed', finishedAt: '2026-12-17T20:59:00Z' });
    expect(parseState('', '', now)).toBeNull();
  });

  it('zeigt Versionen und legt den Auftrag nur als Versionsnummer ab', async () => {
    const { dir, admin } = await setup();
    const o = await admin.api().systemUpdates.overview();
    expect(o).toMatchObject({ installed: '1.0.23', latest: '1.0.24', available: true, run: null, releasesError: null });
    const after = await admin.api().systemUpdates.start('1.0.24');
    expect(after.run).toMatchObject({ state: 'requested', version: '1.0.24', from: '1.0.23' });
    expect(await readFile(join(dir, 'inbox', 'request'), 'utf8')).toBe('cmx 1.0.24\n');
    // zweiter Auftrag, solange einer wartet: abgelehnt
    await expect(admin.api().systemUpdates.start('1.0.22')).rejects.toMatchObject({ code: 'conflict' });
    // Dienst hat übernommen und läuft
    await rm(join(dir, 'inbox', 'request'));
    await writeFile(join(dir, 'state'), `state=running\nversion=1.0.24\nfrom=1.0.23\nstarted=${new Date().toISOString()}\n`);
    await writeFile(join(dir, 'update.log'), '1/4 Abbilder von Version 1.0.24 laden …\n');
    const run = await admin.api().systemUpdates.overview();
    expect(run.run).toMatchObject({ state: 'running', log: '1/4 Abbilder von Version 1.0.24 laden …\n' });
    await expect(admin.api().systemUpdates.start('1.0.22')).rejects.toMatchObject({ code: 'conflict' });
  });

  it('lehnt installierte, unbekannte und ungültige Versionen ab', async () => {
    const { admin } = await setup();
    const api = admin.api();
    await expect(api.systemUpdates.start('1.0.23')).rejects.toMatchObject({ code: 'conflict' });
    await expect(api.systemUpdates.start('1.0.26')).rejects.toMatchObject({ code: 'validation' });
    await expect(api.systemUpdates.start('1.0.24; rm -rf /')).rejects.toMatchObject({ code: 'validation' });
  });

  it('bietet eine Version erst an, wenn alle ihre Pakete bereitstehen (24.12.2026)', async () => {
    cmxPackages({ app: ALL, web: ALL, backup: ['1.0.22', '1.0.23'] });
    const { admin } = await setup();
    const o = await admin.api().systemUpdates.overview();
    expect(o.latest).toBe('1.0.23');
    expect(o.releases.map((x) => x.version)).toEqual(['1.0.23', '1.0.22']);
    await expect(admin.api().systemUpdates.start('1.0.24')).rejects.toMatchObject({ code: 'validation' });
  });

  it('Pakete: ältere Versionen bleiben, bei einer Störung der Registry bleibt alles', async () => {
    const all = parseReleases(RELEASES);
    const reg = 'ghcr.io/reinhardjung/cmx-one/';
    cmxPackages({});
    expect(await withPackages(all, '1.0.23', reg)).toMatchObject({ pending: true, releases: [{ version: '1.0.23' }, { version: '1.0.22' }] });
    registryHooks.fetch = (async () => new Response('', { status: 503 })) as typeof fetch;
    expect(await withPackages(all, '1.0.23', reg)).toEqual({ releases: all, pending: false });
  });

  it('ohne eingerichteten Dienst nur Anzeige', async () => {
    const { admin } = await setup(false);
    const o = await admin.api().systemUpdates.overview();
    expect(o.available).toBe(false);
    expect(o.unavailableReason).toMatch(/noch nicht eingerichtet/);
    await expect(admin.api().systemUpdates.start('1.0.24')).rejects.toMatchObject({ code: 'conflict' });
  });

  it('nur Administration', async () => {
    const { srv } = await setup();
    const member = new Client(srv.url);
    await member.login('member');
    await expect(member.api().systemUpdates.overview()).rejects.toMatchObject({ code: 'forbidden' });
    await expect(member.api().systemUpdates.start('1.0.24')).rejects.toMatchObject({ code: 'forbidden' });
  });
});

const SERVICES = {
  at: '2026-12-17T20:00:00Z',
  services: [
    { key: 'stalwart', label: 'Stalwart (Mailserver)', repo: 'stalwartlabs/stalwart', tag: 'v1.2.4', tested: 'v1.2.4', override: false, health: 'healthy', history: [], watchUntil: null },
    {
      key: 'patchmon', label: 'PatchMon', repo: 'ghcr.io/patchmon/patchmon-server', tag: '2.1.7', tested: '2.1.6', override: true, health: 'healthy', watchUntil: null,
      history: [{ at: '2026-12-17T19:00:00Z', from: '2.1.6', to: '2.1.7', state: 'ok', backup: 'patchmon-20261217-190000', backupOk: true }],
    },
    { key: '../evil', label: 'x', repo: 'x', tag: '1', tested: '1', override: false },
  ],
};

/** Registry-Ersatz: Docker Hub (Liste) und GHCR (Token-Anmeldung, zwei Seiten) */
function fakeRegistry(): string[] {
  const seen: string[] = [];
  registryHooks.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    seen.push(url);
    const auth = new Headers(init?.headers).get('Authorization');
    if (url.startsWith('https://hub.docker.com/v2/repositories/stalwartlabs/stalwart/tags')) return Response.json({ results: ['latest', 'v1.3.0', 'v1.2.5', 'v1.2.4', 'v1.2.5-alpine', 'v0.9.0', '1.2.6'].map((name) => ({ name })) });
    if (url.startsWith('https://ghcr.io/token')) return Response.json({ token: 'anon' });
    if (url.startsWith('https://ghcr.io/v2/patchmon/patchmon-server/tags/list')) {
      if (auth !== 'Bearer anon') return new Response('', { status: 401, headers: { 'www-authenticate': 'Bearer realm="https://ghcr.io/token",service="ghcr.io",scope="repository:patchmon/patchmon-server:pull"' } });
      if (url.includes('last=')) return Response.json({ tags: ['2.1.7', '2.2.0'] });
      return Response.json({ tags: ['2.1.5', '2.1.6', 'edge'] }, { headers: { link: '</v2/patchmon/patchmon-server/tags/list?n=1000&last=edge>; rel="next"' } });
    }
    return new Response('nope', { status: 404 });
  }) as typeof fetch;
  return seen;
}

describe('System → Updates: Zusatzdienste', () => {
  it('Registry und Versionsauswahl', async () => {
    expect(registryOf('stalwartlabs/stalwart')).toEqual({ host: 'docker.io', path: 'stalwartlabs/stalwart' });
    expect(registryOf('redis')).toEqual({ host: 'docker.io', path: 'library/redis' });
    expect(registryOf('ghcr.io/patchmon/patchmon-server')).toEqual({ host: 'ghcr.io', path: 'patchmon/patchmon-server' });
    fakeRegistry();
    expect((await registryTags('ghcr.io/patchmon/patchmon-server')).map((t) => t.name)).toEqual(['2.1.5', '2.1.6', 'edge', '2.1.7', '2.2.0']);
    const v = pickVersions(['latest', 'v1.3.0', 'v1.2.5', 'v1.2.4', 'v1.2.5-alpine', 'v0.9.0', '1.2.6', 'v2.0.0'], 'v1.2.4', 'v1.2.4');
    expect(v.map((x) => x.version)).toEqual(['v2.0.0', 'v1.3.0', 'v1.2.5', 'v1.2.4', 'v0.9.0']);
    expect(v.find((x) => x.version === 'v2.0.0')).toMatchObject({ major: true, tested: false });
    expect(v.find((x) => x.version === 'v1.2.4')).toMatchObject({ major: false, tested: true });
    expect(parseRequest('svc stalwart v1.2.5\n', '1.0.23')).toMatchObject({ target: 'stalwart', action: 'update', version: 'v1.2.5' });
    expect(parseRequest('restore patchmon', '1.0.23')).toMatchObject({ target: 'patchmon', action: 'restore' });
    expect(parseRequest('svc ../x 1', '1.0.23')).toBeNull();
  });

  it('Abbilder nur mit Digest (MiroTalk): neuester Stand von „latest“', () => {
    const old = `@sha256:${'a'.repeat(64)}`;
    const cur = `sha256:${'b'.repeat(64)}`;
    const v = pickVersions([{ name: 'latest', digest: cur, updated: '2026-12-10T08:00:00Z' }], old, old);
    expect(v).toEqual([
      { version: `@${cur}`, label: 'latest', date: '2026-12-10T08:00:00Z', tested: false, major: false },
      { version: old, label: null, date: null, tested: true, major: false },
    ]);
    expect(parseRequest(`svc meet ${old}`, '1.0.23')).toMatchObject({ target: 'meet', version: old });
    expect(parseRequest('svc meet @sha256:xyz', '1.0.23')).toBeNull();
  });

  it('GHCR: Tags unsortiert über viele Seiten (Frigate)', async () => {
    registryHooks.fetch = (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      const last = Number(url.searchParams.get('last') ?? 0);
      if (last >= 12) return Response.json({ tags: ['0.13.2', '13'] });
      return Response.json({ tags: [String(last + 1), last === 6 ? '0.18.3' : 'x', last === 9 ? '0.19.0' : 'y'] }, { headers: { link: `</v2/blakeblackshear/frigate/tags/list?n=1000&last=${last + 1}>; rel="next"` } });
    }) as typeof fetch;
    const tags = await registryTags('ghcr.io/blakeblackshear/frigate');
    const v = pickVersions(tags, '0.18.3', '0.18.3');
    expect(v[0]?.version).toBe('0.19.0');
  });

  it('zeigt die Dienste vom Server und legt Aufträge ab', async () => {
    const { dir, admin } = await setup();
    fakeRegistry();
    await writeFile(join(dir, 'services.json'), JSON.stringify(SERVICES));
    const api = admin.api();
    const o = await api.systemUpdates.overview();
    expect(o.services.map((x) => x.key)).toEqual(['stalwart', 'patchmon']);
    const st = o.services[0]!;
    expect(st).toMatchObject({ installed: 'v1.2.4', tested: 'v1.2.4', health: 'healthy', canRestore: false, versionsError: null });
    expect(st.versions.map((x) => x.version)).toEqual(['v1.3.0', 'v1.2.5', 'v1.2.4', 'v0.9.0']);
    const pm = o.services[1]!;
    expect(pm).toMatchObject({ installed: '2.1.7', tested: '2.1.6', override: true, canRestore: true });
    expect(pm.versions.map((x) => x.version)).toEqual(['2.2.0', '2.1.7', '2.1.6', '2.1.5']);

    // Überwachung abgelaufen, Dienst automatisch zurück → Lauf zeigt „Fehlgeschlagen“ statt „Wird überwacht“
    await writeFile(join(dir, 'state'), 'state=watching\ntarget=patchmon\naction=update\nversion=2.1.7\nfrom=\nstarted=2026-12-17T19:00:00Z\nfinished=2026-12-17T19:10:00Z\n');
    const rolled = { ...SERVICES, services: SERVICES.services.map((x) => (x.key === 'patchmon' ? { ...x, history: [{ ...x.history![0]!, state: 'rolled_back' }] } : x)) };
    await writeFile(join(dir, 'services.json'), JSON.stringify(rolled));
    expect((await api.systemUpdates.overview()).run).toMatchObject({ state: 'failed', targetLabel: 'PatchMon' });
    await writeFile(join(dir, 'services.json'), JSON.stringify(SERVICES));
    await rm(join(dir, 'state'));

    await expect(api.systemUpdates.startService('stalwart', 'v1.2.4')).rejects.toMatchObject({ code: 'conflict' });
    await expect(api.systemUpdates.startService('stalwart', 'v9.9.9')).rejects.toMatchObject({ code: 'validation' });
    await expect(api.systemUpdates.startService('stalwart', null, true)).rejects.toMatchObject({ code: 'conflict' });
    await expect(api.systemUpdates.startService('nope', 'v1')).rejects.toMatchObject({ code: 'not_found' });

    const after = await api.systemUpdates.startService('stalwart', 'v1.2.5');
    expect(after.run).toMatchObject({ state: 'requested', target: 'stalwart', targetLabel: 'Stalwart (Mailserver)', version: 'v1.2.5' });
    expect(await readFile(join(dir, 'inbox', 'request'), 'utf8')).toBe('svc stalwart v1.2.5\n');
    await expect(api.systemUpdates.startService('patchmon', 'tested')).rejects.toMatchObject({ code: 'conflict' });

    await rm(join(dir, 'inbox', 'request'));
    await api.systemUpdates.startService('patchmon', 'tested');
    expect(await readFile(join(dir, 'inbox', 'request'), 'utf8')).toBe('svc patchmon tested\n');
    await rm(join(dir, 'inbox', 'request'));
    await api.systemUpdates.startService('patchmon', null, true);
    expect(await readFile(join(dir, 'inbox', 'request'), 'utf8')).toBe('restore patchmon\n');
  });

  it('Registry nicht erreichbar: nur die getestete Version wählbar', async () => {
    const { dir, admin } = await setup();
    registryHooks.fetch = (async () => {
      throw new TypeError('offline');
    }) as typeof fetch;
    await writeFile(join(dir, 'services.json'), JSON.stringify(SERVICES));
    const o = await admin.api().systemUpdates.overview();
    expect(o.services[1]!.versions).toEqual([]);
    expect(o.services[1]!.versionsError).toMatch(/nicht abrufbar/);
    await admin.api().systemUpdates.startService('patchmon', 'tested');
    expect(await readFile(join(dir, 'inbox', 'request'), 'utf8')).toBe('svc patchmon tested\n');
  });
});
