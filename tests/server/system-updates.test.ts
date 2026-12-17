import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseReleases, parseState } from '../../apps/server/src/routes/system-updates';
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
  while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
});

async function fakeGitHub(): Promise<string> {
  const s = createServer((_req, res) => (res.writeHead(200, { 'Content-Type': 'application/json' }), res.end(JSON.stringify(RELEASES))));
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  afterEach(() => new Promise<void>((r) => s.close(() => r())));
  return `http://127.0.0.1:${(s.address() as AddressInfo).port}/releases`;
}

async function setup(ready = true) {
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

describe('System → Updates', () => {
  it('liest nur veröffentlichte Versionen, neueste zuerst, Links nur auf GitHub', () => {
    const r = parseReleases(RELEASES);
    expect(r.map((x) => x.version)).toEqual(['1.0.24', '1.0.23', '1.0.22']);
    expect(r[2]!.url).toBe('https://github.com/reinhardjung/cmx-one/releases/tag/v1.0.22');
    expect(parseReleases({ message: 'rate limit' })).toEqual([]);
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
    expect(await readFile(join(dir, 'inbox', 'request'), 'utf8')).toBe('1.0.24\n');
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
