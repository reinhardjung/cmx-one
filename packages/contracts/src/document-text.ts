/**
 * 6.4 Texterkennung wie Altversion CMX Files (`Documents/TextExtractor.php`): Formaterkennung und Text aus
 * Office-Dokumenten (OOXML/ODF) ohne Zusatzbibliothek. Das Entpacken übernimmt der Aufrufer (Server: zlib mit
 * Grenzen, Frontend Edition: readZip). PDF und Bilder verarbeitet nur der Server (Poppler, Tesseract).
 */

export type TextFormat = 'pdf' | 'image' | 'text' | 'html' | 'docx' | 'xlsx' | 'pptx' | 'odt' | 'ods' | 'odp';

/** Grenzen wie Altversion */
export const TEXT_LIMITS = {
  inputBytes: 16 * 1024 * 1024,
  textBytes: 8 * 1024 * 1024,
  zipBytes: 64 * 1024 * 1024,
  xmlBytes: 8 * 1024 * 1024,
  zipEntries: 2048,
  pdfPages: 100,
  imagePixels: 40_000_000,
} as const;

export type ProcessingStatus = 'queued' | 'running' | 'done' | 'not_needed' | 'failed' | 'unsupported';

/** Anzeige wie Altversion (DocumentProcessing.tsx) */
export const PROCESSING_LABEL: Record<ProcessingStatus, string> = {
  queued: 'Eingeplant',
  running: 'Texterkennung läuft',
  done: 'Abgeschlossen (Texterkennung)',
  not_needed: 'Vorhandener Text übernommen',
  failed: 'Fehlgeschlagen',
  unsupported: 'Nicht erforderlich oder nicht unterstützt',
};

const OFFICE_MIME: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  odt: 'application/vnd.oasis.opendocument.text',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  odp: 'application/vnd.oasis.opendocument.presentation',
};

/** Format für die Texterkennung (leer = nicht unterstützt), wie TextExtractor::format */
export function textFormat(name: string, mimeType: string): TextFormat | '' {
  const mime = mimeType.split(';')[0]!.trim().toLowerCase();
  if (mime === 'application/pdf') return 'pdf';
  if (['image/jpeg', 'image/png', 'image/webp', 'image/tiff'].includes(mime)) return 'image';
  if (mime.startsWith('text/')) return mime === 'text/html' ? 'html' : 'text';
  const i = name.lastIndexOf('.');
  const ext = i > 0 ? name.slice(i + 1).toLowerCase() : '';
  const office = OFFICE_MIME[ext];
  return office && [office, 'application/zip', 'application/x-zip-compressed', 'application/octet-stream'].includes(mime) ? (ext as TextFormat) : '';
}

export class TextExtractionError extends Error {}

const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export const decodeEntities = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
    }
    return ENTITY[e.toLowerCase()] ?? m;
  });

/** Text gültig? (Grenze, kein NUL) – Zeilenumbrüche/Seitenvorschübe vereinheitlichen */
export function validText(text: string): string {
  if (text.includes('\0')) throw new TextExtractionError('Ungültiger Dokumenttext');
  const t = text.replace(/\r\n?/g, '\n').replace(/\f/g, '\n').trim();
  if (new TextEncoder().encode(t).length > TEXT_LIMITS.textBytes) throw new TextExtractionError('Dokumenttext überschreitet die Verarbeitungsgrenze');
  return t;
}

/** HTML → Text wie Altversion (Skripte/Stile entfernen, Absätze als Zeilen) */
export function htmlText(html: string): string {
  const s = html
    .replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<\/(p|div|h[1-6]|li|tr)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '');
  return validText(
    decodeEntities(s)
      .split('\n')
      .map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n'),
  );
}

/** XML eines Office-Dokuments prüfen: keine DTD/Entitäten (XXE), Grösse begrenzt */
function safeXml(xml: string | null, name: string): string {
  if (xml === null || xml === '') throw new TextExtractionError(`Ungültiger Dokumentinhalt (${name})`);
  if (xml.length > TEXT_LIMITS.xmlBytes || /<!\s*(?:DOCTYPE|ENTITY)\b/i.test(xml)) throw new TextExtractionError('Ungültiger Dokumentinhalt');
  return xml;
}

