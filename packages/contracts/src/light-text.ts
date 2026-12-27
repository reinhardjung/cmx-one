/**
 * Einfacher Editor für mehrzeilige Texte (Regel 102, 22.12.2026): Format der Werte.
 *
 * Ein Wert ist entweder reiner Text (wie bisher, Zeilenumbruch = \n) oder bereinigtes HTML. HTML wird nur gespeichert,
 * wenn wirklich formatiert wurde (fett, Liste, Link …) – so bleiben alle bestehenden Texte und alles, was CMX selbst
 * schreibt, unverändert reiner Text, ohne Umwandlung der Datenbank. Erkennungsmerkmal: HTML beginnt immer mit einem
 * der Blockelemente aus `START`. Eine Zeile ist ein <p>, eine Leerzeile <p><br></p>.
 */
import { safeLink, sanitizeRichText } from './rich-text';

const START = /^<(?:p|ul|ol|blockquote|pre)>/;
/** Dasselbe Merkmal als SQL-Muster (Suche in der Datenbank) */
export const LIGHT_HTML_SQL = '^<(p|ul|ol|blockquote|pre)>';
const FORMATTED = /<(?:strong|em|ul|ol|li|a|blockquote|pre|code)\b/;

export const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const decode = (s: string) =>
  s.replace(/&(#\d{1,7}|#x[0-9a-f]{1,6}|[a-z]+);/gi, (all, e: string) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? all;
    const n = e[1]!.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });

/** Ist der Wert formatiert (HTML)? Sonst reiner Text. */
export const isLightHtml = (v: string | null | undefined): boolean => !!v && START.test(v);

const linesToHtml = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => `<p>${escapeHtml(l) || '<br>'}</p>`)
    .join('');

/**
 * Bereinigtes HTML in fester Form: aussen nur Blöcke, loser Text wird zur Zeile. Zeilenumbrüche des HTML-Quelltexts
 * sind Leerraum (ausser in <pre>). Umschliesst eine Auszeichnung ganze Blöcke (Google Docs: <b><p>…</p></b>), fällt sie weg.
 */
function canonical(html: string): string {
  const src = sanitizeRichText(/<[a-z!/]/i.test(html) ? html : `<p>${html}</p>`);
  const multiline = /[\r\n]/.test(src);
  let out = '';
  /** offene Blöcke, wie sie ausgegeben wurden */
  const blocks: string[] = [];
  /** offene Auszeichnungen im losen Text */
  let inline: string[] = [];
  let pre = 0;
  let loose = '';
  const flush = () => {
    const t = multiline ? loose.replace(/^ +| +$/g, '') : loose;
    loose = '';
    if (!t || (!t.includes('<br>') && !t.replace(/<[^>]*>/g, ''))) return;
    // letzter <br> vor einem Block bzw. am Ende ist nur der Umbruch selbst
    const l = t.replace(/<br>$/, '');
    out += (FORMATTED.test(l) ? [l] : l.split('<br>')).map((x) => `<p>${x || '<br>'}</p>`).join('');
  };
  for (const [tok] of src.matchAll(/<[^>]*>|[^<]+/g)) {
    if (tok[0] !== '<') {
      // Einrückung zwischen Blöcken (z. B. <ul>\n  <li>) ist kein Text
      if (!pre && /[\r\n]/.test(tok) && !tok.trim() && !/<\/(?:strong|em|a|code)>$/.test(out)) continue;
      const t = pre ? tok : tok.replace(/[ \t]*[\r\n]+[ \t]*/g, ' ');
      if (blocks.length) out += t;
      else loose += t;
      continue;
    }
    const [, close, tag] = /^<(\/?)([a-z]+)/.exec(tok)!;
    const block = /^(?:p|ul|ol|li|blockquote|pre)$/.test(tag!);
    if (!block) {
      if (blocks.length) out += tok;
      else if (tag === 'br') loose += tok;
      else if (!close) {
        inline.push(tag!);
        loose += tok;
      } else if (inline.at(-1) === tag) {
        inline.pop();
        loose += tok;
      }
      continue;
    }
    if (tag === 'pre') pre += close ? -1 : 1;
    if (close) {
      const t = blocks.pop();
      if (t) out += `</${t}>`;
      continue;
    }
    if (!blocks.length) {
      loose += inline.reverse().map((t) => `</${t}>`).join('');
      inline = [];
      flush();
    }
    // Listenpunkt ohne Liste: gewöhnliche Zeile
    const t = tag === 'li' && !blocks.some((x) => x === 'ul' || x === 'ol') ? 'p' : tag!;
    blocks.push(t);
    out += `<${t}>`;
  }
  flush();
  return out;
}

