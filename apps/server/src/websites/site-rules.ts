/**
 * Dateien einer Website, an denen Claude arbeitet (im Arbeitsspeicher), und die Regeln, die CMX unabhängig von der
 * Anweisung an Claude durchsetzt: erlaubte Pfade, Endungen, Grössen, Importe, keine fremden Adressen.
 * Zusätzliche Hürde – der eigentliche Schutz ist der Bau-Job ohne Geheimnisse (astro-starter/.forgejo/workflows/deploy.yml)
 * und bei WordPress die Prüfung des Archivs in cmx-instance (kein PHP ausser der festen functions.php).
 */
export type SiteKind = 'astro' | 'wordpress';
export interface SiteFile {
  mode: string;
  /** Blob-SHA im Repo; null = neu */
  sha: string | null;
  size: number;
  /** null = Inhalt nicht geladen (Bild, gesperrte Datei) */
  text: string | null;
}
/** Verstoss: geht als Werkzeugfehler an Claude zurück */
export class SiteRuleError extends Error {}

export const MAX_FILES = 100;
export const MAX_TEXT_BYTES = 300 * 1024;
export const MAX_TOTAL_BYTES = 3 * 1024 * 1024;
const PLACEHOLDER_RE = /\[Bitte ergänzen:\s*([^\]\n]{1,200})\]/g;
const TEXT_EXT = /\.(astro|css|html|json|md|mdoc|mjs|js|ts|php|pot?|svg|txt|webmanifest|xml|yaml|yml)$/i;
export const isTextPath = (p: string) => TEXT_EXT.test(p);

interface Rules {
  dirs: string[];
  files: string[];
  ext: RegExp;
}
const WP_EXT = /^(?:theme\/(?:templates|parts)\/[a-z0-9_-]+\.html|theme\/assets\/.+\.(?:css|svg)|content\/pages\/[a-z0-9-]+\.html)$/;
const RULES: Record<SiteKind, Rules> = {
  astro: {
    dirs: ['src/pages/', 'src/components/', 'src/layouts/', 'src/content/', 'src/styles/', 'src/assets/', 'public/'],
    files: ['keystatic.config.ts'],
    ext: /\.(astro|css|json|md|mdoc|svg|txt|webmanifest|xml)$/,
  },
  // kein PHP und kein JavaScript; functions.php gehört fest zur Vorlage
  wordpress: { dirs: ['theme/templates/', 'theme/parts/', 'theme/assets/', 'content/pages/'], files: ['theme/style.css', 'theme/theme.json', 'content/website.json'], ext: WP_EXT },
};

/** Kennzeichen einer Website mit Lumos (Vorlage seit 28.12.2026, Regel 154); ältere Websites haben Tailwind */
export const LUMOS_MARK = 'LUMOS.md';
/** Bausteine von Lumos bleiben unverändert, damit sich eine neue Fassung einspielen lässt; frei sind nur Kopf und Fuss (global/) */
const LUMOS_LOCKED = /^src\/components\/(?:(?:form|interactive|item|media|typography|utility|wrapper)\/|Button\.astro$)/;

/** Normalisierter Pfad oder Fehler: keine absoluten Pfade, kein „..“, keine Punktdateien, nur harmlose Zeichen */
export function normalPath(raw: unknown): string {
  if (typeof raw !== 'string' || !raw || raw.length > 200) throw new SiteRuleError('Pfad fehlt oder ist zu lang.');
  if (!/^[A-Za-z0-9._[\]/-]+$/.test(raw)) throw new SiteRuleError(`Pfad ${JSON.stringify(raw)}: nur Buchstaben ohne Umlaute, Ziffern, Punkt, Bindestrich, Unterstrich, Schrägstrich und eckige Klammern.`);
  if (raw.startsWith('/')) throw new SiteRuleError('Absolute Pfade sind nicht erlaubt.');
  const seg = raw.split('/');
  if (seg.some((s) => !s || s === '.' || s === '..')) throw new SiteRuleError('Pfad ohne „.“, „..“ und leere Teile angeben.');
  if (seg.some((s) => s.startsWith('.'))) throw new SiteRuleError('Punktdateien sind gesperrt.');
  return raw;
}

