/**
 * Theme und Seiten einer WordPress-Website ausliefern und zurücknehmen (Reiny 23.12.2026). Das echte Skript cmx-instance
 * läuft gegen ein nachgestelltes Docker: Archivprüfung, Sicherung, Umschalten, Rückweg bei Fehlern, Ziel immer Stage.
 * Das Einspielen der Seiten selbst (PHP in WordPress) ist hier nur angedeutet und wurde an einem echten WordPress geprüft.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error – Plugin-Modul ohne Typen
import { jobScript, validateJob, validatePoll } from '../../deploy/termix-plugin/backend.mjs';

const STARTER = 'deploy/services/git/wordpress-starter';
const STAGE = 'kunde-ch.test.ch';
const DOCKER = `#!/usr/bin/env bash
S=@S@
printf '%s\\n' "docker $*" >>"$S/argv"
[ "$1" = inspect ] && { echo image; exit 0; }
[ "$1" = exec ] || exit 0
shift; while [ $# -gt 0 ]; do case "$1" in -i) shift ;; -u | -w | -e) shift 2 ;; *) break ;; esac; done
ct=$1; shift
case "$ct:$*" in
cmx-mariadb:mariadb-dump*) echo TABELLEN ;;
cmx-mariadb:*information_schema*) echo 1 ;;
cmx-wp-*:wp\\ option\\ get\\ stylesheet*) cat "$S/theme" ;;
cmx-wp-*:wp\\ theme\\ activate*) echo "$4" >"$S/theme" ;;
cmx-wp-*:wp\\ eval-file*)
  p=$(head -1); m=$(sed -n 's/.*cmx_mode = "\\([a-z]*\\)"; $cmx_force = \\([a-z]*\\).*/\\1 \\2/p' <<<"$p"); echo "$m" >>"$S/pages"
  [ -e "$S/pagesfail" ] && [ "\${m% *}" = import ] && { echo 'CMX_PAGES {"ok":false,"error":"kaputt"}'; exit 0; }
  echo 'CMX_PAGES {"ok":true,"created":1,"updated":0,"unchanged":0,"kept":["kontakt"],"templates":0,"previous":[]}' ;;
cmx-wp-*:wp\\ eval*) [ -e "$S/broken" ] || echo CMX_OK ;;
esac
exit 0
`;

function server() {
  const root = mkdtempSync(join(tmpdir(), 'wp-deploy-'));
  const [R, S, P] = ['cmx', 'state', 'path'].map((x) => join(root, x)) as [string, string, string];
  const W = join(R, 'wordpress/kunde.ch/stage');
  for (const d of [join(R, 'bin'), join(R, 'db'), join(R, 'proxy/sites'), join(W, 'html/wp-content/themes'), S, P]) mkdirSync(d, { recursive: true });
  const put = (f: string, c: string) => (writeFileSync(f, c), chmodSync(f, 0o755));
  put(join(P, 'docker'), DOCKER.replaceAll('@S@', S));
  put(join(P, 'id'), '#!/bin/sh\necho 0\n');
  put(join(P, 'chown'), '#!/bin/sh\nexit 0\n');
  put(join(P, 'curl'), '#!/bin/sh\nprintf 200\n');
  // jede Fassung bekommt eine spätere Zeit, auch wenn der Test schneller als eine Sekunde ist
  put(join(P, 'date'), `#!/bin/sh\ncase "$*" in *%Y%m%d%H%M%S*) echo x >>${S}/zeit; echo $((20261223120000 + $(wc -l <${S}/zeit))) ;; *) exec /bin/date "$@" ;; esac\n`);
  put(join(P, 'sleep'), '#!/bin/sh\nexit 0\n');
  put(join(R, 'bin/cmx-instance'), readFileSync('deploy/hosting/cmx-instance', 'utf8').replaceAll('/srv/cmx', R));
  put(join(R, 'bin/cmx-backup'), '#!/bin/sh\necho sicherung\n');
  writeFileSync(join(R, 'db/.env'), 'MARIADB_ROOT_PASSWORD=root\n');
  writeFileSync(join(R, 'wordpress/kunde.ch/.stage'), `${STAGE}\n`);
  writeFileSync(join(W, '.env'), 'WORDPRESS_DB_NAME=ws_kunde\nWORDPRESS_DB_USER=x\nWORDPRESS_DB_PASSWORD=geheim\n');
  writeFileSync(join(S, 'theme'), 'twentytwentyfive\n');
  const read = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8') : '');
  let n = 0;
  return {
    S,
    W,
    run(...args: string[]) {
      const r = spawnSync('bash', [join(R, 'bin/cmx-instance'), ...args], { encoding: 'utf8', env: { ...process.env, PATH: `${P}:${process.env.PATH}` } });
      return { out: r.stdout + r.stderr, result: JSON.parse(r.stdout.trim().split('\n').at(-1) ?? '') as Record<string, unknown> };
    },
    /** Archiv wie aus der CI, auf Wunsch verändert */
    archive(change?: (dir: string) => void) {
      const dir = join(root, `paket-${++n}`);
      for (const d of ['theme', 'content']) cpSync(join(STARTER, d), join(dir, d), { recursive: true });
      change?.(dir);
      const f = join(root, `site-${n}.tar.gz`);
      expect(spawnSync('tar', ['-czf', f, '-C', dir, 'theme', 'content']).status).toBe(0);
      return f;
    },
    flag: (f: string) => writeFileSync(join(S, f), ''),
    clear: (f: string) => rmSync(join(S, f), { force: true }),
    pages: () => read(join(S, 'pages')).trim().split('\n').filter(Boolean),
    active: () => read(join(S, 'theme')).trim(),
    css: () => read(join(W, 'html/wp-content/themes/cmx-website/style.css')),
    releases: () => (existsSync(join(W, 'cmx/releases')) ? readdirSync(join(W, 'cmx/releases')) : []),
    argv: () => read(join(S, 'argv')),
  };
}
const css = (t: string) => (d: string) => writeFileSync(join(d, 'theme/style.css'), `/*\nTheme Name: CMX Website\n*/\n/* ${t} */\n`);

