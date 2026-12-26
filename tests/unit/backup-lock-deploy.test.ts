/**
 * Betrieb, 26.12.2026: Auf blumio startete die nächtliche Sicherung um 02:15 während der Sicherung vor dem Update; der Export der
 * Zusatzdienste scheiterte. Eine Sperre in cmx.sh verhindert das. Geprüft wird die echte Funktion mit echtem flock.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const cmx = readFileSync(resolve(__dirname, '../../deploy/cmx.sh'), 'utf8');
const lock = cmx.match(/^backup_lock\(\) \{\n[\s\S]*?\n\}\n/m)?.[0] ?? '';
const run = (script: string, env: Record<string, string> = {}) =>
  spawnSync('bash', ['-c', `set -euo pipefail\n${lock}\n${script}`], { encoding: 'utf8', cwd: mkdtempSync(join(tmpdir(), 'cmx-lock-')), env: { ...process.env, ...env } });

describe('Sicherungen laufen nacheinander', () => {
  it('eine zweite Sicherung wartet auf die erste', () => {
    const r = run('( backup_lock; echo a1; sleep 1; echo a2 ) &\nsleep 0.4; ( backup_lock; echo b )\nwait');
    expect(r.stdout, r.stderr).toBe('a1\na2\nb\n');
    expect(r.stderr).toContain('warte, bis sie fertig ist');
  });
  it('bricht ab, wenn die erste nicht fertig wird', () => {
    const r = run('( backup_lock; sleep 2 ) &\nsleep 0.4; ( backup_lock; echo b ) || echo "Fehler $?"\nwait', { CMX_BACKUP_WAIT: '1' });
    expect(r.stdout).toBe('Fehler 1\n');
  });
  it('das Update sperrt sich bei der eigenen Sicherung nicht selbst aus und hält die Sperre auch nach exec', () => {
    const r = run(`export -f backup_lock\nbackup_lock\nbash -c 'backup_lock; echo Sicherung'\nexec bash -c 'flock -n backups/.lock true && echo frei || echo gesperrt'`, { CMX_BACKUP_WAIT: '1' });
    expect(r.stdout, r.stderr).toBe('Sicherung\ngesperrt\n');
  });
  it('Sicherung und Update holen die Sperre vor der Arbeit', () => {
    expect(cmx).toMatch(/\n {2}backup\)\n {4}backup_lock\n/);
    const update = cmx.slice(cmx.indexOf('\n  update)'), cmx.indexOf('\n  update-run)'));
    expect(update.indexOf('backup_lock')).toBeGreaterThan(0);
    expect(update.indexOf('backup_lock')).toBeLessThan(update.indexOf('1/4 Abbilder'));
  });
});
