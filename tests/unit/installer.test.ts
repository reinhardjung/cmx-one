/**
 * Neuinstallation über «curl … | sudo bash» – Betrieb, 24.12.2026. Auf einem neuen VPS brach install.sh bei der Konfiguration
 * ab (sudo entfernt SSH_CLIENT), ein zweiter Lauf hielt die halbe .env für eine fertige Installation, und der angezeigte
 * Anmeldebefehl passte nicht zum Schlüssel. Es laufen die echten Abschnitte aus install.sh; Fragen und Netz sind Attrappen.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '../..');
const SRC = readFileSync(join(ROOT, 'install.sh'), 'utf8');
/** Abschnitt aus install.sh von der ersten Marke bis vor die zweite */
const part = (from: string, to: string) => {
  const a = SRC.indexOf(from);
  const b = SRC.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error(`Abschnitt fehlt in install.sh: ${from} … ${to}`);
  return SRC.slice(a, b);
};
const linux = describe.runIf(process.platform === 'linux');

/** wie unter sudo: leere Umgebung; davor eine Anmelde-Shell, die SSH_CLIENT kennt */
function bash(script: string, ssh = '203.0.113.7 51000 22') {
  const file = join(mkdtempSync(join(tmpdir(), 'cmx-inst-')), 'lauf.sh');
  writeFileSync(file, `set -euo pipefail\n${script}`);
  const r = spawnSync('bash', ['-c', `env -i PATH="$PATH" bash "${file}"; exit $?`], { encoding: 'utf8', env: { NODE_ENV: 'test', PATH: process.env.PATH, SSH_CLIENT: ssh } });
  return { code: r.status, out: r.stdout + r.stderr };
}

const STUBS = `
cyan='' grey='' off='' bold=''
note() { echo "| $*"; }; ok() { echo "ok $*"; }; warn() { echo "warn $*"; }; die() { echo "die $*"; exit 1; }; step() { :; }
`;

function server(env?: string, secrets = false) {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-srv-'));
  mkdirSync(join(dir, 'deploy/secrets'), { recursive: true });
  writeFileSync(join(dir, 'deploy/.env.example'), readFileSync(join(ROOT, 'deploy/.env.example')));
  if (env !== undefined) writeFileSync(join(dir, 'deploy/.env'), env);
  if (secrets) writeFileSync(join(dir, 'deploy/secrets/instance_key'), 'geheim\n');
  const run = (o: { yes?: boolean; abort?: string; answer?: string; ssh?: string } = {}) =>
    bash(
      `${STUBS}
DIR=${dir} YES=${o.yes ? 1 : 0} REGISTRY=ghcr.io/x/ version=1.0.0 domain=one.beispiel.ch login=login.beispiel.ch base=beispiel.ch
ss() { :; }
${part('set_env() {', '# -----')}
ask() { echo "? $1 [$2]"; [[ "$1" != "${o.abort ?? '-'}"* ]] || exit 9; REPLY="$2"; [[ "$1" != Notzugang* ]] || REPLY="\${ANTWORT:-$2}"; }
ANTWORT='${o.answer ?? ''}'
${part('fresh=1;', 'export DEBIAN_FRONTEND')}
${part('step "Konfiguration"', '# Reparatur (16.12.2026)')}`,
      o.ssh,
    );
  const file = (n: string) => (existsSync(join(dir, 'deploy', n)) ? readFileSync(join(dir, 'deploy', n), 'utf8') : null);
  return { run, file };
}

linux('install.sh: Konfiguration unter sudo', () => {
  it('bricht ohne SSH_CLIENT nicht ab und schlägt die eigene Adresse als Notzugang vor', () => {
    const s = server();
    const r = s.run();
    expect(r.out).not.toContain('unbound variable');
    expect(r.code).toBe(0);
    expect(r.out).toContain('? Notzugang (IPv4) [203.0.113.7]');
    expect(s.file('.env')).toContain('CMX_NOTZUGANG_IPS="203.0.113.7"');
  });
  it('ohne Rückfragen gleich; IPv6 wird nicht vorgeschlagen; «-» heisst kein Notzugang', () => {
    const a = server();
    expect(a.run({ yes: true }).code).toBe(0);
    expect(a.file('.env')).toContain('CMX_NOTZUGANG_IPS="203.0.113.7"');
    const b = server();
    expect(b.run({ ssh: '2001:db8::5 51000 22' }).out).toContain('? Notzugang (IPv4) []');
    const c = server();
    expect(c.run({ answer: '-' }).code).toBe(0);
    expect(c.file('.env')).toContain('CMX_NOTZUGANG_IPS=""');
  });
  it('ein Abbruch in den Fragen hinterlässt keine .env, der nächste Lauf fragt alles', () => {
    const s = server();
    expect(s.run({ abort: 'Betreiber-Schlüssel' }).code).toBe(9);
    expect(s.file('.env')).toBeNull();
    expect(s.run().out).toContain('? Betreiber-E-Mail');
    expect(s.file('.env')).toContain('CMX_NOTZUGANG_IPS="203.0.113.7"');
  });
  it('richtet einen vom alten Installer halb eingerichteten Server fertig ein', () => {
    const s = server('CMX_BASE_DOMAIN=beispiel.ch\nCMX_RUSTDESK_HOST=remote.beispiel.ch\n');
    const r = s.run();
    expect(r.code).toBe(0);
    expect(r.out).toContain('nicht fertig');
    expect(s.file('.env')).toContain('CMX_NOTZUGANG_IPS="203.0.113.7"');
    expect(s.file('.env.unvollstaendig')).toContain('CMX_RUSTDESK_HOST');
  });
  it('lässt bestehende Installationen in Ruhe und fragt nur einen nie gefragten Notzugang nach', () => {
    const env = 'CMX_BASE_DOMAIN=beispiel.ch\nCMX_NOTZUGANG_IPS=""\n';
    const s = server(env, true);
    expect(s.run().out).not.toContain('?');
    expect(s.file('.env')).toBe(env);
    const alt = server('CMX_BASE_DOMAIN=beispiel.ch\n', true);
    expect(alt.run().out.match(/^\?/gm)).toHaveLength(1);
    expect(alt.file('.env')).toContain('CMX_NOTZUGANG_IPS="203.0.113.7"');
    const still = server('CMX_BASE_DOMAIN=beispiel.ch\n', true);
    expect(still.run({ yes: true }).out).toContain('Kein Notzugang eingetragen');
    expect(still.file('.env')).toBe('CMX_BASE_DOMAIN=beispiel.ch\n');
  });
});