describe('cmx-instance deploy/rollback wordpress', () => {
  it('liefert auf Stage aus: Sicherung, Theme, Seiten; geänderte Seiten werden gemeldet, gleiches Archiv nur einmal', () => {
    const s = server();
    const a = s.archive(css('eins'));
    const r = s.run('deploy', 'wordpress', 'kunde.ch', a);
    expect(r.result).toMatchObject({ ok: true, target: 'stage', pages: { kept: ['kontakt'] } });
    expect(r.out).toContain('In WP-Admin geändert und deshalb nicht überschrieben: /kontakt/');
    expect([s.active(), s.css().includes('eins'), s.pages()]).toEqual(['cmx-website', true, ['import false']]);
    expect(existsSync(join(s.W, 'cmx/vorher.sql.gz')) || r.out.includes('sicherung')).toBe(true);
    expect(s.argv() + r.out).not.toContain('geheim');
    expect(s.run('deploy', 'wordpress', 'kunde.ch', a).result).toMatchObject({ ok: true, unchanged: true });
    expect(s.run('deploy', 'wordpress', 'kunde.ch', a, '--overwrite-pages').result.ok).toBe(true);
    expect(s.pages()).toEqual(['import false', 'import true']);
  });

  it('Rücknahme setzt nur das Theme zurück, Seiten erst mit --content; ohne frühere Fassung klarer Fehler', () => {
    const s = server();
    s.run('deploy', 'wordpress', 'kunde.ch', s.archive(css('eins')));
    expect(s.run('rollback', 'wordpress', 'kunde.ch').result.ok).toBe(false);
    s.run('deploy', 'wordpress', 'kunde.ch', s.archive(css('zwei')));
    expect(s.css()).toContain('zwei');
    expect(s.run('rollback', 'wordpress', 'kunde.ch').result).toMatchObject({ ok: true });
    expect(s.css()).toContain('eins');
    expect(s.pages()).toEqual(['import false', 'import false']);
    s.run('deploy', 'wordpress', 'kunde.ch', s.archive(css('drei')));
    expect(s.run('rollback', 'wordpress', 'kunde.ch', '--content').result.ok).toBe(true);
    expect(s.pages().at(-1)).toBe('restore false');
  });

  it.each(['pagesfail', 'broken'])('Fehler beim Einspielen (%s): vorheriges Theme ist wieder aktiv', (flag) => {
    const s = server();
    s.run('deploy', 'wordpress', 'kunde.ch', s.archive(css('eins')));
    s.flag(flag);
    expect(s.run('deploy', 'wordpress', 'kunde.ch', s.archive(css('zwei'))).result.ok).toBe(false);
    expect([s.active(), s.css().includes('eins')]).toEqual(['cmx-website', true]);
    s.clear(flag);
    // auch beim allerersten Mal: zurück zum Theme von WordPress
    const t = server();
    t.flag(flag);
    expect(t.run('deploy', 'wordpress', 'kunde.ch', t.archive()).result.ok).toBe(false);
    expect([t.active(), t.css()]).toEqual(['twentytwentyfive', '']);
  });

  it.each<[string, (d: string) => void]>([
    ['weiteres PHP', (d) => writeFileSync(join(d, 'theme/hintertuer.php'), '<?php')],
    ['PHP bei den Seiten', (d) => writeFileSync(join(d, 'content/pages/x.php'), '<?php')],
    ['JavaScript', (d) => (mkdirSync(join(d, 'theme/assets'), { recursive: true }), writeFileSync(join(d, 'theme/assets/x.js'), 'x'))],
    ['Punktdatei', (d) => writeFileSync(join(d, 'theme/.htaccess'), 'x')],
    ['Link', (d) => symlinkSync('/etc/passwd', join(d, 'theme/screenshot.png'))],
    ['kaputte theme.json', (d) => writeFileSync(join(d, 'theme/theme.json'), '{')],
    ['fehlende Seite', (d) => rmSync(join(d, 'content/pages/start.html'))],
    ['unerlaubte Adresse', (d) => writeFileSync(join(d, 'content/website.json'), '{"home":"../x","pages":[{"slug":"../x","title":"X"}]}')],
  ])('Archiv mit %s wird abgelehnt, bevor sich etwas ändert', (_n, change) => {
    const s = server();
    expect(s.run('deploy', 'wordpress', 'kunde.ch', s.archive(change)).result.ok).toBe(false);
    expect([s.active(), s.css(), s.pages(), s.releases()]).toEqual(['twentytwentyfive', '', [], []]);
  });
});

