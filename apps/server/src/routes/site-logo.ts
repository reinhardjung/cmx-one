/**
 * Logo der Hauptdomain (Regel 120), alles ohne Anmeldung und nur lesend:
 * - /api/v1/site-logo und /api/v1/help/logo: das Logo (?small=1: für schmale Stellen); 204, wenn keines bekannt ist
 * - /api/v1/site-logo/website: Adresse der Hauptdomain für das Logo der Pocket-ID-Anmeldung; 204, wenn dort keine Website läuft
 * - /api/v1/help/preview.png: Vorschaubild für weitergeleitete Links
 * - /api/v1/help/page[/<ID>]: Grundseite von help.<Domain> mit Titel, Beschreibung und Vorschaubild, damit Dienste wie
 *   WhatsApp, Teams oder Mail die Angaben ohne Skripte lesen können (Caddy leitet / und /<ID> hierher).
 */
import { readFile } from 'node:fs/promises';
import { helpEntryUrl, helpExcerpt, helpPageTitle } from '@cmx/contracts';
import type { AppDeps } from '../app';
import { UUID_RE } from '../engine/values';
import { RawResponse, type Router } from '../http/http';
import { loadSiteLogo, loadSmallLogo, mainSiteOnline, type StoredLogo } from '../site-logo';
import { helpTitle, helpUrl } from './knowledge';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function helpHead(o: { site: string; title: string; description: string; url: string; image: { url: string; width: number; height: number; type: string } | null }): string {
  const meta = (k: 'name' | 'property', n: string, v: string | number) => `<meta ${k}="${n}" content="${esc(String(v))}" />`;
  return [
    `<title>${esc(o.title)}</title>`,
    meta('name', 'description', o.description),
    meta('property', 'og:type', 'website'),
    meta('property', 'og:site_name', o.site),
    meta('property', 'og:title', o.title),
    meta('property', 'og:description', o.description),
    meta('property', 'og:url', o.url),
    ...(o.image
      ? [
          meta('property', 'og:image', o.image.url),
          meta('property', 'og:image:type', o.image.type),
          meta('property', 'og:image:width', o.image.width),
          meta('property', 'og:image:height', o.image.height),
          meta('name', 'twitter:card', 'summary_large_image'),
        ]
      : []),
  ].join('\n    ');
}

export function registerSiteLogoRoutes(r: Router, { db, config }: AppDeps): void {
  const image = (l: StoredLogo | null, extra: Record<string, string> = {}) =>
    l
      ? new RawResponse(
          200,
          {
            'Content-Type': l.mime,
            'Content-Length': String(l.content.length),
            'Cache-Control': 'public, max-age=3600',
            ...extra,
            // direkt geöffnet laufen auch in einem SVG keine Skripte
            'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox",
          },
          l.content,
        )
      : new RawResponse(204, { 'Cache-Control': 'public, max-age=60' }, null);
  for (const path of ['/api/v1/site-logo', '/api/v1/help/logo']) r.get(path, async (req) => image(req.query.get('small') ? await loadSmallLogo(db) : await loadSiteLogo(db, 'logo')), { public: true });
  r.get(
    '/api/v1/site-logo/website',
    async () => {
      const site = mainSiteOnline(db, config.publicOrigin);
      return new RawResponse(site ? 200 : 204, { ...(site ? { 'Content-Type': 'text/plain; charset=utf-8' } : {}), 'Cache-Control': 'public, max-age=60' }, site);
    },
    { public: true },
  );
  r.get('/api/v1/help/preview.png', async () => image(await loadSiteLogo(db, 'preview'), { 'Cross-Origin-Resource-Policy': 'cross-origin' }), { public: true });

  let shell: Promise<string> | null = null;
  const page = async (id: string | null) => {
    shell ??= readFile(config.helpShell, 'utf8');
    const html = await shell.catch((e) => {
      shell = null;
      throw e;
    });
    const base = helpUrl(config).replace(/\/$/, '');
    const site = await helpTitle(db);
    const entry =
      id && UUID_RE.test(id) ? ((await db.query('SELECT id::text, title, body FROM knowledge_entry WHERE id = $1 AND public AND deleted_at IS NULL AND NOT archived', [id])).rows[0] as { id: string; title: string; body: string } | undefined) : undefined;
    const preview = await loadSiteLogo(db, 'preview');
    const head = helpHead({
      site,
      title: entry ? entry.title : helpPageTitle(site),
      description: entry ? helpExcerpt(entry.body) : 'Anleitungen und Antworten auf häufige Fragen.',
      url: entry ? helpEntryUrl(base, entry.id) : `${base}/`,
      image: preview ? { url: `${base}/api/v1/help/preview.png?v=${preview.version}`, width: preview.width, height: preview.height, type: preview.mime } : null,
    });
    // Schutzköpfe der Seite selbst setzt Caddy; die strengen der API würden Skripte und Stile sperren
    const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'Content-Security-Policy': "frame-ancestors 'none'", 'Referrer-Policy': 'strict-origin-when-cross-origin' };
    return new RawResponse(200, headers, html.replace(/<title>[^<]*<\/title>/, () => head));
  };
  r.get('/api/v1/help/page', async () => page(null), { public: true });
  r.get('/api/v1/help/page/:id', async (req) => page(req.params.id!), { public: true });
}
