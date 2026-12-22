/**
 * Online-Shop und Hilfeseite (22.12.2026): Beide gehören zum Standard. Auf blumio fehlten sie nach dem Update, weil nur
 * services/setup.sh sie eintrug. Seither richten up und Update sie selbst ein (wie den Forgejo-Runner); wer sie mit
 * CMX_NO_SHOP=1 bzw. CMX_NO_HELP=1 abgewählt hat, bekommt sie nicht zurück.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const cmx = readFileSync('deploy/cmx.sh', 'utf8');
const fn = (name: string) => cmx.match(new RegExp(`^${name}\\(\\) \\{\\n[\\s\\S]*?\\n\\}\\n`, 'm'))?.[0] ?? '';

const run = (env: string, extra = '') => {
  const dir = mkdtempSync(join(tmpdir(), 'cmx-sites-'));
  for (const sv of ['shop', 'help']) {
    mkdirSync(join(dir, 'services', sv), { recursive: true });
    writeFileSync(join(dir, 'services', sv, 'compose.yaml'), '');
  }
  writeFileSync(join(dir, '.env'), env);
  const setEnv = `set_env() { if grep -q "^$1=" .env; then sed -i "s|^$1=.*|$1=$2|" .env; else printf '%s=%s\\n' "$1" "$2" >> .env; fi; }`;
  const out = execFileSync('bash', ['-euc', `${setEnv}\n${fn('sites_enable')}\nset -a; . ./.env; set +a\n${extra}\nsites_enable\nsites_enable`], { cwd: dir, encoding: 'utf8' });
  return { env: readFileSync(join(dir, '.env'), 'utf8').trim().split('\n'), out };
};

describe('Online-Shop und Hilfeseite – bei Update von selbst', () => {
  it('wird bei up und Update aufgerufen', () => {
    expect(fn('sites_enable')).not.toBe('');
    expect(cmx.match(/^ +sites_enable \|\| true$/gm)).toHaveLength(2);
  });

  it('trägt fehlende Dienste und Adressen einmal ein', () => {
    const r = run('CMX_BASE_DOMAIN=blumio.ch\nCMX_SERVICES="gate git"\n');
    expect(r.env).toContain('CMX_SERVICES="gate git shop help"');
    expect(r.env).toContain('CMX_SHOP_HOST=shop.blumio.ch');
    expect(r.env).toContain('CMX_HELP_HOST=help.blumio.ch');
    expect(r.out).toContain('Hilfeseite (help.blumio.ch) wird eingerichtet.');
  });

  it('lässt Bestehendes und eigene Adressen stehen', () => {
    const r = run('CMX_BASE_DOMAIN=blumio.ch\nCMX_SERVICES="gate shop help"\nCMX_SHOP_HOST=laden.blumio.ch\n');
    expect(r.env).toContain('CMX_SERVICES="gate shop help"');
    expect(r.env).toContain('CMX_SHOP_HOST=laden.blumio.ch');
    expect(r.out).toBe('');
  });

  it('abgewählte Dienste bleiben aus, nie eingerichtete Installation bleibt unberührt', () => {
    const r = run('CMX_BASE_DOMAIN=blumio.ch\nCMX_SERVICES="gate"\nCMX_NO_SHOP=1\n');
    expect(r.env).toContain('CMX_SERVICES="gate help"');
    expect(r.env.some((l) => l.startsWith('CMX_SHOP_HOST'))).toBe(false);
    const n = run('CMX_BASE_DOMAIN=blumio.ch\n');
    expect(n.env).toEqual(['CMX_BASE_DOMAIN=blumio.ch']);
  });
});
