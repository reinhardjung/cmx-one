/**
 * Kundenseite zu einem Artikel oder Gerät (27.12.2026, Reiny, Regel 148): Adresse des QR-Aufklebers und fertiges HTML ohne
 * JavaScript. Öffentlich steht nur, was hier in ArticlePageView vorkommt – nie Preise, Lieferanten, Notizen oder Kunden.
 */
import type { FieldError, Id } from './common';
import type { Article, ArticleLink } from './domain';
import { CARD_COLOR, inkOn } from './business-card';

/** Adresse eines Artikels, die auf den Aufkleber kommt; code null = der Artikel hat keine Nummer */
export interface ArticlePageCode {
  id: Id;
  code: string | null;
  url: string | null;
}

/** Zeichen in /artikel/<Code> und /geraet/<Code>; gleich in deploy/Caddyfile und Migration 0167 */
export const ARTICLE_CODE_RE = /^[A-Za-z0-9]([A-Za-z0-9._-]{0,78}[A-Za-z0-9])?$/;
/** Artikelnummer als Teil der Adresse: „AB/12 grün“ → AB-12-gruen; Gross/klein bleibt für die Lesbarkeit */
export function articleCode(number: string): string {
  return number
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[._-]+/, '')
    .slice(0, 70)
    .replace(/[._-]+$/, '');
}
/** Nummer auf dem Aufkleber: Der Aufkleber gilt für den ganzen Artikel, darum die Hauptnummer; bei nur einer Variante deren Nummer */
export const articleLabelNumber = (a: Pick<Article, 'number'> & { variants: { number: string }[] }): string => ((a.variants.length === 1 && a.variants[0]!.number.trim()) || a.number || a.variants[0]?.number || '').trim();

/* ------------------------------------------------------------------------------------------ Geräte */
export const DEVICE_PAGE_RE = /^(INV-\d{5,8})-([0-9a-f]{12})$/i;
/** Adresse auf dem Etikett eines Geräts: lesbare Inventarnummer für den Scanner, dahinter der nicht erratbare Teil */
export const devicePageUrl = (origin: string, i: { inventoryNumber: string; pageKey: string }) => `${origin.replace(/\/$/, '')}/geraet/${i.inventoryNumber}-${i.pageKey}`;

