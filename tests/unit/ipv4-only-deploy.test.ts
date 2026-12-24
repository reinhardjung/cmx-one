/**
 * Nur IPv4 auch bei Updates – Betrieb, 24.12.2026. Das Update auf 1.0.61 brach auf blumio beim Laden über IPv6 ab, weil nur
 * die Einrichtung IPv6 abschaltete. sysctl und ip sind Attrappen, die Dateien liegen in einem eigenen Verzeichnis.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const DEPLOY = resolve(__dirname, '../../deploy');

function host(disabled: '0' | '1', route: string, sysctlWorks = true) {
  const root = mkdtempSync(join(tmpdir(), 'cmx-net-'));
  const flag = join(root, 'proc/sys/net/ipv6/conf/all/disable_ipv6');
  const conf = join(root, 'etc/sysctl.d/90-cmx-ipv4-only.conf');
  for (const d of ['proc/sys/net/ipv6/conf/all', 'etc/sysctl.d', 'bin']) mkdirSync(join(root, d), { recursive: true });
  writeFileSync(flag, `${disabled}\n`);
  writeFileSync(join(root, 'bin/ip'), `#!/usr/bin/env bash\necho "${route}"\n`, { mode: 0o755 });
  writeFileSync(join(root, 'bin/sysctl'), `#!/usr/bin/env bash\n${sysctlWorks ? `echo 1 > "${flag}"` : 'exit 1'}\n`, { mode: 0o755 });
  const run = () =>
    spawnSync('bash', [join(DEPLOY, 'services/ipv4-only.sh')], { encoding: 'utf8', env: { ...process.env, CMX_NET_ROOT: root, PATH: `${root}/bin:${process.env.PATH}` } });
  return { run, conf, flag, gai: join(root, 'etc/gai.conf') };
}
const ROUTE = 'default via 10.0.0.1 dev eth0';

it('schaltet IPv6 ab, dauerhaft und nur einmal', () => {
  const h = host('0', ROUTE);
  expect(h.run().stdout).toContain('IPv6 abgeschaltet');
  expect(readFileSync(h.conf, 'utf8')).toContain('net.ipv6.conf.all.disable_ipv6=1');
  expect(readFileSync(h.flag, 'utf8').trim()).toBe('1');
  expect(h.run().stdout.trim()).toBe('✓ Netz: nur IPv4');
  expect(readFileSync(h.gai, 'utf8').match(/precedence/g)).toHaveLength(1);
});
it('lässt IPv6 an, wenn der Server kein IPv4 hat', () => {
  const h = host('0', '');
  const r = h.run();
  expect(r.status).toBe(0);
  expect(r.stdout).toContain('IPv6 bleibt an');
  expect(existsSync(h.conf)).toBe(false);
});
it('hält das Update nicht auf, wenn es nicht klappt', () => {
  const r = host('0', ROUTE, false).run();
  expect(r.status).toBe(0);
  expect(r.stdout).toContain('liess sich nicht abschalten');
});
it('läuft vor dem Laden, nach dem Versionswechsel und bei der Einrichtung', () => {
  const cmx = readFileSync(join(DEPLOY, 'cmx.sh'), 'utf8');
  const step = cmx.slice(cmx.indexOf('1/4 Abbilder von Version'), cmx.indexOf('2/4 Sicherung von Version'));
  expect(step.indexOf('services/ipv4-only.sh')).toBeGreaterThan(0);
  expect(step.indexOf('services/ipv4-only.sh')).toBeLessThan(step.indexOf('pull_image'));
  const finish = cmx.slice(cmx.indexOf('_finish-update)'));
  expect(finish.indexOf('services/ipv4-only.sh')).toBeLessThan(finish.indexOf('update-services.py prepare'));
  expect(readFileSync(join(DEPLOY, 'services/setup.sh'), 'utf8')).toContain('bash services/ipv4-only.sh');
});
