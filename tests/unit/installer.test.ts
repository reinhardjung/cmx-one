/**
 * Neuinstallation über «curl … | sudo bash» – Betrieb, 24.12.2026. Auf einem neuen VPS brach install.sh bei der Konfiguration
 * ab (sudo entfernt SSH_CLIENT), ein zweiter Lauf hielt die halbe .env für eine fertige Installation, und der angezeigte
 * Anmeldebefehl passte nicht zum Schlüssel. Es laufen die echten Abschnitte aus install.sh; Fragen und Netz sind Attrappen.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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

/** Fragen und Konfiguration, wie sie nacheinander laufen; `answers`: Anfang der Frage → Antwort(en), sonst gilt die Vorgabe */
type Run = { yes?: boolean; answers?: Record<string, string | string[]>; menu?: string[]; abort?: string; ssh?: string; dns?: string; admin?: 'open' | 'done' | 'weg'; boot?: boolean; pakete?: boolean; env?: string; ram?: number };
function server(env?: string, secrets = false) {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-srv-'));
  mkdirSync(join(dir, 'deploy/secrets'), { recursive: true });
  writeFileSync(join(dir, 'deploy/.env.example'), readFileSync(join(ROOT, 'deploy/.env.example')));
  if (env !== undefined) writeFileSync(join(dir, 'deploy/.env'), env);
  if (secrets) writeFileSync(join(dir, 'deploy/secrets/instance_key'), 'geheim\n');
  const run = (o: Run = {}) => {
    const given = { Vorname: 'Jörg', Nachname: 'Meier', 'Deine E-Mail': 'j@example.org', Hauptdomain: 'beispiel.ch', ...o.answers };
    const cases = Object.entries(given).map(([q, a]) => {
      const list = [a].flat();
      return `"${q}"*) n=$(grep -c "^${q}" "${dir}/gefragt"); ${list.map((v, k) => `[[ $n -${k === list.length - 1 ? 'ge' : 'eq'} ${k + 1} ]] && REPLY='${v.replaceAll("'", "'\\''")}'`).join('; ')} ;;`;
    });
    writeFileSync(join(dir, 'gefragt'), '');
    return bash(
      `${STUBS}
green='' yellow='' red='' FANCY=0 LOG=/dev/null rolle=cmx
DIR=${dir} YES=${o.yes ? 1 : 0} REGISTRY=ghcr.io/x/ CMX_VERSION=1.0.0 RAW=x API=x DISK_MIN=60 mem_mb=${o.ram ?? 32000} disk_gb=300 cpus=8 ${o.env ?? ''}
${o.boot ? '' : 'CMX_SKIP_BOOTSTRAP=1'} ${o.dns === undefined ? 'CMX_SKIP_DNS_CHECK=1' : ''} ${o.yes ? 'CMX_BASE_DOMAIN=beispiel.ch' : ''}
ss() { :; }; hostname() { echo 198.51.100.4; }; hostnamectl() { echo srv1; }
timedatectl() { case "$1" in show) echo Etc/UTC ;; *) printf 'Etc/UTC\nEurope/Zurich\n' ;; esac; }
${SRC.match(/^DNS_(DIENSTE|WEITERE)="[^"]*"/gm)!.join('\n')}
${part('set_env() {', '# -----')}
${part('dns_missing() {', 'valid_domain() {')}
${part('valid_domain() {', 'set_env() {')}
public_ip() { echo 198.51.100.4; }; curl() { ${{ open: "printf ' HTTP204'", done: "printf 'setup_not_available'", weg: ':' }[o.admin ?? 'weg']}; }
dns_a() { [[ " $(cat "${dir}/fehlt" 2>/dev/null) " == *" $1 "* ]] || echo 198.51.100.4; }
echo '${o.dns ?? ''}' > "${dir}/fehlt"
ask() { [[ $YES == 0 ]] || { REPLY="$2"; return; }; echo "? $1 [$2]"; echo "$1" >> "${dir}/gefragt"; [[ "$1" != "${o.abort ?? '-'}"* ]] || exit 9; REPLY="$2"; case "$1" in ${cases.join('\n')} esac; return 0; }
auswahl=(${['1', ...(o.menu ?? ['1'])].join(' ')}); menu() { echo "menu"; REPLY="\${auswahl[0]}"; auswahl=("\${auswahl[@]:1}"); }
${part('fresh=1;', '# -----')}
${part('# Skript als Befehl ablegen', 'valid_hostname() {')}
save_installer() { :; }
BOOT_STATE=${dir}/boot BOOT_SSHD=${dir}/sshd ANGABEN=${dir}/angaben
${part('valid_hostname() {', '# Was ist zu fragen?')}
${o.boot ? 'read_key() { pub_key="ssh-ed25519 $(grep -c "^Benutzername auf" "' + dir + '/gefragt")"; }; read_keyfile() { key_file=; }; create_user() { echo "angelegt $boot_user"; }; probe_login() { echo "Probe $boot_user"; }' : ''}
pakete_da() { ${o.pakete ? 'true' : 'false'}; }
${part('# Was ist zu fragen?', '[[ -f /usr/local/bin/cmx-install ]] || save_installer\n')}
echo '--- ohne Eingabe'
${part('step "Konfiguration"', '# Reparatur (16.12.2026)')}`,
      o.ssh,
    );
  };
  const file = (n: string) => (existsSync(join(dir, 'deploy', n)) ? readFileSync(join(dir, 'deploy', n), 'utf8') : null);
  return { run, file, answers: () => existsSync(join(dir, 'angaben')) };
}
/** Fragen in der Ausgabe */
const asked = (out: string) => out.match(/^\? .*/gm) ?? [];

