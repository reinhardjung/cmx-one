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
import { hostScript, jobBody, jobScript, validateHost, validateJob, wafSnippet } from '../../deploy/termix-plugin/backend.mjs';
import { loadConfig } from '../../apps/server/src/config';

const ROOT = resolve(__dirname, '../..');
const BOOT = readFileSync(join(ROOT, 'deploy/hosting/cmx-host-bootstrap.sh'), 'utf8');
const AGENTS = readFileSync(join(ROOT, 'deploy/hosting/cmx-agents'), 'utf8');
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
  // Rückfall 21.12.2026: WAZUH_AGENT_NAME war der Servername „blumio.ch · Hosting“; Wazuh 5 lehnt Namen mit anderen
  // Zeichen als A–Z, 0–9, „.“, „_“, „-“ ab (OS_IsValidName) und meldet „the enrollment request could not be built“.
  it('Wazuh: Agentenname aus dem Servernamen ist für Wazuh gültig; Anmeldung erst mit client.keys „ok“', () => {
    const fn = part(AGENTS, 'wazuh_agent_name() {', '\n}\n') + '\n}\n';
    const valid = (n: string) => n.length >= 2 && n.length <= 128 && !n.startsWith('.') && /^[A-Za-z0-9._-]+$/.test(n);
    const cases: Record<string, string> = { 'blumio.ch · Hosting': 'blumio.ch-Hosting', 'web-1': 'web-1', 'Kunde AG (Zürich)': 'Kunde-AG-Z-rich', '.x · y': 'x-y' };
    for (const [input, want] of Object.entries(cases)) {
      const out = bash(`${fn}\nwazuh_agent_name ${JSON.stringify(input)}`, tmpdir());
      expect(out).toBe(want);
      expect(valid(out)).toBe(true);
    }
    const mon = part(AGENTS, 'mon_wazuh() {', '\nmon_patchmon()');
    expect(mon).toContain('WAZUH_AGENT_NAME="$wname"');
    expect(mon).not.toContain('WAZUH_AGENT_NAME="$NAME"');
    expect(mon).toContain('[ ! -s /var/ossec/etc/client.keys ]');
    expect(mon).toMatch(/client\.keys \]; then echo "Wazuh ok/);
  });
  it('Firewall-Bouncer: DOCKER-USER eingerückt unter iptables_chains, auch Reparatur der 1.0.39-Zeile', () => {
    const HOSTSEC = readFileSync(join(ROOT, 'deploy/host-security/cmx-hostsec.sh'), 'utf8');
    const fix = (src: string) => {
      const a = src.indexOf("if grep -qE '^\\s*#?\\s*-\\s*DOCKER-USER");
      expect(a).toBeGreaterThan(0);
      return src.slice(a, src.indexOf('; fi', a) + 4);
    };
    const upstream = 'api_key: x\niptables_chains:\n  - INPUT\n#  - FORWARD\n#  - DOCKER-USER\niptables_add_rule_comments: true\n';
    const broken = upstream.replace('#  - DOCKER-USER', '- DOCKER-USER');
    const missing = upstream.replace('#  - DOCKER-USER\n', '');
    for (const src of [BOOT, HOSTSEC]) {
      for (const input of [upstream, broken, missing]) {
        const dir = mkdtempSync(join(tmpdir(), 'cmx-bouncer-'));
        writeFileSync(join(dir, 'b.yaml'), input);
        const out = bash(`f=b.yaml; ${fix(src)}; ${fix(src)}; cat b.yaml`, dir);
        expect(out).not.toMatch(/^-/m);
        expect(out.match(/^ {2}- DOCKER-USER$/gm)).toHaveLength(1);
        expect(out).toMatch(/^iptables_chains:\n( {2}- \S+\n|#.*\n)+iptables_add_rule_comments/m);
      }
    }
  });
  it('CrowdSec statt fail2ban, Caddy mit WAF und GeoIP, Schritte in der Reihenfolge', () => {
    expect(BOOT).not.toMatch(/install[^\n]*fail2ban/);
    expect(BOOT).toContain('apt-get purge -y -qq fail2ban');
    expect(BOOT).toContain('crowdsec-firewall-bouncer-iptables');
    expect(BOOT).toContain('DOCKER-USER');
    expect(BOOT).toContain('crowdsecurity/caddy');
    const order = ['step docker ', 'step geoip ', 'step caddyimage ', 'step caddy ', 'step crowdsec ', 'step netbird ', 'step monitoring '].map((s) => BOOT.indexOf(s));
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
    const fn = part(AGENTS, 'MON_KEYS=', 'mon_beszel()');
    const out = bash(`MONITOR_ENV=monitor.env\n${fn}\nread_monitor_env\nprintf '%s|%s|%s|%s' "$BESZEL_KEY" "$BESZEL_TOKEN" "\${EVIL:-}" "$PATCHMON_URL"`, dir);
    expect(out).toBe('ssh-ed25519 AAAAbeszel|$(touch boese)||https://patch.example.ch');
    expect(() => readFileSync(join(dir, 'boese'))).toThrow();
  });

  it('Termix-Plugin reicht nur die neuen Agenten-Namen durch', () => {
    const monitor = ['BESZEL_URL=https://beszel.example.ch', 'BESZEL_KEY=ssh-ed25519 AAAAbeszel', 'BESZEL_TOKEN=0a1b2c3d-1111-2222-3333-444455556666', 'WAZUH_ENROLLMENT_TOKEN=abc.def', 'PATCHMON_URL=https://patch.example.ch', 'PATCHMON_ENROLL_KEY=patchmon_ae_ab12', 'PATCHMON_ENROLL_SECRET=cd34'];
    const boot = jobScript(validateJob({ ...base, action: 'bootstrap', name: 'kunde.ch · Hosting', hostname: 'kunde.ch', monitor })) as string;
    expect(boot).toContain('--monitor-env');
    for (const bad of ['BESZEL_TOKEN=$(id)', 'BESZEL_URL=https://x"y', 'kaputt']) expect(() => validateJob({ ...base, action: 'bootstrap', name: 'kunde.ch · Hosting', hostname: 'kunde.ch', monitor: [bad] })).toThrow();
  });

  // Rückfall 21.12.2026 („Termix: invalid_hosting“): CMX 1.0.40 schickte NetBird-Werte, Termix hatte während des
  // Updates noch das Plugin der Vorversion → ganzer Auftrag abgelehnt. Unbekannte Namen werden jetzt weggelassen.
  it('unbekannte Überwachungswerte einer neueren CMX-Version werden weggelassen, der Auftrag läuft', () => {
    const p = validateJob({ ...base, action: 'bootstrap', name: 'kunde.ch · Hosting', hostname: 'kunde.ch', monitor: ['BESZEL_URL=https://beszel.kunde.ch', 'NEUER_AGENT_URL=https://x.kunde.ch', 'PATCHMON_API_ID=x'] });
    expect(p.monitor).toEqual(['BESZEL_URL=https://beszel.kunde.ch']);
    const body = jobBody(p) as string;
    expect(Buffer.from(/printf %s '([A-Za-z0-9+/=]+)' \| base64 -d/.exec(body)![1], 'base64').toString()).toBe('BESZEL_URL=https://beszel.kunde.ch\n');
    expect(() => validateJob({ ...base, action: 'bootstrap', name: 'kunde.ch · Hosting', hostname: 'kunde.ch', monitor: ['NEUER_AGENT_URL=https://x.kunde.ch'] })).not.toThrow();
  });

  it('Update: Anmeldedaten der Hosting-Agenten erst nach NetBird (Einrichtungsschlüssel), Plugin vorher übernommen', () => {
    const CMX = readFileSync(join(ROOT, 'deploy/cmx.sh'), 'utf8');
    const blocks = CMX.split('termix_plugin_sync || true').slice(1);
    expect(blocks.length).toBe(2);
    for (const b of blocks) expect(b.indexOf('hosting_agents || true')).toBeGreaterThan(b.indexOf('vpn_finish || true'));
  });
});

