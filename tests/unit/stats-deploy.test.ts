/**
 * Umami als Dienst (Regel 153): öffentlich nur Zählskript und Annahme der Aufrufe, alles andere hinter der Schranke; die
 * Sitzung für Umami kommt nie in den Browser; Datenbank in der Sicherung; auf bestehenden Servern kommt der Dienst mit dem Update.
 */
import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (f: string) => readFileSync(`deploy/${f}`, 'utf8');
const site = read('services/stats/site.caddy');
const compose = read('services/stats/compose.yaml');

describe('Dienst stats (Umami)', () => {
  it('öffentlich nur Zählskript und Aufrufe, ohne Protokoll und auch bei aktiver NetBird-Sperre', () => {
    expect(site).toContain('@zaehlen path /script.js /api/send\n');
    expect(site).toContain('log_skip @zaehlen');
    expect(site).toContain('import /etc/caddy/vpn/sperre*.caddy /script.js /api/send');
    expect(site.match(/reverse_proxy umami:3000/g)).toHaveLength(2);
    // die Schranke steht vor allem anderen, in fester Reihenfolge
    const route = site.slice(site.indexOf('route {'));
    expect(route.indexOf('forward_auth gate:4180')).toBeLessThan(route.indexOf('reverse_proxy umami:3000'));
    expect(route).toContain('allowed_groups={$CMX_OIDC_GROUP_ADMIN},cmx_tool_visitors');
  });
  it('Sitzung und Zugang des Benutzers „cmx“ bleiben auf dem Server', () => {
    expect(site).toContain('header_up Authorization "Bearer {file./run/cmx/umami_ui_token}"');
    expect(site.match(/umami_ui_token\}/g)).toHaveLength(1);
    const konto = /@konto path (.*)/.exec(site)![1]!;
    for (const p of ['/api/me', '/api/me/password*', '/api/me/api-keys*', '/api/auth/login*']) expect(konto.split(' ')).toContain(`*${p}`);
    expect(site).toContain('respond @fremd 403');
  });
  it('feste Version, keine Daten an Umami, Adresse des Besuchers nur von Caddy, Datenbank ohne Zugang von aussen', () => {
    expect(compose).toMatch(/umamisoftware\/umami:\d+\.\d+\.\d+\}/);
    expect(compose).toContain('DISABLE_TELEMETRY: "1"');
    expect(compose).toContain('CLIENT_IP_HEADER: x-cmx-client-ip');
    expect(compose).not.toMatch(/^\s+ports:/m);
    expect(compose).toMatch(/stats:\n\s+internal: true/);
  });
  it('Update richtet den Dienst auf bestehenden Servern ein, die Sicherung enthält die Zahlen', () => {
    const cmx = read('cmx.sh');
    expect(cmx).toMatch(/^stats_enable\(\)/m);
    expect(cmx).toMatch(/^stats_finish\(\)/m);
    expect(read('services/export.sh')).toContain('umami.dump');
    expect(statSync('deploy/services/stats/bootstrap.sh').mode & 0o111).not.toBe(0);
  });
});