describe('Termix-Plugin: WordPress nur mit festen Aktionen', () => {
  const base = { host_id: 1, fingerprint: `SHA256:${'A'.repeat(43)}` };
  const token = 'D'.repeat(40);
  const deploy = { ...base, action: 'deploy', type: 'wordpress', domain: 'kunde.ch', artifact: 'https://git.example.ch/api/packages/org/generic/kunde/abc123/site.tar.zst', token };
  it('Ausliefern und Rücknahme mit geprüften Werten; Rücknahme läuft abgelöst wie das Ausliefern', () => {
    expect(jobScript(validateJob(deploy))).toMatch(/cmx-instance deploy wordpress \S*kunde\.ch/);
    expect(jobScript(validateJob(deploy))).not.toContain('--overwrite-pages');
    expect(jobScript(validateJob({ ...deploy, overwrite_pages: true }))).toContain('--overwrite-pages');
    const back = jobScript(validateJob({ ...base, action: 'rollback', type: 'wordpress', domain: 'kunde.ch', content: true })) as string;
    expect(back).toMatch(/cmx-instance rollback wordpress \S*kunde\.ch\S* --content/);
    expect(back).toContain('CMX_JOB_STARTED');
    expect(validatePoll({ ...base, job: 'rollback-kunde_ch', offset: 0 }).job).toBe('rollback-kunde_ch');
  });
  it.each([{ type: 'joomla' }, { domain: 'kunde.ch;id' }, { overwrite_pages: 'ja; id' }, { action: 'wp' }, { action: 'rollback', content: '--x' }])('%j wird abgelehnt', (x) => {
    expect(() => validateJob({ ...deploy, ...x })).toThrow();
  });
});

describe('Vorlage wordpress-starter: Prüfung in der CI', () => {
  const yml = readFileSync(join(STARTER, '.forgejo/workflows/deploy.yml'), 'utf8');
  const script = /<<'JS'\n([\s\S]*?)\n +JS\n/.exec(yml)![1]!.replace(/^ {10}/gm, '');
  const check = (change?: (d: string) => void) => {
    const dir = mkdtempSync(join(tmpdir(), 'wp-ci-'));
    cpSync(STARTER, dir, { recursive: true });
    change?.(dir);
    return spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: dir, encoding: 'utf8' });
  };
  it('Vorlage besteht, Fehler werden benannt', () => {
    expect(check()).toMatchObject({ status: 0, stdout: expect.stringContaining('in Ordnung') });
    expect(check((d) => writeFileSync(join(d, 'theme/x.php'), ''))).toMatchObject({ status: 1, stdout: expect.stringContaining('theme/x.php') });
    expect(check((d) => writeFileSync(join(d, 'content/pages/start.html'), '<!-- wp:group -->'))).toMatchObject({ status: 1, stdout: expect.stringContaining('nicht geschlossen') });
  });
  it('Bau-Job sieht keine Geheimnisse', () => {
    expect(yml.slice(0, yml.indexOf('\n  melden:'))).not.toMatch(/secrets\.|vars\./);
    expect(yml.slice(yml.indexOf('\n  melden:'))).not.toContain('actions/checkout');
  });
});
