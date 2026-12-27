import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Logo der Pocket-ID-Anmeldung führt auf die Hauptdomain (27.12.2026, Regel 120): Skript aus deploy/Caddyfile.pocketid */
const site = readFileSync('deploy/Caddyfile.pocketid', 'utf8');
const script = /respond `(\(function[\s\S]*?)`/.exec(site)![1]!;
const TILE = '<main><div aria-hidden="true"><img src="/api/application-assets/logo?light=true"></div></main>';

async function run(host: string, path: string, answer: () => Promise<{ status: number; text: () => Promise<string> }>, html = TILE) {
  document.body.innerHTML = html;
  class NoObserver {
    observe() {}
  }
  new Function('location', 'fetch', 'MutationObserver', script)({ hostname: host, pathname: path }, answer, NoObserver);
  await new Promise((r) => setTimeout(r, 0));
  return [...document.querySelectorAll<HTMLAnchorElement>('a.cmx-website')];
}
const ok = (t: string, status = 200) => async () => ({ status, text: async () => t });

describe('Logo der Anmeldeseite', () => {
  it('legt einen Link im gleichen Tab auf die Hauptdomain über das Logo', async () => {
    const [a, ...more] = await run('login.example.ch', '/login', ok('https://example.ch/'));
    expect(more).toHaveLength(0);
    expect(a!.getAttribute('href')).toBe('https://example.ch/');
    expect(a!.target).toBe('');
    expect(a!.closest('[aria-hidden]')).toBeNull();
  });

  it('ohne Website, bei Ausfall oder fremder Adresse bleibt die Seite unverändert', async () => {
    for (const answer of [ok('', 204), ok('Bad Gateway', 502), ok('<html>'), ok('https://boese.example/'), ok('http://example.ch/'), ok('javascript:alert(1)'), async () => Promise.reject(new Error('offline'))]) {
      expect(await run('login.example.ch', '/login', answer)).toHaveLength(0);
      expect(document.body.innerHTML).toBe(TILE);
    }
  });

  it('lässt Logos von Anwendungen und die Einstellungen von Pocket ID in Ruhe', async () => {
    expect(await run('login.example.ch', '/settings/admin', ok('https://example.ch/'))).toHaveLength(0);
    expect(await run('login.example.ch', '/login', ok('https://example.ch/'), TILE.replace('application-assets', 'oidc/clients/x'))).toHaveLength(0);
  });

  it('die Inhaltsrichtlinie von Pocket ID bleibt unangetastet, das Skript kommt vom eigenen Host', () => {
    expect(site).not.toMatch(/^\s*header(_down)? .*Content-Security-Policy/m);
    expect(site).toContain('<script src="/cmx-logo.js" defer></script></head>');
  });
});
