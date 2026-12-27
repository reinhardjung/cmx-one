/**
 * Neuinstallation der Zusatzdienste – Betrieb, 27.12.2026 (1.0.70, frischer Server):
 * - PatchMon 2 beantwortet nur Aufrufe mit seinem eigenen Host. Die Warteschleife fragte ohne ihn, lief ins Zeitlimit und
 *   das Skript endete, bevor es den Administrator anlegte. Jeder Fremde hätte ihn über patch.<Domain> anlegen können.
 * - Der Beszel-Agent startet ohne Schlüssel ständig neu. Der ganze Dienst galt darum als „nicht gestartet“, und
 *   beszel/setup.sh, das den Schlüssel schreibt, lief nie.
 * docker ist eine Attrappe.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const DEPLOY = resolve(__dirname, '../../deploy');
const read = (file: string) => readFileSync(join(DEPLOY, file), 'utf8');

/** Arbeitsordner wie deploy/ mit einer docker-Attrappe (Bash-Text, „$*“ = Aufruf) */
function workdir(docker: string) {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-dienste-'));
  mkdirSync(join(dir, 'services'));
  mkdirSync(join(dir, 'secrets'));
  mkdirSync(join(dir, 'bin'));
  cpSync(join(DEPLOY, 'services/lib.sh'), join(dir, 'services/lib.sh'));
  writeFileSync(join(dir, '.env'), 'CMX_PATCHMON_HOST=patch.example.ch\nCMX_BASE_DOMAIN=example.ch\nCMX_WAIT_TIMEOUT=0\n');
  writeFileSync(join(dir, 'calls'), '');
  writeFileSync(join(dir, 'bin/docker'), `#!/usr/bin/env bash\necho "$*" >> "${dir}/calls"\n${docker}\n`);
  chmodSync(join(dir, 'bin/docker'), 0o755);
  const env = { ...process.env, PATH: `${dir}/bin:${process.env.PATH}` };
  return { dir, env, calls: () => readFileSync(join(dir, 'calls'), 'utf8') };
}
const RUNNING = `case "$*" in "ps "*) echo cmx-one-dienst-1; exit 0 ;; "inspect "*) echo running; exit 0 ;; "logs "*) exit 0 ;; esac`;

describe('PatchMon bei der Neuinstallation', () => {
  it('legt den Administrator an, obwohl PatchMon Aufrufe ohne seinen Host ablehnt', () => {
    // wie PatchMon 2.1: fremder Host → 403 (curl -f: Fehler 22); danach reicht hier das Anlegen, die Anmeldung bleibt leer
    const w = workdir(`${RUNNING}
[[ "$*" == *"Host: patch.example.ch"* ]] || exit 22
[[ "$*" == *"/auth/setup-admin"* ]] && printf '{}\\n201'
exit 0`);
    const r = spawnSync('bash', [join(DEPLOY, 'services/patchmon/bootstrap.sh')], { cwd: w.dir, env: w.env, encoding: 'utf8' });
    expect(r.stdout + r.stderr).toContain('✓ PatchMon: Dienst-Administrator angelegt');
    expect(w.calls()).toContain('/api/v1/auth/setup-admin');
  });

  it('fragt nirgends mehr ohne den Host', () => {
    expect(read('services/patchmon/bootstrap.sh')).not.toMatch(/\bic\s+-/);
  });
});

describe('Beszel bei der Neuinstallation', () => {
  const loop = read('services/setup.sh').match(/^for sv in \$SERVICES; do\n(?:(?!^done).*\n)*?.*container_state[\s\S]*?^done$/m)?.[0] ?? '';
  const check = (agentEnv: string, states: Record<string, string>) => {
    const w = workdir('exit 0');
    writeFileSync(join(w.dir, 'secrets/beszel-agent.env'), agentEnv);
    const r = spawnSync('bash', ['-c', `set -euo pipefail
SERVICES=beszel; DOWN=""; FAILED=""
has() { true; }; units() { echo "beszel beszel-agent"; }; wait_report() { :; }
container_state() { case "$1" in beszel) echo "${states.beszel}" ;; *) echo "${states.agent}" ;; esac; }
${loop}
echo "DOWN=$DOWN"`], { cwd: w.dir, env: w.env, encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    return r.stdout.trim();
  };

  it('ein Agent ohne Schlüssel hält die Einrichtung nicht auf', () => {
    expect(loop).not.toBe('');
    expect(check('', { beszel: 'running', agent: 'restarting' })).toBe('DOWN=');
  });

  it('steht der Hub, oder der Agent trotz Schlüssel, gilt der Dienst weiterhin als nicht gestartet', () => {
    expect(check('', { beszel: 'exited', agent: 'restarting' })).toBe('DOWN= beszel');
    expect(check('KEY="ssh-ed25519 AAAA"\n', { beszel: 'running', agent: 'restarting' })).toBe('DOWN= beszel');
  });

  it('ohne Schlüssel vom Hub endet die Einrichtung mit einem Fehler statt mit „✓“', () => {
    const w = workdir(`${RUNNING}\n[[ "$*" == *"/getkey"* ]] && { echo '{}'; exit 0; }\necho '{"token":"t","record":{"id":"a"},"items":[{"id":"b"}],"totalItems":1}'`);
    for (const f of ['beszel_admin_password', 'beszel_readonly_password']) writeFileSync(join(w.dir, 'secrets', f), 'x');
    const r = spawnSync('bash', [join(DEPLOY, 'services/beszel/setup.sh')], {
      cwd: w.dir, encoding: 'utf8', env: { ...w.env, BASE: 'example.ch', ADMIN_EMAIL: 'a@example.ch', HOSTNAME_FQDN: 'one.example.ch' },
    });
    expect(r.status).not.toBe(0);
    expect(r.stdout + r.stderr).toContain('✗ Beszel: kein Schlüssel');
    expect(existsSync(join(w.dir, 'secrets/beszel-agent.env'))).toBe(false);
  });
});

describe('Ersteinrichtung ist von aussen gesperrt', () => {
  // „respond“ kommt bei Caddy erst nach „route“ und „handle“ an die Reihe: Die Sperre muss darin stehen, vor dem Weiterleiten.
  it.each([
    ['patchmon', '/api/v1/auth/setup-admin', /\troute \{\n(?:\t\t#.*\n)*\t\t@setup path [^\n]+\n\t\trespond @setup 404\n/],
    ['fleet', '/api/v1/setup', /\t@setup path [^\n]+\n\thandle @setup \{\n\t\trespond 404\n\t\}\n/],
    ['fleet', '/api/setup', /\t@setup path [^\n]+\n\thandle @setup \{\n\t\trespond 404\n\t\}\n/],
    ['vpn', '/api/setup', /\t@setup path [^\n]+\n\trespond @setup 404\n/],
  ])('%s: %s', (service, path, block) => {
    const site = read(`services/${service}/site.caddy`);
    expect(site).toMatch(block);
    const blocked = site.match(/@setup path (.+)/)?.[1].split(' ') ?? [];
    expect(blocked).toContain(path);
    expect(blocked).toContain(`${path}/*`);
  });
});
