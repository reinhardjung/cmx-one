/**
 * Altversion „RichText“ (Artikelbeschreibung): eng begrenzte HTML-Erlaubnisliste, gleich in Backend, Mock und UI.
 * Keine Skripte, Stile, Einbettungen oder entfernten Bilder; Links nur http/https, ohne Zugangsdaten.
 * Ohne DOM umgesetzt (läuft auch im Server), Ausgabe ist immer wohlgeformt.
 */

const ALLOWED = new Set(['p', 'br', 'strong', 'em', 'ul', 'ol', 'li', 'a', 'blockquote', 'pre', 'code']);
const RENAME: Record<string, string> = { b: 'strong', i: 'em', div: 'p', h1: 'p', h2: 'p', h3: 'p', h4: 'p', h5: 'p', h6: 'p' };
/** Inhalt wird mit entfernt */
const DROP = new Set(['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'svg', 'math', 'template', 'form', 'input', 'button', 'textarea', 'select', 'link', 'meta', 'base', 'img', 'video', 'audio', 'source', 'head', 'title', 'noscript', 'canvas', 'picture']);
/** Elemente ohne Endtag (dürfen keinen Überspringbereich öffnen) */
const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'base', 'embed', 'wbr', 'col', 'area', 'track', 'param']);
const MAX_DEPTH = 64;
const BLOCK = new Set(['p', 'ul', 'ol', 'blockquote', 'pre']);
export const RICH_TEXT_MAX = 200_000;

const escapeText = (s: string) => s.replace(/&(?!(?:#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Link erlaubt: http(s), Host vorhanden, keine Zugangsdaten, keine Steuer-/Leerzeichen. */
export function safeLink(href: string): boolean {
  if (!href || href.length > 4096 || /[\u0000- \u007f\\]/.test(href)) return false;
  const m = /^https?:\/\/([^/?#]+)/i.exec(href);
  return !!m && !m[1]!.includes('@') && m[1]!.length > 0;
}

function hrefOf(attrs: string): string {
  const m = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrs);
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').replace(/&amp;/g, '&').trim();
}

/** Klartext → HTML (Absätze bei Leerzeilen, Zeilenumbruch → <br>). */
export function plainTextToHtml(text: string): string {
  const t = text.replace(/\r\n?/g, '\n').trim();
  if (!t) return '';
  return t
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeAttr(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
}

/** Bereinigt HTML auf die Erlaubnisliste; Text ohne Markup wird als Klartext übernommen. */
export function sanitizeRichText(input: string | null | undefined): string {
  if (!input) return '';
  if (!/<[a-z!/]/i.test(input)) return plainTextToHtml(input);
  let out = '';
  const stack: string[] = [];
  let skip: string | null = null;
  let skipDepth = 0;
  const re = /<!--[\s\S]*?(?:-->|$)|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|([^<]+)|</g;
  for (const m of input.matchAll(re)) {
    const [whole, close, rawTag, attrs = '', text] = m;
    if (whole.startsWith('<!--')) continue;
    if (rawTag === undefined) {
      if (!skip) out += escapeText(text ?? '<');
      continue;
    }
    const tag0 = rawTag.toLowerCase();
    const selfClosing = /\/\s*$/.test(attrs) || VOID.has(tag0);
    if (skip) {
      if (tag0 === skip) {
        if (close) skipDepth--;
        else if (!selfClosing) skipDepth++;
        if (skipDepth <= 0) skip = null;
      }
      continue;
    }
    if (DROP.has(tag0)) {
      if (!close && !selfClosing) {
        skip = tag0;
        skipDepth = 1;
      }
      continue;
    }
    const tag = RENAME[tag0] ?? tag0;
    if (!ALLOWED.has(tag)) continue; // unbekanntes Element: Inhalt bleibt, Markierung fällt weg
    if (tag === 'br') {
      if (!close) out += '<br>';
      continue;
    }
    if (close) {
      const i = stack.lastIndexOf(tag);
      if (i < 0) continue;
      while (stack.length > i) out += `</${stack.pop()}>`;
      continue;
    }
    if (stack.length >= MAX_DEPTH) continue;
    // Wie der HTML-Parser: ein Block schliesst einen offenen Absatz (kein <ul> in <p>)
    if (BLOCK.has(tag)) {
      const pi = stack.lastIndexOf('p');
      if (pi >= 0 && !stack.slice(pi + 1).some((t) => t === 'li' || t === 'blockquote')) while (stack.length > pi) out += `</${stack.pop()}>`;
    }
    if (tag === 'a') {
      const href = hrefOf(attrs);
      out += safeLink(href) ? `<a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer">` : '<a>';
    } else out += `<${tag}>`;
    stack.push(tag);
  }
  while (stack.length) out += `</${stack.pop()}>`;
  return out.replace(/<(p|strong|em|li|blockquote|pre|code)><\/\1>/g, '').trim();
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
/** Lesbarer Text (Listen, Suche, Export): Absätze/Listenpunkte als Zeilen, Entitäten aufgelöst. */
export function richTextToPlain(html: string | null | undefined): string {
  if (!html) return '';
  if (!/<[a-z!/]/i.test(html)) return html;
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li>/gi, '• ')
    .replace(/<\/(p|li|blockquote|pre|ul|ol)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (all, e: string) =>
      e[0] === '#' ? String.fromCodePoint(e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : (ENTITIES[e.toLowerCase()] ?? all),
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