linux('install.sh: Konfiguration unter sudo', () => {
  it('bricht ohne SSH_CLIENT nicht ab und schlägt die eigene Adresse als Notzugang vor', () => {
    const s = server();
    const r = s.run();
    expect(r.out).not.toContain('unbound variable');
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('? Notzugang (IPv4) [203.0.113.7]');
    expect(s.file('.env')).toContain('CMX_NOTZUGANG_IPS="203.0.113.7"');
  });
  it('ohne Rückfragen gleich; IPv6 wird nicht vorgeschlagen; «-» heisst kein Notzugang', () => {
    const a = server();
    const r = a.run({ yes: true });
    expect(r.code, r.out).toBe(0);
    expect(a.file('.env')).toContain('CMX_NOTZUGANG_IPS="203.0.113.7"');
    expect(a.file('.env')).toContain('CMX_MAIL_ADDRESS_SCHEME=vorname\n');
    const b = server();
    expect(b.run({ ssh: '2001:db8::5 51000 22' }).out).toContain('? Notzugang (IPv4) []');
    const c = server();
    expect(c.run({ answers: { Notzugang: '-' } }).code).toBe(0);
    expect(c.file('.env')).toContain('CMX_NOTZUGANG_IPS=""');
  });
  it('ein Abbruch in den Fragen hinterlässt keine .env, der nächste Lauf fragt alles', () => {
    const s = server();
    expect(s.run({ abort: 'Betreiber-Schlüssel' }).code).toBe(9);
    expect(s.file('.env')).toBeNull();
    expect(s.run().out).toContain('? Vorname');
    expect(s.file('.env')).toContain('CMX_NOTZUGANG_IPS="203.0.113.7"');
  });
  it('richtet einen vom alten Installer halb eingerichteten Server fertig ein', () => {
    const s = server('CMX_BASE_DOMAIN=kunde.ch\nCMX_RUSTDESK_HOST=remote.kunde.ch\n');
    const r = s.run();
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('nicht fertig');
    expect(r.out).toContain('? Hauptdomain [kunde.ch]');
    expect(s.file('.env')).toContain('CMX_NOTZUGANG_IPS="203.0.113.7"');
    expect(s.file('.env.unvollstaendig')).toContain('CMX_RUSTDESK_HOST');
  });
  it('lässt bestehende Installationen in Ruhe und fragt nur einen nie gefragten Notzugang nach', () => {
    const env = 'CMX_BASE_DOMAIN=beispiel.ch\nCMX_NOTZUGANG_IPS=""\n';
    const s = server(env, true);
    const r = s.run({ admin: 'done' });
    expect(r.code, r.out).toBe(0);
    expect(asked(r.out)).toEqual([]);
    expect(r.out).not.toContain('menu');
    expect(s.file('.env')).toBe(env);
    const alt = server('CMX_BASE_DOMAIN=beispiel.ch\n', true);
    expect(asked(alt.run().out)).toHaveLength(1);
    expect(alt.file('.env')).toContain('CMX_NOTZUGANG_IPS="203.0.113.7"');
    const still = server('CMX_BASE_DOMAIN=beispiel.ch\n', true);
    expect(still.run({ yes: true }).out).toContain('Kein Notzugang eingetragen');
    expect(still.file('.env')).toBe('CMX_BASE_DOMAIN=beispiel.ch\n');
  });
});

