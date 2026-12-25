/**
 * Betrieb, 26.12.2026: Der Wazuh-Manager auf blumio startete an einem halben Tag 76 Mal neu, obwohl seine Dienste liefen, und
 * 14 alte CMX-Versionen belegten 19 GB. Geprüft werden das vorgeschaltete Startskript (Ausschnitt aus wazuh-docker v5.0.0)
 * und das Aufräumen nach dem Update. docker ist eine Attrappe.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const DEPLOY = resolve(__dirname, '../../deploy');
const cmx = readFileSync(join(DEPLOY, 'cmx.sh'), 'utf8');

describe('Wazuh-Manager: Selbstprüfung', () => {
  const start = (src: string) => {
    const file = join(mkdtempSync(join(tmpdir(), 'cmx-wazuh-')), 'entrypoint.sh');
    writeFileSync(file, src);
    return spawnSync('bash', [join(DEPLOY, 'services/wazuh/manager-entrypoint.sh')], { encoding: 'utf8', env: { ...process.env, CMX_WAZUH_ENTRYPOINT: file } });
  };
  const check = (rc: number) => `STATUS_TIMEOUT=5
_manager_unhealthy() {
    status_rc=${rc}
    [ "\${status_rc}" -eq 124 ] && return 0
    return 1
}
echo "Frist \${STATUS_TIMEOUT}"
if _manager_unhealthy; then echo ungesund; else echo gesund; fi
`;
  it('verlängert die Frist auf 30 s', () => {
    expect(start(check(0)).stdout).toBe('Frist 30\ngesund\n');
  });
  it('meldet eine ausbleibende Antwort weiterhin als Ausfall und nennt den Grund', () => {
    expect(start(check(124)).stdout).toBe('Frist 30\nCMX: Statusabfrage nach 30 s ohne Antwort\nungesund\n');
  });
  it('startet auch mit einem geänderten Startskript', () => {
    const r = start('echo läuft\n');
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('Startskript unverändert\nläuft\n');
  });
});

it('nach dem Update bleiben nur die neue und die vorherige Version von CMX One', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-tidy-'));
  const removed = join(dir, 'removed');
  writeFileSync(removed, '');
  // 1.0.60 steht noch in einem Container: docker lehnt das Löschen ab
  writeFileSync(join(dir, 'docker'), `#!/usr/bin/env bash
case "$2" in
  ls) printf '%s\\n' 1.0.67 1.0.66 1.0.65 1.0.60 latest '<none>' ;;
  rm) [[ "$3" == *:1.0.60 ]] && exit 1; echo "$3" >> "${removed}" ;;
esac
`);
  chmodSync(join(dir, 'docker'), 0o755);
  const fn = (name: string) => cmx.match(new RegExp(`^${name}\\(\\) \\{[^\\n]*(?:\\}\\n|\\n[\\s\\S]*?\\n\\}\\n)`, 'm'))?.[0] ?? '';
  const r = spawnSync('bash', ['-c', `set -euo pipefail\n${fn('release_mode')}\n${fn('images_tidy')}\nimages_tidy 1.0.67 1.0.66 || true\necho weiter`], {
    encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, CMX_REGISTRY: 'reg/cmx/' },
  });
  expect(r.stdout, r.stderr).toBe('    ✓ 3 alte Abbilder von CMX One gelöscht\nweiter\n');
  expect(readFileSync(removed, 'utf8')).toBe('reg/cmx/app:1.0.65\nreg/cmx/web:1.0.65\nreg/cmx/backup:1.0.65\n');
});
