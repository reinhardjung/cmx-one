import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { refreshSiteLogo, type LogoSource } from '../../apps/server/src/site-logo';
import { Client, startServer } from './helpers';

/** Logo der Hauptdomain in CMX One, auf der Hilfeseite und in der Linkvorschau (Regel 120, 23.12.2026) */
const SITE = 'https://example.ch/';
const svg = (w: number) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} 20"><path d="M0 0h9v9z"/></svg>`;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

function site(files: Record<string, string | number>): LogoSource & { drawn: number } {
  const s = {
    drawn: 0,
    get: async (url: string) => {
      const f = files[url];
      if (f === undefined) throw new Error('nicht erreichbar');
      return { url, status: typeof f === 'number' ? f : 200, body: Buffer.from(typeof f === 'number' ? '' : f) };
    },
    render: async () => (s.drawn++, PNG),
  };
  return s;
}
const HEADER = `<link rel="icon" href="/favicon.svg" type="image/svg+xml"><header><a href="/"><img src="/logo.svg" alt="Logo"></a></header>`;
const FULL = { [SITE]: HEADER, [`${SITE}logo.svg`]: svg(100), [`${SITE}favicon.svg`]: svg(20) };

describe('Logo der Hauptdomain', () => {
  it('ohne Fund bleibt alles wie bisher, danach überall das Logo – auch wenn die Website ausfällt', async () => {
    const s = await startServer();
    const get = (p: string) => fetch(`${s.url}/api/v1/${p}`);
    expect((await get('site-logo')).status).toBe(204);
    expect((await get('help/logo')).status).toBe(204);

    const src = site(FULL);
    expect(await refreshSiteLogo(s.db, SITE, src)).toBe('gefunden');
    expect(await refreshSiteLogo(s.db, SITE, src)).toBe('gefunden');
    expect(src.drawn).toBe(1); // Vorschaubild nur bei neuem Logo zeichnen
    const logo = await get('help/logo');
    expect(logo.headers.get('content-type')).toBe('image/svg+xml');
    expect(logo.headers.get('content-security-policy')).toMatch(/default-src 'none'.*sandbox/);
    expect(await logo.text()).toBe(svg(100));
    // schmale Ecke: breiter Schriftzug → Website-Symbol
    expect(await (await get('site-logo?small=1')).text()).toBe(svg(20));

    await expect(refreshSiteLogo(s.db, SITE, site({}))).rejects.toThrow();
    await expect(refreshSiteLogo(s.db, SITE, site({ [SITE]: 503 }))).rejects.toThrow();
    expect(await refreshSiteLogo(s.db, SITE, site({ [SITE]: '<h1>Baustelle</h1>' }))).toBe('unverändert');
    expect(await refreshSiteLogo(s.db, SITE, site({ ...FULL, [`${SITE}logo.svg`]: 502 }))).toBe('unverändert');
    expect(await (await get('site-logo')).text()).toBe(svg(100));

    // Website ohne Bild-Logo (nur Schriftzug): das Website-Symbol
    await refreshSiteLogo(s.db, SITE, site({ [SITE]: HEADER.replace(/<img[^>]*>/, 'blumio'), [`${SITE}favicon.svg`]: svg(20) }));
    expect(await (await get('site-logo')).text()).toBe(svg(20));
  });

  it('Link der Pocket-ID-Anmeldung: nur solange auf der Hauptdomain eine Website antwortet, die nicht CMX One ist', async () => {
    const s = await startServer({ publicOrigin: 'https://one.example.ch' });
    const target = async () => {
      const r = await fetch(`${s.url}/api/v1/site-logo/website`);
      return r.status === 200 ? r.text() : r.status;
    };
    expect(await target()).toBe(204);
    // auch ohne brauchbares Logo ist es eine Website
    await refreshSiteLogo(s.db, SITE, site({ [SITE]: '<h1>Hallo</h1>' }));
    expect(await target()).toBe(SITE);
    await expect(refreshSiteLogo(s.db, SITE, site({ [SITE]: 503 }))).rejects.toThrow();
    expect(await target()).toBe(204);
    // Hauptdomain leitet nur auf CMX One weiter
    const own = { ...site({}), get: async () => ({ url: 'https://one.example.ch/', status: 200, body: Buffer.from('<h1>CMX</h1>') }) };
    await refreshSiteLogo(s.db, SITE, own);
    expect(await target()).toBe(204);
  });

  it('Linkvorschau: Start und Anleitung mit Titel und Logo, interne Einträge verraten nichts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cmx-shell-'));
    await writeFile(join(dir, 'index.html'), '<!doctype html><head><title>CMX One</title></head><body><script src="/assets/a.js"></script></body>');
    const s = await startServer({ helpOrigin: 'https://help.example.ch', helpShell: join(dir, 'index.html') });
    const c = new Client(s.url);
    await c.login('admin');
    const api = c.api();
    const add = (title: string, isPublic: boolean) => api.knowledge.save({ data: { title, body: '<p>So geht "es" &amp; mehr.</p>', categoryId: null, keywords: '', public: isPublic, fileIds: [] } });
    const open = await add('E-Mail <einrichten> $& "neu"', true);
    const internal = await add('Geheim', false);
    const page = async (p: string) => (await fetch(`${s.url}/api/v1/help/page${p}`)).text();

    expect(await page('')).not.toContain('og:image');
    await refreshSiteLogo(s.db, SITE, site(FULL));
    const html = await page(`/${open.id}`);
    expect(html).toContain('<meta property="og:title" content="E-Mail &lt;einrichten&gt; $&amp; &quot;neu&quot;" />');
    expect(html).toContain('<meta property="og:description" content="So geht &quot;es&quot; &amp; mehr." />');
    expect(html).toContain(`<meta property="og:url" content="https://help.example.ch/${open.id}" />`);
    expect(html).toMatch(/<meta property="og:image" content="https:\/\/help\.example\.ch\/api\/v1\/help\/preview\.png\?v=[0-9a-f]{12}" \/>/);
    expect(html).toContain('<script src="/assets/a.js">');
    expect(html).not.toContain('CMX One');
    const img = await fetch(`${s.url}/api/v1/help/preview.png`);
    expect(img.headers.get('content-type')).toBe('image/png');
    for (const p of ['', '/', `/${internal.id}`, `/${randomUUID()}`, '/xx']) {
      const h = await page(p);
      expect(h, p).toContain('<title>Hilfe');
      expect(h).not.toContain('Geheim');
    }
  });
});
