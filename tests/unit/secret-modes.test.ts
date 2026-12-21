/**
 * Rückfall 21.12.2026 (Update 1.0.42 auf blumio): cmx.sh own_secrets setzte bei jedem compose-Aufruf alle Dateien in
 * secrets/ auf 0600 – auch den Schlüssel, den update-services.py (prestart „readable“) für Pocket ID 3 (Benutzer 65532)
 * eben auf 0644 gesetzt hatte. Pocket ID 3 startete nicht, das Update ging automatisch zurück.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../..');
const CMX = readFileSync(join(ROOT, 'deploy/cmx.sh'), 'utf8');
const CATALOG = JSON.parse(readFileSync(join(ROOT, 'deploy/update-catalog.json'), 'utf8')) as {
  services: { key: string; prestart?: { readable?: string[] }[] }[];
};
const fn = (name: string) => {
  const a = CMX.indexOf(`${name}() {`);
  const b = CMX.indexOf('\n}\n', a);
  expect(a).toBeGreaterThanOrEqual(0);
  return CMX.slice(a, b + 3);
};
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);

describe('cmx.sh: Rechte der Secrets', () => {
  it('own_secrets lässt die für Dienste lesbaren Dateien (prestart „readable“) auf 0644, alles andere 0600', () => {
    const readable = CATALOG.services.flatMap((s) => (s.prestart ?? []).flatMap((p) => p.readable ?? []));
    expect(readable).toContain('secrets/pocketid_encryption_key');
    const dir = mkdtempSync(join(tmpdir(), 'cmx-secrets-'));
    copyFileSync(join(ROOT, 'deploy/update-catalog.json'), join(dir, 'update-catalog.json'));
    mkdirSync(join(dir, 'secrets'), { mode: 0o700 });
    for (const f of [...readable, 'secrets/oidc_client_secret', 'secrets/fleet.env']) {
      writeFileSync(join(dir, f), 'x');
      chmodSync(join(dir, f), 0o644);
    }
    // wie update-services.py prestart: Schlüssel lesbar, danach ruft cmx.sh compose → own_secrets
    execFileSync('bash', ['-c', `${fn('secret_modes')}\nsecret_modes`], { cwd: dir });
    for (const f of readable) expect(mode(join(dir, f)), f).toBe('644');
    expect(mode(join(dir, 'secrets/oidc_client_secret'))).toBe('600');
    expect(mode(join(dir, 'secrets/fleet.env'))).toBe('600');
  });

  it('own_secrets ruft secret_modes auf (kein eigenes chmod 600 mehr über alle Dateien)', () => {
    const own = fn('own_secrets');
    expect(own).toContain('secret_modes');
    expect(own).not.toMatch(/chmod 600/);
  });
});