const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIG3abcdefghijklmnopqrstuvwxyz0123456789+/ABC CMX One';
/** Anzeige des Installers für eine Antwort auf die Dateifrage, danach auf dem Rechner des Partners ausgeführt */
function login(answer: string) {
  const shown = bash(`${STUBS}
ip=198.51.100.4 boot_user=cloudmeister pub_key='${KEY}'
box() { echo "$*"; }; hostname() { echo srv1; }; tty_read() { printf -v "$1" '%s' '${answer}'; }
${part('  read_keyfile() {', '  add_key() {')}
read_keyfile; mark_key="$(key_mark "$pub_key")"
${part('    show_login() {', '    show_login\n')}
show_login`);
  const home = mkdtempSync(join(tmpdir(), 'cmx-mac-'));
  mkdirSync(join(home, '.ssh'));
  writeFileSync(join(home, '.ssh/cmx-one.pub'), `${KEY}\n`);
  writeFileSync(join(home, '.ssh/id_ed25519.pub'), 'ssh-ed25519 AAAAandererSchluessel mac\n');
  const run = (cmd: string) => spawnSync('bash', ['-c', `ssh() { printf '%s\\n' "$@"; }\n${cmd}`], { encoding: 'utf8', env: { NODE_ENV: 'test', PATH: process.env.PATH, HOME: home } }).stdout.trim().split('\n');
  const line = shown.out.split('\n').find((l) => l.startsWith('ssh '))!;
  const block = shown.out.slice(shown.out.search(/^(k=|cat >>)/m));
  run(block);
  return { shown, args: run(line), config: readFileSync(join(home, '.ssh/config'), 'utf8').replaceAll(home, '~') };
}

linux('install.sh: Anmeldebefehl nach der Schlüsselfrage', () => {
  it.each(['', 'CMX One', '"CMX One"', 'cmx one'])('findet die Datei selbst bei der Antwort «%s»', (answer) => {
    const { shown, args, config } = login(answer);
    expect(shown.code).toBe(0);
    expect(args[0]).toBe('-i');
    expect(args[1]).toMatch(/\/\.ssh\/cmx-one$/);
    expect(args[2]).toBe('cloudmeister@198.51.100.4');
    expect(config).toContain('IdentityFile "~/.ssh/cmx-one"');
  });
  it.each(['cmx-one', 'cmx-one.pub', '~/.ssh/cmx-one'])('nimmt den Dateinamen «%s»', (answer) => {
    const { args, config } = login(answer);
    expect(args[1]).toMatch(/\/\.ssh\/cmx-one$/);
    expect(config).toContain('IdentityFile ~/.ssh/cmx-one');
  });
});

linux('services/setup.sh: KI-Modell', () => {
  const setup = readFileSync(join(ROOT, 'deploy/services/setup.sh'), 'utf8');
  const from = setup.indexOf('if [[ "${CMX_OLLAMA:-0}" == "1" && -z');
  const block = setup.slice(from, setup.indexOf('# ------', from));
  const lauf = (cmx: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'cmx-ki-'));
    writeFileSync(join(dir, 'cmx.sh'), `#!/usr/bin/env bash\n${cmx}\n`, { mode: 0o755 });
    return bash(`cd "${dir}"; CMX_OLLAMA=1 FAILED=''; ok() { echo "✓ $*"; }; set_env() { echo "$1=$2"; }\n${block}\necho "weiter FAILED=$FAILED"`);
  };
  it('ein gescheiterter Download beendet die Einrichtung der übrigen Dienste nicht', () => {
    const r = lauf('exit 1');
    expect(r.code).toBe(0);
    expect(r.out).toContain('nicht geladen');
    expect(r.out).toContain('weiter FAILED= ollama');
  });
  it('gibt ein geladenes Modell frei', () => {
    const r = lauf('echo "  CMX_AI_MODEL_DIGEST=abc"');
    expect(r.out).toContain('CMX_AI_MODEL_DIGEST=abc');
    expect(r.out).toMatch(/weiter FAILED=$/m);
  });
});
