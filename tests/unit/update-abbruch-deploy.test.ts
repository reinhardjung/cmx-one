/**
 * Betrieb, 29.12.2026: Das Update 1.0.78 → 1.0.80 auf one.cloudmeister.one wurde beim Schreiben der Betriebsdateien durch einen
 * harten Neustart unterbrochen; 235 Dateien samt .env waren leer. Geprüft wird das echte cmx.sh in einem Probe-Server mit
 * Attrappen für docker, curl, systemctl und die Einrichtung danach. Ein Absturz ist ein „kill -9“ an der genannten Stelle.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const CMX = readFileSync(resolve(__dirname, '../../deploy/cmx.sh'), 'utf8');
const put = (f: string, text: string, mode = 0o644) => {
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, text);
  chmodSync(f, mode);
};

function server(opts: { targetCmx?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'cmx-abbruch-'));
  const bin = join(root, 'bin');
  const dir = join(root, 'srv/deploy');
  const release = join(root, 'release');
  const tree = (base: string, v: string, cmx: string) => {
    put(join(base, 'cmx.sh'), cmx, 0o755);
    put(join(base, 'compose.yaml'), `# ${v}\n`);
    put(join(base, 'services/mail/site.caddy'), `# ${v}\n`);
    put(join(base, 'update-services.py'), `import sys\nopen('dienste.log', 'a').write(sys.argv[1] + '\\n')\n`);
  };
  tree(dir, '1.0.1', `${CMX}\n# alt\n`);
  put(join(dir, 'eigene.conf'), 'eigene Datei\n');
  put(join(dir, '.env'), 'CMX_REGISTRY=reg/\nCMX_VERSION=1.0.1\nGEHEIM="x|y&z"\n', 0o600);
  put(join(root, 'srv/VERSION'), '1.0.1\n');
  for (const f of ['db_password', 'database_url', 'instance_key', 'oidc_client_secret']) put(join(dir, 'secrets', f), 'x', 0o600);
  tree(join(release, 'cmx-one-1.0.2/deploy'), '1.0.2', opts.targetCmx ?? `${CMX}\n# neu\n`);
  put(join(release, 'cmx-one-1.0.2/deploy/neu.txt'), 'neu\n');
  put(join(release, 'cmx-one-1.0.2/assets/branding/logo.svg'), '<svg/>');
  spawnSync('tar', ['-czf', join(root, 'v1.0.2.tgz'), '-C', release, '.']);

  put(join(bin, 'curl'), `#!/bin/bash\n[[ "$*" == *v1.0.2* ]] && exec cat "${root}/v1.0.2.tgz"\nexit 22\n`, 0o755);
  // compose up: STIRB=start stirbt beim Start der neuen Version, START_FEHLER lässt nur die neue Version scheitern
  put(join(bin, 'docker'), `#!/bin/bash
echo "$CMX_TAG $*" >> "${root}/docker.log"
[[ "$*" == *"config --images"* ]] && exit 0
if [[ "$*" == *" up -d"* && "$CMX_TAG" == 1.0.2 ]]; then
  [[ "$STIRB" == start ]] && kill -9 0
  [[ -n "$START_FEHLER" ]] && exit 1
fi
[[ "$*" == *" ps" && "$STIRB" == nacharbeit && "$CMX_TAG" == 1.0.2 ]] && kill -9 0
exit 0
`, 0o755);
  put(join(bin, 'systemctl'), '#!/bin/bash\n[[ "$1" == show ]] && echo "${DIENST:-inactive}"\nexit 0\n', 0o755);
  // mv: STIRB=tauschen stirbt mitten im Tausch. Jede getauschte Datei muss seit ihrer letzten Änderung auf der Platte sein.
  put(join(bin, 'sync'), `#!/bin/bash\n/bin/sync "$@" || exit 1\nsleep 0.02\ntouch "${root}/platte"\n`, 0o755);
  put(join(bin, 'mv'), `#!/bin/bash
a=("$@"); q="\${a[-2]}"
case "$q" in .neu/*|.env.neu*|.vor-update/*|*.teil) [[ -n "$(find "$q" -cnewer "${root}/platte" 2>/dev/null)" || ! -e "${root}/platte" ]] && echo "$q" >> "${root}/nicht-auf-platte" ;; esac
if [[ "$STIRB" == tauschen && "$q" == .neu/* ]]; then n=$(cat "${root}/n" 2>/dev/null || echo 0); echo $((n+1)) > "${root}/n"; ((n >= 2)) && kill -9 0; fi
exec /bin/mv "$@"
`, 0o755);

  const run = (args: string[], env: Record<string, string> = {}) =>
    spawnSync('setsid', ['-w', 'bash', join(dir, 'cmx.sh'), ...args], {
      encoding: 'utf8',
      cwd: dir,
      env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, CMX_YES: '1', CMX_NO_STATS: '1', ...env },
    });
  const read = (f: string) => readFileSync(join(dir, f), 'utf8');
  const stand = () => ({ version: /^CMX_VERSION=(.*)$/m.exec(read('.env'))?.[1], datei: read('../VERSION').trim(), compose: read('compose.yaml').trim(), caddy: read('services/mail/site.caddy').trim(), cmx: read('cmx.sh').trim().split('\n').pop() });
  const laeuft = () => put(join(dir, 'update/state'), 'state=running\ntarget=cmx\naction=update\nversion=1.0.2\nfrom=1.0.1\nstarted=2026-12-29T18:18:32Z\n');
  return { root, dir, run, read, stand, laeuft };
}
const ALT = { version: '1.0.1', datei: '1.0.1', compose: '# 1.0.1', caddy: '# 1.0.1', cmx: '# alt' };
const NEU = { version: '1.0.2', datei: '1.0.2', compose: '# 1.0.2', caddy: '# 1.0.2', cmx: '# neu' };
const offen = (s: ReturnType<typeof server>) => existsSync(join(s.dir, '.vor-update/schritt'));

describe('Update übersteht einen harten Neustart', () => {
  it('läuft normal durch, sichert vorher die Einstellungen und tauscht nur, was auf der Platte liegt', () => {
    const s = server();
    const r = s.run(['update', '1.0.2']);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(s.stand()).toEqual(NEU);
    expect(offen(s)).toBe(false);
    expect(s.read('.vor-update/.env')).toContain('CMX_VERSION=1.0.1\nGEHEIM="x|y&z"\n');
    expect(statSync(join(s.dir, '.vor-update')).mode & 0o777).toBe(0o700);
    expect(statSync(join(s.dir, '.vor-update/.env')).mode & 0o777).toBe(0o600);
    expect(statSync(join(s.dir, '.env')).mode & 0o777).toBe(0o600);
    expect(s.read('.env')).toContain('GEHEIM="x|y&z"\n');
    expect(s.read('eigene.conf')).toBe('eigene Datei\n');
    expect(existsSync(join(s.root, 'nicht-auf-platte')) ? readFileSync(join(s.root, 'nicht-auf-platte'), 'utf8') : '').toBe('');
    expect(readdirSync(s.dir).filter((f) => f.startsWith('.env.neu') || f === '.neu')).toEqual([]);
    expect(readdirSync(join(s.dir, 'backups')).filter((f) => f.endsWith('.teil'))).toEqual([]);
  });

  it.each(['tauschen', 'start'])('Absturz beim Schritt „%s“: update-watch stellt die alte Version ganz wieder her', (stirb) => {
    const s = server();
    s.laeuft();
    expect(s.run(['update', '1.0.2'], { STIRB: stirb }).signal ?? 'tot').toBeTruthy();
    expect(offen(s)).toBe(true);
    if (stirb === 'tauschen') expect(s.stand()).not.toEqual(ALT);
    const r = s.run(['update-watch']);
    expect(s.stand(), r.stdout + r.stderr + s.read('update/watch.log')).toEqual(ALT);
    expect(offen(s)).toBe(false);
    expect(s.read('update/state')).toMatch(/^state=failed$/m);
    expect(s.read('update/update.log')).toContain('Version 1.0.1 ist wiederhergestellt');
    expect(readFileSync(join(s.root, 'docker.log'), 'utf8').trim().split('\n').filter((l) => l.includes(' up -d')).pop()).toMatch(/^1\.0\.1 /);
    if (stirb === 'start') expect(s.read('dienste.log')).toContain('unprepare');
    // danach geht dasselbe Update wieder
    expect(s.run(['update', '1.0.2']).status).toBe(0);
    expect(s.stand()).toEqual(NEU);
  });

  it('Absturz, als die neue Version schon lief: wird fertig eingerichtet, nicht zurückgestellt', () => {
    const s = server();
    s.laeuft();
    s.run(['update', '1.0.2'], { STIRB: 'nacharbeit' });
    expect(s.read('.vor-update/schritt')).toContain('schritt=nacharbeit');
    s.run(['update-watch']);
    expect(s.stand()).toEqual(NEU);
    expect(offen(s)).toBe(false);
    expect(s.read('update/state')).toMatch(/^state=succeeded$/m);
    expect(s.read('dienste.log')).toContain('settle');
  });

  it('eine leere .env kommt aus der Kopie zurück', () => {
    const s = server();
    s.run(['update', '1.0.2'], { STIRB: 'tauschen' });
    writeFileSync(join(s.dir, '.env'), '');
    s.run(['update-watch']);
    expect(s.stand()).toEqual(ALT);
    expect(s.read('.env')).toContain('GEHEIM="x|y&z"');
  });

  it('ein neues Update räumt das unterbrochene zuerst selbst auf', () => {
    const s = server();
    s.run(['update', '1.0.2'], { STIRB: 'tauschen' });
    const r = s.run(['update', '1.0.2']);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toContain('zurück auf 1.0.1');
    expect(s.stand()).toEqual(NEU);
  });

  it('ein laufendes Update rührt update-watch nicht an', () => {
    const s = server();
    s.run(['update', '1.0.2'], { STIRB: 'tauschen' });
    const vorher = s.stand();
    s.laeuft();
    const r = spawnSync('flock', [join(s.dir, 'backups/.lock'), 'bash', join(s.dir, 'cmx.sh'), 'update-watch'], { encoding: 'utf8', cwd: s.dir, env: { ...process.env, PATH: `${s.root}/bin:${process.env.PATH}` } });
    expect(r.status, r.stderr).toBe(0);
    expect(s.stand()).toEqual(vorher);
    expect(offen(s)).toBe(true);
    expect(s.read('update/state')).toContain('state=running');
  });

  it('startet die neue Version nicht, kommt die alte aus der Kopie zurück', () => {
    const s = server();
    const r = s.run(['update', '1.0.2'], { START_FEHLER: '1' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('Zurück auf Version 1.0.1');
    expect(s.stand()).toEqual(ALT);
    expect(offen(s)).toBe(false);
  });

  it('beschädigte Betriebsdateien werden nicht übernommen', () => {
    const s = server({ targetCmx: 'if then' });
    const r = s.run(['update', '1.0.2']);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('beschädigt');
    expect(s.stand()).toEqual(ALT);
  });

  it('ältere Zielversion ohne diesen Schutz: kein liegen gebliebener Schritt', () => {
    const s = server({ targetCmx: '#!/bin/bash\n# neu\n' });
    expect(s.run(['update', '1.0.2']).status).toBe(0);
    expect(offen(s)).toBe(false);
  });

  it('beendet ein hängen gebliebenes „läuft“, aber nicht, solange der Update-Dienst arbeitet', () => {
    const s = server();
    s.laeuft();
    s.run(['update-watch'], { DIENST: 'activating' });
    expect(s.read('update/state')).toContain('state=running');
    s.run(['update-watch']);
    expect(s.read('update/state')).toMatch(/^state=failed$[\s\S]*^finished=/m);
  });
});
