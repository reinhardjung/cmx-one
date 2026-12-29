/** SiteScan (Regel 160): Filter vor Chromium und eine echte Messung gegen eine erfundene Bäckerei auf diesem Rechner */
import { createServer, get, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { allowedTarget, startFilterProxy } from '../../apps/server/src/sitescan/filter-proxy';
import { measureSite } from '../../apps/server/src/sitescan/measure';
import { chromiumPath } from '../../apps/server/src/wordpress/visual';

const page = (title: string, body: string) => `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><meta name="description" content="Brot und Kuchen aus Musterdorf, jeden Morgen frisch gebacken und geliefert."></head><body>${body}</body></html>`;
const HOME = page(
  'Bäckerei Beispiel, Brot aus Musterdorf',
  `<div id="cookie-banner" style="position:fixed;bottom:0">Wir verwenden Cookies aus Zürich</div>
   <h1>Frisches Brot aus Musterdorf</h1><p>Wir backen und liefern Brot für Firmen und Familien.</p>
   <nav><a href="/kontakt">Kontakt</a> <a href="/preise">Preise</a> <a href="http://169.254.169.254/latest">Intern</a></nav>
   <div style="height:3000px"></div><p>Newsletter: Neuigkeiten einmal im Monat.</p>
   <img src="http://127.0.0.1:PORT/geheim.png" alt="">
   <script async src="https://www.googletagmanager.com/gtag/js?id=G-TEST12345"></script>`,
);
let site: Server;
let port = 0;
const hits: string[] = [];

beforeAll(async () => {
  site = createServer((req, res) => {
    hits.push(`${req.headers.host}${req.url}`);
    res.setHeader('content-type', 'text/html; charset=utf-8');
    if (req.url === '/') return res.end(HOME.replace('PORT', String(port)));
    if (req.url === '/kontakt') return res.end(page('Kontakt', '<h1>Kontakt</h1><form><input name="name"><input type="email"><textarea></textarea></form>'));
    if (req.url === '/preise') return res.end(page('Preise', '<h1>Preise</h1><p>Brotabo ab CHF 39.– im Monat</p>'));
    res.statusCode = 404;
    res.end('nichts');
  });
  await new Promise<void>((ok) => site.listen(0, '127.0.0.1', ok));
  port = (site.address() as AddressInfo).port;
});
afterAll(() => new Promise((ok) => site.close(ok)));

const viaProxy = (proxy: number, url: string) =>
  new Promise<number>((ok, fail) => get({ host: '127.0.0.1', port: proxy, path: url, headers: { host: new URL(url).host } }, (r) => (r.resume(), ok(r.statusCode!))).on('error', fail));
const tunnel = (proxy: number, target: string) =>
  new Promise<string>((ok, fail) => {
    const s = connect(proxy, '127.0.0.1', () => s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`));
    s.once('data', (d) => (ok(String(d).split('\r\n')[0]!), s.destroy())).on('error', fail);
  });

describe('Filter', () => {
  it('erlaubt nur Port 80 und 443 und nur öffentliche Adressen', () => {
    for (const [h, p] of [['127.0.0.1', 443], ['10.0.0.5', 80], ['[::1]', 443], ['169.254.169.254', 80], ['192.168.1.1', 443], ['muster.ch', 22], ['muster.ch', 8080], ['localhost', 443], ['app', 80], ['db', 443], ['[::ffff:127.0.0.1]', 443]] as const) expect(allowedTarget(h, p), h).toBeNull();
    expect(allowedTarget('muster.ch', 443)).toEqual({ host: 'muster.ch', port: 443 });
    expect(allowedTarget('9.9.9.9', 443)).toEqual({ host: '9.9.9.9', port: 443 });
  });
  it('lehnt interne Ziele ab, auch wenn ein Name dorthin zeigt', async () => {
    const p = await startFilterProxy();
    try {
      expect(await viaProxy(p.port, `http://127.0.0.1:${port}/`)).toBe(403);
      expect(await viaProxy(p.port, 'http://localhost/')).toBe(403);
      // ein Name, der auf 127.0.0.1 zeigt
      expect(await viaProxy(p.port, 'http://localhost./')).toBe(502);
      expect(await tunnel(p.port, '127.0.0.1:443')).toContain('403');
      expect(await tunnel(p.port, `muster.ch:${port}`)).toContain('403');
      expect(await tunnel(p.port, '127.1:443')).toContain('502');
    } finally {
      await p.close();
    }
  });
});

describe.skipIf(!chromiumPath())('Messung', () => {
  it('sagt klar, wenn eine Website nicht erreichbar ist oder ins interne Netz führt', async () => {
    await expect(measureSite('localhost.example', () => undefined, AbortSignal.timeout(60_000), { target: () => null })).rejects.toThrow('nicht erreichbar');
  }, 60_000);

  it('liest Startseite und Unterseiten, misst und lässt nichts am Filter vorbei', async () => {
    const steps: string[] = [];
    const denied: string[] = [];
    const r = await measureSite('baeckerei-beispiel.example', (s) => steps.push(s), AbortSignal.timeout(150_000), {
      target: (host, p) => (host === 'baeckerei-beispiel.example' && p === 80 ? { host: '127.0.0.1', port } : (denied.push(`${host}:${p}`), null)),
    });
    expect(r.url).toBe('http://baeckerei-beispiel.example/');
    expect(r.reading.firstScreen).toContain('Frisches Brot aus Musterdorf');
    expect(r.reading.firstScreen).not.toMatch(/Newsletter|Cookies/);
    expect(r.reading.pages.map((p) => p.path)).toEqual(['/', '/kontakt', '/preise']);
    expect(r.reading.pages[0]!.text).toContain('Newsletter');
    expect(r.reading.order).toBe('Formular auf /kontakt');
    expect(r.trackers).toEqual(['Google Analytics']);
    for (const m of [r.measures.phone, r.measures.desktop]) {
      for (const v of Object.values(m.scores)) expect(v).toBeGreaterThan(50);
      expect(m.metrics.lcp).toBeGreaterThan(0);
      for (const v of Object.values(m.metrics)) expect(v).toBeGreaterThanOrEqual(0);
    }
    expect(r.findings.find((f) => f.title === 'Sichere Verbindung')!.ok).toBe(false);
    expect(r.findings.find((f) => f.title === 'Titel')!.ok).toBe(true);
    // der direkte Verweis auf 127.0.0.1 kam beim Filter an und nicht beim Server
    expect(denied).toContain(`127.0.0.1:${port}`);
    expect(hits.some((h) => h.includes('geheim'))).toBe(false);
    expect(steps.at(-1)).toContain('Computer');
  }, 180_000);
});
