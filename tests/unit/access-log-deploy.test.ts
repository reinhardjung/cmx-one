import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Zugriffsprotokoll der Zusatzdienste (22.12.2026): jede Site schreibt mit, ohne Geheimnisse, befristet, dauerhaft. */
const snippet = readFileSync('deploy/Caddyfile.zugriffe', 'utf8').replace(/^\s*#.*$/gm, '');
const files = [
  'deploy/Caddyfile.pocketid',
  'deploy/Caddyfile.termix',
  ...readdirSync('deploy/services').map((d) => `deploy/services/${d}/site.caddy`).filter((f) => existsSync(f)),
];
/** Sites einer Datei: Blöcke der obersten Ebene ausser Snippets „(name) {“ */
const blocks = (text: string) => [...text.matchAll(/^([^\s#(}][^\n]*) \{\n([\s\S]*?)^\}/gm)].map((m) => ({ address: m[1], body: m[2] }));

/** Ersetzungen der Adresse aus dem Snippet in derselben Reihenfolge wie Caddy (RE2, hier gleichwertig in JavaScript) */
const rules = [...snippet.matchAll(/^\s*regexp "(.+)" "(.+)"$/gm)].map((m) => {
  const flags = m[1].startsWith('(?i)') ? 'gi' : 'g';
  return [new RegExp(m[1].replace('(?i)', ''), flags), m[2]] as const;
});
const mask = (uri: string) => rules.reduce((u, [re, to]) => u.replace(re, to), uri);

describe('Zugriffsprotokoll der Zusatzdienste – Betrieb', () => {
  it('jede Site eines Zusatzdienstes schreibt ein Zugriffsprotokoll', () => {
    const all = files.flatMap((f) => blocks(readFileSync(f, 'utf8')).map((b) => ({ f, ...b })));
    expect(all.length).toBeGreaterThanOrEqual(19);
    // Shop, Formulare und Hilfe gehören zu CMX One und schreiben wie CMX One selbst nach access.log (CrowdSec)
    // Kundenportal (Regel 152): absichtlich kein Protokoll, damit nirgends IP-Adressen der Kunden stehen
    for (const s of all.filter((x) => !x.f.includes('services/portal/'))) expect(/^\timport cmx_zugriffe$/m.test(s.body) || s.body.includes('/var/log/caddy/access.log'), `${s.f}: ${s.address}`).toBe(true);
  });

  it('eigene Datei (nicht die von CrowdSec), täglich gedreht, 30 Tage, Grösse begrenzt', () => {
    expect(snippet).toContain('output file /var/log/caddy/dienste.log');
    expect(snippet).not.toContain('access.log');
    for (const l of ['roll_at 00:00', 'roll_keep_for 30d', 'roll_keep 60', 'roll_size 50MiB']) expect(snippet).toContain(l);
  });

  it('Köpfe fehlen ganz, Schlüssel und Codes in der Adresse werden unkenntlich', () => {
    for (const f of ['request>headers', 'resp_headers', 'user_id']) expect(snippet).toMatch(new RegExp(`^\\s*${f} delete$`, 'm'));
    expect(rules).toHaveLength(3);
    const uuid = '6f1c7a52-1111-2222-3333-444455556666';
    for (const [uri, want] of [
      ['/cmx-sso', '/cmx-sso'],
      ['/api/latest/fleet/users', '/api/latest/fleet/users'],
      ['/oauth2/callback?code=abc&state=xyz', '/oauth2/callback?***'],
      ['/join/?room=Team&token=abc', '/join/?***'],
      ['/join/Team', '/join/***'],
      // Meet (Regel 98): Raumname = Einladungslink, Token des Gastgebers
      ['/join?room=cmx-0123456789abcdef0123456789abcdef&token=abc', '/join?***'],
      ['/join/cmx-0123456789abcdef0123456789abcdef_breakout_2?name=x', '/join/***?***'],
      ['/whoAreYou/cmx-0123456789abcdef0123456789abcdef', '/whoAreYou/***'],
      ['/lc/AB12CD', '/lc/***'],
      ['/login/alternative/code/AB12CD?redirect=/x', '/login/alternative/code/***?***'],
      ['/api/push/k3Yx', '/api/push/***'],
      [`/api/latest/fleet/device/${uuid}/desktop`, '/api/latest/fleet/device/***/desktop'],
      [`/subscription/${uuid}/${uuid}`, '/subscription/***/***'],
    ]) expect(mask(uri), uri).toBe(want);
  });

  it('überlebt das Neuerstellen des web-Containers und ist immer eingebunden', () => {
    const compose = readFileSync('deploy/compose.yaml', 'utf8');
    expect(compose).toContain('- ./Caddyfile.zugriffe:/etc/caddy/sites/00-zugriffe.caddy:ro');
    expect(compose).toContain('- caddy_logs:/var/log/caddy');
    expect(compose).toMatch(/^volumes:\n(?: {2}\w+:\n)* {2}caddy_logs:$/m);
    expect(readFileSync('deploy/compose.tls.yaml', 'utf8')).toContain('- /var/log/cmx-caddy:/var/log/caddy');
  });
});