/** Reiny, 27.12.2026: zuerst alles fragen, danach ohne Eingabe bis zum Ende */
linux('install.sh: alle Fragen am Anfang', () => {
  it('fragt alles vor der Zusammenfassung und danach nichts mehr', () => {
    const s = server();
    const r = s.run({ boot: true, answers: { 'Zeitzone': 'y', 'Adressschema': '2', Betreiber: 'age1abc' } });
    expect(r.code, r.out).toBe(0);
    expect(asked(r.out).map((q) => q.replace(/^\? | [[(].*/g, ''))).toEqual(['Hostname', 'Zeitzone', 'Benutzername auf dem Server', 'Hauptdomain', 'Vorname', 'Nachname', 'Deine E-Mail', 'Benutzername', 'Adressschema', 'Betreiber-Schlüssel', 'Notzugang']);
    expect(r.out.indexOf('Probe cloudmeister')).toBeGreaterThan(r.out.indexOf('? Notzugang'));
    expect(r.out.indexOf('Europe/Zurich')).toBeGreaterThan(r.out.indexOf('Probe cloudmeister'));
    expect(r.out.split('--- ohne Eingabe')[1]).not.toMatch(/^(\?|menu)/m);
    for (const l of ['CMX_BASE_DOMAIN=beispiel.ch', 'CMX_OPERATOR_EMAIL=j@example.org', 'CMX_MAIL_ADDRESS_SCHEME=vorname.nachname', 'CMX_RECOVERY_RECIPIENTS="age1abc"']) expect(s.file('.env')).toContain(l);
  });
  it('im Skript steht nach der Zusammenfassung keine Frage mehr ausser der nach einem neuen Anmeldelink', () => {
    const after = SRC.slice(SRC.indexOf('# Ab hier keine Fragen mehr'));
    expect(after.match(/\b(ask|menu|tty_read|read_key|ask_all)\b .*/g)).toEqual([expect.stringContaining('Link abgelaufen?')]);
    expect(after).not.toContain('/dev/tty');
  });
  it('«Angaben ändern» fragt nochmals mit den bisherigen Antworten; die Probe-Anmeldung nur, wenn sich der Zugang ändert', () => {
    const s = server();
    const r = s.run({ menu: ['2', '1'], answers: { Hauptdomain: ['falsch.ch', 'richtig.ch'] } });
    expect(r.out).toContain('? Hauptdomain [falsch.ch]');
    expect(r.out).toContain('? Nachname [Meier]');
    expect(s.file('.env')).toContain('CMX_BASE_DOMAIN=richtig.ch');
    expect(server().run({ boot: true, menu: ['2', '1'], answers: { 'Benutzername auf': ['eva', 'max'] } }).out.match(/^Probe .*/gm)).toEqual(['Probe eva', 'Probe max']);
  });
  it('«Abbrechen» installiert nichts', () => {
    const s = server();
    const r = s.run({ menu: ['3'] });
    expect(r.code).toBe(1);
    expect(r.out).toContain('Abgebrochen');
    expect(s.file('.env')).toBeNull();
    expect(s.answers()).toBe(false);
  });
  it('bricht die Installation später ab, fragt der nächste Lauf nicht nochmals', () => {
    const s = server();
    s.run({ answers: { Vorname: "Zoë 'Z'" } });
    const r = s.run({ admin: 'open' });
    expect(r.code, r.out).toBe(0);
    expect(asked(r.out)).toEqual([]);
    expect(r.out).toContain("Zoë 'Z' Meier");
  });
  it('gemeinsamer VPN-Server (Regel 181): eigene Adressen, keine Fragen zu Paketen und Postfächern', () => {
    const r = server().run({ pakete: true, env: `rolle=vpn VPN_MERKER=${join(mkdtempSync(join(tmpdir(), 'cmx-vpnr-')), 'm')}` });
    expect(r.out).toContain('ok VPN: netz.beispiel.ch, Anmeldung: login.netz.beispiel.ch');
    expect(asked(r.out).join('\n')).not.toMatch(/Paket|Postf|Mail-Adress/);
    expect(r.out).toContain('login.netz.beispiel.ch');
    expect(r.out).not.toMatch(/\*\.beispiel\.ch/);
  });
  it('fragt bei ungültigen Angaben sofort nochmals', () => {
    const s = server();
    const r = s.run({ boot: true, answers: { Hostname: ['-x', 'srv'], Zeitzone: ['Mond', 'y'], 'Benutzername auf': ['root', 'eva'], Hauptdomain: ['quatsch', 'beispiel.ch'], 'Deine E-Mail': ['keine-adresse', 'j@example.org'], Betreiber: ['abc', ''], Notzugang: ['1.2.3.4 daheim', ''] } });
    expect(r.code, r.out).toBe(0);
    for (const t of ['Ungültiger Hostname', 'Unbekannte Zeitzone', 'nicht root', 'Ungültige Domain', 'Keine gültige E-Mail', 'Kein gültiger age-Schlüssel', 'Keine IPv4-Adresse: daheim']) expect(r.out).toContain(t);
  });
  it('prüft gleich am Anfang alle Adressen und nennt genau, was fehlt', () => {
    const alle = server().run({ dns: '' });
    expect(alle.out).toContain('alle Adressen zeigen auf diesen Server');
    const teil = server().run({ dns: 'git.beispiel.ch vpn.beispiel.ch', answers: { 'Enter = erneut prüfen, w': 'w' } });
    expect(teil.code, teil.out).toBe(0);
    expect(teil.out).toContain('Zeigen noch nicht auf diesen Server: vpn.beispiel.ch git.beispiel.ch');
    // ohne App und Anmeldung geht es nicht weiter
    const kern = server().run({ dns: 'login.beispiel.ch', answers: { 'Enter = erneut prüfen, q': ['w', 'q'] } });
    expect(kern.code).toBe(1);
    expect(asked(kern.out).filter((q) => q.includes('erneut prüfen'))).toHaveLength(2);
    expect(server().run({ yes: true, dns: 'login.beispiel.ch' }).code).toBe(1);
  });
  it('die Adressliste deckt alles ab, was die Schlussprüfung erwartet', () => {
    const doctor = readFileSync(join(ROOT, 'deploy/cmx.sh'), 'utf8').match(/for sv in \$\{CMX_SERVICES:-\}; do case "\$sv" in .*/)![0];
    const want = [...doctor.matchAll(/hosts\+=" ([a-z ]+)"/g)].flatMap((m) => m[1]!.split(' ')).concat(doctor.match(/in ([a-z|]+)\) hosts/)![1]!.split('|'));
    const list = SRC.match(/^DNS_(DIENSTE|WEITERE)="[^"]*"/gm)!.join(' ');
    expect(want.filter((h) => !new RegExp(`\\b${h}\\b`).test(list))).toEqual([]);
  });
});

const KEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIG3abcdefghijklmnopqrstuvwxyz0123456789+/ABC CMX One';
/** Anzeige des Installers für eine Antwort auf die Dateifrage, danach auf dem Rechner des Partners ausgeführt */
function login(answer: string) {
  const shown = bash(`${STUBS}
ip=198.51.100.4 new_host=srv1.beispiel.ch boot_user=cloudmeister pub_key='${KEY}'
box() { echo "$*"; }; tty_read() { printf -v "$1" '%s' '${answer}'; }
${part('read_keyfile() {', 'add_key() {')}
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

/**
 * Erster Administrator (27.12.2026): install.sh nannte eine Einrichtungsadresse, die es in Pocket ID 3 nicht mehr gibt, und
 * lief nach Enter auch ohne Konto weiter. Pocket ID ist hier eine Attrappe; am echten Abbild prüft es scripts/check-pocketid-setup.mjs.
 */
linux('install.sh: erster Administrator', () => {
  const start = (state: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'cmx-adm-'));
    mkdirSync(join(dir, 'deploy/secrets'), { recursive: true });
    writeFileSync(join(dir, 'deploy/.env'), '');
    writeFileSync(join(dir, 'deploy/konto'), state);
    const run = (o: { yes?: boolean; answers?: string[]; links?: string[]; ablehnen?: boolean } = {}) =>
      bash(`${STUBS}
cd "${dir}/deploy"; YES=${o.yes ? 1 : 0} DIR="${dir}" login=login.beispiel.ch yellow=''
spin() { echo "spin $1"; }; later() { warn "$*"; }
curl() {
  case "$*" in
    *--data-binary*) cat > gesendet; ${o.ablehnen ? '[[ -f abgelehnt ]] || { : > abgelehnt; printf "{} HTTP400"; return; };' : ''} echo done > konto; printf '{} HTTP200' ;;
    *) case "$(cat konto)" in open) printf ' HTTP204' ;; done) printf '{"code":"setup_not_available"} HTTP404' ;; *) printf ' HTTP000' ;; esac ;;
  esac
}
docker() { [[ "$1" == ps ]] && { echo abc; return; }; echo x >> links; echo "Use the following URL to sign in once: https://login.beispiel.ch/lc/CODE$(wc -l < links | tr -d ' ')"; }
antworten=(${[...(o.answers ?? ['Jörg', 'Meier', 'betrieb@example.org', '']), ...(o.links ?? [''])].map((a) => `'${a}'`).join(' ')})
ask() { echo "? $1 [$2]"; REPLY="\${antworten[0]:-$2}"; antworten=("\${antworten[@]:1}"); }
${SRC.match(/^env_line\(\) .*$/m)![0]}
${part('valid_mail()', 'ask_access() {')}
${part('# Konto des ersten Administrators', '# Postfach je Benutzer')}
${part('# Erster Administrator (27.12.2026)', '# Was ist zu fragen?')}
[[ $YES == 1 || "$(admin_state)" != open ]] || ask_admin
echo '--- Fragen gestellt'
${part('setup_url=', 'if ! SPIN_SOFT=1 spin "Container laden')}
echo '--- öffentlich'
${part('[[ "$YES" == "1" ]] || create_admin', '# ------')}
echo '--- Schluss'
${part('show_link() {', 'echo\n}\n')}`);
    const file = (n: string) => (existsSync(join(dir, 'deploy', n)) ? readFileSync(join(dir, 'deploy', n), 'utf8') : null);
    return { run, file };
  };
  it('legt das Konto an, bevor die Anmeldung öffentlich ist, und zeigt den einmaligen Link erst am Schluss', () => {
    const s = start('open');
    const r = s.run();
    expect(r.code, r.out).toBe(0);
    expect(r.out.indexOf('ok Administrator «joerg» angelegt')).toBeLessThan(r.out.indexOf('--- öffentlich'));
    expect(JSON.parse(s.file('gesendet')!)).toEqual({ firstName: 'Jörg', lastName: 'Meier', email: 'betrieb@example.org', username: 'joerg', locale: 'de' });
    const [, middle, end] = r.out.split(/--- Fragen gestellt|--- Schluss/);
    expect(middle).not.toMatch(/^\?|\/lc\//m);
    expect(end).toContain('https://login.beispiel.ch/lc/CODE1');
    expect(s.file('secrets/.admin_ohne_passkey')).toBeNull();
  });
  it('fragt nochmals, wenn Pocket ID die Angaben ablehnt, statt ohne Konto weiterzulaufen', () => {
    const s = start('open');
    const r = s.run({ ablehnen: true, answers: ['Eva', 'Meier', 'eva@example.org', 'eva', '', '', '', 'eva2'] });
    expect(r.out).toContain('nicht angenommen');
    expect(JSON.parse(s.file('gesendet')!)).toMatchObject({ firstName: 'Eva', username: 'eva2' });
  });
  it('«n» erzeugt am Schluss einen neuen Link', () => {
    const r = start('open').run({ links: ['n', ''] });
    expect(r.out).toContain('/lc/CODE2');
    expect(r.out).not.toContain('/lc/CODE3');
  });
  it('fragt nichts, wenn es schon einen Administrator gibt', () => {
    const r = start('done').run();
    expect(r.code, r.out).toBe(0);
    expect(r.out).not.toContain('?');
  });
  it('ohne Rückfragen oder ohne klare Auskunft nennt er die richtige Adresse', () => {
    for (const r of [start('open').run({ yes: true }), start('weg').run()]) {
      expect(r.code, r.out).toBe(0);
      expect(r.out).toContain('https://login.beispiel.ch/signup/setup');
    }
  });
  it('keine Anleitung nennt noch die alte Adresse', () => {
    const files = ['deploy', 'docs', 'marketplace'].filter((d) => existsSync(join(ROOT, d))).flatMap((d) => readdirSync(join(ROOT, d), { recursive: true }).map((f) => join(d, String(f))));
    const text = ['README.md', 'install.sh', ...files].filter((f) => /\.(md|html|sh|ya?ml|example)$/.test(f) && !/[\\/](secrets|backups|update)[\\/]/.test(f));
    const alt = text.filter((f) => /(login[^\s/]*|<CMX_LOGIN_HOST>)\/setup/i.test(readFileSync(join(ROOT, f), 'utf8')));
    expect(alt).toEqual([]);
  });
});

linux('services/setup.sh: KI-Modell', () => {
  const setup = readFileSync(join(ROOT, 'deploy/services/setup.sh'), 'utf8');
  const from = setup.indexOf('m="$(ki_modell)"');
  const block = setup.slice(from, setup.indexOf('# ------', from));
  const lauf = (cmx: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'cmx-ki-'));
    writeFileSync(join(dir, 'cmx.sh'), `#!/usr/bin/env bash\n${cmx}\n`, { mode: 0o755 });
    return bash(`cd "${dir}"; . "${ROOT}/deploy/services/pakete.sh"; CMX_OLLAMA=1 FAILED=''; ok() { echo "✓ $*"; }; set_env() { echo "$1=$2"; }\n${block}\necho "weiter FAILED=$FAILED"`);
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

