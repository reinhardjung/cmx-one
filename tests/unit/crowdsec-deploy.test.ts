/**
 * CrowdSec auf älteren Installationen nachholen – Betrieb, 22.12.2026. blumio wurde am 16.12.2026 eingerichtet, einen Tag
 * bevor der Installer CrowdSec bekam; kein Update holte es nach. Entferntes, Angehaltenes, selbst Eingerichtetes und
 * CMX_NO_CROWDSEC=1 bleiben unangetastet. dpkg, apt-get, systemctl, cscli und curl sind Attrappen.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const cmx = readFileSync('deploy/cmx.sh', 'utf8');
const script = readFileSync('deploy/host-security/cmx-hostsec.sh', 'utf8');
const fn = (src: string, name: string) => src.match(new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm'))?.[0] ?? '';

function server(crowdsec: '' | 'install ok installed' | 'deinstall ok config-files', state = '') {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-crowdsec-'));
  for (const d of ['bin', 'pkg', 'hostsec']) mkdirSync(join(dir, d));
  const calls = join(dir, 'calls');
  writeFileSync(calls, '');
  if (crowdsec) writeFileSync(join(dir, 'pkg/crowdsec'), crowdsec);
  if (state) writeFileSync(join(dir, 'hostsec/crowdsec'), `${state}\n`);
  const bin = (name: string, body: string) => {
    writeFileSync(join(dir, 'bin', name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(dir, 'bin', name), 0o755);
  };
  bin('dpkg-query', `f="${dir}/pkg/\${!#}"; [[ -f "$f" ]] && cat "$f" || exit 1`);
  bin('dpkg', `[[ -f "${dir}/pkg/$2" ]]`);
  bin('apt-get', `echo "apt-get $*" >> ${calls}; [[ -z "\${APT_FAIL:-}" ]] || exit 1; [[ "$1" == install ]] && printf 'install ok installed' > "${dir}/pkg/\${!#}"; exit 0`);
  bin('systemctl', `echo "systemctl $*" >> ${calls}`);
  bin('cscli', 'exit 0');
  bin('curl', 'echo true');
  bin('sleep', 'exit 0');
  // echte Funktionen aus dem Skript, nur Systempfade in den Testordner umgelenkt
  const body = ['crowdsec_bouncer_docker', 'a_crowdsec_install', 'a_crowdsec_start', 'ensure_crowdsec'].map((n) => {
    const f = fn(script, n);
    expect(f, n).not.toBe('');
    return f;
  }).join('').replaceAll('/etc/crowdsec', `${dir}/etc`).replaceAll('/var/log/cmx-caddy', `${dir}/log`);
  const pick = (re: RegExp) => { const m = script.match(re)?.[0]; expect(m).toBeTruthy(); return m!; };
  const prelude = `set -uo pipefail\nHS="${dir}/hostsec"\ndirs() { :; }\n${pick(/^put\(\) .*$/m)}\n${pick(/^CS_STATE=.*$/m)}\n${pick(/^pkg_state\(\) .*$/m)}\n`;
  return {
    remove: () => writeFileSync(join(dir, 'pkg/crowdsec'), 'unknown ok not-installed'),
    state: () => (existsSync(join(dir, 'hostsec/crowdsec')) ? readFileSync(join(dir, 'hostsec/crowdsec'), 'utf8').trim() : ''),
    run: (env: Record<string, string> = {}) => {
      writeFileSync(calls, '');
      const r = spawnSync('bash', ['-c', `${prelude}${body}ensure_crowdsec`], {
        encoding: 'utf8', env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, ...env },
      });
      return { status: r.status, calls: readFileSync(calls, 'utf8'), stderr: r.stderr };
    },
  };
}

describe('CrowdSec bei up und Update nachholen', () => {
  it('installiert es mit Firewall-Sperre, wenn es nie da war – danach nicht noch einmal', () => {
    const s = server('');
    const r = s.run();
    expect(r.status, r.stderr).toBe(0);
    expect(r.calls).toContain('apt-get install -y -qq crowdsec\n');
    expect(r.calls).toContain('apt-get install -y -qq crowdsec-firewall-bouncer-iptables');
    expect(r.calls).toContain('systemctl restart crowdsec\n');
    expect(s.state()).toBe('eingerichtet');
    expect(s.run().calls).toBe('');
    // danach bewusst entfernt (auch mit purge): bleibt weg
    s.remove();
    expect(s.run().calls).toBe('');
  });

  it('lässt Vorhandenes und bewusst Abgewähltes in Ruhe', () => {
    const present = server('install ok installed');
    expect(present.run().calls).toBe('');
    expect(present.state()).toBe('eingerichtet');
    present.remove();
    expect(present.run().calls).toBe('');
    expect(server('deinstall ok config-files').run().calls).toBe('');
    const off = server('');
    expect(off.run({ CMX_NO_CROWDSEC: '1' }).calls).toBe('');
    expect(off.state()).toBe('');
  });

  it('versucht eine abgebrochene Einrichtung beim nächsten Lauf erneut', () => {
    const s = server('');
    expect(s.run({ APT_FAIL: '1' }).status).not.toBe(0);
    expect(s.state()).toBe('angefangen');
    expect(s.run().status).toBe(0);
    expect(s.state()).toBe('eingerichtet');
  });

  it('läuft bei up und nach dem Update, ohne es aufzuhalten', () => {
    expect(cmx.match(/^ +hostsec_service\n +crowdsec_ensure \|\| true$/gm)).toHaveLength(2);
    expect(fn(cmx, 'crowdsec_ensure')).toMatch(/timeout 600 bash host-security\/cmx-hostsec\.sh ensure-crowdsec <\/dev\/null \|\| true/);
    expect(script).toMatch(/^ {2}ensure-crowdsec\)$/m);
  });
});
