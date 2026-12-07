import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCmxManifest, siteSlug, websiteCreateIssues, websiteIssues, websiteSettingsIssues, type Website } from '@cmx/contracts';
// @ts-expect-error – Plugin-Modul ohne Typen
import { siteCaddy, siteScript, validateSite } from '../../deploy/termix-plugin/backend.mjs';

const C1 = 'a'.repeat(40);
const C2 = 'b'.repeat(40);
const base = { installation: 'x', host_id: 1, fingerprint: null, action: 'site_deploy', site: 'abcdef012345', token: 'D'.repeat(40) };
const art = (c: string) => `https://git.example.ch/api/packages/kunde/generic/site/${c}/site.tar.gz`;

describe('Modul „Websites“ – Regeln', () => {
  it('Repo-Namen, Anlegen und Einstellungen', () => {
    expect(siteSlug('Bäckerei Müller & Söhne AG')).toBe('baeckerei-mueller-soehne-ag');
    expect(siteSlug('Café Crème')).toBe('cafe-creme');
    expect(websiteCreateIssues({ name: '!!!', contactId: null, serverId: null, domain: 'x', siteType: 'static' }).map((e) => e.field)).toEqual(['name', 'domain']);
    expect(websiteCreateIssues({ name: 'Shop', contactId: null, serverId: null, domain: 'https://shop.example.ch/', siteType: 'server' })).toEqual([]);
    const f = (i: Parameters<typeof websiteSettingsIssues>[0]) => websiteSettingsIssues(i).map((e) => e.field);
    expect(f({ domains: [], env: [], secrets: [] })).toEqual(['domains']);
    expect(f({ domains: ['a.ch', 'A.ch'], env: [], secrets: [] })).toEqual(['domains']);
    expect(f({ domains: ['a.ch'], env: [{ name: 'PORT', value: '1' }, { name: 'CMX_X', value: '' }, { name: 'ok', value: '' }], secrets: [] })).toEqual(['env.0.name', 'env.1.name', 'env.2.name']);
    expect(f({ domains: ['a.ch'], env: [{ name: 'API', value: 'x' }], secrets: [{ name: 'API', value: 'y' }, { name: 'KEY', value: '' }] })).toEqual(['secrets.0.name', 'secrets.1.value']);
  });

  it('Handlungsbedarf', () => {
    const w = { repoError: null, serverId: 's', liveCommit: C1, builds: [{ commit: C2, builtAt: '' }], lastDeploy: null } as unknown as Website;
    expect(websiteIssues(w).map((i) => i.text)).toEqual(['Neuerer Build nicht live']);
    expect(websiteIssues({ ...w, serverId: null, liveCommit: null, repoError: 'x' }).map((i) => i.tone)).toEqual(['danger', 'warning', 'warning']);
  });

  it('cmx.yaml: eng begrenzt, eindeutig', () => {
    expect(parseCmxManifest('# Kommentar\ntype: server\ndatabase: true\ndomains:\n  - shop.example.ch\nenv:\n  - PAYREXX_SECRET  # Geheimnis\n')).toEqual({ manifest: { type: 'server', database: true, domains: ['shop.example.ch'], env: ['PAYREXX_SECRET'] } });
    expect(parseCmxManifest('type: static\n')).toEqual({ manifest: { type: 'static', database: false, domains: [], env: [] } });
    for (const bad of ['', 'type: php\n', 'type: static\nfoo: 1\n', 'type: static\ndomains: a.ch\n', 'type: static\nenv:\n  - kleingeschrieben\n', '  - x.ch\n']) expect(parseCmxManifest(bad)).toHaveProperty('error');
  });

  it('Plugin: Validierung lehnt Fremdes ab, Caddy-Site aus geprüften Werten', () => {
    const p = validateSite({ ...base, site_type: 'static', domains: ['shop.example.ch', 'www.shop.example.ch'], release: C1, artifact: art(C1) });
    expect(siteCaddy(p)).toBe(
      `# cmx-site: shop.example.ch (static, ${C1})\nshop.example.ch, www.shop.example.ch {\n\timport /etc/caddy/cmx/shop.example.ch.caddy\n\tencode zstd gzip\n\troot * /srv/cmx-sites/shop.example.ch/current\n\ttry_files {path} {path}/ {path}.html\n\tfile_server\n}\n`,
    );
    for (const bad of [
      { domains: ['shop.example.ch; rm -rf /'] },
      { artifact: art(C2) },
      { artifact: 'https://evil.example/x.tar.gz' },
      { token: 'kurz' },
      { release: 'HEAD' },
      { site_type: 'php' },
      { port: 20000 },
      { extra: 1 },
    ])
      expect(() => validateSite({ ...p, ...bad })).toThrow();
    const srv = { ...base, site_type: 'server', domains: ['shop.example.ch'], release: C1, artifact: `git.example.ch/kunde/site:${C1}`, port: 20001, env: ['A=1', 'B=mit Leerzeichen'] };
    expect(validateSite(srv)).toBeTruthy();
    for (const bad of [{ port: 80 }, { env: ['a=1'] }, { env: ['A=zeile\nZWEI=2'] }, { artifact: `git.example.ch/kunde/site:${C2}` }]) expect(() => validateSite({ ...srv, ...bad })).toThrow();
    const s = siteScript(validateSite(srv)) as string;
    expect(s).toContain('--password-stdin');
    expect(s).toContain('PublishPort=127.0.0.1:20001:4321');
    expect(s).not.toMatch(/podman (pull|login)[^\n]*DDDDDDDD/);
  });
});

