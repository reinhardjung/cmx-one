/**
 * Hosting-Server mit CrowdSec, WAF/GeoIP und Überwachung (20.12.2026): Bootstrap-Skript, cmx-instance und Termix-Plugin.
 * Die Shell-Teile werden ohne root in einem Temp-Ordner ausgeführt (Funktionen aus den Skripten herausgelöst).
 */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
// @ts-expect-error – Plugin-Modul ohne Typen
import { hostScript, jobScript, validateHost, validateJob, wafSnippet } from '../../deploy/termix-plugin/backend.mjs';
import { loadConfig } from '../../apps/server/src/config';

const ROOT = resolve(__dirname, '../..');
const BOOT = readFileSync(join(ROOT, 'deploy/hosting/cmx-host-bootstrap.sh'), 'utf8');
const INST = readFileSync(join(ROOT, 'deploy/hosting/cmx-instance'), 'utf8');
const base = { installation: 'x', host_id: 1, fingerprint: null };
/** Abschnitt eines Skripts von der Zeile mit `from` bis vor die Zeile mit `to` */
const part = (src: string, from: string, to: string) => {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a + 1);
  expect(a).toBeGreaterThanOrEqual(0);
  expect(b).toBeGreaterThan(a);
  return src.slice(a, b);
};
const bash = (script: string, cwd: string) => execFileSync('bash', ['-c', script], { cwd, encoding: 'utf8' });

describe('Hosting – Bootstrap', () => {
  it('CrowdSec statt fail2ban, Caddy mit WAF und GeoIP, Schritte in der Reihenfolge', () => {
    expect(BOOT).not.toMatch(/install[^\n]*fail2ban/);
    expect(BOOT).toContain('apt-get purge -y -qq fail2ban');
    expect(BOOT).toContain('crowdsec-firewall-bouncer-iptables');
    expect(BOOT).toContain('DOCKER-USER');
    expect(BOOT).toContain('crowdsecurity/caddy');
    const order = ['step docker ', 'step geoip ', 'step caddyimage ', 'step caddy ', 'step crowdsec ', 'step monitoring '].map((s) => BOOT.indexOf(s));
    expect(order.every((x) => x > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Caddy-Image mit festen Modulen; Konfiguration vor dem Austausch geprüft
    expect(BOOT).toMatch(/coraza-caddy\/v2@v\d/);
    expect(BOOT).toMatch(/caddy-maxmind-geolocation@v\d/);
    expect(BOOT).toContain('caddy validate --config /etc/caddy/Caddyfile');
    expect(BOOT).toContain('order coraza_waf first');
    expect(BOOT).toContain('/etc/caddy/cmx:/etc/caddy/cmx:ro');
  });

  it('Agenten-Werte nur zeilenweise übernehmen, nie als Shell-Code ausführen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cmx-mon-'));
    writeFileSync(
      join(dir, 'monitor.env'),
      ['BESZEL_KEY=ssh-ed25519 AAAAbeszel', 'BESZEL_TOKEN=$(touch boese)', 'EVIL=1', 'PATCHMON_URL=https://patch.example.ch', 'kaputt'].join('\n'),
    );
    const fn = part(BOOT, 'MON_KEYS=', 'mon_beszel()');
    const out = bash(`MONITOR_ENV=monitor.env\n${fn}\nread_monitor_env\nprintf '%s|%s|%s|%s' "$BESZEL_KEY" "$BESZEL_TOKEN" "\${EVIL:-}" "$PATCHMON_URL"`, dir);
    expect(out).toBe('ssh-ed25519 AAAAbeszel|$(touch boese)||https://patch.example.ch');
    expect(() => readFileSync(join(dir, 'boese'))).toThrow();
  });

  it('Termix-Plugin reicht nur die neuen Agenten-Namen durch', () => {
    const monitor = ['BESZEL_URL=https://beszel.example.ch', 'BESZEL_KEY=ssh-ed25519 AAAAbeszel', 'BESZEL_TOKEN=0a1b2c3d-1111-2222-3333-444455556666', 'WAZUH_ENROLLMENT_TOKEN=abc.def', 'PATCHMON_URL=https://patch.example.ch', 'PATCHMON_ENROLL_KEY=patchmon_ae_ab12', 'PATCHMON_ENROLL_SECRET=cd34'];
    const boot = jobScript(validateJob({ ...base, action: 'bootstrap', name: 'kunde.ch · Hosting', hostname: 'kunde.ch', monitor })) as string;
    expect(boot).toContain('--monitor-env');
    for (const bad of ['PATCHMON_API_ID=x', 'BESZEL_TOKEN=$(id)', 'BESZEL_URL=https://x"y']) expect(() => validateJob({ ...base, action: 'bootstrap', name: 'kunde.ch · Hosting', hostname: 'kunde.ch', monitor: [bad] })).toThrow();
  });
});

