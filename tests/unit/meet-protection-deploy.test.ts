/**
 * Meetings eröffnet nur CMX (Regel 98, 22.12.2026): Betriebsteile. Das Verhalten am echten MiroTalk prüft
 * scripts/check-meet-protection.mjs (eigener Job in ci.yml).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const cmx = readFileSync('deploy/cmx.sh', 'utf8');
const fn = cmx.match(/^meet_host_secrets\(\) \{\n[\s\S]*?\n\}\n/m)?.[0] ?? '';

describe('Meet vor fremden Meetings geschützt – Betrieb', () => {
  it('Gastgeber-Zugang entsteht bei Neuinstallation und Update von selbst, einmalig und nur für root lesbar', () => {
    // meet_dirs läuft bei jedem compose-Aufruf von cmx.sh (setup.sh, up, update)
    expect(cmx).toMatch(/\nmeet_dirs\(\) \{[\s\S]*?\n {2}meet_host_secrets\n[\s\S]*?\n\}\n/);
    const dir = mkdtempSync(join(tmpdir(), 'cmx-meet-'));
    mkdirSync(join(dir, 'secrets'));
    const run = () => {
      execFileSync('bash', ['-euc', `${fn}\nmeet_host_secrets`], { cwd: dir });
      return readFileSync(join(dir, 'secrets/meet-host.env'), 'utf8');
    };
    const first = run();
    const env = Object.fromEntries(first.trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)));
    // Format von MiroTalk: Benutzer:Kennwort:Anzeigename:Räume – Anzeigename leer, sonst hiessen alle Gastgeber gleich
    expect(env.HOST_USERS).toBe(`${env.CMX_MEET_HOST_USER}:${env.CMX_MEET_HOST_PASSWORD}::*`);
    expect(env.HOST_USERS).toMatch(/^cmx-[a-f0-9]{32}:[a-f0-9]{32}::\*$/); // Kennwort höchstens 36 Zeichen
    expect(env.PRESENTERS).toBe(env.CMX_MEET_HOST_USER);
    expect(env.API_KEY_SECRET).toBe(env.CMX_MEET_API_KEY);
    expect((statSync(join(dir, 'secrets/meet-host.env')).mode & 0o777).toString(8)).toBe('600');
    expect(run()).toBe(first);
  });

  it('MiroTalk verlangt das Token, der Erste im Raum wird nicht Gastgeber', () => {
    const compose = readFileSync('deploy/services/meet/compose.yaml', 'utf8');
    expect(compose).toMatch(/HOST_PROTECTED: "true"/);
    expect(compose).toMatch(/PRESENTER_JOIN_FIRST: "false"/);
    expect(compose.match(/secrets\/meet-host\.env\]/g)).toHaveLength(2); // mirotalk und app
  });
});
