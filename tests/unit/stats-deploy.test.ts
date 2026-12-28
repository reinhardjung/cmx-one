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
    expect(site).toContain('@zaehlen path /script.js /klicks.js /api/send\n');
    expect(site).toContain('log_skip @zaehlen');
    expect(site).toContain('import /etc/caddy/vpn/sperre*.caddy /script.js /klicks.js /api/send');
    expect(site.match(/reverse_proxy umami:3000/g)).toHaveLength(2);
    // die Schranke steht vor allem anderen, in fester Reihenfolge
    const route = site.slice(site.indexOf('route {'));
    expect(route.indexOf('forward_auth gate:4180')).toBeLessThan(route.indexOf('reverse_proxy umami:3000'));
    expect(route).toContain('allowed_groups={$CMX_OIDC_GROUP_ADMIN},cmx_tool_visitors');
  });
  it('Klicks: Links nach aussen, Telefon, E-Mail, Dateien und Formulare; nie Angaben nach ? oder #', () => {
    const code = /respond `([\s\S]*?)` 200/.exec(site)![1]!;
    const on: Record<string, (e: unknown) => void> = {};
    const sent: [string, string | undefined][] = [];
    const window = { umami: { track: (n: string, d?: { link: string }) => sent.push([n, d?.link]) } };
    new Function('window', 'document', 'location', code)(window, { addEventListener: (t: string, f: (e: unknown) => void) => (on[t] = f) }, { href: 'https://www.kunde.ch/angebot', host: 'www.kunde.ch' });
    const click = (href: string, attrs: string[] = [], e: object = { type: 'click' }) => on.click!({ ...e, target: { closest: () => ({ href, hasAttribute: (a: string) => attrs.includes(a) }) } });
    click('https://www.instagram.com/blumio?token=geheim#x');
    click('https://partner.ch/');
    click('tel:+41440000000');
    click('mailto:info@kunde.ch?subject=Hallo');
    click('https://kunde.ch/Preis%20liste.pdf?v=2');
    click('https://kunde.ch/kontakt'); // eigene Seite: zählt schon als Seitenaufruf
    click('https://partner.ch/', ['data-umami-event']); // zählt Umami selbst
    click('javascript:void(0)');
    click('https://partner.ch/', [], { type: 'auxclick', button: 2 });
    on.submit!({ target: { method: 'post' } });
    on.submit!({ target: { method: 'get' } });
    expect(sent).toEqual([
      ['Link angeklickt', 'instagram.com/blumio'],
      ['Link angeklickt', 'partner.ch'],
      ['Telefonnummer angeklickt', '+41440000000'],
      ['E-Mail-Adresse angeklickt', 'info@kunde.ch'],
      ['Datei heruntergeladen', '/Preis liste.pdf'],
      ['Formular abgeschickt', undefined],
    ]);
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
