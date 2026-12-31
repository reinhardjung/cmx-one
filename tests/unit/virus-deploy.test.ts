import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Virenschutz (Regel 188): Entscheid beim Start, Umschalten und die Prüfung der WordPress-Dateien – ohne Docker, mit Attrappen. */
const read = (f: string) => readFileSync(f, 'utf8');
const cmx = read('deploy/cmx.sh');
const wp = read('deploy/hosting/cmx-wp');
const fn = (src: string, name: string) => new RegExp(`^${name}\\(\\) \\{[^\\n]*\\n[\\s\\S]*?^\\}`, 'm').exec(src)![0];
const bash = (script: string, cwd?: string) => execFileSync('bash', ['-c', script], { encoding: 'utf8', cwd, stdio: ['ignore', 'pipe', 'pipe'] }).trim();

describe('cmx.sh: Virenschutz', () => {
  /** total/frei in MB; ollama: Zeilen von „ollama ps“ (1 = nur Kopfzeile, Modell nicht geladen) */
  const enable = (env: string, total: number, frei: number, { pull = true, ollama = 2 } = {}) =>
    bash(`cd deploy; ${env}
awk() { case "$1" in */^MemTotal*) echo ${total};; *) echo ${frei};; esac; }
compose() { seq ${ollama}; }; docker() { return 1; }; pull_image() { ${pull ? 'return 0' : 'return 1'}; }; set_env() { echo "setze $1=$2"; }
${fn(cmx, 'virus_platz')}
${fn(cmx, 'virus_enable')}
virus_enable 2>/dev/null || true; echo "virus=\${CMX_VIRUS:-} fehlt=\${CMX_VIRUS_FEHLT:-}"`);

  it('schaltet sich nur ein, wenn genug Arbeitsspeicher da und frei ist', () => {
    expect(enable('', 24000, 9000)).toContain('virus=1 fehlt=');
    expect(enable('', 24000, 9000)).toContain('setze CMX_VIRUS=1');
    for (const [t, f] of [[12000, 9000], [24000, 2500]] as const) expect(enable('', t, f), `${t}/${f}`).toMatch(/zu wenig Arbeitsspeicher[\s\S]*virus= fehlt=$/);
  });

  it('rechnet den Speicher der noch nicht geladenen KI mit', () => {
    expect(enable('CMX_OLLAMA=1', 24000, 8000, { ollama: 1 })).toContain('virus= ');
    expect(enable('CMX_OLLAMA=1', 24000, 8000, { ollama: 2 })).toContain('virus=1');
    expect(enable('CMX_OLLAMA=1 CMX_AI_MODEL=qwen2.5:1.5b', 24000, 5000, { ollama: 1 })).toContain('virus=1');
  });

  it('achtet die Wahl unter System → Pakete', () => {
    expect(enable('CMX_VIRUS=0', 64000, 40000)).toBe('virus=0 fehlt=');
    expect(enable('CMX_VIRUS=1', 8000, 500)).toBe('virus=1 fehlt=');
    expect(enable('CMX_VIRUS_SPAETER=1', 64000, 40000)).toBe('virus= fehlt=');
  });

  it('startet CMX One ohne Virenschutz, wenn das Abbild nicht ladbar ist', () => {
    expect(enable('', 64000, 40000, { pull: false })).toBe('virus= fehlt=1');
    expect(enable('CMX_VIRUS=1', 64000, 40000, { pull: false })).toBe('virus=1 fehlt=1');
    expect(cmx).toContain('"${CMX_VIRUS:-}" == 1 && "${CMX_VIRUS_FEHLT:-0}" != 1');
  });
});

it('kein Dienst schaltet die Zustandsprüfung aus: „up --wait“ bräche ab und jedes Update ginge zurück', () => {
  const files = readdirSync('deploy', { recursive: true, encoding: 'utf8' }).filter((f) => /compose[^/]*\.ya?ml$/.test(f));
  expect(files).toContain('services/clamav/compose.yaml');
  for (const f of files) expect(read(`deploy/${f}`), f).not.toMatch(/^[^#\n]*(healthcheck:[^\n]*\n?\s*disable: true|\bdisable: true|"NONE")/m);
});

describe('cmx-wp: Virenscan der Website', () => {
  const run = (frei: number, docker: string, before = '') => {
    const d = mkdtempSync(join(tmpdir(), 'cmx-clam-'));
    bash('mkdir -p t st site/html/wp-content; echo a > site/html/index.php; echo b > "site/html/wp-content/b c.php"', d);
    writeFileSync(join(d, 'docker.sh'), docker);
    return bash(`TMP=${d}/t S=x DIR=${d}/site clam=null clam_note=''
awk() { echo ${frei}; }; flock() { :; }; nice() { shift 2; "$@"; }; timeout() { shift; "$@"; }
docker() { case "$*" in *freshclam*) return 0;; "image "*) return 0;; "rm "*) return 0;; esac; . ${d}/docker.sh; }
CLAM_IMAGE=bild CLAM_RUN=(docker run)
${fn(wp, 'clam_scan').replaceAll('/var/lib/cmx-clamav', `${d}/st`)}
${before.replaceAll('$D', d)}
clam_scan; echo "$clam|$clam_note"; sed 's/^/L /' $TMP/clam.list 2>/dev/null; ls ${d}/st`, d);
  };

  it('lässt aus, wenn der Website-Server wenig freien Speicher hat', () => {
    expect(run(1500, 'exit 9')).toMatch(/^null\|Virenscan ausgelassen: zu wenig Arbeitsspeicher/);
  });

  it('prüft beim ersten Mal alles, danach nur Geändertes und frühere Funde', () => {
    const fund = 'echo "/scan/wp-content/b c.php: Test-Virus FOUND"; return 1';
    expect(run(4000, fund)).toMatch(/^\["wp-content\/b c\.php: Test-Virus FOUND"\]\|\nL \/scan\nx\.found\nx\.full\nx\.last$/);
    const spaeter = 'n=$(( $(date +%s) + 60 )); echo $n > $D/st/x.full; echo $n > $D/st/x.last; echo \'["wp-content/b c.php: Test-Virus FOUND"]\' > $D/st/x.found';
    expect(run(4000, fund, spaeter)).toContain('\nL /scan/wp-content/b c.php\nx.found');
  });

  it('wertet einen Abbruch nie als «keine Funde»', () => {
    const out = run(4000, 'return 137');
    expect(out).toContain('null|Virenscan abgebrochen (Code 137)');
    expect(out).not.toContain('x.last');
  });
});
