import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CORE_NEED, inPackages, packageNeed, PACKAGES, PACKAGE_KEYS, parsePackages, ramFits, withRequired } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { installedModules, MODULES, serviceInstalled, settingsInstalled, tileInstalled } from '../../apps/web/src/app/nav';

/** Pakete (Regel 136, Reiny 27.12.2026): dieselbe Liste im Installer, auf dem Server und in CMX One */
const ROOT = resolve(import.meta.dirname, '../..');
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8');
const install = read('install.sh');
const bash = (script: string) => {
  const r = spawnSync('bash', ['-c', `set -Eeuo pipefail\n${script}`], { encoding: 'utf8', cwd: join(ROOT, 'deploy') });
  return { code: r.status, out: `${r.stdout}${r.stderr}`.trim() };
};
const sh = (script: string) => bash(`. services/pakete.sh\n${script}`);
const array = (name: string) => bash(`${/^P_KEY=[\s\S]*?^P_AN=.*$/m.exec(install)![0]}\nprintf '%s\\n' "\${${name}[@]}"`).out.split('\n');
const linux = process.platform === 'linux' ? describe : describe.skip;

linux('Pakete: überall dieselbe Liste', () => {
  it('Installer: Namen, Texte und Mindestwerte wie in CMX One', () => {
    expect(array('P_KEY')).toEqual(PACKAGE_KEYS);
    expect(array('P_NAME')).toEqual(PACKAGES.map((p) => p.label));
    expect(array('P_TEXT')).toEqual(PACKAGES.map((p) => p.text));
    expect(array('P_GROSS').map(Number)).toEqual(PACKAGES.map((p) => p.ram.gross));
    expect(array('P_KLEIN').map(Number)).toEqual(PACKAGES.map((p) => p.ram.klein));
    expect(array('P_CPU').map(Number)).toEqual(PACKAGES.map((p) => p.cpu));
    expect(array('P_DISK').map(Number)).toEqual(PACKAGES.map((p) => p.disk));
    expect(install).toContain(`b_ram=${CORE_NEED.ram.gross}; b_klein=${CORE_NEED.ram.klein}; b_cpu=${CORE_NEED.cpu}; b_disk=${CORE_NEED.disk};`);
  });
  it('Server: dieselben Schlüssel und dieselbe Schreibweise', () => {
    expect(sh('echo $PAKETE').out.split(' ')).toEqual(PACKAGE_KEYS);
    for (const [ein, aus] of [['', ''], ['alles', ''], ['shop', 'kern business shop'], ['web,kern,mail', 'kern mail web'], ['kern', 'kern'], [PACKAGE_KEYS.join(','), '']]) {
      expect(sh(`pakete_norm "${ein}"`).out, ein).toBe(aus);
      expect(parsePackages(ein), ein).toEqual(aus === '' ? null : aus!.split(' ').slice(1));
    }
    expect(sh('pakete_norm "mail;id" || echo Fehler').out).toBe('Fehler');
  });
  it('Alle Pakete zusammen ergeben genau die Dienste einer vollen Installation', () => {
    const sort = (s: string) => s.split(' ').sort();
    expect(sort(sh(`CMX_PACKAGES="kern ${PACKAGE_KEYS.join(' ')}"; pakete_dienste`).out)).toEqual(sort(sh('pakete_dienste').out));
    expect(sh('CMX_PACKAGES=kern; pakete_dienste').out).toBe('gate karte vpn');
    expect(sh('CMX_PACKAGES="kern business shop"; pakete_dienste').out).toBe('gate shop portal karte vpn');
    expect(sh('CMX_PACKAGES="kern guard"; pakete_dienste').out).toBe('gate uptime beszel patchmon wazuh fleet help karte vpn');
    expect(sh('CMX_PACKAGES="kern mail"; pakete_env; env | grep ^CMX_NO_ | sort | tr "\\n" " "').out).toBe('CMX_NO_FORMS=1 CMX_NO_GIT=1 CMX_NO_HELP=1 CMX_NO_NEWSLETTER=1 CMX_NO_PORTAL=1 CMX_NO_RUNNER=1 CMX_NO_SHOP=1 CMX_NO_STATS=1');
    expect(sh('pakete_env; env | grep -c ^CMX_NO_ || true').out).toBe('0');
  });
  it('Ausschalten nimmt die Anbindung aus .env – sonst startet CMX One ohne die Datei mit dem Zugang nicht', () => {
    const setup = ['services/setup.sh', 'services/beszel/setup.sh'].map((f) => read(`deploy/${f}`)).join('\n');
    // jeder Zugang als Datei und jede interne Adresse, die die Einrichtung einträgt (die KI gehört zum Kern)
    const keys = [...new Set([...setup.matchAll(/set_env (CMX_[A-Z_]+_FILE|CMX_[A-Z_]+_URL) /g)].map((m) => m[1]!))].filter((k) => !/^CMX_(AI|INSTALL_NOTES)_/.test(k));
    expect(keys).toEqual(expect.arrayContaining(['CMX_BESZEL_PASSWORD_FILE', 'CMX_UPTIME_KUMA_API_KEY_FILE']));
    const dir = mkdtempSync(join(tmpdir(), 'cmx-env-'));
    writeFileSync(join(dir, '.env'), [...keys, 'CMX_BESZEL_HOST', 'CMX_AI_URL'].map((k) => `${k}=x\n`).join(''));
    expect(sh(`cd "${dir}"; for s in $PAKETE_DIENSTE_ALLE; do pakete_env_weg "$s"; done; cat .env`).out).toBe('CMX_AI_URL=x');
  });
  it('gescheiterter KI-Download: das bisherige Modell bleibt eingetragen', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cmx-ki-'));
    writeFileSync(join(dir, 'cmx.sh'), '#!/bin/bash\nexit 1\n', { mode: 0o755 });
    expect(sh(`set_env() { echo "$1=$2"; }; cd "${dir}"; ki_laden qwen2.5:7b || echo bleibt`).out).toBe('bleibt');
  });
});