const EXTERNAL = String.raw`(?:https?:)?\\?/\\?/`;
/** Endung, Inhalt und Importe einer Astro-Datei */
function checkAstroText(path: string, text: string) {
  const no = (why: string) => {
    throw new SiteRuleError(`${path}: ${why}`);
  };
  if (/javascript:/i.test(text)) no('„javascript:“ ist nicht erlaubt.');
  if (/\b(?:process|globalThis)\s*(?:(?:\?\.|\.)\s*\w|\[)/.test(text) || /\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(|\brequire\s*\(/.test(text)) no('process, globalThis, eval, Function und require sind nicht erlaubt.');
  if (/\b(?:fetch|importScripts)\s*\(|\b(?:XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/.test(text)) no('Netzzugriffe (fetch, XMLHttpRequest, WebSocket …) sind nicht erlaubt.');
  if (new RegExp(String.raw`url\(\s*["']?${EXTERNAL}`, 'i').test(text) || new RegExp(String.raw`@import\s+(?:url\(\s*)?["']?${EXTERNAL}`, 'i').test(text)) no('Schriften, Bilder und Stile nur aus dem eigenen Projekt laden, nicht von fremden Adressen.');
  if (path.endsWith('.json') || path.endsWith('.webmanifest')) {
    try {
      JSON.parse(text);
    } catch {
      no('kein gültiges JSON.');
    }
    return;
  }
  if (path.endsWith('.css') || path.endsWith('.astro')) {
    if (/@(?:plugin|config|source)\b/.test(text)) no('@plugin, @config und @source sind in den Stilen gesperrt.');
    for (const m of text.matchAll(/@import\s+(?:url\(\s*)?["']([^"']+)["']/g)) if (!/^tailwindcss(?:\/[a-z]+(?:\.css)?)?$/.test(m[1]!) && !/^\.{1,2}\//.test(m[1]!)) no(`@import „${m[1]}“ ist nicht erlaubt (nur tailwindcss und eigene Dateien).`);
  }
  if (path.endsWith('.svg') && (/<script|<foreignObject|\son\w+\s*=/i.test(text))) no('SVG ohne Skripte und Ereignisse.');
  // in .astro sind grossgeschriebene Namen eigene Komponenten (<Base>), sonst gilt HTML ohne Unterschied
  if ((path.endsWith('.astro') ? /<(?:iframe|object|embed|base|portal)\b/ : /<(?:iframe|object|embed|base|portal)\b/i).test(text)) no('iframe, object, embed und base sind nicht erlaubt (z. B. Karten nur verlinken).');
  if (/http-equiv\s*=\s*["']?refresh/i.test(text)) no('Weiterleitungen per meta refresh sind nicht erlaubt.');
  for (const m of text.matchAll(/<([A-Za-z]+)\b((?:"[^"]*"|'[^']*'|\{[^{}]*\}|[^>"'{])*)>?/g)) {
    const tag = path.endsWith('.astro') ? m[1]! : m[1]!.toLowerCase();
    if (!/^(?:script|img|image|Image|picture|Picture|source|video|audio|track|link|use|form|button|input)$/.test(tag)) continue;
    const attrs = m[2]!;
    if (tag === 'link' && /\brel\s*=\s*["'{`]*(?:canonical|alternate|me)\b/i.test(attrs)) continue;
    if (new RegExp(String.raw`\b(?:src|srcset|href|poster|action|formaction)\s*=\s*[{"'\x60\s]*${EXTERNAL}`, 'i').test(attrs)) no(`<${m[1]}> darf keine fremde Adresse laden oder ansprechen.`);
  }
  if (/\.(?:astro|ts)$/.test(path)) {
    if (/\bimport\s*\(|\bimport\.meta\.glob\b/.test(text)) no('Dynamische Importe und import.meta.glob sind nicht erlaubt; Dateien einzeln importieren.');
    for (const s of importsOf(text)) {
      if (isOwnImport(s)) {
        const target = resolvePath(path, s);
        if (!target || !(target.startsWith('src/') || path === 'keystatic.config.ts')) no(`Import „${s}“ zeigt aus src/ hinaus.`);
      } else if (path === 'keystatic.config.ts' ? s !== '@keystatic/core' : !['astro:assets', 'astro:transitions', 'astro/components', 'astro/types', 'react'].includes(s)) no(`Import „${s}“ ist nicht erlaubt (nur eigene Dateien und astro:assets).`);
    }
  }
  if (path === 'keystatic.config.ts') {
    if (/kind\s*:\s*["'`](?!local["'`])/.test(text) || !/kind\s*:\s*["']local["']/.test(text)) no('storage muss { kind: \'local\' } bleiben.');
  }
}

export function importsOf(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/(?:^|[\n;])\s*(?:import|export)\s+(?:[^'"`;]*?\sfrom\s*)?["']([^"']+)["']/g)) out.push(m[1]!);
  // auch Schreibweisen ohne Leerraum: import{a}from"b"
  for (const m of text.matchAll(/\b(?:import|export)\s*[{*][^'"`;]*?from\s*["']([^"']+)["']/g)) out.push(m[1]!);
  return [...new Set(out)];
}

/** eigene Datei: relativ oder über „@/“ (= src/, siehe tsconfig.json der Vorlage) */
const isOwnImport = (s: string) => /^(?:\.{1,2}|@)\//.test(s);

/** Ziel eines Imports eigener Dateien; null = verlässt das Projekt */
export function resolvePath(from: string, rel: string): string | null {
  const alias = rel.startsWith('@/');
  const seg = alias ? ['src'] : from.split('/').slice(0, -1);
  for (const s of (alias ? rel.slice(2) : rel).replace(/[?#].*$/, '').split('/')) {
    if (s === '..') {
      if (!seg.length) return null;
      seg.pop();
    } else if (s && s !== '.') seg.push(s);
  }
  return seg.join('/');
}

/* ------------------------------------------------------------------ WordPress: Block-Theme und Seiten */
/** Adresse der Theme-Dateien im Betrieb (Ordnername fest, siehe cmx-instance) */
export const WP_THEME_URL = '/wp-content/themes/cmx-website/';
const WP_BLOCK = /<!--\s+(\/)?wp:([a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)?)\s+(\{[\s\S]*?\}\s+)?(\/)?-->/g;
/** Blöcke, die Code, fremde Inhalte oder fehlende Bausteine einbinden */
const WP_BLOCKED = new Set(['html', 'shortcode', 'embed', 'freeform', 'rss', 'legacy-widget', 'widget-group', 'block', 'pattern', 'missing', 'video', 'audio', 'file']);
const WP_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

interface WpBlock {
  name: string;
  attrs: Record<string, unknown>;
}
/** Blöcke eines Dokuments; wirft bei falscher Verschachtelung oder Text ausserhalb von Blöcken */
function wpBlocks(path: string, text: string): WpBlock[] {
  const no = (why: string): never => {
    throw new SiteRuleError(`${path}: ${why}`);
  };
  const out: WpBlock[] = [];
  const open: string[] = [];
  let last = 0;
  const outside = (s: string) => {
    if (!open.length && s.trim()) no(`Text ausserhalb von Blöcken: „${s.trim().slice(0, 60)}“. Alles gehört in Blockmarkup.`);
  };
  for (const m of text.matchAll(WP_BLOCK)) {
    outside(text.slice(last, m.index));
    last = m.index + m[0].length;
    const name = m[2]!.replace(/^core\//, '');
    if (m[1]) {
      if (open.pop() !== name) no(`Block „${name}“ falsch geschlossen.`);
      continue;
    }
    if (name.includes('/') || WP_BLOCKED.has(name)) no(`Block „${name}“ ist nicht erlaubt.`);
    let attrs: Record<string, unknown> = {};
    if (m[3])
      try {
        attrs = JSON.parse(m[3]) as Record<string, unknown>;
      } catch {
        no(`Block „${name}“: Attribute sind kein gültiges JSON.`);
      }
    out.push({ name, attrs });
    if (!m[4]) open.push(name);
  }
  outside(text.slice(last));
  if (open.length) no(`Block „${open.at(-1)}“ ist nicht geschlossen.`);
  if (/<!--\s*\/?wp:/.test(text.replace(WP_BLOCK, ''))) no('ein Block-Kommentar ist fehlerhaft geschrieben.');
  return out;
}

interface WpManifest {
  locale: string;
  home: string;
  pages: { slug: string; title: string; description: string }[];
}
function wpManifest(text: string): WpManifest {
  const no = (why: string): never => {
    throw new SiteRuleError(`content/website.json: ${why}`);
  };
  let x: { locale?: unknown; home?: unknown; pages?: unknown };
  try {
    x = JSON.parse(text) as typeof x;
  } catch {
    return no('kein gültiges JSON.');
  }
  const line = (v: unknown, max: number) => typeof v === 'string' && v.length <= max && !/[\u0000-\u001f]/.test(v);
  if (!x || typeof x !== 'object' || typeof x.locale !== 'string' || !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(x.locale)) return no('locale fehlt, z. B. "de_CH".');
  if (!Array.isArray(x.pages) || !x.pages.length || x.pages.length > 50) return no('pages braucht 1 bis 50 Seiten.');
  const pages = x.pages as WpManifest['pages'];
  for (const p of pages) {
    if (!p || typeof p !== 'object' || typeof p.slug !== 'string' || !WP_SLUG.test(p.slug) || p.slug.length > 100) return no('slug nur aus Kleinbuchstaben ohne Umlaute, Ziffern und Bindestrichen.');
    if (!line(p.title, 200) || !p.title.trim()) return no(`Seite „${p.slug}“: title mit höchstens 200 Zeichen.`);
    if (!line(p.description, 400) || !p.description.trim()) return no(`Seite „${p.slug}“: description mit höchstens 400 Zeichen.`);
  }
  if (new Set(pages.map((p) => p.slug)).size !== pages.length) return no('ein slug kommt doppelt vor.');
  if (!pages.some((p) => p.slug === x.home)) return no('home muss der slug einer Seite sein.');
  return x as WpManifest;
}

function checkWordpressText(path: string, text: string) {
  const no = (why: string) => {
    throw new SiteRuleError(`${path}: ${why}`);
  };
  if (/<\?(?!xml\b)/.test(text)) no('PHP ist nicht erlaubt.');
  if (/javascript:/i.test(text)) no('„javascript:“ ist nicht erlaubt.');
  if (new RegExp(String.raw`url\(\s*\\?["']?${EXTERNAL}`, 'i').test(text) || /@import\b/i.test(text)) no('Schriften, Bilder und Stile nur aus dem eigenen Theme laden, ohne @import und fremde Adressen.');
  if (path === 'content/website.json') return void wpManifest(text);
  if (path.endsWith('.json')) {
    let t: { version?: unknown; $schema?: unknown };
    try {
      t = JSON.parse(text) as typeof t;
    } catch {
      return no('kein gültiges JSON.');
    }
    if (t?.version !== 3) no('"version": 3 angeben.');
    if (/"(?:https?:)?\\?\/\\?\//i.test(JSON.stringify({ ...t, $schema: undefined }))) no('keine fremden Adressen.');
    return;
  }
  if (path.endsWith('.css')) {
    if (/expression\s*\(|-moz-binding|<\/?style/i.test(text)) no('nur gewöhnliches CSS.');
    return;
  }
  if (/<script|<foreignObject|\son\w+\s*=/i.test(text)) no('Skripte und Ereignis-Attribute sind nicht erlaubt.');
  if (path.endsWith('.svg')) {
    if (new RegExp(String.raw`\b(?:xlink:)?href\s*=\s*["']?${EXTERNAL}`, 'i').test(text)) no('keine fremden Adressen.');
    return;
  }
  if (/<(?:style|svg|iframe|object|embed|base|form|input|button|textarea|select|link|meta|video|audio|source)\b/i.test(text)) no('style, svg, iframe, Formular- und Medien-Elemente gehen im Blockmarkup nicht. Stile in theme/style.css, SVG als Datei unter theme/assets/ mit dem Bild-Block.');
  for (const m of text.matchAll(/<img\b[^>]*>/gi)) {
    const src = /\bsrc\s*=\s*"([^"]*)"/i.exec(m[0])?.[1] ?? '';
    if (!src.startsWith(WP_THEME_URL)) no(`Bilder nur aus dem Theme laden: ${WP_THEME_URL}assets/… (gefunden: „${src.slice(0, 80)}“).`);
    if (!/\balt\s*=\s*"/i.test(m[0]) || /\bsrcset\s*=/i.test(m[0])) no('jedes <img> braucht alt und kein srcset.');
  }
  for (const b of wpBlocks(path, text)) {
    for (const k of ['url', 'mediaUrl', 'src', 'poster']) {
      const v = b.attrs[k];
      if (['image', 'cover', 'media-text', 'gallery'].includes(b.name) && typeof v === 'string' && !v.startsWith(WP_THEME_URL)) no(`Block „${b.name}“: Bilder nur aus ${WP_THEME_URL}assets/….`);
    }
    if (b.attrs.ref !== undefined) no(`Block „${b.name}“: ref verweist auf Einträge, die es nicht gibt.`);
  }
}

/** Zusammenhang der WordPress-Dateien: Seitenliste, Vorlagen, Bilder und interne Links */
function wordpressIssues(files: Map<string, SiteFile>, images: Map<string, Buffer>, out: string[]) {
  for (const p of ['theme/style.css', 'theme/theme.json', 'theme/functions.php', 'theme/templates/index.html', 'theme/templates/page.html', 'theme/templates/404.html', 'content/website.json']) if (!files.has(p)) out.push(`${p} fehlt.`);
  if (!/^\s*\/\*[\s\S]*?Theme Name:\s*\S/.test(files.get('theme/style.css')?.text ?? '')) out.push('theme/style.css muss mit dem Kopfkommentar „Theme Name: …“ beginnen.');
  let m: WpManifest;
  try {
    m = wpManifest(files.get('content/website.json')?.text ?? '');
  } catch (e) {
    return void out.push((e as Error).message);
  }
  const slugs = new Set(m.pages.map((p) => p.slug));
  for (const s of slugs) if (!files.has(`content/pages/${s}.html`)) out.push(`content/pages/${s}.html fehlt (steht in website.json).`);
  for (const [p, f] of files) {
    const page = /^content\/pages\/(.+)\.html$/.exec(p)?.[1];
    if (page && !slugs.has(page)) out.push(`${p}: Seite fehlt in content/website.json. Eintragen oder Datei löschen.`);
    if (f.text === null || !/^(?:theme|content)\/.*\.(?:html|css)$/.test(p)) continue;
    for (const x of f.text.matchAll(/\/wp-content\/themes\/cmx-website\/([A-Za-z0-9._/-]+)/g)) if (!files.has(`theme/${x[1]}`) && !images.has(`theme/${x[1]}`)) out.push(`${p}: ${x[0]} gibt es nicht.`);
    if (!p.endsWith('.html')) continue;
    try {
      for (const b of wpBlocks(p, f.text)) if (b.name === 'template-part' && !files.has(`theme/parts/${String(b.attrs.slug)}.html`)) out.push(`${p}: theme/parts/${String(b.attrs.slug)}.html fehlt.`);
    } catch (e) {
      out.push((e as Error).message);
    }
    for (const x of f.text.matchAll(/(?:href="|"url":\s*")(\/[^"/#?]*)/g)) {
      const s = x[1]!.slice(1);
      if (s && s !== 'wp-content' && !slugs.has(s)) out.push(`${p}: Link auf /${s}/ – diese Seite gibt es nicht.`);
    }
  }
}

export class Workspace {
  readonly changed = new Set<string>();
  readonly deleted = new Set<string>();
  /** Blob-SHA beim Lesen, für Änderungen und Löschungen im Commit */
  private readonly shas: Map<string, string>;
  constructor(
    readonly kind: SiteKind,
    readonly files: Map<string, SiteFile>,
    /** Bilder, die CMX selbst ablegt (Pfad → Grösse) */
    readonly images: Map<string, Buffer> = new Map(),
  ) {
    this.shas = new Map([...files].flatMap(([p, f]) => (f.sha ? [[p, f.sha] as const] : [])));
  }
  originalSha(path: string): string {
    return this.shas.get(path)!;
  }

  /** Astro-Website auf Grundlage von Lumos */
  get lumos(): boolean {
    return this.kind === 'astro' && this.files.has(LUMOS_MARK);
  }

  writable(path: string): boolean {
    const r = RULES[this.kind];
    if (this.lumos && LUMOS_LOCKED.test(path)) return false;
    return r.files.includes(path) || (r.dirs.some((d) => path.startsWith(d)) && r.ext.test(path));
  }

  list(): string {
    const rows = [...this.files].filter(([p]) => !p.split('/').some((s) => s.startsWith('.'))).map(([p, f]) => `${p} (${f.size} Bytes${this.writable(p) && isTextPath(p) ? '' : ', nur lesbar'})`);
    for (const [p, b] of this.images) if (!this.files.has(p)) rows.push(`${p} (${b.length} Bytes, Bild aus der Beschreibung, nur lesbar)`);
    return rows.sort().join('\n');
  }

  read(raw: unknown): string {
    const path = normalPath(raw);
    const f = this.files.get(path);
    if (!f) throw new SiteRuleError(this.images.has(path) ? `${path} ist ein Bild; du siehst es in der Aufgabe.` : `${path} gibt es nicht.`);
    if (f.text === null) throw new SiteRuleError(`${path} ist keine lesbare Textdatei.`);
    return f.text;
  }

  /** Links (Symlink, Submodul) weder selbst noch als übergeordneter Ordner */
  private noLink(path: string) {
    const seg = path.split('/');
    for (let n = 1; n <= seg.length; n++) {
      const f = this.files.get(seg.slice(0, n).join('/'));
      if (f && (f.mode === '120000' || f.mode === '160000' || n < seg.length)) throw new SiteRuleError(`${path}: über Links oder Dateien hinweg wird nicht geschrieben.`);
    }
  }

  private allowed(raw: unknown): string {
    const path = normalPath(raw);
    if (this.lumos && LUMOS_LOCKED.test(path)) throw new SiteRuleError(`${path} ist gesperrt: Bausteine von Lumos bleiben unverändert. Eigene Bausteine gehören nach src/components/content/.`);
    if (!this.writable(path)) throw new SiteRuleError(`${path} ist gesperrt. Schreiben nur in ${[...RULES[this.kind].dirs, ...RULES[this.kind].files].join(', ')} mit den üblichen Text-Endungen.`);
    if (this.images.has(path)) throw new SiteRuleError(`${path} legt CMX selbst ab.`);
    this.noLink(path);
    return path;
  }

  write(raw: unknown, content: unknown): string {
    const path = this.allowed(raw);
    if (typeof content !== 'string') throw new SiteRuleError('Inhalt fehlt.');
    if (content.includes('\0')) throw new SiteRuleError(`${path}: nur Text.`);
    const size = Buffer.byteLength(content);
    if (size > MAX_TEXT_BYTES) throw new SiteRuleError(`${path}: höchstens 300 KB je Datei.`);
    const old = this.files.get(path);
    const lower = path.toLowerCase();
    if (!old && [...this.files.keys()].some((p) => p.toLowerCase() === lower)) throw new SiteRuleError(`${path} gibt es schon in anderer Gross-/Kleinschreibung.`);
    const own = [...this.files].filter(([p]) => p !== path && this.writable(p));
    if (!old && own.length >= MAX_FILES) throw new SiteRuleError(`Höchstens ${MAX_FILES} Dateien.`);
    if (own.reduce((n, [, f]) => n + (f.text === null ? 0 : f.size), size) > MAX_TOTAL_BYTES) throw new SiteRuleError('Höchstens 3 MB Text insgesamt.');
    this.checkText(path, content);
    this.files.set(path, { mode: old?.mode ?? '100644', sha: this.shas.get(path) ?? null, size, text: content });
    this.deleted.delete(path);
    this.changed.add(path);
    return `${path} gespeichert (${size} Bytes).`;
  }

  remove(raw: unknown): string {
    const path = this.allowed(raw);
    const f = this.files.get(path);
    if (!f) throw new SiteRuleError(`${path} gibt es nicht.`);
    this.files.delete(path);
    this.changed.delete(path);
    if (f.sha) this.deleted.add(path);
    return `${path} gelöscht.`;
  }

  private checkText(path: string, text: string) {
    (this.kind === 'astro' ? checkAstroText : checkWordpressText)(path, text);
  }

  /** Gesamtprüfung vor dem Speichern; leere Liste = in Ordnung */
  issues(): string[] {
    const out: string[] = [];
    if (!this.changed.size && !this.deleted.size) out.push('Es wurde noch nichts geändert.');
    for (const p of this.changed)
      try {
        this.checkText(p, this.files.get(p)!.text!);
      } catch (e) {
        out.push((e as Error).message);
      }
    if (this.kind === 'astro') this.astroIssues(out);
    else wordpressIssues(this.files, this.images, out);
    return out.slice(0, 20);
  }

  private astroIssues(out: string[]) {
    for (const p of ['src/pages/index.astro', 'src/pages/404.astro', 'src/styles/global.css', 'keystatic.config.ts']) if (!this.files.has(p)) out.push(`${p} fehlt.`);
    const css = this.files.get('src/styles/global.css')?.text ?? '';
    if (this.lumos) {
      if (css && (!/@import\s+["']\.\/base\.css["']/.test(css) || /tailwindcss/.test(css))) out.push('src/styles/global.css bindet base.css, patterns.css und utilities.css von Lumos ein, kein Tailwind.');
    } else if (css && (!/@import\s+["']tailwindcss["']/.test(css) || !/@theme\b/.test(css))) out.push('src/styles/global.css braucht @import "tailwindcss" und @theme mit Farben und Schriften.');
    for (const [p, f] of this.files) {
      if (!p.endsWith('.astro') || f.text === null) continue;
      for (const s of importsOf(f.text)) {
        if (!isOwnImport(s)) continue;
        const t = resolvePath(p, s);
        if (!t || !(this.files.has(t) || this.images.has(t) || this.files.has(`${t}.ts`))) out.push(`${p}: importierte Datei „${s}“ gibt es nicht.`);
      }
    }
  }

  /** offene Platzhalter aus allen Textdateien, in die Claude schreiben darf */
  placeholders(): string[] {
    const out = new Set<string>();
    for (const [p, f] of this.files) if (f.text !== null && this.writable(p)) for (const m of f.text.matchAll(PLACEHOLDER_RE)) out.add(m[1]!.trim());
    return [...out].slice(0, 100);
  }
}
