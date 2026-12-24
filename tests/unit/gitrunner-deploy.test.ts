/**
 * Forgejo-Runner (Website-Builds) – Betrieb, 22.12.2026. Auf blumio brach die Einrichtung mit
 * „chown: /data/config.yaml: Read-only file system“ ab: die Konfiguration war schreibgeschützt in das Volume /data
 * eingehängt, das setup.sh dem Runner übergibt (chown -R). Seither liegt sie in /etc/cmx-runner, und der Runner gehört
 * zum Standard, wo Forgejo läuft (Neuinstallation und Update, ohne Handbefehl).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const compose = readFileSync('deploy/services/gitrunner/compose.yaml', 'utf8');
const setup = readFileSync('deploy/services/gitrunner/setup.sh', 'utf8');
const cmx = readFileSync('deploy/cmx.sh', 'utf8');
const services = readFileSync('deploy/services/setup.sh', 'utf8');
const fn = (name: string) => cmx.match(new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm'))?.[0] ?? '';

describe('Forgejo-Runner – Betrieb', () => {
  it('nichts ist in /data eingehängt, das setup.sh dem Runner übergibt (chown -R /data)', () => {
    const mounts = [...compose.matchAll(/^\s+- (\S+?):(\/\S+?)(?::ro)?$/gm)].map((m) => [m[1], m[2]]);
    expect(mounts).toContainEqual(['gitrunner_data', '/data']);
    for (const [src, target] of mounts) if (src !== 'gitrunner_data') expect(target!.startsWith('/data')).toBe(false);
    expect(compose).toContain('./services/gitrunner/config.yaml:/etc/cmx-runner/config.yaml:ro');
    expect(compose).toContain('daemon --config /etc/cmx-runner/config.yaml');
    expect(setup).toContain("chown -R 1000:1000 /data");
    expect(setup).toContain('--config /etc/cmx-runner/config.yaml');
    expect(readFileSync('deploy/services/git/setup.sh', 'utf8')).toContain('bash services/gitrunner/setup.sh');
  });

  it('Builds erreichen den Docker-Dienst nicht: Port 2375 nur für den Runner, keine Adresse in den Jobs (24.12.2026)', () => {
    // sonst läse der Code einer Website über Docker die Geheimnisse anderer Jobs
    expect(compose).toMatch(/iptables -I INPUT -p tcp --dport 2375 ! -i eth0 -j DROP && .*exec dockerd-entrypoint\.sh dockerd/);
    expect(readFileSync('deploy/services/gitrunner/config.yaml', 'utf8')).toMatch(/^ {2}docker_host: "-"$/m);
  });

  it('meldet einen Fehler mit Schritt statt stumm abzubrechen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cmx-runner-'));
    mkdirSync(join(dir, 'services/gitrunner'), { recursive: true });
    copyFileSync('deploy/services/gitrunner/setup.sh', join(dir, 'services/gitrunner/setup.sh'));
    writeFileSync(join(dir, '.env'), 'CMX_GIT_HOST=git.example.ch\n');
    // Attrappe: compose-Aufrufe gelingen, nur der chown scheitert wie auf blumio
    writeFileSync(join(dir, 'cmx.sh'), '#!/usr/bin/env bash\n[[ "$*" == *"chown -R"* ]] && { echo "chown: /data/config.yaml: Read-only file system" >&2; exit 1; }\nexit 0\n');
    chmodSync(join(dir, 'cmx.sh'), 0o755);
    const r = spawnSync('bash', [join(dir, 'services/gitrunner/setup.sh')], { encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('✗ Forgejo-Runner: Rechte im Volume gitrunner_data nicht gesetzt');
  });

  it('kommt bei Neuinstallation und Update von selbst dazu, wo Forgejo läuft (abschaltbar)', () => {
    expect(services).toMatch(/SERVICES="\$\{CMX_SERVICES:-[^}]* git gitrunner /);
    expect(services).toContain('|| SERVICES+=" gitrunner"');
    // up und Update: runner_enable vor dem Start, runner_finish danach (je zweimal: up und _finish-update)
    expect(cmx.match(/^ +runner_enable \|\| true$/gm)).toHaveLength(2);
    expect(cmx.match(/^ +runner_finish \|\| true$/gm)).toHaveLength(2);
    const run = (services: string, extra = '') => {
      const dir = mkdtempSync(join(tmpdir(), 'cmx-runner-env-'));
      mkdirSync(join(dir, 'services/gitrunner'), { recursive: true });
      writeFileSync(join(dir, 'services/gitrunner/compose.yaml'), '');
      writeFileSync(join(dir, '.env'), `CMX_SERVICES="${services}"\n`);
      const setEnv = `set_env() { sed -i "s|^$1=.*|$1=$2|" .env; }`;
      execFileSync('bash', ['-euc', `${setEnv}\n${fn('runner_enable')}\nexport CMX_SERVICES="${services}" ${extra}\nrunner_enable\nrunner_enable`], { cwd: dir });
      return readFileSync(join(dir, '.env'), 'utf8').trim();
    };
    expect(run('gate git newsletter')).toBe('CMX_SERVICES="gate git newsletter gitrunner"');
    expect(run('gate git gitrunner')).toBe('CMX_SERVICES="gate git gitrunner"');
    expect(run('gate uptime')).toBe('CMX_SERVICES="gate uptime"');
    expect(run('gate git', 'CMX_NO_RUNNER=1')).toBe('CMX_SERVICES="gate git"');
  });

  it('Website-Vorlagen werden bei up und Update nachgeführt, nicht nur bei der Neuinstallation (23.12.2026)', () => {
    expect(cmx.match(/^ +templates_finish \|\| true$/gm)).toHaveLength(2);
    expect(readFileSync('deploy/services/git/setup.sh', 'utf8')).toContain('bash services/git/templates.sh');
    const run = (script: string, services = 'gate git') => {
      const dir = mkdtempSync(join(tmpdir(), 'cmx-templates-'));
      for (const d of ['services/git', 'secrets']) mkdirSync(join(dir, d), { recursive: true });
      writeFileSync(join(dir, 'secrets/forgejo_token'), 'x');
      writeFileSync(join(dir, 'services/git/templates.sh'), script);
      const body = fn('templates_finish').replace('$EUID', '0');
      return spawnSync('bash', ['-uc', `${body}\nexport CMX_SERVICES="${services}"\ntemplates_finish`], { cwd: dir, encoding: 'utf8' });
    };
    expect(run('echo abgeglichen').stdout.trim()).toBe('abgeglichen');
    expect(run('echo abgeglichen', 'gate').stdout.trim()).toBe('');
    // ein Fehler hält das Update nicht auf
    expect(run('exit 1')).toMatchObject({ status: 0, stderr: expect.stringContaining('WARNUNG') });
    for (const t of ['astro-starter', 'wordpress-starter']) expect(readFileSync('deploy/services/git/templates.sh', 'utf8')).toContain(`--template ${t}=services/git/${t}`);
  });
});
