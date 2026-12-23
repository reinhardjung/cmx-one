/**
 * Domains nach dem ersten Livegang (23.12.2026): blumio.ch ging live, www.blumio.ch fehlte noch unter „Domains“.
 * Danach eingetragen, kam www nie auf den Server: „promote“ richtete Domains nur beim ersten Livegang ein.
 * Seither führt jedes „Auf Live übernehmen“ die Domainliste nach (DNS prüfen, Caddy-Site mit allen Namen).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = readFileSync('deploy/hosting/cmx-instance', 'utf8');
const fn = script.match(/^live_names\(\) \{[\s\S]*?\n\}\n/m)?.[0] ?? '';

function run(names: string, before: string | null) {
  const dir = mkdtempSync(join(tmpdir(), 'live-names-'));
  mkdirSync(join(dir, 'astro/kunde.ch'), { recursive: true });
  if (before !== null) writeFileSync(join(dir, 'astro/kunde.ch/.names'), before);
  const sh = `CMX=${dir}\nemit(){ :; }; dns_gate(){ echo "dns [$1]"; }; publish_site(){ echo "publish [$1] [$2] [$4]"; }\n${fn}\nlive_names astro kunde.ch "${names}" body\n`;
  const r = spawnSync('bash', ['-c', sh], { encoding: 'utf8' });
  let after = '';
  try { after = readFileSync(join(dir, 'astro/kunde.ch/.names'), 'utf8'); } catch { /* fehlt */ }
  return { out: r.stdout, after };
}

describe('cmx-instance promote – Domains nach dem Livegang', () => {
  it('promote ruft live_names für Astro und WordPress auch nach dem ersten Livegang', () => {
    expect(fn).not.toBe('');
    expect(script).toContain('live_names astro "$domain" "$names"');
    expect(script).toContain('live_names wordpress "$domain" "$names"');
  });
  it('neue Domain (www) → DNS prüfen und Caddy-Site mit allen Namen', () => {
    const r = run('kunde.ch www.kunde.ch', 'kunde.ch\n');
    expect(r.out).toContain('dns [kunde.ch www.kunde.ch]');
    expect(r.out).toContain('publish [kunde.ch] [kunde.ch www.kunde.ch] [astro]');
    expect(r.after).toBe('kunde.ch\nwww.kunde.ch\n');
  });
  it('Domain entfernt → Caddy-Site nur noch mit den übrigen Namen', () => {
    const r = run('kunde.ch', 'kunde.ch\nwww.kunde.ch\n');
    expect(r.out).toContain('publish [kunde.ch] [kunde.ch] [astro]');
    expect(r.after).toBe('kunde.ch\n');
  });
  it('gleiche Domains (Reihenfolge egal) → nichts tun', () => {
    expect(run('www.kunde.ch kunde.ch', 'kunde.ch\nwww.kunde.ch\n').out).toBe('');
  });
});