/** Paketauswahl (Regel 136, Reiny 27.12.2026) */
linux('install.sh: Pakete', () => {
  it('Business und Shop: nur deren Einstellungen, keine Frage nach Postfächern', () => {
    const s = server();
    const r = s.run({ pakete: true, answers: { Pakete: 'S' }, menu: ['1', '1'] });
    expect(r.code, r.out).toBe(0);
    expect(asked(r.out)[0]).toContain('Pakete');
    expect(r.out).not.toContain('Adressschema');
    expect(r.out).toContain('Kern, Business, Shop');
    expect(r.out).toMatch(/Rechnungsversand +Bestehendes Postfach/);
    const env = s.file('.env')!;
    for (const l of ['CMX_PACKAGES="kern business shop"', 'CMX_KI=gross', 'CMX_TERMIX=0', 'CMX_RUSTDESK=0', 'CMX_OLLAMA=1']) expect(env).toMatch(new RegExp(`^${l}$`, 'm'));
  });
  it('alles ist vorgewählt und bleibt eine volle Installation; «Eigener Mailserver» nimmt Mail dazu', () => {
    const a = server();
    expect(a.run({ pakete: true }).out).toContain('Adressschema');
    expect(a.file('.env')).toMatch(/^CMX_PACKAGES=$/m);
    expect(a.file('.env')).toMatch(/^CMX_RUSTDESK=1$/m);
    const b = server();
    expect(b.run({ pakete: true, answers: { Pakete: 'b' }, menu: ['2', '1'] }).out).toContain('Kern, Business, Mail');
  });
  it('warnt bei zu kleinem Server und lässt trotzdem weiter', () => {
    const s = server();
    const r = s.run({ pakete: true, ram: 16000, answers: { Pakete: ['G', 'G', 'T'], 'Lokale KI': ['g', 'g', 'k'] }, menu: ['1', '1', '1'] });
    expect(r.out.match(/Server zu klein: Guard braucht mindestens 24 GB RAM/g)).toHaveLength(2);
    expect(r.out).toContain('Mit der kleinen KI reichen 16 GB.');
    expect(s.file('.env')).toContain('CMX_PACKAGES="kern team"');
    const t = server();
    expect(t.run({ pakete: true, ram: 16000, answers: { Pakete: 'G' }, menu: ['2', '1'] }).code).toBe(0);
    expect(t.file('.env')).toContain('CMX_PACKAGES="kern guard"');
  });
  it('ohne Rückfragen über CMX_PACKAGES; Unbekanntes bricht ab; ältere Versionen installieren alles', () => {
    const s = server();
    expect(s.run({ pakete: true, yes: true, env: 'CMX_PACKAGES=web,mail CMX_KI=klein' }).code).toBe(0);
    expect(s.file('.env')).toContain('CMX_PACKAGES="kern mail web"');
    expect(s.file('.env')).toContain('CMX_KI=klein');
    expect(server().run({ pakete: true, yes: true, env: 'CMX_PACKAGES=webb' }).out).toContain('CMX_PACKAGES ungültig');
    const alt = server();
    expect(alt.run({ yes: true, env: 'CMX_PACKAGES=web' }).out).toContain('kennt noch keine Pakete');
    expect(alt.file('.env')).toMatch(/^CMX_PACKAGES=$/m);
  });
});