/** Echte Auswahl im Pseudo-Terminal: Q (oder X) beendet und stellt den bisherigen Bildschirm wieder her */
linux('Pakete: Beenden im Installer', () => {
  const cut = (a: string, b: string) => install.slice(install.indexOf(a), install.indexOf(b, install.indexOf(a)));
  const run = (keys: string, opts = '') => {
    const file = join(mkdtempSync(join(tmpdir(), 'cmx-q-')), 'auswahl.sh');
    writeFileSync(
      file,
      `set -Eeuo pipefail
FANCY=1 YES=0 DISK_MIN=60 mem_mb=32000 disk_gb=300 cpus=8 DNS_DIENSTE='' DNS_WEITERE='' off='' bold='' green='' yellow='' red='' cyan='' violet='' grey='' ${opts}
note() { echo "| $*"; }; ok() { echo "ok $*"; }; warn() { echo "warn $*"; }; die() { echo "die $*"; exit 1; }
${cut('cursor_on() {', 'banner() {')}
${cut('ask() {', 'public_ip() {')}
${cut('P_KEY=(', '# Version dieser Installation')}
stty cols 80 rows 40 </dev/tty; ask_pakete; echo WEITER
`,
    );
    const r = spawnSync('script', ['-qec', `bash "${file}"`, '/dev/null'], { encoding: 'utf8', input: keys, timeout: 20_000, env: { ...process.env, TERM: 'xterm-256color', LC_ALL: 'C.UTF-8' } });
    return { code: r.status, out: r.stdout };
  };
  const ende = (r: { code: number | null; out: string }) => {
    expect(r.code).toBe(0);
    expect(r.out).toContain('nichts installiert und nichts gesperrt.');
    expect(r.out).not.toContain('WEITER');
  };
  it.each(['q', 'Q', 'x'])('Taste %s in der Auswahl', (k) => {
    const r = run(k);
    ende(r);
    expect(r.out).toContain('Q Beenden');
    // Zweitbildschirm zu und Cursor an, bevor der Schlusssatz kommt
    const after = r.out.slice(0, r.out.indexOf('nichts installiert'));
    expect(after.lastIndexOf('\x1b[?1049l')).toBeGreaterThan(after.lastIndexOf('\x1b[?1049h'));
    expect(after.lastIndexOf('\x1b[?25h')).toBeGreaterThan(after.lastIndexOf('\x1b[?25l'));
  });
  it('auch bei zu kleinem Server, beim Rechnungsversand und ohne farbiges Terminal', () => {
    const klein = run('\rq', 'mem_mb=8000');
    ende(klein);
    expect(klein.out).toContain('Trotzdem weiter');
    const versand = run('mg\rq');   // Alles ohne Mail und Guard: Business fragt nach dem Versand
    ende(versand);
    expect(versand.out).toContain('Womit verschickst du deine Rechnungen?');
    ende(run('q\r', 'FANCY=0'));
  });
  it('ein schon angelegter Benutzer wird genannt; Enter geht weiter wie bisher', () => {
    expect(run('q', 'made_user=max').out).toContain('Der Benutzer max bleibt angelegt.');
    expect(run('\r').out).toContain('WEITER');
  });
});

