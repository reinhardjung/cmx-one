/**
 * Nur IPv4 auch nach einem Neustart – Betrieb, 24.12.2026. Das Update auf 1.0.61 brach auf blumio beim Laden über IPv6 ab: der
 * allgemeine Schalter stand auf «aus», am Anschluss eth0 war IPv6 trotzdem an. sysctl und ip sind Attrappen.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const DEPLOY = resolve(__dirname, '../../deploy');

/** all/eth0: Wert von disable_ipv6 (1 = aus); v4: hat der Server eine IPv4-Standardroute */
function host(all: 0 | 1, eth0: 0 | 1, v4 = true) {
  const root = mkdtempSync(join(tmpdir(), 'cmx-net-'));
  const flag = (i: string) => join(root, `proc/sys/net/ipv6/conf/${i}/disable_ipv6`);
  const conf = join(root, 'etc/sysctl.d/90-cmx-ipv4-only.conf');
  for (const d of ['proc/sys/net/ipv6/conf/all', 'proc/sys/net/ipv6/conf/eth0', 'etc/sysctl.d', 'bin']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(flag('all'), `${all}\n`);
  writeFileSync(flag('eth0'), `${eth0}\n`);
  const route4 = v4 ? 'echo "default via 10.0.0.1 dev eth0 proto static"' : ':';
  writeFileSync(join(root, 'bin/ip'), `#!/usr/bin/env bash\nif [[ "$1" == -4 ]]; then ${route4}; else echo "default via fe80::1 dev eth0 metric 1024"; fi\n`, { mode: 0o755 });
  // wie auf blumio: sysctl setzt den allgemeinen Schalter, eth0 bleibt an
  writeFileSync(join(root, 'bin/sysctl'), `#!/usr/bin/env bash\necho 1 > "${flag('all')}"\n`, { mode: 0o755 });
  const run = () =>
    spawnSync('bash', [join(DEPLOY, 'services/ipv4-only.sh')], { encoding: 'utf8', env: { ...process.env, CMX_NET_ROOT: root, PATH: `${root}/bin:${process.env.PATH}` } });
  const value = (i: string) => readFileSync(flag(i), 'utf8').trim();
  return { run, conf, value, gai: join(root, 'etc/gai.conf') };
}

it('schaltet IPv6 ab, dauerhaft und nur einmal', () => {
  const h = host(0, 0);
  expect(h.run().stdout).toContain('IPv6 abgeschaltet');
  expect(readFileSync(h.conf, 'utf8')).toContain('net.ipv6.conf.all.disable_ipv6=1');
  expect([h.value('all'), h.value('eth0')]).toEqual(['1', '1']);
  expect(h.run().stdout.trim()).toBe('✓ Netz: nur IPv4');
  expect(readFileSync(h.gai, 'utf8').match(/precedence/g)).toHaveLength(1);
});
it('merkt, dass IPv6 nur am Anschluss wieder an ist (blumio nach dem Neustart)', () => {
  const h = host(1, 0);
  expect(h.run().stdout).toContain('IPv6 abgeschaltet');
  expect(h.value('eth0')).toBe('1');
});
it('lässt IPv6 an, wenn der Server kein IPv4 hat, und hält das Update nicht auf', () => {
  const h = host(0, 0, false);
  const r = h.run();
  expect(r.status).toBe(0);
  expect(r.stdout).toContain('IPv6 bleibt an');
  expect(existsSync(h.conf)).toBe(false);
  expect(h.value('eth0')).toBe('0');
});
it('läuft vor dem Laden, nach dem Versionswechsel, bei der Einrichtung und laufend', () => {
  const cmx = readFileSync(join(DEPLOY, 'cmx.sh'), 'utf8');
  const step = cmx.slice(cmx.indexOf('1/4 Abbilder von Version'), cmx.indexOf('2/4 Sicherung von Version'));
  expect(step.indexOf('services/ipv4-only.sh')).toBeGreaterThan(0);
  expect(step.indexOf('services/ipv4-only.sh')).toBeLessThan(step.indexOf('pull_image'));
  const finish = cmx.slice(cmx.indexOf('_finish-update)'));
  expect(finish.indexOf('services/ipv4-only.sh')).toBeLessThan(finish.indexOf('update-services.py prepare'));
  const watch = cmx.slice(cmx.indexOf('  update-watch)'), cmx.indexOf('  _finish-update)'));
  expect(watch).toContain('bash services/ipv4-only.sh');
  expect(readFileSync(join(DEPLOY, 'services/setup.sh'), 'utf8')).toContain('bash services/ipv4-only.sh');
});
