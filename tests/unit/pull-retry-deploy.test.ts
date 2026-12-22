/**
 * Verbindungsabbruch beim Laden der Abbilder – Betrieb, 22.12.2026. Das Update 1.0.47 → 1.0.51 auf blumio brach nach einem
 * einzigen „connection reset by peer“ ab. Abbilder werden darum mehrmals versucht; fehlt eine Version, sofort Schluss.
 * docker ist eine Attrappe.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const DEPLOY = resolve(__dirname, '../../deploy');
const cmx = readFileSync(join(DEPLOY, 'cmx.sh'), 'utf8');
const RESET = 'failed to copy: read tcp 10.0.0.1:59816->185.199.108.154:443: read: connection reset by peer';
const MISSING = 'Error response from daemon: manifest unknown';

function pull(how: 'cmx.sh' | 'update-services.py', failures: number, message: string) {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-pull-'));
  const calls = join(dir, 'calls');
  writeFileSync(calls, '');
  writeFileSync(join(dir, 'docker'), `#!/usr/bin/env bash\necho "$*" >> "${calls}"\n(( $(wc -l < "${calls}") > ${failures} )) || { echo "${message}" >&2; exit 1; }\n`);
  chmodSync(join(dir, 'docker'), 0o755);
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, CMX_PULL_PAUSE: '0' };
  const r =
    how === 'cmx.sh'
      ? spawnSync('bash', ['-c', `set -euo pipefail\n${cmx.match(/^pull_image\(\) \{\n[\s\S]*?\n\}\n/m)?.[0] ?? ''}\npull_image reg/backup:1.0.51`], { encoding: 'utf8', env })
      : spawnSync('python3', ['-c', `import importlib.util as u, sys
s = u.spec_from_file_location('us', 'update-services.py'); m = u.module_from_spec(s); s.loader.exec_module(m)
sys.exit(0 if m.pull_image('reg/backup:1.0.51') else 1)`], { encoding: 'utf8', env, cwd: DEPLOY });
  return { ok: r.status === 0, tries: readFileSync(calls, 'utf8').split('\n').filter(Boolean).length, out: r.stdout + r.stderr };
}

for (const how of ['cmx.sh', 'update-services.py'] as const) {
  describe(`Abbilder laden: ${how}`, () => {
    it('versucht es nach einem Verbindungsabbruch erneut', () => {
      const r = pull(how, 2, RESET);
      expect(r.ok, r.out).toBe(true);
      expect(r.tries).toBe(3);
      expect(r.out).toContain('neuer Versuch');
    });
    it('gibt nach fünf Versuchen auf und nennt den Grund', () => {
      const r = pull(how, 99, RESET);
      expect(r.ok).toBe(false);
      expect(r.tries).toBe(5);
      expect(r.out).toContain('connection reset by peer');
    });
    it('wiederholt nicht, wenn es die Version gar nicht gibt', () => {
      const r = pull(how, 99, MISSING);
      expect(r.ok).toBe(false);
      expect(r.tries).toBe(1);
    });
  });
}

it('Update und Zusatzdienste laden Abbilder nur über pull_image', () => {
  const update = cmx.slice(cmx.indexOf('1/4 Abbilder von Version'), cmx.indexOf('2/4 Sicherung von Version'));
  expect(update).toContain('pull_image');
  expect(update).not.toContain('docker pull');
  expect(readFileSync(join(DEPLOY, 'update-services.py'), 'utf8').match(/'docker', 'pull'/g)).toHaveLength(1);
});