/** Auftrag aus der App: nur feste Wörter kommen durch (cmx.sh update-run läuft als root) */
linux('Pakete: Auftrag prüfen', () => {
  const re = /"\$\{w1:-\}" == pakete && "\$\{w2:-\}" =~ (\S+) && "\$\{w3:-\}" =~ (\S+) && "\$\{w4:-\}" =~ (\S+) /.exec(read('deploy/cmx.sh'))!;
  const ok = (line: string) => bash(`read -r w1 w2 w3 w4 <<<'${line}'; [[ "\${w2:-}" =~ ${re[1]} && "\${w3:-}" =~ ${re[2]} && "\${w4:-}" =~ ${re[3]} ]] && echo ja || echo nein`).out;
  it('lässt jede mögliche Auswahl durch und sonst nichts', () => {
    for (const k of PACKAGE_KEYS) expect(ok(`pakete kern,${k} klein`), k).toBe('ja');
    expect(ok('pakete alles gross')).toBe('ja');
    for (const v of ['an', 'aus']) expect(ok(`pakete alles gross ${v}`), v).toBe('ja');
    expect(ok(`pakete kern,${PACKAGE_KEYS.slice(1).join(',')} gross`)).toBe('ja');
    for (const l of ['pakete kern', 'pakete kern mittel', 'pakete kern gross mehr', 'pakete kern gross an aus', 'pakete kern gross $(id)', 'pakete ../x gross', 'pakete $(id) gross', 'pakete KERN gross', 'pakete kern, gross']) expect(ok(l), l).toBe('nein');
  });
});

describe('Pakete: Bedarf und Menüs', () => {
  it('es gilt der höchste Wert; Alles braucht so viel wie Guard', () => {
    expect(packageNeed([], 'gross')).toMatchObject({ ram: 12, by: 'Kern' });
    expect(packageNeed(['business', 'mail'], 'gross')).toMatchObject({ ram: 16, disk: 100, by: 'Mail' });
    expect(packageNeed(PACKAGE_KEYS, 'klein')).toMatchObject({ ram: 16, cpu: 6, disk: 200, by: 'Guard' });
    expect(ramFits(15_990, 16)).toBe(true);
    expect(ramFits(15_990, 24)).toBe(false);
    expect(withRequired(['shop'])).toEqual(['business', 'shop']);
  });
  it('ohne Auswahl bleibt jedes Menü wie bisher', () => {
    expect(installedModules(null)).toBe(MODULES);
    expect(installedModules(undefined)).toBe(MODULES);
    expect(tileInstalled('start:general:metric-servers', null)).toBe(true);
    expect(inPackages(['guard'], null)).toBe(true);
  });
  it('Business und Shop: keine Server, Tickets, Projekte, Mails', () => {
    const mods = installedModules(['business', 'shop']);
    expect(mods.map((m) => m.key)).toEqual(['start', 'assistant', 'business', 'inventory', 'meeting', 'shop', 'system']);
    const items = (k: string) => mods.find((m) => m.key === k)!.items.map((i) => i.key);
    expect(items('business')).toEqual(['dashboard', 'contacts', 'articles', 'receipts', 'agreements', 'payments', 'budget', 'files']);
    expect(items('meeting')).toEqual(['dashboard', 'calendar', 'files', 'vault', 'credentials', 'contacts']);
    expect(items('system')).toEqual(['system', 'system-data', 'backup', 'system-updates', 'system-packages', 'system-vpn', 'system-netplan']);
    for (const id of ['start:general:metric-servers', 'start:tickets', 'start:general:unreadMail', 'server', 'monitoring:mail']) expect(tileInstalled(id, ['business']), id).toBe(false);
    for (const id of ['start', 'start:general:metric-receipts', 'business:kpi-income', 'contacts:events']) expect(tileInstalled(id, ['business']), id).toBe(true);
    expect(serviceInstalled('uptime', ['business'])).toBe(false);
    expect(serviceInstalled('mail', ['mail'])).toBe(true);
  });
  it('1.0.73: Absender und Dateien gehören zum Kern, Einstellungen folgen den Paketen', () => {
    for (const t of ['senders', 'receipts', 'contacts']) expect(settingsInstalled(t, ['mail']), t).toBe(true);
    for (const t of ['shop', 'articles', 'banks', 'accounting', 'tickets', 'wordpress']) expect(settingsInstalled(t, ['mail']), t).toBe(false);
    expect(settingsInstalled('shop', null)).toBe(true);
    const team = installedModules(['team']);
    for (const k of ['projects', 'tickets']) expect(team.find((m) => m.key === k)!.items.at(-1)!.key, k).toBe('files');
  });
  it('jeder Bereich, der bleibt, hat mindestens eine eigene Seite; mit allen Paketen fehlt nichts', () => {
    for (let n = 0; n < 128; n++) for (const m of installedModules(PACKAGE_KEYS.filter((_, i) => n & (1 << i)))) expect(m.items.length, m.key).toBeGreaterThan(0);
    expect(installedModules(PACKAGE_KEYS)).toEqual(MODULES);
  });
});