/* ------------------------------------------------------------------------------------------ Links am Artikel */
export const ARTICLE_LINKS_MAX = 50;
export function articleLinkIssues(links: ArticleLink[] | undefined): FieldError[] {
  const e: FieldError[] = [];
  if ((links?.length ?? 0) > ARTICLE_LINKS_MAX) e.push({ field: 'links', message: `Höchstens ${ARTICLE_LINKS_MAX} Links.` });
  links?.forEach((l, i) => {
    if (l.title.length > 200) e.push({ field: `links.${i}.title`, message: 'Höchstens 200 Zeichen.' });
    let ok = false;
    try {
      ok = /^https?:$/.test(new URL(l.url).protocol) && l.url.length <= 2000;
    } catch {
      /* ungültig */
    }
    if (!ok) e.push({ field: `links.${i}.url`, message: 'Adresse mit https:// eingeben.' });
  });
  return e;
}
export const articleLinkTitle = (l: Pick<ArticleLink, 'title' | 'url'>): string => {
  if (l.title.trim()) return l.title.trim();
  try {
    return new URL(l.url).hostname.replace(/^www\./, '');
  } catch {
    return l.url;
  }
};
/** Eingetippte Adresse ohne https:// ergänzen */
export const articleLinkUrl = (raw: string): string => {
  const t = raw.trim();
  return !t || /^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`;
};

/* ------------------------------------------------------------------------------------------ Hilfe anfordern */
export interface ArticleHelpInput {
  name: string;
  email: string;
  phone: string;
  message: string;
}
export const HELP_MAX = { name: 120, email: 254, phone: 40, message: 4000 } as const;

/* ------------------------------------------------------------------------------------------ Seite */
export interface ArticlePageView {
  title: string;
  number: string;
  /** bereinigtes HTML (sanitizeRichText) */
  description: string;
  company: string;
  image: boolean;
  logo: boolean;
  files: { id: Id; name: string; mimeType: string; sizeBytes: number }[];
  links: { title: string; url: string }[];
  /** einzelnes Gerät; Kauf und Garantie nur, wenn es verkauft ist */
  device: { serialNumber: string; boughtOn: string | null; warrantyUntil: string | null } | null;
}

const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const ICON = {
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h6',
  link: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM5.6 5.6l3.6 3.6M14.8 14.8l3.6 3.6M18.4 5.6l-3.6 3.6M9.2 14.8l-3.6 3.6',
} as const;
const svg = (k: keyof typeof ICON) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[k]}"/></svg>`;

const CSS = `:root{color-scheme:light;--bg:#eef1f5;--card:#fff;--text:#15191f;--sub:#5b6573;--line:#e4e8ee;--tile:#f0f3f7;--brand:${CARD_COLOR};--ink:${inkOn(CARD_COLOR)};--bad:#b42318}
@media(prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#0e1116;--card:#191e26;--text:#f1f4f8;--sub:#a3adba;--line:#2b323d;--tile:#252c37;--bad:#ff9b8f}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:var(--bg);color:var(--text);font:16px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;-webkit-text-size-adjust:100%}
main{max-width:480px;margin:0 auto;padding:16px 16px 32px}
.card{background:var(--card);border-radius:24px;overflow:hidden;box-shadow:0 8px 30px rgba(15,23,42,.1)}
.band{background:var(--brand);color:var(--ink);font-weight:700;font-size:17px;padding:13px 20px;min-height:52px;display:flex;align-items:center}
.logo{background:#fff;border-radius:10px;padding:6px 10px;display:flex}.logo img{max-height:30px;max-width:170px;display:block;object-fit:contain}
.pic{background:#fff;display:block;width:100%;max-height:260px;object-fit:contain}
.body{padding:18px 20px 22px}
h1{font-size:25px;line-height:1.2;margin:0;letter-spacing:-.01em;overflow-wrap:anywhere}
h2{font-size:16px;margin:0 0 6px}
.sub{color:var(--sub);margin:3px 0 0;font-size:15px}
.text{margin-top:12px;overflow-wrap:anywhere}.text>:first-child{margin-top:0}.text>:last-child{margin-bottom:0}.text a{color:inherit}.text img{max-width:100%}
.dev{background:var(--tile);border-radius:14px;padding:12px 16px;margin-top:14px}
dl{display:grid;grid-template-columns:auto auto;gap:4px 12px;margin:0;font-size:15px}dt{color:var(--sub)}dd{margin:0;text-align:right;font-weight:600;overflow-wrap:anywhere}
.btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;margin:18px 0 8px;min-height:52px;border-radius:15px;background:var(--brand);color:var(--ink);font:inherit;font-weight:650;font-size:17px;text-decoration:none;border:1px solid var(--line);cursor:pointer}
svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;flex:none}
ul.rows{list-style:none;margin:0;padding:0}
.rows a{display:flex;align-items:center;gap:14px;padding:10px 0;color:inherit;text-decoration:none}
.rows li+li{border-top:1px solid var(--line)}
.ic{width:40px;height:40px;border-radius:12px;background:var(--tile);display:grid;place-items:center;flex:none}
.rows small{display:block;color:var(--sub);font-size:13px}.rows span span{overflow-wrap:anywhere}
.staff{text-align:center;margin:18px 0 0;font-size:14px}.staff a{color:var(--sub);display:inline-block;padding:8px}
.note{background:#fff4d6;color:#5c4400;padding:10px 20px;font-size:14px}
label{display:block;font-size:14px;font-weight:600;margin-top:14px}
input,textarea{display:block;width:100%;margin-top:5px;padding:12px;border-radius:12px;border:1px solid var(--line);background:var(--card);color:inherit;font:inherit}
textarea{min-height:130px;resize:vertical}.x{position:absolute;left:-9999px}.err{color:var(--bad);margin:14px 0 0}
a:focus-visible,button:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid var(--text);outline-offset:2px}
.gone{padding:48px 24px 28px;text-align:center}.gone h1{font-size:22px}`;

/** Rahmen der öffentlichen Seiten (Artikel, Gerät, Rechnung) */
export const publicPage = (title: string, body: string, o: { css?: string; script?: string } = {}) =>
  `<!doctype html><html lang="de-CH"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow,noarchive"><meta name="format-detection" content="telephone=no"><title>${html(title)}</title><style>${CSS}${o.css ?? ''}</style></head><body><main><div class="card">${body}</div></main>${o.script ? `<script>${o.script}</script>` : ''}</body></html>`;

const sizeText = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const dateText = (iso: string) => iso.slice(0, 10).split('-').reverse().join('.');
const band = (v: ArticlePageView, base: string) => `<div class="band">${v.logo ? `<span class="logo"><img src="${html(base)}/logo" alt="${html(v.company || 'Logo')}"></span>` : html(v.company)}</div>`;
const staff = (base: string) => `<p class="staff"><a href="${html(base)}?cmx=1">Mitarbeitende: in CMX öffnen</a></p>`;
/** Dateiname ohne Endung, Art und Grösse darunter */
const fileRow = (f: ArticlePageView['files'][number], base: string) => {
  const m = /^(.+)\.([A-Za-z0-9]{1,5})$/.exec(f.name);
  return `<li><a href="${html(base)}/datei/${f.id}"><span class="ic">${svg('file')}</span><span><span>${html(m?.[1] ?? f.name)}</span><small>${html([m?.[2]?.toUpperCase(), sizeText(f.sizeBytes)].filter(Boolean).join(', '))}</small></span></a></li>`;
};

/** Seite für Kunden. base: Adresse der Seite (/artikel/<Code> oder /geraet/<Code>); draft: Vorschau, noch nicht eingeschaltet; help: false = ohne „Hilfe anfordern“ (keine Tickets auf diesem Server) */
export function articlePageHtml(v: ArticlePageView, o: { base: string; draft?: boolean; help?: boolean }): string {
  const dev = v.device;
  const facts = dev ? ([['Seriennummer', dev.serialNumber], ['Gekauft am', dev.boughtOn && dateText(dev.boughtOn)], ['Garantie bis', dev.warrantyUntil && dateText(dev.warrantyUntil)]] as const).filter(([, x]) => x) : [];
  const rows = [
    ...v.files.map((f) => fileRow(f, o.base)),
    ...v.links.map((l) => `<li><a href="${html(l.url)}" rel="noopener noreferrer nofollow"><span class="ic">${svg('link')}</span><span><span>${html(articleLinkTitle(l))}</span><small>Website</small></span></a></li>`),
  ];
  return publicPage(
    [v.title, v.company].filter(Boolean).join(' · '),
    `${o.draft ? '<div class="note">Vorschau: Die Kundenseite ist noch ausgeschaltet. Nur Angemeldete sehen sie.</div>' : ''}${band(v, o.base)}${v.image ? `<img class="pic" src="${html(o.base)}/bild" alt="">` : ''}<div class="body"><h1>${html(v.title)}</h1>${v.number ? `<p class="sub">Artikel ${html(v.number)}</p>` : ''}${
      facts.length ? `<section class="dev"><h2>Dein Gerät</h2><dl>${facts.map(([k, x]) => `<dt>${k}</dt><dd>${html(x as string)}</dd>`).join('')}</dl></section>` : ''
    }${v.description ? `<div class="text">${v.description}</div>` : ''}${o.help === false ? '' : `<a class="btn" href="${html(o.base)}/hilfe">${svg('help')}Hilfe anfordern</a>`}${rows.length ? `<ul class="rows">${rows.join('')}</ul>` : ''}${staff(o.base)}</div>`,
  );
}

/** Formular „Hilfe anfordern“. stamp: vom Server signierter Zeitpunkt gegen automatische Einsendungen */
export function articleHelpHtml(v: ArticlePageView, o: { base: string; stamp: string; error?: string; values?: ArticleHelpInput }): string {
  const x = o.values ?? { name: '', email: '', phone: '', message: '' };
  const field = (name: 'name' | 'email' | 'phone', label: string, type: string, auto: string, req = false) =>
    `<label>${label}<input name="${name}" type="${type}" autocomplete="${auto}" maxlength="${HELP_MAX[name]}" value="${html(x[name])}"${req ? ' required' : ''}></label>`;
  return publicPage(
    `Hilfe zu ${v.title}`,
    `${band(v, o.base)}<div class="body"><h1>Hilfe anfordern</h1><p class="sub">${html([v.title, v.device?.serialNumber && `Seriennummer ${v.device.serialNumber}`].filter(Boolean).join(', '))}</p>${o.error ? `<p class="err" role="alert">${html(o.error)}</p>` : ''}<form method="post" action="${html(o.base)}/hilfe">${field('name', 'Dein Name', 'text', 'name', true)}${field('email', 'E-Mail', 'email', 'email', true)}${field('phone', 'Telefon (freiwillig)', 'tel', 'tel')}<label>Worum geht es?<textarea name="message" maxlength="${HELP_MAX.message}" required>${html(x.message)}</textarea></label><div class="x" aria-hidden="true"><label>Bitte leer lassen<input name="_falle" tabindex="-1" autocomplete="off"></label></div><input type="hidden" name="_t" value="${html(o.stamp)}"><button class="btn" type="submit">Absenden</button></form><p class="staff"><a href="${html(o.base)}">Zurück</a></p></div>`,
  );
}
export const articleHelpDoneHtml = (v: ArticlePageView, o: { base: string }): string =>
  publicPage('Anfrage gesendet', `${band(v, o.base)}<div class="gone"><h1>Danke, deine Anfrage ist angekommen</h1><p class="sub">Wir melden uns bei dir.</p><p class="staff"><a href="${html(o.base)}">Zurück zu ${html(v.title)}</a></p></div>`);
export const articleGoneHtml = (base?: string): string =>
  publicPage('Seite nicht verfügbar', `<div class="gone"><h1>Zu diesem Code gibt es keine Seite</h1><p class="sub">Der Code ist nicht mehr gültig oder die Seite ist ausgeschaltet.</p>${base ? staff(base) : ''}</div>`);
export const articleBusyHtml = (base: string): string =>
  publicPage('Bitte später erneut versuchen', `<div class="gone"><h1>Gerade kommen zu viele Anfragen</h1><p class="sub">Bitte versuche es in einigen Minuten noch einmal.</p><p class="staff"><a href="${html(base)}">Zurück</a></p></div>`);
