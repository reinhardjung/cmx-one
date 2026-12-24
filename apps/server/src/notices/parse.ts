/**
 * Listen „Aktuelle Vorfälle“ und „Wochenrückblicke“ des BACS lesen (Regel 126). Je Eintrag stehen Datum, Überschrift und
 * Link in dieser Reihenfolge; übernommen werden nur diese drei. Passt etwas nicht zusammen, fällt der Eintrag weg –
 * lieber keine Meldung als eine mit falschem Titel oder Datum.
 */
export interface ParsedNotice {
  url: string;
  title: string;
  publishedOn: string;
}

const MONTHS = ['januar', 'februar', 'märz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'];
const NAMED: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', shy: '', laquo: '«', raquo: '»', ndash: '–', mdash: '—', hellip: '…', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', eacute: 'é', egrave: 'è', agrave: 'à' };
/** HTML-Zeichen (&nbsp; &amp; &#8211;) als normale Zeichen */
export const decode = (s: string) =>
  s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w{2,8}));/gi, (all, dec?: string, hex?: string, name?: string) => {
    if (name) return NAMED[name] ?? all;
    const cp = dec ? Number(dec) : parseInt(hex!, 16);
    return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
  });
const clean = (s: string) => decode(s).replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();

/** „18. November 2026“ oder „18.11.2026“ als ganzer Text → 2026-11-18 */
export function noticeDate(text: string): string | null {
  const m = /^(\d{1,2})\.\s*(?:(\d{1,2})\.|(\p{L}+))\s*(\d{4})$/u.exec(text);
  if (!m) return null;
  const month = m[2] ? Number(m[2]) : MONTHS.indexOf(m[3]!.toLowerCase()) + 1;
  const iso = `${m[4]}-${String(month).padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Nur eigentliche Meldungen des BACS: https, gleicher Name, eine Ebene unter /de/ */
function noticeUrl(href: string, page: string): string | null {
  try {
    const u = new URL(decode(href), page);
    if (u.origin !== new URL(page).origin || !/^\/de\/[\w-]{3,150}$/.test(u.pathname) || u.pathname === new URL(page).pathname) return null;
    return u.origin + u.pathname;
  } catch {
    return null;
  }
}

export function parseNotices(html: string, page: string): ParsedNotice[] {
  const body = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|template|noscript|svg)\b[\s\S]*?<\/\1\s*>/gi, '');
  const out = new Map<string, ParsedNotice>();
  let date: string | null = null;
  let title = '';
  let heading: string[] | null = null;
  /** Link, der gerade offen ist (ganze Karte oder Überschrift verlinkt) */
  let open: string | null = null;
  const take = (url: string) => {
    if (!out.has(url) && title.length <= 300) out.set(url, { url, title, publishedOn: date! });
    date = null;
    title = '';
  };
  for (const m of body.matchAll(/<(\/?)([a-z][a-z0-9]*)\b((?:"[^"]*"|'[^']*'|[^"'>])*)>|([^<]+)/gi)) {
    if (m[4] !== undefined) {
      if (heading) {
        heading.push(m[4]);
        continue;
      }
      const d = noticeDate(clean(m[4]));
      if (d) {
        date = d;
        title = '';
      }
      continue;
    }
    const tag = m[2]!.toLowerCase();
    if (/^h[2-6]$/.test(tag)) {
      if (!m[1]) heading = [];
      else if (heading) {
        // zweite Überschrift ohne neues Datum gehört nicht mehr zum Eintrag
        if (title) date = null;
        title = clean(heading.join(''));
        heading = null;
        if (open && date && title) take(open);
      }
    } else if (tag === 'a' && m[1]) {
      open = null;
    } else if (tag === 'a') {
      const href = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(m[3]!);
      const url = href ? noticeUrl(href[1] ?? href[2] ?? href[3]!, page) : null;
      open = url;
      if (url && date && title) take(url);
    }
  }
  return [...out.values()];
}
