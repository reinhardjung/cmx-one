/** SiteScan (Regel 160): reine Auswertung dessen, was der Browser von einer Website gelesen hat. Ohne Netz und Browser prüfbar. */
import { SITESCAN_SEO, type SitescanFinding, type SitescanMeasure, type SitescanReading } from '@cmx/contracts';

/** Rohdaten einer Seite, siehe PAGE_SCRIPT */
export interface RawPage {
  url: string;
  title: string;
  lang: string;
  description: string;
  robots: string;
  ogTitle: string;
  ogImage: string;
  h1: string[];
  firstScreen: string;
  text: string;
  links: { href: string; text: string }[];
  /** eingebettete Seiten */
  frames: string[];
  forms: { password: boolean; search: boolean; textarea: boolean; email: boolean; fields: number }[];
  cart: boolean;
}

export const TEXT_MAX = 20_000;

/**
 * Läuft in der fremden Seite und liest nur. Cookie-Hinweise zählen nicht zum Inhalt. Der erste Bildschirm ist, was ohne
 * Scrollen im Bild liegt; beim ganzen Text zählen auch zugeklappte Menüs und Antworten.
 */
export const PAGE_SCRIPT = `(() => {
  const cut = (s, n) => String(s || '').replace(/\\s+/g, ' ').trim().slice(0, n);
  const banner = /cookie|consent|cmplz|borlabs|usercentrics|onetrust|didomi|klaro|gdpr|dsgvo/i;
  const skipTag = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'IFRAME', 'OPTION', 'TEXTAREA']);
  const skipped = new Map();
  const skip = (el) => {
    if (!el || el === document.body || el === document.documentElement) return false;
    if (skipped.has(el)) return skipped.get(el);
    let r = skipTag.has(el.tagName.toUpperCase());
    if (!r && banner.test((el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '') + ' ' + el.tagName)) {
      const p = getComputedStyle(el).position;
      r = p === 'fixed' || p === 'sticky' || el.getAttribute('role') === 'dialog' || el.tagName.includes('-');
    }
    r = r || skip(el.parentElement);
    skipped.set(el, r);
    return r;
  };
  const block = (el) => { while (el && el !== document.body && getComputedStyle(el).display.startsWith('inline')) el = el.parentElement; return el; };
  const all = [], first = [];
  let size = 0, lastAll = null, lastFirst = null, seen = 0;
  const push = (list, last, b, s) => { list.push((list.length ? (last === b ? ' ' : '\\n') : '') + s); };
  if (document.body) {
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode()) && size < ${TEXT_MAX} && seen++ < 20000;) {
      const s = cut(n.data, 2000), el = n.parentElement;
      if (!s || skip(el)) continue;
      const b = block(el);
      push(all, lastAll, b, s); lastAll = b; size += s.length + 1;
      const range = document.createRange(); range.selectNodeContents(n);
      const r = range.getBoundingClientRect();
      if (r.width > 1 && r.height > 1 && r.top + r.height / 2 >= 0 && r.top + r.height / 2 < innerHeight && r.right > 0 && r.left < innerWidth && getComputedStyle(el).visibility !== 'hidden') { push(first, lastFirst, b, s); lastFirst = b; }
    }
  }
  const meta = (q) => cut(document.querySelector(q)?.getAttribute('content'), 500);
  const buttons = [...document.querySelectorAll('button, a, input[type=submit]')].slice(0, 3000);
  return {
    url: location.href,
    title: cut(document.title, 300),
    lang: cut(document.documentElement.getAttribute('lang'), 20),
    description: meta('meta[name="description" i]'),
    robots: meta('meta[name="robots" i]'),
    ogTitle: meta('meta[property="og:title"]'),
    ogImage: meta('meta[property="og:image"]'),
    h1: [...document.querySelectorAll('h1')].slice(0, 20).map((h) => cut(h.textContent, 200)).filter(Boolean),
    firstScreen: first.join('').slice(0, 5000),
    text: all.join('').slice(0, ${TEXT_MAX}),
    links: [...document.querySelectorAll('a[href]')].slice(0, 500).map((a) => ({ href: String(a.href).slice(0, 500), text: cut(a.textContent || a.getAttribute('aria-label'), 100) })),
    frames: [...document.querySelectorAll('iframe')].slice(0, 50).map((f) => String(f.src || f.dataset.src || '').slice(0, 500)).filter(Boolean),
    forms: [...document.querySelectorAll('form')].slice(0, 50).map((f) => ({
      password: !!f.querySelector('input[type=password]'),
      search: f.getAttribute('role') === 'search' || !!f.querySelector('input[type=search], input[name=s], input[name=q]'),
      textarea: !!f.querySelector('textarea'),
      email: !!f.querySelector('input[type=email], input[type=tel], input[name*=mail i]'),
      fields: f.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]), textarea, select').length,
    })),
    cart: buttons.some((b) => /in den (warenkorb|korb)|jetzt kaufen|add to cart|zum warenkorb/i.test(cut(b.textContent || b.value || b.getAttribute('aria-label'), 80))),
  };
})()`;