describe('Hosting – NetBird (Regel 96)', () => {
  it('Client in der Version des NetBird-Servers von CMX, Schlüssel nur als Datei, SSH erst nach der Härtung und nur über NetBird zu', () => {
    const compose = readFileSync(join(ROOT, 'deploy/services/vpn/compose.yaml'), 'utf8');
    const server = /CMX_NETBIRD_IMAGE:-netbirdio\/netbird-server:v?([0-9.]+)\}/.exec(compose)?.[1];
    expect(server).toBeTruthy();
    expect(BOOT).toContain(`NETBIRD_VERSION="${server}"`);
    const nb = part(BOOT, 's_netbird() {', 'step netbird ');
    expect(nb).toContain('--setup-key-file "$key"');
    expect(nb).not.toMatch(/--setup-key[ =]"?\$NETBIRD_SETUP_KEY/);
    expect(nb).toContain('--disable-dns');
    // Fehler sind Warnungen: ohne NetBird bleibt SSH öffentlich, die Vorbereitung läuft weiter
    expect(nb).not.toContain('return 1');
    // Firewall: 22 nur ohne Merker öffentlich
    const fw = part(BOOT, 's_firewall() {', 'step firewall ');
    expect(fw).toContain('ssh-vpn-only');
    expect(fw).toContain("ufw allow in on wt0 to any port 22 proto tcp");
    // Härtung: öffentliches SSH nur zu, wenn diese Verbindung schon über NetBird läuft
    const h = part(BOOT, 's_sshvpn() {', 'step ssh_vpn ');
    expect(h.indexOf('ss -Htn state established')).toBeLessThan(h.indexOf('ufw delete allow 22/tcp'));
    expect(h.indexOf('ufw allow in on wt0')).toBeLessThan(h.indexOf('ufw delete allow 22/tcp'));
  });

  it('NetBird-IP nur aus 100.64.0.0/10', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cmx-nb-'));
    const fn = part(BOOT, 'nb_ip() {', '# ----');
    for (const [addr, want] of [['100.92.10.7/16', '100.92.10.7'], ['100.127.0.1/16', '100.127.0.1'], ['100.128.0.1/16', ''], ['10.0.0.1/8', '']] as const) {
      const out = bash(`ip() { echo "5: wt0    inet ${addr} brd x scope global wt0"; }\n${fn}\nnb_ip`, dir);
      expect(out.trim()).toBe(want);
    }
  });

  it('Termix-Plugin reicht NetBird-Werte und Notzugang durch', () => {
    const monitor = ['NETBIRD_URL=https://vpn.example.ch', 'NETBIRD_SETUP_KEY=A1B2C3D4-1111-2222-3333-444455556666', 'SSH_ALLOW=198.51.100.7 203.0.113.0/24'];
    const boot = jobScript(validateJob({ ...base, action: 'bootstrap', name: 'kunde.ch · Hosting', hostname: 'kunde.ch', monitor })) as string;
    expect(boot).toContain('--monitor-env');
    expect(boot).not.toContain('A1B2C3D4');
    expect(() => validateJob({ ...base, action: 'bootstrap', name: 'kunde.ch · Hosting', hostname: 'kunde.ch', monitor: ['SSH_ALLOW=$(id)'] })).toThrow();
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
      CMX_HOSTING_FLEET_URL: 'https://fleet.example.ch',
      CMX_HOSTING_FLEET_ENROLL_SECRET_FILE: f('fl', '0123456789abcdef'),
      CMX_HOSTING_NETBIRD_URL: 'https://vpn.example.ch',
      CMX_HOSTING_NETBIRD_SETUP_KEY_FILE: f('nb', 'A1B2C3D4-1111-2222-3333-444455556666'),
      CMX_HOSTING_SSH_ALLOW: '',
    } as never);
    expect(c.hostingMonitor).toEqual(['BESZEL_URL=https://beszel.example.ch', 'BESZEL_KEY=ssh-ed25519 AAAAhub', 'BESZEL_TOKEN=0a1b2c3d-1111-2222-3333-444455556666', 'PATCHMON_URL=https://patch.example.ch', 'PATCHMON_ENROLL_KEY=patchmon_ae_ab12', 'PATCHMON_ENROLL_SECRET=cd34', 'FLEET_URL=https://fleet.example.ch', 'FLEET_ENROLL_SECRET=0123456789abcdef', 'NETBIRD_URL=https://vpn.example.ch', 'NETBIRD_SETUP_KEY=A1B2C3D4-1111-2222-3333-444455556666']);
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

describe('Hosting-Server neu starten und PatchMon-Befehle (22.12.2026)', () => {
  it('Plugin: Neustart ohne freie Eingaben, nicht während apt/dpkg läuft', () => {
    const base = { installation: 'x', host_id: 1, fingerprint: null };
    expect(validateHost({ ...base, action: 'reboot' }).action).toBe('reboot');
    expect(() => validateHost({ ...base, action: 'reboot', delay: 0 })).toThrow('invalid_host_action');
    const sh = hostScript({ action: 'reboot' });
    expect(sh.indexOf('/proc/locks')).toBeGreaterThan(0);
    expect(sh.indexOf('/proc/locks')).toBeLessThan(sh.indexOf('shutdown -r +1'));
    expect(execFileSync('sh', ['-n', '-c', sh]).toString()).toBe('');
    expect(execFileSync('sh', ['-c', hostScript({ action: 'reboot_check' })]).toString()).toMatch(/^CMX_BOOT:[0-9a-f-]{36}\n$/);
  });

  it('PatchMon: der Steuerkanal der Agenten bleibt trotz NetBird-Sperre offen, sonst wirkt „Patch all“ dort nicht', () => {
    const line = readFileSync('deploy/services/patchmon/site.caddy', 'utf8').split('\n').find((l) => l.includes('sperre*.caddy'))!;
    expect(line).toContain('/api/v1/agents/ws');
    expect(line).not.toMatch(/\/api\/v1\/(agents\/)?\*/);
  });
});
