/**
 * Neuinstallation der Zusatzdienste – Betrieb, 27.12.2026 (1.0.70, frischer Server):
 * - PatchMon 2 beantwortet nur Aufrufe mit seinem eigenen Host. Die Warteschleife fragte ohne ihn, lief ins Zeitlimit und
 *   das Skript endete, bevor es den Administrator anlegte. Jeder Fremde hätte ihn über patch.<Domain> anlegen können.
 * - Der Beszel-Agent startet ohne Schlüssel ständig neu. Der ganze Dienst galt darum als „nicht gestartet“, und
 *   beszel/setup.sh, das den Schlüssel schreibt, lief nie.
 * - Die Schlussprüfung (cmx.sh doctor) hielt Formulare und Visitenkarten für defekt, weil sie absichtlich keine Startseite haben.
 * docker und curl sind Attrappen.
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
  const loop = read('services/setup.sh').match(/^for sv in \$SERVICES; do\n(?:(?!^done).*\n)*?.*wait_running[\s\S]*?^done$/m)?.[0] ?? '';
  const check = (agentEnv: string, states: Record<string, string>) => {
    const w = workdir('exit 0');
    writeFileSync(join(w.dir, 'secrets/beszel-agent.env'), agentEnv);
    const r = spawnSync('bash', ['-c', `set -euo pipefail
wait_running() { [[ "$(container_state "$1")" == running* ]]; }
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

describe('Start aller Container (cmx.sh up)', () => {
  const fn = read('cmx.sh').match(/^start_all\(\) \{[\s\S]*?^\}$/m)![0];
  const up = (body: string) => {
    const r = spawnSync('bash', ['-c', `set -euo pipefail; exec 9>&1
version() { echo 1.0.0; }
compose() { ${body}; }
${fn}
rc=0; start_all || rc=1; echo "rc=$rc"`], { encoding: 'utf8' });
    return r.stdout + r.stderr;
  };

  it('ein Dienst, der nicht startet, hält Web, App und alle übrigen nicht auf', () => {
    const out = up(`if [[ "$1" == config ]]; then printf 'app\\nwhisper\\nweb\\n'; return; fi
[[ $# -eq 3 ]] && return 1
[[ "$4" != whisper ]] || return 1
echo "gestartet $4" >&9`);
    expect(out).toContain('gestartet app');
    expect(out).toContain('gestartet web');
    expect(out).toContain('✗ whisper startet nicht');
    expect(out).toContain('rc=1');
  });

  it('startet alles auf einmal, wenn nichts fehlt', () => {
    expect(up('[[ "$1" == up && $# -eq 3 ]]').trim()).toBe('rc=0');
  });
});

describe('Warten nach dem Start', () => {
  const lib = (script: string, docker: string, extra: Record<string, string> = {}) => {
    const w = workdir(docker);
    writeFileSync(join(w.dir, 'bin/sleep'), '#!/usr/bin/env bash\n');
    chmodSync(join(w.dir, 'bin/sleep'), 0o755);
    if (extra.curl) {
      writeFileSync(join(w.dir, 'bin/curl'), `#!/usr/bin/env bash\n${extra.curl}\n`);
      chmodSync(join(w.dir, 'bin/curl'), 0o755);
    }
    return spawnSync('bash', ['-c', `set -uo pipefail; . services/lib.sh; ${script}`], { cwd: w.dir, env: { ...w.env, D: w.dir }, encoding: 'utf8' });
  };
  const flaky = 'case "$*" in "ps "*) echo c ;; "inspect "*) echo x >> "$D/n"; (( $(wc -l < "$D/n") > 2 )) && echo running || echo restarting ;; esac';

  it('ein Dienst, der beim Start noch auf seine Datenbank wartet, gilt nicht gleich als ausgefallen', () => {
    expect(lib('wait_running fleet', flaky).status).toBe(0);
    expect(lib('CMX_START_GRACE=0; wait_running fleet', 'case "$*" in "ps "*) echo c ;; *) echo restarting ;; esac').status).toBe(1);
    expect(lib('wait_running fleet', 'exit 0').status).toBe(1); // Container fehlt: sofort
  });

  it('wartet auf die Zertifikate und nennt, was fehlt', () => {
    const later = '[[ "$*" == *patch.* ]] && { echo x >> "$D/n"; (( $(wc -l < "$D/n") > 2 )) || exit 35; }; exit 0';
    expect(lib('wait_https 60 patch.example.ch fleet.example.ch', 'exit 0', { curl: later }).status).toBe(0);
    const r = lib('wait_https 0 patch.example.ch fleet.example.ch', 'exit 0', { curl: '[[ "$*" == *patch.* ]] && exit 35; exit 0' });
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/Zertifikat für patch\.example\.ch \(/);
  });
});

describe('Schlussprüfung (cmx.sh doctor)', () => {
  const cmx = read('cmx.sh');
  const fns = cmx.match(/^site_code\(\) \{\n[\s\S]*?^\}\nsite_ok\(\) \{\n[\s\S]*?^\}\n/m)?.[0] ?? '';
  /** curl -w wird nachgebildet: Inhalt, dann Code und bei Visitenkarten der Kopf der App */
  const check = (name: string, code: string, body = '', csp = '') => {
    const w = workdir('exit 0');
    writeFileSync(join(w.dir, 'bin/curl'), `#!/usr/bin/env bash
[[ "$*" == *"/dev/null"* ]] || printf '%s\\n' '${body}'
[[ "$*" == *content-security-policy* ]] && printf '%s %s' '${code}' "${csp}" || printf '%s' '${code}'
`);
    chmodSync(join(w.dir, 'bin/curl'), 0o755);
    return spawnSync('bash', ['-c', `set -euo pipefail\n${fns}\nc="$(site_code ${name}.example.ch 1.2.3.4)"; site_ok ${name} "$c" && echo gut || echo "schlecht ($c)"`], { env: w.env, encoding: 'utf8' }).stdout.trim();
  };

  it('Formulare und Visitenkarten: die 404 der App ist richtig', () => {
    expect(fns).not.toBe('');
    expect(check('forms', '404', '{"ok":false,"message":"Dieses Formular gibt es nicht."}')).toBe('gut');
    expect(check('karte', '404', '', "default-src 'none'")).toBe('gut');
  });

  it('ein echter Ausfall fällt weiterhin auf', () => {
    for (const h of ['forms', 'karte', 'uptime']) {
      expect(check(h, '502'), h).toContain('schlecht');
      expect(check(h, '000'), h).toContain('schlecht');
      expect(check(h, '404'), h).toContain('schlecht'); // 404 von Caddy statt von der App
    }
    expect(check('uptime', '302')).toBe('gut');
  });

  it('fragt bei den zweien einen Weg an, den Caddy an die App weitergibt', () => {
    const path = (h: string) => fns.match(new RegExp(`${h}\\.\\*\\).*https://\\$1(/[^"]+)`))?.[1] ?? '';
    const rule = (h: string) => new RegExp(read(`services/${h}/site.caddy`).match(new RegExp(`path_regexp ${h === 'forms' ? 'form' : 'karte'} (\\S+)`))![1]);
    expect(path('forms')).toMatch(rule('forms'));
    expect(path('karte')).toMatch(rule('karte'));
  });

  it('meldet fehlende Einrichtung von Beszel und PatchMon', () => {
    expect(cmx).toMatch(/chk "Beszel[^"]*" beszel-agent\.env/);
    expect(cmx).toMatch(/chk "PatchMon[^"]*" patchmon_enroll /);
  });

  it('rät bei einem ständig neu startenden Container zur Einrichtung statt zu „up“', () => {
    expect(cmx).toMatch(/restarting\*\) problem="\$unit startet ständig neu"; cmd="cd \$PWD && sudo services\/setup\.sh/);
  });
});