const pathOf = (url: string) => {
  try {
    return decodeURI(new URL(url).pathname).slice(0, 120);
  } catch {
    return '/';
  }
};
const bareHost = (h: string) => h.toLowerCase().replace(/^www\./, '');

/** Unterseiten, die für die vier Fragen am meisten sagen; je Thema eine, dann weitere */
const TOPICS = [
  /kontakt|anfrage|offerte|contact|devis/i,
  /preis|tarif|abo\b|abos\b|kosten|price|pricing/i,
  /shop|produkte|store|sortiment/i,
  /termin|buch(en|ung)|reserv|booking/i,
  /gratis|kostenlos|check|ratgeber|download|vorlage|tipps/i,
  /angebot|leistung|service|dienst|wartung/i,
];
export function chooseLinks(home: RawPage, max: number): string[] {
  const here = new URL(home.url);
  const seen = new Set([pathOf(home.url).replace(/\/+$/, '')]);
  const links: { url: string; hay: string }[] = [];
  for (const l of home.links) {
    let u: URL;
    try {
      u = new URL(l.href);
    } catch {
      continue;
    }
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || bareHost(u.hostname) !== bareHost(here.hostname) || u.port !== here.port) continue;
    if (/\.(pdf|jpe?g|png|webp|gif|svg|zip|docx?|xlsx?|mp4|ics|vcf)$/i.test(u.pathname) || /logout|abmelden|add-to-cart/i.test(u.href)) continue;
    const key = pathOf(u.href).replace(/\/+$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    u.hash = '';
    links.push({ url: u.href, hay: `${key} ${l.text}` });
  }
  const out: string[] = [];
  for (const t of TOPICS) {
    const hit = links.find((l) => t.test(l.hay) && !out.includes(l.url));
    if (hit && out.length < max) out.push(hit.url);
  }
  return out;
}

const BOOKING = /(?:^|\.)(calendly\.com|cal\.com|bookings\.cloud\.microsoft|outlook\.office365\.com|outlook\.office\.com|simplybook\.(?:me|it)|onedoc\.ch|treatwell\.ch|localina\.com|foratable\.com|lunchgate\.ch|aleno\.me|opentable\.(?:com|de)|typeform\.com|jotform\.com|tally\.so|forms\.gle|forms\.office\.com|calendar\.app\.google|salonkee\.ch|booking\.com)$/i;
const bookingHost = (url: string): string => {
  try {
    const u = new URL(url);
    if (u.hostname === 'docs.google.com' && u.pathname.startsWith('/forms/')) return u.hostname;
    return BOOKING.test(u.hostname) ? bareHost(u.hostname) : '';
  } catch {
    return '';
  }
};
/** Anmeldung, Suche und reiner Newsletter sind kein Weg zum Kauf */
const isOrderForm = (f: RawPage['forms'][number]) => !f.password && !f.search && (f.textarea || (f.email && f.fields >= 3));

