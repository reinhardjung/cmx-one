/**
 * Hilfsbefehle ohne „Erneut vorbereiten“ (Reiny 23.12.2026): Auftrag „helpers“ übernimmt die von CMX übertragenen
 * Skripte nach /srv/cmx/bin, nur wenn sie sich unterscheiden, und meldet die Anzahl.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error – Plugin-Modul ohne Typen
import { HELPER_FILES as PLUGIN_FILES, HOSTING_ACTIONS, jobBody, validateJob } from '../../deploy/termix-plugin/backend.mjs';
import { HELPER_FILES } from '../../apps/server/src/routes/hosting';

describe('Termix-Plugin: Auftrag „helpers“', () => {
  it('kennt dieselben Dateien wie CMX und ist ein kurzer Auftrag', () => {
    expect(PLUGIN_FILES).toEqual([...HELPER_FILES]);
    expect(HOSTING_ACTIONS).toContain('helpers');
    expect(validateJob({ installation: 'x', host_id: 1, fingerprint: 'SHA256:' + 'a'.repeat(43), action: 'helpers' }).action).toBe('helpers');
  });
  it('installiert nur geänderte Dateien und zählt sie', () => {
    const d = mkdtempSync(join(tmpdir(), 'helpers-'));
    const up = join(d, 'up');
    const bin = join(d, 'bin');
    mkdirSync(up);
    mkdirSync(bin);
    for (const f of HELPER_FILES) {
      writeFileSync(join(up, f), `neu ${f}\n`);
      writeFileSync(join(bin, f), f === 'cmx-instance' ? 'alt\n' : `neu ${f}\n`);
    }
    const body = (jobBody({ action: 'helpers' }) as string).replaceAll('/tmp/cmx-hosting', up).replaceAll('/srv/cmx/bin', bin);
    const r = spawnSync('bash', ['-c', body], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe('CMX_HELPERS_OK 1');
    expect(readFileSync(join(bin, 'cmx-instance'), 'utf8')).toBe('neu cmx-instance\n');
    // fehlt eine Datei: Abbruch, nichts behauptet
    writeFileSync(join(up, 'cmx-wp'), '');
    spawnSync('rm', [join(up, 'cmx-wp')]);
    const r2 = spawnSync('bash', ['-c', body], { encoding: 'utf8' });
    expect(r2.status).toBe(3);
    expect(r2.stdout).not.toContain('CMX_HELPERS_OK');
  });
});
