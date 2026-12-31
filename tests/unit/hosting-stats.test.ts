/**
 * Besucher zählen (Regel 153): cmx-instance baut das Zählskript in die Live-Website ein – Astro in jede HTML-Seite,
 * WordPress als eigenes mu-plugin – und nimmt es wieder heraus. Mehrfaches Ausführen ändert nichts.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error – reines JavaScript-Plugin ohne Typen
import { jobBody, validateJob } from '../../deploy/termix-plugin/backend.mjs';

const script = readFileSync('deploy/hosting/cmx-instance', 'utf8');
const block = /^STATS_URL_RE=[\s\S]*?^stats_refresh\(\).*$/m.exec(script)?.[0] ?? '';
const URL_ = 'https://stats.example.ch/script.js';
const ID = '11111111-2222-3333-4444-555555555555';

function site(type: 'astro' | 'wordpress', o: { stage?: boolean; live?: boolean } = {}) {
  const cmx = mkdtempSync(join(tmpdir(), 'stats-'));
  const dir = join(cmx, type, 'kunde.ch');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '.names'), 'kunde.ch\nwww.kunde.ch\n');
  if (o.live) writeFileSync(join(dir, '.live'), '');
  const run = (code: string) =>
    spawnSync('bash', ['-c', `CMX=${cmx}; emit(){ echo "emit [$1] [$2]"; }; stage_of(){ echo "${o.stage ? 'kunde-ch.host.ch' : ''}"; }\ninstall(){ local a=(); while [ $# -gt 0 ]; do case "$1" in -o|-g) shift 2 ;; *) a+=("$1"); shift ;; esac; done; command install "\${a[@]}"; }\n${block}\n${code}`], { encoding: 'utf8' });
  const on = () => writeFileSync(join(dir, '.stats'), `${URL_} ${ID}\n`);
  return { dir, run, on };
}
const TAG = `<script defer data-cmx-besucher src="${URL_}" data-website-id="${ID}" data-domains="kunde.ch,www.kunde.ch"></script><script defer data-cmx-besucher src="https://stats.example.ch/klicks.js"></script>`;

describe('cmx-instance stats', () => {
  const astro = (o = {}) => {
    const s = site('astro', o);
    const rel = join(s.dir, 'releases/1');
    mkdirSync(join(rel, 'über uns'), { recursive: true });
    writeFileSync(join(rel, 'index.html'), '<html><head><title>é $1 \\n</title></head><body>a</body></html>');
    writeFileSync(join(rel, 'über uns/index.html'), '<p>ohne Kopf</p>');
    writeFileSync(join(rel, 'app.js'), '</head>');
    chmodSync(join(rel, 'index.html'), 0o644);
    symlinkSync('releases/1', join(s.dir, 'current'));
    return { ...s, page: () => readFileSync(join(rel, 'index.html'), 'utf8'), other: () => readFileSync(join(rel, 'über uns/index.html'), 'utf8'), js: () => readFileSync(join(rel, 'app.js'), 'utf8'), rel };
  };
  it('Astro: Skript genau einmal in jede Seite, nur für die Live-Domains; ausschalten stellt den alten Stand her', () => {
    expect(block).not.toBe('');
    const s = astro();
    const before = s.page();
    s.on();
    expect(s.run('stats_apply astro kunde.ch').status).toBe(0);
    expect(s.run('stats_apply astro kunde.ch').status).toBe(0);
    expect(s.page()).toBe(before.replace('</head>', `${TAG}</head>`));
    expect(s.other()).toBe(`<p>ohne Kopf</p>${TAG}`);
    expect(s.js()).toBe('</head>');
    expect(statSync(join(s.rel, 'index.html')).mode & 0o777).toBe(0o644);
    // weitere Domain dazu → Liste nachgeführt
    writeFileSync(join(s.dir, '.names'), 'kunde.ch\n');
    s.run('stats_apply astro kunde.ch');
    expect(s.page()).toContain('data-domains="kunde.ch"></script>');
    expect(s.page().match(/data-cmx-besucher/g)).toHaveLength(2);
    s.run(`rm ${join(s.dir, '.stats')}; stats_apply astro kunde.ch`);
    expect(s.page()).toBe(before);
    expect(s.other()).toBe('<p>ohne Kopf</p>');
  });
  it('noch nicht live (nur Temp-Domain): nichts eingebaut', () => {
    const s = astro({ stage: true });
    s.on();
    expect(s.run('stats_apply astro kunde.ch').status).toBe(0);
    expect(s.page()).not.toContain('data-cmx-besucher');
    const l = astro({ stage: true, live: true });
    l.on();
    l.run('stats_apply astro kunde.ch');
    expect(l.page()).toContain(TAG);
  });
  it('ungültige gespeicherte Werte werden nie eingebaut; ein Fehler hält die Auslieferung nicht auf', () => {
    const s = astro();
    writeFileSync(join(s.dir, '.stats'), `https://x.ch/script.js"><script> ${ID}\n`);
    s.run('stats_apply astro kunde.ch');
    expect(s.page()).not.toContain('data-cmx-besucher');
    const leer = site('astro');
    leer.on();
    const r = leer.run('stats_refresh astro kunde.ch; echo weiter');
    expect(r.stdout).toBe('emit [stats] [warn]\nweiter\n');
  });
  it('WordPress: eigenes mu-plugin im Kopf der Seite, Seiten-Zwischenspeicher geleert, ausschalten entfernt es', () => {
    const s = site('wordpress');
    const content = join(s.dir, 'html/wp-content');
    mkdirSync(join(content, 'cache/kunde.ch'), { recursive: true });
    writeFileSync(join(content, 'cache/kunde.ch/index.html'), 'alt');
    s.on();
    const f = join(content, 'mu-plugins/cmx-besucher.php');
    expect(s.run('stats_apply wordpress kunde.ch').status).toBe(0);
    expect(readFileSync(f, 'utf8')).toContain(`add_action('wp_head', function () { echo '${TAG}' . "\\n"; }, 99);`);
    expect(existsSync(join(content, 'cache/kunde.ch/index.html'))).toBe(false);
    if (spawnSync('php', ['-v']).status === 0) expect(spawnSync('php', ['-l', f]).status).toBe(0);
    s.run(`rm ${join(s.dir, '.stats')}; stats_apply wordpress kunde.ch`);
    expect(existsSync(f)).toBe(false);
  });
  it('läuft nach jeder Auslieferung, Übernahme, Rücknahme und Zurücksetzen erneut und geht nicht in den Export', () => {
    expect(script.match(/stats_refresh astro "\$domain"/g)).toHaveLength(5);
    expect(script.match(/stats_refresh wordpress "\$domain"/g)).toHaveLength(3);
    expect(script).toContain('! -path ./wp-content/mu-plugins/cmx-besucher.php');
    // Rücknahme eines WordPress-Updates: der heutige Schalter gilt
    expect(readFileSync('deploy/hosting/cmx-wp', 'utf8')).toContain('x=wp-content/mu-plugins/cmx-besucher.php; rm -f "$TMP/restore/$x"');
  });
});

describe('Termix-Plugin: Auftrag stats', () => {
  const base = { installation: 'one.example.ch', host_id: 1, fingerprint: `SHA256:${'A'.repeat(43)}`, action: 'stats', type: 'astro', domain: 'kunde.ch' };
  it('ein und aus, nur geprüfte Werte', () => {
    expect(jobBody(validateJob({ ...base, script: URL_, website: ID }))).toBe(`/srv/cmx/bin/cmx-instance stats astro 'kunde.ch' on '${URL_}' '${ID}'`);
    expect(jobBody(validateJob({ ...base, type: 'wordpress' }))).toBe("/srv/cmx/bin/cmx-instance stats wordpress 'kunde.ch' off");
    for (const x of [{ script: URL_ }, { website: ID }, { script: 'http://x.ch/script.js', website: ID }, { script: `${URL_}'`, website: ID }, { script: URL_, website: 'x' }, { type: 'node' }, { domain: '../x' }]) expect(() => validateJob({ ...base, ...x }), JSON.stringify(x)).toThrow();
    expect(() => validateJob({ ...base, action: 'status', script: URL_, website: ID })).toThrow();
    expect(() => validateJob({ ...base, action: 'status', website: ID })).toThrow();
  });
});