/** Weg zum Kaufen, Buchen oder Anfragen; '' = keiner gefunden */
export function orderPath(pages: RawPage[]): string {
  for (const [i, p] of pages.entries()) {
    const where = i ? `auf ${pathOf(p.url)}` : 'auf der Startseite';
    if (p.cart) return `Shop ${where}`;
    if (p.forms.some(isOrderForm)) return `Formular ${where}`;
    const b = [...p.frames, ...p.links.map((l) => l.href)].map(bookingHost).find(Boolean);
    if (b) return `Buchen oder Anfragen über ${b}, ${where}`;
  }
  return '';
}

const TRACKERS: [string, RegExp][] = [
  ['Google Analytics', /google-analytics\.com|analytics\.google\.com|googletagmanager\.com\/gtag\/js\?id=G|gtag\(\s*['"]config['"]\s*,\s*['"](?:G|UA)-/i],
  ['Google Tag Manager', /googletagmanager\.com\/gtm\.js|['"]GTM-[A-Z0-9]{4,}['"]/i],
  ['Matomo', /\/(?:matomo|piwik)\.(?:js|php)|cdn\.matomo\.cloud/i],
  ['Plausible', /plausible\.io\/js|\/js\/plausible[\w.-]*\.js|data-domain=[^>]{0,200}\/js\/script[\w.-]*\.js/i],
  ['Umami', /umami\.is\/script|\/umami(?:\.js|\/script)|data-website-id=/i],
  ['Fathom', /cdn\.usefathom\.com/i],
  ['Cloudflare Web Analytics', /static\.cloudflareinsights\.com/i],
  ['Microsoft Clarity', /clarity\.ms\/tag/i],
  ['Hotjar', /static\.hotjar\.com/i],
  ['Jetpack-Statistik', /stats\.wp\.com\/(?:e-|w\.js)/i],
  ['Meta-Pixel', /connect\.facebook\.net\/[\w/]*fbevents\.js/i],
];
/** aus dem Quelltext (auch wenn der Zähler erst nach der Zustimmung startet) und den geladenen Adressen */
export const findTrackers = (html: string, requests: string[]): string[] => {
  const hay = `${html}\n${requests.join('\n')}`.replace(/&amp;/g, '&');
  return TRACKERS.filter(([, re]) => re.test(hay)).map(([name]) => name);
};

/** `crawlable`: null = nicht gemessen, dann zählt nur die Angabe auf der Seite */
export function seoFindings(home: RawPage, crawlable: boolean | null): SitescanFinding[] {
  const f = (title: string, ok: boolean, detail: string): SitescanFinding => ({ area: 'seo', ok, title, detail });
  const blocked = crawlable === false || /\b(noindex|none)\b/i.test(home.robots);
  const https = home.url.startsWith('https:');
  const n = home.title.length;
  const d = home.description.length;
  return [
    f(SITESCAN_SEO.index, !blocked, blocked ? 'Die Seite ist für Suchmaschinen gesperrt.' : 'Suchmaschinen dürfen die Seite aufnehmen.'),
    f(SITESCAN_SEO.https, https, https ? 'Die Seite wird verschlüsselt übertragen.' : 'Die Seite wird unverschlüsselt übertragen, Browser warnen davor.'),
    f(SITESCAN_SEO.title, n >= 10 && n <= 70, !n ? 'Es fehlt ein Titel.' : n < 10 ? `«${home.title}» ist sehr kurz.` : n > 70 ? `«${home.title.slice(0, 90)}» ist zu lang, Google kürzt ihn.` : `«${home.title}»`),
    f(SITESCAN_SEO.description, d >= 50 && d <= 200, !d ? 'Es fehlt eine Beschreibung für die Google-Suche.' : d < 50 ? 'Die Beschreibung ist sehr kurz.' : d > 200 ? 'Die Beschreibung ist zu lang, Google kürzt sie.' : 'Vorhanden, Länge passt.'),
    f(SITESCAN_SEO.heading, home.h1.length > 0, home.h1.length ? `«${home.h1[0]!.slice(0, 120)}»` : 'Es fehlt eine Hauptüberschrift.'),
    f(SITESCAN_SEO.language, !!home.lang, home.lang ? 'Die Sprache der Seite ist angegeben.' : 'Die Sprache der Seite ist nicht angegeben.'),
    f(SITESCAN_SEO.preview, !!home.ogTitle && !!home.ogImage, home.ogTitle && home.ogImage ? 'Geteilte Links zeigen Titel und Bild.' : home.ogImage ? 'Beim Teilen fehlt der Titel.' : 'Beim Teilen eines Links fehlt das Bild.'),
  ];
}

export const reading = (pages: RawPage[]): SitescanReading => ({ firstScreen: pages[0]!.firstScreen, pages: pages.map((p) => ({ path: pathOf(p.url), title: p.title, text: p.text })), order: orderPath(pages) });

/* ------------------------------------------------------------------ Messung */

/** Der gebrauchte Ausschnitt des Messergebnisses */
export interface Lhr {
  finalDisplayedUrl?: string;
  runtimeError?: { code: string; message: string };
  categories: Record<string, { score: number | null; auditRefs: { id: string; weight: number }[] } | undefined>;
  audits: Record<string, { score: number | null; scoreDisplayMode: string; title: string; displayValue?: string; numericValue?: number } | undefined>;
}
const HINTS_MAX = 8;
/** passt in die Spalten der Datenbank */
export const SITESCAN_MS_MAX = 999_999;
export const SITESCAN_CLS_MAX = 99;
/** „1.240 KiB“ → „1'240 KiB“, „4,6 s“ → „4.6 s“ */
const swiss = (s: string) => s.replace(/(\d)\.(?=\d{3}(?!\d))/g, "$1'").replace(/(\d),(\d)/g, '$1.$2');
const percent = (n: number | null | undefined) => (typeof n === 'number' && n >= 0 && n <= 1 ? Math.round(n * 100) : null);

export function measured(l: Lhr): SitescanMeasure & { crawlable: boolean | null; hints: SitescanFinding[] } {
  const c = l.categories;
  const metric = (id: string, max: number, round: (n: number) => number) => {
    const n = l.audits[id]?.numericValue;
    return typeof n === 'number' && n >= 0 ? Math.min(max, round(n)) : null;
  };
  const ms = (id: string) => metric(id, SITESCAN_MS_MAX, Math.round);
  const crawl = l.audits['is-crawlable']?.score;
  // Titel stehen schon bei SEO, reine Messwerte sind keine Hinweise
  const skip = new Set(['is-crawlable', 'document-title', 'meta-description', 'html-has-lang', 'first-contentful-paint', 'largest-contentful-paint', 'speed-index', 'total-blocking-time', 'cumulative-layout-shift', 'interactive', 'max-potential-fid', 'is-on-https']);
  const hints: { f: SitescanFinding; rank: number }[] = [];
  for (const [i, key] of (['performance', 'accessibility', 'best-practices', 'seo'] as const).entries()) {
    for (const ref of c[key]?.auditRefs ?? []) {
      const a = l.audits[ref.id];
      if (!a || skip.has(ref.id) || a.score === null || a.score >= 0.9 || !['binary', 'numeric', 'metricSavings'].includes(a.scoreDisplayMode)) continue;
      skip.add(ref.id);
      hints.push({ f: { area: 'hint', ok: false, title: a.title.replace(/[`<>]/g, '').slice(0, 200), detail: swiss(a.displayValue ?? '').slice(0, 200) }, rank: a.score * 10 - ref.weight + i / 10 });
    }
  }
  return {
    scores: { performance: percent(c.performance?.score), accessibility: percent(c.accessibility?.score), bestPractices: percent(c['best-practices']?.score), seo: percent(c.seo?.score) },
    metrics: { fcp: ms('first-contentful-paint'), lcp: ms('largest-contentful-paint'), tbt: ms('total-blocking-time'), cls: metric('cumulative-layout-shift', SITESCAN_CLS_MAX, (n) => Math.round(n * 1000) / 1000), si: ms('speed-index') },
    crawlable: crawl === null || crawl === undefined ? null : crawl > 0,
    hints: hints.sort((a, b) => a.rank - b.rank).slice(0, HINTS_MAX).map((h) => h.f),
  };
}