describe('Hosting – Agenten-Werte aus der Konfiguration', () => {
  it('Beszel (URL, Schlüssel, Universal-Token), Wazuh und PatchMon (Auto-Enrollment); leere Secrets fallen weg', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cmx-cfg-'));
    const f = (n: string, v: string) => (writeFileSync(join(dir, n), v + '\n'), join(dir, n));
    const base = { CMX_DATABASE_URL: 'postgres://x', NODE_ENV: 'production', CMX_PUBLIC_ORIGIN: 'https://one.example.ch', CMX_OIDC_ISSUER: 'https://login.example.ch', CMX_OIDC_CLIENT_ID: 'c', CMX_OIDC_CLIENT_SECRET: 's', CMX_INSTANCE_KEY: Buffer.alloc(32).toString('base64') };
    const c = loadConfig({
      ...base,
      CMX_HOSTING_BESZEL_URL: 'https://beszel.example.ch',
      CMX_HOSTING_BESZEL_KEY_FILE: f('k', 'ssh-ed25519 AAAAhub'),
      CMX_HOSTING_BESZEL_TOKEN_FILE: f('t', '0a1b2c3d-1111-2222-3333-444455556666'),
      CMX_HOSTING_WAZUH_TOKEN_FILE: f('w', ''),
      CMX_HOSTING_PATCHMON_URL: 'https://patch.example.ch',
      CMX_HOSTING_PATCHMON_ENROLL_KEY_FILE: f('pk', 'patchmon_ae_ab12'),
      CMX_HOSTING_PATCHMON_ENROLL_SECRET_FILE: f('ps', 'cd34'),
    } as never);
    expect(c.hostingMonitor).toEqual(['BESZEL_URL=https://beszel.example.ch', 'BESZEL_KEY=ssh-ed25519 AAAAhub', 'BESZEL_TOKEN=0a1b2c3d-1111-2222-3333-444455556666', 'PATCHMON_URL=https://patch.example.ch', 'PATCHMON_ENROLL_KEY=patchmon_ae_ab12', 'PATCHMON_ENROLL_SECRET=cd34']);
    // jede Zeile besteht die Prüfung im Termix-Plugin
    expect(() => validateJob({ installation: 'x', host_id: 1, fingerprint: null, action: 'bootstrap', name: 'kunde.ch · Hosting', hostname: 'kunde.ch', monitor: c.hostingMonitor })).not.toThrow();
  });
});

describe('Hosting – WAF je Site (cmx-instance)', () => {
  const setup = () => {
    const dir = mkdtempSync(join(tmpdir(), 'cmx-waf-'));
    mkdirSync(join(dir, 'proxy/sites'), { recursive: true });
    mkdirSync(join(dir, 'waf'));
    writeFileSync(join(dir, 'proxy/Caddyfile'), '{\n\torder coraza_waf first\n}\n');
    const fns = part(INST, 'WAF_DIR=/etc/caddy/cmx', '# Site-Datei atomar schreiben');
    const prelude = `CMX=${dir}\n${fns}\nWAF_DIR=${dir}/waf\n`;
    return { dir, prelude };
  };

  it('Vorgabe-Snippet = Erkennungsmodus wie wafSnippet() im Plugin; Einbindung genau einmal nach cmx_headers', () => {
    const { dir, prelude } = setup();
    const body = 'a.ch {\n\timport cmx_headers\n\troot * /srv/astro/a.ch/current\n}';
    const once = bash(`${prelude}waf_import a.ch "$(cat <<'X'\n${body}\nX\n)"`, dir);
    expect(once).toBe(`a.ch {\n\timport cmx_headers\n\timport ${dir}/waf/a.ch.caddy\n\troot * /srv/astro/a.ch/current\n}`);
    const twice = bash(`${prelude}waf_import a.ch "$(cat <<'X'\n${once}\nX\n)"`, dir);
    expect(twice).toBe(once);
    const def = readFileSync(join(dir, 'waf/a.ch.caddy'), 'utf8');
    expect(def).toBe(wafSnippet(validateHost({ ...base, action: 'waf_apply', domain: 'a.ch', waf_mode: 'detection', threshold: 5, geo_mode: 'off', countries: [], exclusions: [] })));
  });

  it('ohne vorbereiteten Caddy keine Einbindung; bestehende Richtlinie bleibt', () => {
    const { dir, prelude } = setup();
    writeFileSync(join(dir, 'waf/b.ch.caddy'), '# cmx-waf: blocking\n');
    bash(`${prelude}waf_default b.ch`, dir);
    expect(readFileSync(join(dir, 'waf/b.ch.caddy'), 'utf8')).toBe('# cmx-waf: blocking\n');
    writeFileSync(join(dir, 'proxy/Caddyfile'), '{\n}\n');
    expect(bash(`${prelude}waf_import c.ch $'c.ch {\\n\\timport cmx_headers\\n}'`, dir)).not.toContain('/waf/');
  });
});

describe('Hosting – Sicherheitsstatus und WAF über Termix', () => {
  it('Sicherheitsstatus erkennt Caddy im Container cmx-caddy und Sites unter /srv/cmx/proxy', () => {
    const s = hostScript(validateHost({ ...base, action: 'security_status' })) as string;
    execFileSync('bash', ['-n', '-c', s]);
    expect(s).toContain('docker exec cmx-caddy caddy');
    expect(s).toContain('/srv/cmx/proxy/sites/*.caddy');
  });

  it('WAF anwenden lädt auf Hosting-Servern den Caddy im Container neu', () => {
    const s = hostScript(validateHost({ ...base, action: 'waf_apply', domain: 'shop.example.ch', waf_mode: 'detection', threshold: 5, geo_mode: 'allow', countries: ['CH'], exclusions: [] })) as string;
    execFileSync('bash', ['-n', '-c', s]);
    expect(s).toContain('sudo -n docker exec cmx-caddy caddy');
    expect(s).toContain('/srv/cmx/proxy/sites/*.caddy');
    expect(s).toContain('$C reload --config /etc/caddy/Caddyfile');
  });
});
