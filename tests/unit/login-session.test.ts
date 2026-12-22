import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { sessionExpiry } from '../../apps/server/src/auth/session';

/** Eine Anmeldung für CMX One und alle Dienste (22.12.2026): Pocket ID und CMX One enden gleichzeitig. */
const H = 3600_000;
const now = Date.UTC(2026, 11, 22, 8, 0, 0);

describe('Dauer der CMX-Sitzung', () => {
  it('zählt ab der Anmeldung bei Pocket ID, nicht ab dem Besuch von CMX One', () => {
    expect(sessionExpiry(8, now / 1000, now).getTime()).toBe(now + 8 * H);
    expect(sessionExpiry(8, (now - 3 * H) / 1000, now).getTime()).toBe(now + 5 * H);
  });
  it('nie länger als eingestellt, auch bei auth_time in der Zukunft', () => {
    expect(sessionExpiry(8, (now + 5 * H) / 1000, now).getTime()).toBe(now + 8 * H);
  });
  it('keine Endlosschleife, wenn der Anbieter länger angemeldet bleibt; ohne auth_time wie bisher', () => {
    expect(sessionExpiry(8, (now - 9 * H) / 1000, now).getTime()).toBe(now + 8 * H);
    expect(sessionExpiry(8, (now - 8 * H) / 1000 + 5, now).getTime()).toBe(now + 8 * H);
    for (const x of [undefined, null, 'x', Number.NaN]) expect(sessionExpiry(8, x, now).getTime()).toBe(now + 8 * H);
  });
});

describe('Dauer der Pocket-ID-Sitzung', () => {
  const cmx = readFileSync('deploy/cmx.sh', 'utf8');
  const loadEnv = cmx.match(/^load_env\(\) \{\n[\s\S]*?^\}/m)![0];
  const minutes = (hours?: string) =>
    execFileSync('bash', ['-c', `set -euo pipefail\ncd /nonexistent 2>/dev/null || cd /\n${loadEnv}\nload_env; echo "$CMX_POCKETID_SESSION_MINUTES"`], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH ?? '', ...(hours === undefined ? {} : { CMX_SESSION_HOURS: hours }) },
    }).trim();
  it('folgt CMX_SESSION_HOURS', () => {
    expect(minutes()).toBe('480');
    expect(minutes('8')).toBe('480');
    expect(minutes('12')).toBe('720');
    expect(minutes('9999')).toBe('525600'); // Höchstwert von Pocket ID
    for (const bad of ['', '0', '08', 'abc', '-1']) expect(minutes(bad), bad).toBe('480');
  });
  it('wird Pocket ID übergeben', () => {
    expect(readFileSync('deploy/compose.pocketid.yaml', 'utf8')).toContain('SESSION_DURATION: ${CMX_POCKETID_SESSION_MINUTES:-480}');
  });
});
