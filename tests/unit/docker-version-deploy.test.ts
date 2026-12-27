/**
 * Docker-Version (27.12.2026): Die Datenbank-Prüfungen nutzen start_interval. Docker 24 lehnt das ab („feature require Docker
 * Engine v25 or later“), keine Datenbank startet. Geprüft wird vorher, mit klarer Meldung. docker ist eine Attrappe.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const cmx = readFileSync(join(ROOT, 'deploy/cmx.sh'), 'utf8');
const install = readFileSync(join(ROOT, 'install.sh'), 'utf8');

function run(script: string, version: string) {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-docker-'));
  writeFileSync(join(dir, 'docker'), `#!/usr/bin/env bash\n[[ -n "${version}" ]] && echo "${version}" || exit 1\n`);
  chmodSync(join(dir, 'docker'), 0o755);
  return spawnSync('bash', ['-c', `set -euo pipefail\n${script}`], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } });
}

describe('Docker 25 oder neuer', () => {
  const ok = `${cmx.match(/^docker_ok\(\) \{\n[\s\S]*?\n\}\n/m)?.[0]}\ndocker_ok && echo ok || echo alt`;
  it.each([['24.0.9', 'alt'], ['25.0.0', 'ok'], ['29.10.2', 'ok'], ['', 'ok']])('cmx.sh: Docker «%s» → %s', (version, want) => {
    const r = run(ok, version);
    expect(r.stdout.trim(), r.stderr).toBe(want);
    if (want === 'alt') expect(r.stderr).toContain('Docker 24.0.9 ist zu alt');
  });
  const old = `${install.match(/^docker_old\(\) .*$/m)?.[0]}\nif docker_old; then echo aktualisieren; else echo behalten; fi`;
  it.each([['24.0.7', 'aktualisieren'], ['28.2.2', 'behalten'], ['', 'behalten']])('install.sh: Docker «%s» → %s', (version, want) => {
    expect(run(old, version).stdout.trim()).toBe(want);
  });
  it('Update mit zu altem Docker geht den Weg zurück auf die alte Version, bevor etwas startet', () => {
    const finish = cmx.slice(cmx.indexOf('\n  _finish-update)'), cmx.indexOf('\n  _rollback)'));
    expect(finish).toContain('docker_ok || svc_ok=0');
    expect(finish.indexOf('docker_ok')).toBeLessThan(finish.indexOf('update-services.py prepare'));
  });
});
