/**
 * Auslieferung der Astro-Websites (23.12.2026): Archivprüfung in cmx-instance für beide Formate und die CI der Vorlage –
 * der Bau-Job sieht keine Geheimnisse, der Melde-Job führt nichts aus dem Repo aus.
 */
import { spawnSync } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildHookMessageV2 } from '../../packages/contracts/src/websites';

const script = readFileSync('deploy/hosting/cmx-instance', 'utf8');
const fns = /^tar_opt\(\)[\s\S]*?\n\}\n/m.exec(script)![0];
const ci = readFileSync('deploy/services/git/astro-starter/.forgejo/workflows/deploy.yml', 'utf8');
const [bauen, melden] = ci.split(/^ {2}melden:$/m) as [string, string];

function check(file: string) {
  const r = spawnSync('bash', ['-c', `fail(){ echo "fail $1"; exit 1; }\n${fns}\ncheck_archive "$1"; echo gut`, 'x', file], { encoding: 'utf8' });
  return r.stdout.trim();
}

describe('cmx-instance: Archivprüfung', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-archiv-'));
  mkdirSync(join(dir, 'gut'));
  writeFileSync(join(dir, 'gut/index.html'), 'x');
  mkdirSync(join(dir, 'link'));
  symlinkSync('/etc/passwd', join(dir, 'link/index.html'));
  const tar = (name: string, opt: string, ...a: string[]) => (spawnSync('tar', [opt, '-cf', join(dir, name), ...a], { cwd: dir }), join(dir, name));
  it.each([['.tar.gz', '--gzip'], ['.tar.zst', '--zstd']])('%s: gutes Archiv ja, Links und Ausbrüche nein', (ext, opt) => {
    if (opt === '--zstd' && spawnSync('zstd', ['--version']).status !== 0) return;
    expect(check(tar(`a${ext}`, opt, '-C', 'gut', '.'))).toBe('gut');
    expect(check(tar(`b${ext}`, opt, '-C', 'link', '.'))).toContain('unerlaubte Pfade oder Links');
    expect(check(tar(`c${ext}`, opt, '-P', '--transform', 's,index.html,../mit leer zeichen,', 'gut/index.html'))).toContain('unerlaubte Pfade oder Links');
    writeFileSync(join(dir, `d${ext}`), 'kaputt');
    expect(check(join(dir, `d${ext}`))).toContain('nicht lesbar');
  });
});

describe('CI der Astro-Vorlage', () => {
  it('Bau-Job ohne Geheimnisse, Melde-Job ohne Repo-Code, Entwurf wird mitgebaut', () => {
    expect(ci).toContain('branches: [main, cmx-entwurf]');
    expect(bauen).not.toMatch(/\$\{\{\s*(secrets|github\.token|forgejo\.token)/);
    expect(bauen).toContain('persist-credentials: false');
    expect(bauen).toContain('runuser -u node -- env -i');
    expect(melden).not.toMatch(/checkout|npm |node /);
    // Ausdrücke nur über env, nie direkt in der Shell
    expect(melden.slice(melden.indexOf('run: |'))).not.toContain('${{');
  });
  it('Melde-Schritt: signiert, was CMX prüft – Erfolg, Fehler und misslungenes Hochladen', () => {
    const run = melden.slice(melden.indexOf('run: |') + 7).replace(/^ {10}/gm, '');
    const go = (bauenResult: string, code: string) => {
      const dir = mkdtempSync(join(tmpdir(), 'cmx-ci-'));
      mkdirSync(join(dir, 'bin'));
      mkdirSync(join(dir, 'ergebnis'));
      writeFileSync(join(dir, 'ergebnis/build.log'), 'Zeile "eins"\nüber zwei\n');
      writeFileSync(join(dir, 'ergebnis/site.tar.zst'), 'x');
      writeFileSync(join(dir, 'bin/curl'), `#!/bin/bash\ncase "$*" in *--upload-file*) printf ${code};; *) while [ $# -gt 0 ]; do [ "$1" = -d ] && printf %s "$2" >"${dir}/body"; shift; done;; esac\n`, { mode: 0o755 });
      const env = { PATH: `${dir}/bin:${process.env.PATH}`, PKG_USER: 'u', PKG_TOKEN: 't', HOOK_SECRET: 'geheim', HOOK_URL: 'https://x', BAUEN: bauenResult, REPO: 'cmx-websites/a.ch', COMMIT: 'a'.repeat(40), BRANCH: 'cmx-entwurf', PAKET: 'https://p' };
      const r = spawnSync('sh', ['-e', '-c', run], { cwd: dir, env, encoding: 'utf8' });
      const b = JSON.parse(readFileSync(join(dir, 'body'), 'utf8')) as { repo: string; commit: string; ts: number; result: 'success' | 'failure'; branch: string; log: string; sig: string };
      expect(b.sig).toBe(createHmac('sha256', 'geheim').update(buildHookMessageV2(b.repo, b.commit, b.ts, b.result, b.branch, createHash('sha256').update(b.log).digest('hex'))).digest('hex'));
      return { status: r.status, result: b.result, log: Buffer.from(b.log, 'base64').toString() };
    };
    expect(go('success', '201')).toMatchObject({ status: 0, result: 'success' });
    expect(go('success', '409')).toMatchObject({ status: 0, result: 'success' });
    expect(go('failure', '201')).toMatchObject({ status: 1, result: 'failure', log: 'Zeile "eins"\nüber zwei\n' });
    expect(go('success', '500')).toMatchObject({ status: 1, result: 'failure', log: expect.stringContaining('HTTP 500') });
  });
});