/** Ablauf statisch echt in der Shell (Linux wie die Zielserver): curl und caddy ersetzt */
describe.skipIf(process.platform !== 'linux')('Modul „Websites“ – Auslieferung statisch (Shell)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-site-'));
  const R = join(dir, 'srv');
  const C = join(dir, 'caddy');
  const bin = join(dir, 'bin');
  const art = join(dir, 'art');
  for (const d of [R, join(C, 'sites'), bin, art]) mkdirSync(d, { recursive: true });
  writeFileSync(join(dir, 'Caddyfile'), '{\n}\nimport /etc/caddy/cmx/sites/*.caddy\n');
  // curl-Ersatz: prüft, dass das Token nur in der Konfigurationsdatei steht, und liefert das vorbereitete Archiv
  writeFileSync(
    join(bin, 'curl'),
    `#!/bin/sh\nout=""; cfg=""; url=""\nwhile [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift;; --config) cfg="$2"; shift;; https://*) url="$1";; *DDDDDDDD*) exit 99;; esac; shift; done\ngrep -q 'Authorization: token DDDD' "$cfg" || exit 98\nc=$(echo "$url" | sed -E 's#.*/([a-f0-9]{40})/site.tar.gz#\\1#')\ncp "${art}/$c.tar.gz" "$out"\n`,
  );
  writeFileSync(join(bin, 'caddy'), `#!/bin/sh\nexit \${CMX_FAKE_CADDY_RC:-0}\n`);
  chmodSync(join(bin, 'curl'), 0o755);
  chmodSync(join(bin, 'caddy'), 0o755);
  const pack = (commit: string, files: Record<string, string>) => {
    const src = join(dir, `src-${commit}`);
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(join(src, name, '..'), { recursive: true });
      writeFileSync(join(src, name), content);
    }
    execFileSync('tar', ['-czf', join(art, `${commit}.tar.gz`), '-C', src, '.']);
  };
  const run = (commit: string, rc = 0) => {
    const p = validateSite({ installation: 'x', host_id: 1, fingerprint: null, action: 'site_deploy', site: 'abcdef012345', token: 'D'.repeat(40), site_type: 'static', domains: ['shop.example.ch'], release: commit, artifact: `https://git.example.ch/api/packages/kunde/generic/site/${commit}/site.tar.gz` });
    return spawnSync('bash', ['-c', siteScript(p)], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, CMX_SITES_ROOT: R, CMX_CADDY_DIR: C, CMX_CADDYFILE: join(dir, 'Caddyfile'), CMX_FAKE_CADDY_RC: String(rc) }, encoding: 'utf8' });
  };
  const site = join(R, 'shop.example.ch');

  it('ausliefern, zweites Release, Caddy lehnt ab → vorheriger Stand, unzulässige Pfade abgelehnt', () => {
    pack(C1, { 'dist/index.html': 'eins', 'dist/a/b.html': 'b' });
    const r1 = run(C1);
    expect(r1.stdout).toContain(`CMX_SITE_LIVE:${C1}`);
    expect(r1.status).toBe(0);
    expect(readlinkSync(join(site, 'current'))).toBe(`releases/${C1}`);
    expect(readFileSync(join(site, 'current', 'index.html'), 'utf8')).toBe('eins');
    expect(readFileSync(join(C, 'sites', 'shop.example.ch.caddy'), 'utf8')).toContain('root * /srv/cmx-sites/shop.example.ch/current');
    expect(existsSync(join(C, 'shop.example.ch.caddy'))).toBe(true);

    pack(C2, { 'index.html': 'zwei' });
    const r2 = run(C2, 1);
    expect(r2.status).toBe(158);
    expect(readlinkSync(join(site, 'current'))).toBe(`releases/${C1}`);
    expect(readFileSync(join(C, 'sites', 'shop.example.ch.caddy'), 'utf8')).toContain(`(static, ${C1})`);
    const r3 = run(C2);
    expect(r3.status).toBe(0);
    expect(readFileSync(join(site, 'current', 'index.html'), 'utf8')).toBe('zwei');
    // Zurücksetzen: vorhandenes Release, kein erneuter Download
    rmArt(C1);
    expect(run(C1).status).toBe(0);
    expect(readlinkSync(join(site, 'current'))).toBe(`releases/${C1}`);

    const evil = 'c'.repeat(40);
    const src = join(dir, 'evil');
    mkdirSync(join(src, 'x'), { recursive: true });
    writeFileSync(join(src, 'x', 'index.html'), 'x');
    // GNU tar entfernt „../“ ohne -P (absolute Namen behalten)
    execFileSync('tar', ['-P', '-czf', join(art, `${evil}.tar.gz`), '-C', join(src, 'x'), '../x/index.html', 'index.html']);
    expect(run(evil).status).toBe(153);
    expect(readlinkSync(join(site, 'current'))).toBe(`releases/${C1}`);
  });

  function rmArt(c: string) {
    spawnSync('rm', ['-f', join(art, `${c}.tar.gz`)]);
  }
});