const listText = (html: string, links: boolean) => {
  let out = '';
  const lists: number[] = [];
  let href = '';
  let linkAt = 0;
  // Zeilenanfang herstellen, ohne Leerzeilen zu erzeugen
  let fresh = true;
  const line = () => {
    if (!fresh) out += '\n';
    fresh = true;
  };
  for (const [tok] of html.matchAll(/<[^>]*>|[^<]+/g)) {
    if (tok[0] !== '<') {
      out += decode(tok);
      fresh = false;
      continue;
    }
    const m = /^<(\/?)([a-z]+)/.exec(tok);
    if (!m) continue;
    const [, close, tag] = m;
    if (tag === 'br') {
      out += '\n';
      fresh = true;
    } else if (tag === 'ul' || tag === 'ol') {
      if (close) lists.pop();
      else {
        line();
        lists.push(tag === 'ol' ? 1 : 0);
      }
    } else if (tag === 'li') {
      if (close) line();
      else {
        line();
        const n = lists.at(-1) ?? 0;
        out += `${'  '.repeat(Math.max(0, lists.length - 1))}${n ? `${n}. ` : '• '}`;
        if (n) lists[lists.length - 1] = n + 1;
        fresh = true;
      }
    } else if (tag === 'a' && links) {
      if (!close) {
        href = decode(/href="([^"]*)"/.exec(tok)?.[1] ?? '');
        linkAt = out.length;
      } else if (href && out.slice(linkAt).trim() !== href && out.slice(linkAt).trim() !== href.replace(/^https?:\/\//, '')) out += ` (${href})`;
      if (close) href = '';
    } else if (tag === 'p' || tag === 'blockquote' || tag === 'pre') {
      if (close) line();
      else if (!/(?:• |\d+\. )$/.test(out)) line();
    }
  }
  return out.replace(/\n$/, '');
};

/** Lesbarer Text ohne Formatierung (Mail-Textteil, Suche, Listen, KI, Kalender). Reiner Text bleibt, wie er ist. */
export function lightToPlain(v: string | null | undefined, opts: { links?: boolean } = {}): string {
  if (!v) return '';
  if (!isLightHtml(v)) return v;
  // <br> am Ende einer Zeile ist nur der Platzhalter des Browsers; <p><br></p> ist eine Leerzeile
  const html = canonical(v).replace(/<p><br><\/p>/g, '<p>\u0000</p>').replace(/<br><\/(p|li|blockquote)>/g, '</$1>');
  return listText(html, opts.links !== false).replace(/\u0000/g, '');
}

/** Eine Zeile Vorschau für Listen und Kacheln */
export const lightPreview = (v: string | null | undefined): string => (isLightHtml(v) ? lightToPlain(v, { links: false }).replace(/\s+/g, ' ').trim() : (v ?? ''));

/** Anzeige als HTML – immer bereinigt; reiner Text wird vollständig maskiert. */
export function lightToHtml(v: string | null | undefined): string {
  if (!v) return '';
  return isLightHtml(v) ? canonical(v) : linesToHtml(v);
}

/** Adresse im maskierten Text (endet vor &lt; &gt; &quot;) */
const URL_IN_HTML = /https?:\/\/(?:(?!&(?:lt|gt|quot|nbsp|#34|#39);)[^\s<>"\u00a0])+/gi;
/** Satzzeichen am Ende gehören nicht zur Adresse; eine schliessende Klammer nur, wenn sie in der Adresse geöffnet wird. */
function trimUrl(raw: string): string {
  let u = raw;
  for (;;) {
    const c = u.at(-1)!;
    const unbalanced = (c === ')' && u.split(')').length > u.split('(').length) || (c === ']' && u.split(']').length > u.split('[').length);
    if (!unbalanced && (!/[.,;:!?'*“”»]/.test(c) || u.endsWith('&amp;'))) return u;
    u = u.slice(0, -1);
  }
}
/**
 * Adressen im Text anklickbar machen, dort wo sie stehen (Reiny 23.12.2026) – nur Anzeige, nie gespeichert: `data-auto`
 * kennzeichnet diese Links, `unlinkUrls` nimmt sie vor dem Speichern wieder heraus. Bestehende Links und Code bleiben.
 */
export function linkUrls(html: string): string {
  let skip = 0;
  return html.replace(/<(\/?)([a-z]+)[^>]*>|[^<]+/g, (tok: string, close: string | undefined, tag: string | undefined) => {
    if (tag) {
      if (/^(?:a|pre|code)$/.test(tag)) skip += close ? -1 : 1;
      return tok;
    }
    if (skip) return tok;
    return tok.replace(URL_IN_HTML, (raw) => {
      const u = trimUrl(raw);
      return safeLink(decode(u)) ? `<a data-auto href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>${raw.slice(u.length)}` : raw;
    });
  });
}
export const unlinkUrls = (html: string): string => html.replace(/<a\b[^>]*\sdata-auto\b[^>]*>([\s\S]*?)<\/a>/gi, '$1');

/** Reiner Text als Wert (Mail, Formular, System): bleibt Text, auch wenn er zufällig wie HTML beginnt. */
export const lightFromPlain = (text: string): string => (isLightHtml(text) ? linesToHtml(text) : text);

/** HTML (Editor, Einfügen, HTML-Ansicht) → Wert: ohne Formatierung reiner Text, sonst bereinigtes HTML. */
export function lightFromHtml(html: string): string {
  const c = canonical(html);
  if (FORMATTED.test(c)) return c;
  return lightFromPlain(lightToPlain(c));
}

/** Eingabe am Server: reiner Text unverändert, HTML bereinigt. */
export const cleanLight = (v: string): string => (isLightHtml(v) ? lightFromHtml(v) : v);

/** Leer, wenn weder Text noch Inhalt (auch <p><br></p>) */
export const lightEmpty = (v: string | null | undefined): boolean => !lightToPlain(v).trim();

/** Werte untereinander setzen; `gap` = Anzahl Leerzeilen dazwischen. Formatiert, sobald ein Teil es ist. */
export function joinLight(parts: string[], gap = 0): string {
  const sep = '\n'.repeat(gap + 1);
  if (!parts.some(isLightHtml)) return parts.join(sep);
  return parts.map(lightToHtml).join('<p><br></p>'.repeat(gap));
}

/** Zu lang? Gezählt wird der lesbare Text; samt Formatierung höchstens das Fünffache (Grenze der Datenbank). */
export const lightTooLong = (v: string, max: number): boolean => v.length > max * 5 || cleanLight(v.trim()).length > max * 5 || lightToPlain(v).length > max;

/** Auf eine Länge kürzen, ohne HTML zu zerschneiden (zu lang = nur noch Text). */
export const clipLight = (v: string, max: number): string => (v.length <= max ? v : lightFromPlain(lightToPlain(v).slice(0, max)).slice(0, max));

/** HTML-Teil einer E-Mail; null, wenn der Text nicht formatiert ist (dann genügt der Textteil). */
export function lightMailHtml(v: string): string | null {
  if (!isLightHtml(v)) return null;
  const body = lightToHtml(v)
    .replace(/<p>/g, '<p style="margin:0">')
    .replace(/<blockquote>/g, '<blockquote style="margin:0;border-left:3px solid #ccc;padding-left:10px;color:#555">')
    .replace(/<(ul|ol)>/g, '<$1 style="margin:0;padding-left:22px">')
    .replace(/<pre>/g, '<pre style="margin:0;white-space:pre-wrap">');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5">${body}</body></html>`;
}

/* ------------------------------------------------------------------------------------- Druck (PDF) */
export interface LightRun {
  text: string;
  bold: boolean;
  italic: boolean;
  href?: string;
}
export interface LightLine {
  /** Einrückungsstufe (Listen, Zitat) */
  indent: number;
  /** Aufzählungszeichen bzw. Nummer vor der Zeile */
  marker: string;
  runs: LightRun[];
}

/** Formatierten Wert in Druckzeilen zerlegen (Umbruch macht der PDF-Aufbau); nur für `isLightHtml`. */
export function lightLines(v: string): LightLine[] {
  const html = canonical(v).replace(/<p><br><\/p>/g, '<p></p>').replace(/<br><\/(p|li|blockquote)>/g, '</$1>');
  const out: LightLine[] = [];
  let cur: LightLine | null = null;
  const lists: number[] = [];
  let quote = 0;
  let bold = 0;
  let italic = 0;
  let href: string | undefined;
  let marker = '';
  /** Zeilenzahl beim Öffnen des Absatzes */
  let before = 0;
  const open = () => {
    cur = { indent: lists.length + quote, marker, runs: [] };
    marker = '';
    out.push(cur);
    return cur;
  };
  for (const [tok] of html.matchAll(/<[^>]*>|[^<]+/g)) {
    if (tok[0] !== '<') {
      decode(tok).split('\n').forEach((text, i) => {
        if (i) cur = null;
        (cur ?? open()).runs.push({ text, bold: bold > 0, italic: italic > 0, ...(href ? { href } : {}) });
      });
      continue;
    }
    const m = /^<(\/?)([a-z]+)/.exec(tok);
    if (!m) continue;
    const d = m[1] ? -1 : 1;
    switch (m[2]) {
      case 'strong': bold += d; break;
      case 'em': italic += d; break;
      case 'a': href = d > 0 ? decode(/href="([^"]*)"/.exec(tok)?.[1] ?? '') || undefined : undefined; break;
      case 'br': if (!cur) open(); cur = null; break;
      case 'ul':
      case 'ol':
        cur = null;
        if (d > 0) lists.push(m[2] === 'ol' ? 1 : 0);
        else lists.pop();
        break;
      case 'li':
        if (d > 0) {
          const n = lists.at(-1) ?? 0;
          marker = n ? `${n}.` : '•';
          if (n) lists[lists.length - 1] = n + 1;
        } else if (marker) open();
        cur = null;
        break;
      case 'blockquote': quote += d; cur = null; break;
      case 'p': // leerer Absatz = Leerzeile
        if (d > 0) {
          cur = null;
          before = out.length;
        } else {
          if (out.length === before) open();
          cur = null;
        }
        break;
      default: if (m[2] !== 'code') cur = null;
    }
  }
  return out;
}
