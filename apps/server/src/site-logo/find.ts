/**
 * Logo auf der Startseite einer Website finden (Regel 120). Reine Funktionen ohne Netz und ohne DOM: ein kleiner,
 * linearer Durchlauf über die Tags reicht für Kopfbereich, strukturierte Daten (JSON-LD) und Website-Symbole.
 */
export type LogoCandidate = { url: string } | { svg: string };
export interface LogoCandidates {
  /** Logo, beste Fundstelle zuerst */
  logos: LogoCandidate[];
  /** Website-Symbol (Favicon, Apple-Touch-Icon), bestes zuerst */
  icons: LogoCandidate[];
}

interface Tag {
  name: string;
  close: boolean;
  attrs: Record<string, string>;
  start: number;
  end: number;
}

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', '#38': '&', '#038': '&', '#39': "'", '#039': "'", '#34': '"', '#x2F': '/', '#47': '/' };
const decode = (v: string) => v.replace(/&(#?\w{1,6});/g, (all, k: string) => ENTITIES[k] ?? all);

function attributes(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of raw.matchAll(/([^\s=/"'>]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'>]+))?/g)) {
    const key = m[1]!.toLowerCase();
    if (!(key in out)) out[key] = decode((m[2] ?? '').replace(/^(["'])([\s\S]*)\1$/, '$2')).trim();
  }
  return out;
}

/** Tags der Reihe nach; Kommentare werden übersprungen, Inhalte von script/style nicht als HTML gelesen. */
function* tags(html: string): Generator<Tag> {
  const lower = html.toLowerCase();
  let i = 0;
  while ((i = html.indexOf('<', i)) >= 0) {
    if (html.startsWith('<!--', i)) {
      const e = html.indexOf('-->', i + 4);
      if (e < 0) return;
      i = e + 3;
      continue;
    }
    const m = /^<(\/?)([a-z][a-z0-9-]*)/i.exec(html.slice(i, i + 40));
    if (!m) {
      i++;
      continue;
    }
    // Ende des Tags; „>“ in Anführungszeichen zählt nicht
    let e = i + m[0].length;
    let quote = '';
    for (; e < html.length; e++) {
      const ch = html[e]!;
      if (quote) {
        if (ch === quote) quote = '';
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === '>') break;
    }
    if (e >= html.length) return;
    const name = m[2]!.toLowerCase();
    yield { name, close: m[1] === '/', attrs: m[1] ? {} : attributes(html.slice(i + m[0].length, e)), start: i, end: e + 1 };
    i = e + 1;
    if (!m[1] && (name === 'script' || name === 'style')) {
      const c = lower.indexOf(`</${name}`, i);
      if (c < 0) return;
      i = c;
    }
  }
}

/** Logo aus JSON-LD: { logo: "…" }, { logo: { url } } oder Verweis { logo: { "@id" } } */
function jsonLdLogos(text: string): string[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return [];
  }
  const nodes: Record<string, unknown>[] = [];
  const walk = (v: unknown, depth: number) => {
    if (depth > 8 || nodes.length > 2000 || !v || typeof v !== 'object') return;
    if (!Array.isArray(v)) nodes.push(v as Record<string, unknown>);
    for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(data, 0);
  const urlOf = (v: unknown): string | null => {
    if (typeof v === 'string') return v;
    if (Array.isArray(v)) return urlOf(v[0]);
    if (!v || typeof v !== 'object') return null;
    const o = v as Record<string, unknown>;
    const direct = o.url ?? o.contentUrl;
    if (typeof direct === 'string') return direct;
    const ref = nodes.find((n) => n !== o && n['@id'] === o['@id'] && (n.url ?? n.contentUrl));
    return ref ? urlOf({ url: ref.url ?? ref.contentUrl }) : null;
  };
  return nodes.filter((n) => n.logo).map((n) => urlOf(n.logo)).filter((u): u is string => !!u);
}

const LOGO = /logo|brand/i;

export function findLogos(html: string, pageUrl: string): LogoCandidates {
  let base = pageUrl;
  const abs = (v: string | undefined): string | null => {
    if (!v || /^data:/i.test(v)) return null;
    try {
      const u = new URL(v, base);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.href.replace(/^http:/, 'https:') : null;
    } catch {
      return null;
    }
  };
  const bare = (h: string) => h.replace(/^www\./, '');
  const isHome = (href: string | undefined): boolean => {
    if (href === undefined) return false;
    try {
      const u = new URL(href, base);
      return bare(u.host) === bare(new URL(pageUrl).host) && /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/?|index\.\w+)?$/i.test(u.pathname) && !u.search;
    } catch {
      return false;
    }
  };

  const ranked: { rank: number; c: LogoCandidate }[] = [];
  const icons: { rank: number; c: LogoCandidate }[] = [];
  let header = 0;
  let anchor: { home: boolean; logo: boolean } | null = null;
  let svg: { start: number; logo: boolean } | null = null;
  for (const t of tags(html)) {
    if (svg) {
      // eingebettetes SVG am Stück übernehmen
      if (t.name === 'svg' && t.close) {
        const raw = html.slice(svg.start, t.end);
        if (header > 0 && (anchor?.logo || svg.logo) && raw.length < 200_000) ranked.push({ rank: 1, c: { svg: raw } });
        svg = null;
      }
      continue;
    }
    const a = t.attrs;
    const hint = `${a.class ?? ''} ${a.id ?? ''} ${a['aria-label'] ?? ''}`;
    if (t.name === 'header') header = Math.max(0, header + (t.close ? -1 : 1));
    else if (t.name === 'base' && a.href) base = abs(a.href) ?? base;
    else if (t.name === 'a') anchor = t.close ? null : { home: isHome(a.href), logo: isHome(a.href) || LOGO.test(hint) };
    else if (t.name === 'svg' && !t.close) svg = { start: t.start, logo: LOGO.test(hint) };
    else if (t.name === 'img' && !t.close) {
      const url = abs(a.src) ?? abs(a['data-src'] || a['data-lazy-src']);
      const named = LOGO.test(`${hint} ${a.alt ?? ''} ${url?.split('/').pop() ?? ''}`) || (!!anchor?.logo && !anchor.home);
      // im Kopf: Logo oder Bild mit Link zur Startseite; sonst nur beides zusammen (keine Logos von Kunden und Partnern)
      if (url && header > 0 && (named || anchor?.home)) ranked.push({ rank: named ? 0 : 1, c: { url } });
      else if (url && named && anchor?.home) ranked.push({ rank: 2, c: { url } });
    } else if (t.name === 'script' && !t.close && /^application\/ld\+json/i.test(a.type ?? '')) {
      const end = html.indexOf('</', t.end);
      const stop = html.toLowerCase().indexOf('</script', end < 0 ? t.end : end);
      for (const l of stop < 0 ? [] : jsonLdLogos(html.slice(t.end, stop))) {
        const url = abs(l);
        if (url) ranked.push({ rank: 3, c: { url } });
      }
    } else if (t.name === 'link' && !t.close && a.href) {
      const rel = (a.rel ?? '').toLowerCase().split(/\s+/);
      const url = abs(a.href);
      if (!url || !rel.some((r) => r === 'icon' || r.startsWith('apple-touch-icon'))) continue;
      const vector = /svg/i.test(a.type ?? '') || /\.svg(?:$|\?)/i.test(url);
      const size = Number(/^(\d+)x/i.exec(a.sizes ?? '')?.[1] ?? 0);
      icons.push({ rank: vector ? 0 : rel.includes('icon') && size < 96 ? 1000 - size : 500 - Math.min(size || 180, 499), c: { url } });
    }
  }
  const unique = (list: { rank: number; c: LogoCandidate }[]) => {
    const seen = new Set<string>();
    return list
      .sort((x, y) => x.rank - y.rank)
      .map((x) => x.c)
      .filter((c) => {
        const k = 'url' in c ? c.url : c.svg;
        return !seen.has(k) && !!seen.add(k);
      })
      .slice(0, 4);
  };
  return { logos: unique(ranked), icons: unique(icons) };
}
