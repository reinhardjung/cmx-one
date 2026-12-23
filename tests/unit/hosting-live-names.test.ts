/**
 * Domains nach dem ersten Livegang (23.12.2026): blumio.ch ging live, www.blumio.ch fehlte noch unter „Domains“.
 * Danach eingetragen, kam www nie auf den Server: „promote“ richtete Domains nur beim ersten Livegang ein.
 * Seither führt jedes „Auf Live übernehmen“ die Domainliste nach (DNS prüfen, Caddy-Site mit allen Namen). Die laufende
 * Site darf dabei nie ausfallen: neue Namen holen ihr Zertifikat in einer vorläufigen Site (<domain>.neu.caddy).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = readFileSync('deploy/hosting/cmx-instance', 'utf8');
const fn = script.match(/^live_names\(\) \{[\s\S]*?\n\}\n/m)?.[0] ?? '';

/** live_names mit nachgestelltem Caddy: `certs` = Namen mit echtem Zertifikat, `failAt` = Site und Phase, die scheitert */
function run(names: string, before: string | null, o: { certs?: string; live?: boolean; failAt?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'live-names-'));
  mkdirSync(join(dir, 'astro/kunde.ch'), { recursive: true });
  mkdirSync(join(dir, 'proxy/sites'), { recursive: true });
  const main = join(dir, 'proxy/sites/kunde.ch.caddy');
  if (o.live !== false) writeFileSync(main, 'alt\n');
  if (before !== null) writeFileSync(join(dir, 'astro/kunde.ch/.names'), before);
  const sh = `CMX=${dir}; CMX_DNS_SETTLE=0; CERTS=" ${o.certs ?? 'kunde.ch'} "
emit(){ :; }; caddy_reload(){ echo reload; }; fail(){ echo "fail [$1]"; exit 1; }
dns_gate(){ echo "dns [$1]"; }; publish_site(){ echo "publish [$1] [$2] [$4]"; }
has_cert(){ [[ "$CERTS" == *" $1 "* ]]; }
cert_phase(){ echo "cert [$1] [$2] [$3]"; echo "neu $2" >"$CMX/proxy/sites/$1.caddy"; [ "$1 $3" != "${o.failAt ?? ''}" ]; }
${fn}
live_names astro kunde.ch "${names}" body
`;
  const r = spawnSync('bash', ['-c', sh], { encoding: 'utf8' });
  const f = join(dir, 'astro/kunde.ch/.names');
  return { out: r.stdout, after: existsSync(f) ? readFileSync(f, 'utf8') : '', site: existsSync(main) ? readFileSync(main, 'utf8') : '', sites: readdirSync(join(dir, 'proxy/sites')) };
}

describe('cmx-instance promote – Domains nach dem Livegang', () => {
  it('promote ruft live_names für Astro und WordPress auch nach dem ersten Livegang', () => {
    expect(fn).not.toBe('');
    expect(script).toContain('live_names astro "$domain" "$names"');
    expect(script).toContain('live_names wordpress "$domain" "$names"');
  });
  it('neue Domain (www): Zertifikat nur für www in eigener Site, erst dann Live-Site mit allen Namen', () => {
    const r = run('kunde.ch www.kunde.ch', 'kunde.ch\n');
    expect(r.out.trim().split('\n')).toEqual(['dns [kunde.ch www.kunde.ch]', 'cert [kunde.ch.neu] [www.kunde.ch] [staging]', 'cert [kunde.ch.neu] [www.kunde.ch] [prod]', 'cert [kunde.ch] [kunde.ch www.kunde.ch] [prod]']);
    expect(r.after).toBe('kunde.ch\nwww.kunde.ch\n');
    expect(r.site).toBe('neu kunde.ch www.kunde.ch\n');
    expect(r.sites).toEqual(['kunde.ch.caddy']);
  });
  it.each(['kunde.ch.neu staging', 'kunde.ch.neu prod', 'kunde.ch prod'])('Zertifikat scheitert (%s) → Live-Site und Domainliste bleiben, wie sie waren', (failAt) => {
    const r = run('kunde.ch www.kunde.ch', 'kunde.ch\n', { failAt });
    expect(r.out).toContain('läuft unverändert weiter');
    expect(r.site).toBe('alt\n');
    expect(r.after).toBe('kunde.ch\n');
    expect(r.sites).toEqual(['kunde.ch.caddy']);
  });
  it('Domain entfernt → Caddy-Site nur noch mit den übrigen Namen, kein neues Zertifikat', () => {
    const r = run('kunde.ch', 'kunde.ch\nwww.kunde.ch\n', { certs: 'kunde.ch www.kunde.ch' });
    expect(r.out.trim().split('\n')).toEqual(['dns [kunde.ch]', 'cert [kunde.ch] [kunde.ch] [prod]']);
    expect(r.after).toBe('kunde.ch\n');
  });
  it('Live-Site fehlt oder hat kein echtes Zertifikat → wie beim ersten Livegang einrichten', () => {
    expect(run('kunde.ch www.kunde.ch', 'kunde.ch\n', { live: false }).out).toContain('publish [kunde.ch] [kunde.ch www.kunde.ch] [astro]');
    expect(run('kunde.ch www.kunde.ch', 'kunde.ch\n', { certs: '' }).out).toContain('publish [kunde.ch] [kunde.ch www.kunde.ch] [astro]');
  });
  it('gleiche Domains (Reihenfolge egal) → nichts tun', () => {
    expect(run('www.kunde.ch kunde.ch', 'kunde.ch\nwww.kunde.ch\n').out).toBe('');
  });
});
