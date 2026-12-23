/**
 * Dateien einer Website, an denen Claude arbeitet (im Arbeitsspeicher), und die Regeln, die CMX unabhängig von der
 * Anweisung an Claude durchsetzt: erlaubte Pfade, Endungen, Grössen, Importe, keine fremden Adressen.
 * Zusätzliche Hürde – der eigentliche Schutz ist der Bau-Job ohne Geheimnisse (astro-starter/.forgejo/workflows/deploy.yml).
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
const RULES: Record<SiteKind, Rules> = {
  astro: {
    dirs: ['src/pages/', 'src/components/', 'src/layouts/', 'src/content/', 'src/styles/', 'src/assets/', 'public/'],
    files: ['keystatic.config.ts'],
    ext: /\.(astro|css|json|md|mdoc|svg|txt|webmanifest|xml)$/,
  },
  wordpress: { dirs: [], files: [], ext: /$^/ },
};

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
      if (/^\.{1,2}\//.test(s)) {
        const target = resolvePath(path, s);
        if (!target || !(target.startsWith('src/') || path === 'keystatic.config.ts')) no(`Import „${s}“ zeigt aus src/ hinaus.`);
      } else if (path === 'keystatic.config.ts' ? s !== '@keystatic/core' : !['astro:assets', 'astro:transitions', 'astro/components', 'react'].includes(s)) no(`Import „${s}“ ist nicht erlaubt (nur eigene Dateien und astro:assets).`);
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

/** Ziel eines relativen Imports; null = verlässt das Projekt */
export function resolvePath(from: string, rel: string): string | null {
  const seg = from.split('/').slice(0, -1);
  for (const s of rel.replace(/[?#].*$/, '').split('/')) {
    if (s === '..') {
      if (!seg.length) return null;
      seg.pop();
    } else if (s && s !== '.') seg.push(s);
  }
  return seg.join('/');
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

  writable(path: string): boolean {
    const r = RULES[this.kind];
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
    checkAstroText(path, text);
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
    this.astroIssues(out);
    return out.slice(0, 20);
  }

  private astroIssues(out: string[]) {
    for (const p of ['src/pages/index.astro', 'src/pages/404.astro', 'src/styles/global.css', 'keystatic.config.ts']) if (!this.files.has(p)) out.push(`${p} fehlt.`);
    const css = this.files.get('src/styles/global.css')?.text ?? '';
    if (css && (!/@import\s+["']tailwindcss["']/.test(css) || !/@theme\b/.test(css))) out.push('src/styles/global.css braucht @import "tailwindcss" und @theme mit Farben und Schriften.');
    for (const [p, f] of this.files) {
      if (!p.endsWith('.astro') || f.text === null) continue;
      for (const s of importsOf(f.text)) {
        if (!/^\.{1,2}\//.test(s)) continue;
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
