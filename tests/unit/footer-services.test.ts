import { afterEach, describe, expect, it } from 'vitest';
import { ConfigError, loadServiceLinks } from '../../apps/server/src/config';
import { footerHooks, footerServices, resetFooterCache } from '../../apps/server/src/platform/footer-services';

describe('Footer-Symbole der Dienste', () => {
  afterEach(() => {
    footerHooks.fetch = undefined;
    footerHooks.now = undefined;
    resetFooterCache();
  });

  it('liest nur eingerichtete Hostnamen; Platzhalter *.invalid zählen nicht', () => {
    expect(loadServiceLinks({ CMX_UPTIME_HOST: 'uptime.example.ch', CMX_FLEET_HOST: 'fleet.invalid', CMX_WAZUH_HOST: ' Secure.Example.CH ' })).toEqual({
      uptime: 'https://uptime.example.ch',
      security: 'https://secure.example.ch',
    });
    expect(loadServiceLinks({})).toEqual({});
  });

  it('weist Schema, Pfad, Port und Zugangsdaten zurück', () => {
    for (const bad of ['https://uptime.example.ch', 'uptime.example.ch/x', 'uptime.example.ch:8443', 'a@uptime.example.ch', 'localhost']) {
      expect(() => loadServiceLinks({ CMX_UPTIME_HOST: bad })).toThrow(ConfigError);
    }
  });

  it('meldet Adresse und Erreichbarkeit in fester Reihenfolge, Weiterleitung der Schranke gilt als erreichbar', async () => {
    const seen: string[] = [];
    footerHooks.fetch = (async (url: string, init?: RequestInit) => {
      seen.push(`${url} ${init?.redirect}`);
      if (url.startsWith('https://secure.')) return new Response(null, { status: 302 });
      if (url.startsWith('https://mail.')) return new Response('kaputt', { status: 502 });
      return new Response('ok', { status: 200 });
    }) as typeof fetch;
    const items = await footerServices({ serviceLinks: { mail: 'https://mail.example.ch', uptime: 'https://uptime.example.ch', security: 'https://secure.example.ch' } });
    expect(items.map((i) => [i.key, i.url, i.state])).toEqual([
      ['uptime', 'https://uptime.example.ch', 'connected'],
      ['security', 'https://secure.example.ch', 'connected'],
      ['mail', 'https://mail.example.ch', 'unavailable'],
    ]);
    expect(seen.every((s) => s.endsWith(' manual'))).toBe(true);
  });

  it('nicht erreichbar bei Netzfehler; Ergebnis 60 s zwischengespeichert', async () => {
    let calls = 0;
    let t = 1_000_000;
    footerHooks.now = () => t;
    footerHooks.fetch = (async () => {
      calls++;
      throw new TypeError('fetch failed');
    }) as typeof fetch;
    const cfg = { serviceLinks: { patch: 'https://patch.example.ch' } };
    expect((await footerServices(cfg))[0]?.state).toBe('unavailable');
    await footerServices(cfg);
    expect(calls).toBe(1);
    t += 61_000;
    await footerServices(cfg);
    expect(calls).toBe(2);
  });
});