/** Inhalt aller Elemente mit lokalem Namen (beliebiges Präfix), nicht verschachtelt */
const elements = (xml: string, local: string) => [...xml.matchAll(new RegExp(`<(?:[\\w.-]+:)?${local}(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</(?:[\\w.-]+:)?${local}>)`, 'g'))].map((m) => m[1] ?? '');
/** Text eines Elements: Tabulator/Zeilenumbruch-Elemente als Leerraum, übrige Tags entfernen */
const plain = (inner: string) =>
  decodeEntities(
    inner
      .replace(/<(?:[\w.-]+:)?(?:tab)\b[^>]*\/?>/g, '\t')
      .replace(/<(?:[\w.-]+:)?(?:br|line-break|cr)\b[^>]*\/?>/g, '\n')
      .replace(/<(?:[\w.-]+:)?s\b[^>]*\/>/g, ' ')
      .replace(/<[^>]*>/g, ''),
  );

/**
 * Text aus OOXML/ODF wie Altversion: docx `word/document.xml`, pptx Folien, ODF `content.xml` – je Absatz eine Zeile;
 * xlsx: Zellen je Zeile tabulatorgetrennt mit gemeinsamen Zeichenfolgen.
 */
export function officeText(format: 'docx' | 'xlsx' | 'pptx' | 'odt' | 'ods' | 'odp', names: string[], read: (name: string) => string | null): string {
  const has = new Set(names);
  const lines: string[] = [];
  if (format === 'xlsx') {
    const shared = has.has('xl/sharedStrings.xml') ? elements(safeXml(read('xl/sharedStrings.xml'), 'sharedStrings'), 'si').map(plain) : [];
    const sheets = names.filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    if (!sheets.length) throw new TextExtractionError('Office-Dokument enthält keine Tabellen');
    for (const name of sheets) {
      const xml = safeXml(read(name), name);
      for (const row of elements(xml, 'row')) {
        const cells: string[] = [];
        for (const m of row.matchAll(/<(?:[\w.-]+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[\w.-]+:)?c>)/g)) {
          const attrs = m[1] ?? '';
          const inner = m[2] ?? '';
          const type = /\bt="([^"]*)"/.exec(attrs)?.[1] ?? '';
          const v = plain(elements(inner, 'v')[0] ?? '');
          if (type === 's') {
            const idx = Number(v);
            if (!/^\d+$/.test(v) || idx >= shared.length) throw new TextExtractionError('Ungültiger Tabellenwert');
            cells.push(shared[idx]!);
          } else if (type === 'inlineStr') cells.push(plain(elements(inner, 'is')[0] ?? ''));
          else cells.push(v);
        }
        lines.push(cells.join('\t'));
      }
    }
  } else {
    const parts =
      format === 'docx' ? ['word/document.xml'] : format === 'pptx' ? names.filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })) : ['content.xml'];
    if (!parts.length || parts.some((p) => !has.has(p))) throw new TextExtractionError('Office-Dokument enthält keinen Textbereich');
    for (const name of parts) {
      const xml = safeXml(read(name), name);
      // Absätze (w:p, a:p, text:p) und Überschriften (text:h) in Dokumentreihenfolge
      for (const m of xml.matchAll(/<((?:[\w.-]+:)?(?:p|h))(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/\1>)/g)) lines.push(plain(m[2] ?? ''));
    }
  }
  return validText(lines.join('\n'));
}

/** Ausschnitt um den ersten Treffer wie Altversion (Documents::snippet) */
export function textSnippet(text: string, term: string, width = 240): string {
  const flat = text.replace(/[\u0000-\u001f\u007f\s]+/gu, ' ');
  const i = flat.toLocaleLowerCase('de-CH').indexOf(term.toLocaleLowerCase('de-CH'));
  const start = i < 0 ? 0 : Math.max(0, i - Math.min(70, Math.floor(width / 3)));
  const part = flat.slice(start, start + width).trim();
  return `${start > 0 ? '…' : ''}${part}${start + width < flat.length ? '…' : ''}`;
}
