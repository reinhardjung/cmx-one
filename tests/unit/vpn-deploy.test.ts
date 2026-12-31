/**
 * VPN-Sperre und Notzugang (Regel 181, 31.12.2026): Es läuft das echte deploy/services/vpn/lock.sh; NetBird, Docker und
 * systemd sind Attrappen. Kern: Fällt NetBird aus, bleibt zu, was zu war, und der Notzugang geht ohne NetBird.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const DEPLOY = resolve(__dirname, '../../deploy');
const read = (f: string) => readFileSync(join(DEPLOY, f), 'utf8');
const linux = describe.runIf(process.platform === 'linux');

function host(env = '') {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-lock-'));
  const bin = join(dir, 'bin');
  mkdirSync(join(dir, 'services'), { recursive: true });
  for (const d of [bin, join(dir, 'update'), join(dir, 'secrets'), join(dir, 'vpn')]) mkdirSync(d);
  cpSync(join(DEPLOY, 'services/vpn'), join(dir, 'services/vpn'), { recursive: true });
  writeFileSync(join(dir, '.env'), `CMX_BASE_DOMAIN=beispiel.ch\nCMX_VPN_HOST=vpn.beispiel.ch\nCMX_NOTZUGANG_IPS=""\n${env}`);
  writeFileSync(join(dir, 'vpn/eigene-ip'), '203.0.113.5\n');
  const tool = (n: string, s: string) => (writeFileSync(join(bin, n), `#!/bin/bash\n${s}\n`), chmodSync(join(bin, n), 0o755));
  tool('docker', 'exit 0');
  tool('systemctl', `echo "$*" >> "${dir}/systemctl"`);
  tool('ufw', 'echo "Status: inactive"');
  tool('curl', 'exit 7');
  // sonst wartet netbird.py eine Minute auf einen NetBird-Server, den es hier nicht gibt
  writeFileSync(join(dir, 'services/vpn/netbird.py'), `print('{"ok": true, "devices": 0}')\n`);
  writeFileSync(join(dir, 'cmx.sh'), '#!/bin/bash\nexit 0\n');
  chmodSync(join(dir, 'cmx.sh'), 0o755);
  const netbird = (up: boolean) => tool('netbird', up ? `[[ "$1" == status ]] && echo '{"management":{"connected":true},"netbirdIp":"100.92.1.1/16"}'` : `[[ "$1" == status ]] && echo '{"management":{"connected":false}}'`);
  const lock = () => {
    const r = spawnSync('bash', [join(dir, 'services/vpn/lock.sh')], { encoding: 'utf8', env: { NODE_ENV: 'test', PATH: `${bin}:${process.env.PATH}`, CMX_VPN_WARTEN: '0' } });
    return { out: r.stdout + r.stderr, state: JSON.parse(readFileSync(join(dir, 'update/vpn.json'), 'utf8')) };
  };
  const caddy = () => (existsSync(join(dir, 'vpn/sperre.caddy')) ? readFileSync(join(dir, 'vpn/sperre.caddy'), 'utf8') : '');
  return { dir, netbird, lock, caddy };
}

linux('Sperre bei Ausfall', () => {
  it('bleibt zu, startet NetBird neu, meldet den Ausfall; Notzugang nur für eine Adresse und nur befristet', () => {
    const h = host();
    h.netbird(true);
    writeFileSync(join(h.dir, 'vpn/verriegelt'), '');
    expect(h.lock().state).toMatchObject({ locked: true, connected: true, downSince: null });
    expect(h.caddy()).toContain('100.64.0.0/10');

    h.netbird(false);
    const down = h.lock().state;
    expect(down).toMatchObject({ locked: true, connected: false });
    expect(down.downSince).toBeGreaterThan(0);
    expect(h.caddy()).toContain('100.64.0.0/10');
    expect(readFileSync(join(h.dir, 'systemctl'), 'utf8')).toContain('restart netbird');

    const now = Math.floor(Date.now() / 1000);
    writeFileSync(join(h.dir, 'vpn/notzugang'), `198.51.100.7 ${now + 1800}\n`);
    expect(h.lock().state.emergency).toEqual({ ip: '198.51.100.7', until: now + 1800 });
    expect(h.caddy()).toContain('198.51.100.7');
    writeFileSync(join(h.dir, 'vpn/notzugang'), `198.51.100.7 ${now - 1}\n`);
    expect(h.lock().state.emergency).toBeNull();
    expect(h.caddy()).not.toContain('198.51.100.7');
    expect(h.caddy()).toContain('100.64.0.0/10');

    h.netbird(true);
    expect(h.lock().state).toMatchObject({ locked: true, connected: true, downSince: null });
  });
  it('ohne je verbundenes Gerät bleibt offen; „aus“ öffnet', () => {
    const neu = host();
    neu.netbird(true);
    expect(neu.lock().state.locked).toBe(false);
    const aus = host('CMX_VPN_SPERRE=aus\n');
    aus.netbird(true);
    writeFileSync(join(aus.dir, 'vpn/verriegelt'), '');
    expect(aus.lock().state).toMatchObject({ locked: false, mode: 'aus' });
  });
});

describe('Was hinter der Sperre liegt', () => {
  it('CMX One, Anmeldung und Kundenseiten nie; Termix und Verwaltung immer', () => {
    const locked = /import (\/etc\/caddy\/vpn\/)?(sperre|teil)/;
    for (const f of ['Caddyfile', 'services/portal/site.caddy', 'services/karte/site.caddy', 'services/shop/site.caddy', 'services/help/site.caddy', 'services/forms/site.caddy']) expect(read(f), f).not.toMatch(locked);
    for (const f of ['Caddyfile.termix', 'services/uptime/site.caddy', 'services/wazuh/site.caddy', 'services/beszel/site.caddy', 'services/patchmon/site.caddy', 'services/fleet/site.caddy', 'services/video/site.caddy']) expect(read(f), f).toMatch(locked);
  });
  it('Notzugang: der Auftrag nimmt nur eine IPv4 oder „zu“, der Beitrittscode verschwindet immer', () => {
    const sh = read('cmx.sh');
    expect(sh).toContain('"${w2:-}" == notzugang && "${w3:-}" =~ ^(zu|[0-9.]{7,15})$');
    expect(sh).toMatch(/rm -f update\/inbox\/vpn-code\n/);
    expect(sh).toMatch(/rm -f secrets\/\.vpn-code\n/);
  });
});
