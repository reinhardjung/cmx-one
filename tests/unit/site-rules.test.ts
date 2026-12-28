import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { importsOf, normalPath, SiteRuleError, Workspace, type SiteFile } from '../../apps/server/src/websites/site-rules';

/** Regeln für generierte Websites: unabhängig davon, was Claude oder die Beschreibung verlangt. */
const load = (dir: string) => {
  const out = new Map<string, SiteFile>();
  const walk = (d: string) => {
    for (const n of readdirSync(join(dir, d))) {
      const p = join(d, n);
      if (statSync(join(dir, p)).isDirectory()) walk(p);
      else {
        const text = readFileSync(join(dir, p), 'utf8');
        out.set(p, { mode: '100644', sha: `sha-${p}`, size: Buffer.byteLength(text), text });
      }
    }
  };
  walk('');
  return out;
};
const astro = (images?: Map<string, Buffer>) => new Workspace('astro', load('deploy/services/git/astro-starter'), images);
const page = (body: string, head = '') => `---\n${head}\n---\n${body}`;

describe('Regeln für generierte Astro-Websites', () => {
  it('Vorlage selbst besteht die Regeln; ohne 404 und ohne Änderung nicht fertig', () => {
    const ws = astro();
    for (const [p, f] of [...ws.files]) if (ws.writable(p) && !p.endsWith('Formular.astro')) expect(() => ws.write(p, f.text)).not.toThrow();
    expect(ws.issues()).toEqual([]);
    ws.remove('src/pages/404.astro');
    expect(ws.issues()).toEqual(['src/pages/404.astro fehlt.']);
    ws.write('src/pages/404.astro', page('<h1>Nicht gefunden</h1>'));
    expect(ws.issues()).toEqual([]);
    expect(astro().issues()[0]).toContain('noch nichts geändert');
  });

  it.each(['/etc/passwd', '../x.astro', 'src/pages/../../package.json', 'src//pages/x.astro', './src/pages/x.astro', '.forgejo/workflows/deploy.yml', 'src/pages/.env', 'src\\pages\\x.astro', 'src/pages/ü.astro', 'src/pages/a b.astro', '', 5])('Pfad %j wird abgelehnt', (p) => {
    expect(() => normalPath(p)).toThrow(SiteRuleError);
  });

  it.each(['package.json', 'package-lock.json', 'astro.config.mjs', 'cmx.yaml', 'Dockerfile', 'tsconfig.json', 'src/content.config.ts', 'src/middleware.ts', 'src/pages/api.ts', 'src/pages/api.js', 'public/x.html', 'public/x.js', 'src/assets/x.png'])('%s ist gesperrt', (p) => {
    expect(() => astro().write(p, 'x')).toThrow(/gesperrt/);
  });

  it('Links, fremde Schreibweise, Grösse und Anzahl', () => {
    const ws = astro();
    ws.files.set('src/assets/link', { mode: '120000', sha: 'l', size: 3, text: null });
    expect(() => ws.write('src/assets/link/x.svg', '<svg/>')).toThrow(/Links/);
    expect(() => ws.write('src/pages/Index.astro', page('x'))).toThrow(/Gross-/);
    expect(() => ws.write('src/pages/gross.md', 'x'.repeat(300 * 1024 + 1))).toThrow(/300 KB/);
    for (let n = 0; n < 11; n++) if (n < 10) ws.write(`src/content/g${n}.md`, 'x'.repeat(300 * 1024));
    expect(() => ws.write('src/content/g10.md', 'x'.repeat(300 * 1024))).toThrow(/3 MB/);
    const many = astro();
    expect(() => {
      for (let n = 0; n < 101; n++) many.write(`src/content/n${n}.md`, 'x');
    }).toThrow(/Höchstens 100/);
    // jede Seite mit eckigen Klammern (dynamische Route) ist ein gültiger Pfad
    expect(normalPath('src/pages/[...slug].astro')).toBe('src/pages/[...slug].astro');
  });

  it.each([
    ['Node-Modul', page('', "import fs from 'node:fs';")],
    ['Node-Modul ohne Präfix', page('', "import { exec } from 'child_process'")],
    ['ohne Leerraum', page('', 'import{a}from"fs"')],
    ['Import nur für Nebenwirkung', page('', "import 'net';")],
    ['fremdes Paket', page('', "import x from 'lodash';")],
    ['aus src hinaus', page('', "import x from '../../package.json';")],
    ['dynamisch', page('', "const x = await import('node:fs');")],
    ['glob', page('', "const x = import.meta.glob('/**');")],
    ['process', page('<p>{process.env.HOME}</p>')],
    ['process in Klammern', page('', "const e = process['env'];")],
    ['globalThis', page('', "globalThis['pro' + 'cess']")],
    ['eval', page('<script>eval("1")</script>')],
    ['Function', page('<script>new Function("x")()</script>')],
    ['fetch', page('', "const d = await fetch('https://x.ch');")],
    ['WebSocket', page('<script>new WebSocket("wss://x")</script>')],
    ['fremdes Skript', page('<script src="https://cdn.example.com/x.js"></script>')],
    ['fremdes Skript ohne Schema', page('<script defer src=//cdn.example.com/x.js></script>')],
    ['fremde Schrift', page('<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">')],
    ['fremdes Bild', page('<img alt="" src="https://images.example.com/x.jpg">')],
    ['fremdes Bild als Ausdruck', page('<img alt="" src={`https://images.example.com/x.jpg`}>')],
    ['fremdes Formularziel', page('<form action="https://example.com/x"><button>ok</button></form>')],
    ['iframe', page('<iframe src="/x"></iframe>')],
    ['javascript:', page('<a href="javascript:alert(1)">x</a>')],
    ['fremder Stil', page('<style>@import url(https://x.ch/a.css);</style>')],
    ['fremder Hintergrund', page('<style>a{background:url("//x.ch/a.png")}</style>')],
    ['Tailwind-Plugin', page('<style>@plugin "x";</style>')],
  ])('%s wird abgelehnt', (_n, text) => {
    expect(() => astro().write('src/pages/x.astro', text)).toThrow(SiteRuleError);
  });

  it('Erlaubtes bleibt erlaubt: Links nach aussen, Bild-Komponente, kleines Skript, canonical, Text mit «process»', () => {
    const ws = astro(new Map([['src/assets/bilder/01-laden.jpg', Buffer.from('x')]]));
    ws.write('src/pages/404.astro', page('x'));
    ws.write(
      'src/pages/index.astro',
      page(
        '<link rel="canonical" href="https://a.ch/" /><Base title="x"><Image src={bild} alt="Laden" /><a href="https://www.instagram.com/x">Instagram</a><a href="tel:+41310000000">Anrufen</a><p>Our process is simple. Function follows form.</p><script>document.querySelector("nav")?.addEventListener("click", () => {});</script></Base>',
        "import Base from '../layouts/BaseLayout.astro';\nimport { Image } from 'astro:assets';\nimport bild from '../assets/bilder/01-laden.jpg';",
      ),
    );
    expect(ws.issues()).toEqual([]);
    ws.write('src/pages/index.astro', page('x', "import x from '../components/Fehlt.astro';"));
    expect(ws.issues()).toEqual(['src/pages/index.astro: importierte Datei „../components/Fehlt.astro“ gibt es nicht.']);
  });

  it('Lumos: Bausteine gesperrt, Kopf, Fuss und eigene Bausteine frei, Import über @/', () => {
    const ws = astro();
    expect(ws.lumos).toBe(true);
    for (const p of ['src/components/Button.astro', 'src/components/wrapper/Section.astro', 'src/components/form/Neu.astro']) {
      expect(() => ws.write(p, page('x'))).toThrow(/Bausteine von Lumos/);
      expect(() => ws.remove(p)).toThrow(/Bausteine von Lumos/);
    }
    for (const p of ['src/components/global/Nav.astro', 'src/components/content/Preise.astro', 'src/layouts/BaseLayout.astro']) expect(ws.writable(p)).toBe(true);
    const head = (i: string) => page('<p>x</p>', `import type { HTMLAttributes } from 'astro/types';\nimport X from "${i}";`);
    ws.write('src/pages/index.astro', head('@/components/wrapper/Section.astro'));
    expect(ws.issues()).toEqual([]);
    ws.write('src/pages/index.astro', head('@/components/Fehlt.astro'));
    expect(ws.issues()).toEqual(['src/pages/index.astro: importierte Datei „@/components/Fehlt.astro“ gibt es nicht.']);
    for (const i of ['@/../package.json', '@/../../x', '@fremd/paket']) expect(() => ws.write('src/pages/index.astro', head(i))).toThrow(SiteRuleError);
    ws.write('src/pages/index.astro', page('x'));
    ws.write('src/styles/global.css', '@import "tailwindcss";\n@theme {}');
    expect(ws.issues()[0]).toContain('kein Tailwind');
  });

  it('ältere Website mit Tailwind: ohne LUMOS.md gelten die bisherigen Regeln weiter', () => {
    const ws = astro();
    ws.files.delete('LUMOS.md');
    expect(ws.lumos).toBe(false);
    ws.write('src/components/Button.astro', page('<a href="/">x</a>'));
    expect(ws.issues()[0]).toContain('@import "tailwindcss"');
    ws.write('src/styles/global.css', '@import "tailwindcss";\n@theme { --color-ink: #000; }');
    expect(ws.issues()).toEqual([]);
  });

  it('JSON, SVG und Keystatic-Konfiguration', () => {
    const ws = astro();
    expect(() => ws.write('src/content/a.json', '{')).toThrow(/JSON/);
    expect(() => ws.write('public/a.svg', '<svg onload="x()"/>')).toThrow(/Skripte/);
    const cfg = ws.files.get('keystatic.config.ts')!.text!;
    expect(() => ws.write('keystatic.config.ts', cfg.replace("'local'", "'github', repo: 'x/y'"))).toThrow(/local/);
    expect(() => ws.write('keystatic.config.ts', `import x from './package.json';\nimport '@keystatic/core/reader';\n${cfg}`)).toThrow(/nicht erlaubt/);
  });

  it('Platzhalter werden aus den Dateien gesammelt, Löschungen und SHAs stimmen auch nach Neuanlage', () => {
    const ws = astro();
    ws.write('src/content/start.json', '{"a":"[Bitte ergänzen: Telefonnummer] und [Bitte ergänzen: Adresse]","b":"[Bitte ergänzen: Telefonnummer]"}');
    expect(ws.placeholders()).toEqual(['Telefonnummer', 'Adresse']);
    ws.remove('src/content/start.json');
    expect([...ws.deleted]).toEqual(['src/content/start.json']);
    ws.write('src/content/start.json', '{}');
    expect(ws.files.get('src/content/start.json')!.sha).toBe('sha-src/content/start.json');
    expect(ws.deleted.size).toBe(0);
    expect(importsOf("import a from 'a';\nexport { b } from \"b\";\nimport 'c'")).toEqual(['a', 'b', 'c']);
  });
});

describe('Regeln für generierte WordPress-Websites', () => {
  const wp = (images?: Map<string, Buffer>) => new Workspace('wordpress', load('deploy/services/git/wordpress-starter'), images);
  const P = 'content/pages/start.html';
  const p = (html: string) => `<!-- wp:paragraph -->\n<p>${html}</p>\n<!-- /wp:paragraph -->`;

  it('Vorlage selbst besteht die Regeln; fehlende Seiten, Bilder, Vorlagen und falsche Links werden gemeldet', () => {
    const ws = wp();
    for (const [f, x] of [...ws.files]) if (ws.writable(f)) expect(() => ws.write(f, x.text)).not.toThrow();
    expect(ws.issues()).toEqual([]);
    ws.write(P, p('<a href="/kontakt/">K</a>') + '\n<!-- wp:template-part {"slug":"seite"} /-->\n<!-- wp:image -->\n<figure class="wp-block-image"><img src="/wp-content/themes/cmx-website/assets/x.svg" alt=""/></figure>\n<!-- /wp:image -->');
    ws.write('content/pages/alt.html', p('x'));
    ws.write('content/website.json', '{"locale":"de_CH","home":"start","pages":[{"slug":"start","title":"S","description":"d"},{"slug":"neu","title":"N","description":"d"}]}');
    ws.remove('theme/templates/404.html');
    expect(ws.issues().sort()).toEqual(
      [
        'content/pages/alt.html: Seite fehlt in content/website.json. Eintragen oder Datei löschen.',
        'content/pages/neu.html fehlt (steht in website.json).',
        `${P}: /wp-content/themes/cmx-website/assets/x.svg gibt es nicht.`,
        `${P}: Link auf /kontakt/ – diese Seite gibt es nicht.`,
        `${P}: theme/parts/seite.html fehlt.`,
        'theme/templates/404.html fehlt.',
      ].sort(),
    );
  });

  it.each(['theme/functions.php', 'theme/templates/x.php', 'theme/assets/x.js', 'theme/templates/a/b.html', 'theme/inc.css', 'content/pages/x.php', 'content/pages/Ä.html', 'cmx.yaml', 'README.md', '.forgejo/workflows/deploy.yml', 'theme/assets/x.png'])('%s ist gesperrt', (f) => {
    expect(() => wp().write(f, 'x')).toThrow(SiteRuleError);
  });

  it.each([
    ['PHP', p('<?php echo 1; ?>')],
    ['Skript', p('<script>x</script>')],
    ['Ereignis', p('<a href="/" onclick="x">x</a>')],
    ['HTML-Block', '<!-- wp:html --><p>x</p><!-- /wp:html -->'],
    ['HTML-Block mit Namensraum', '<!-- wp:core/html --><p>x</p><!-- /wp:core/html -->'],
    ['Shortcode', '<!-- wp:shortcode -->[x]<!-- /wp:shortcode -->'],
    ['Plugin-Block', '<!-- wp:foo/bar /-->'],
    ['Einbettung', '<!-- wp:embed {"url":"https://x.ch"} /-->'],
    ['Navigation mit ref', '<!-- wp:navigation {"ref":5} /-->'],
    ['fremdes Bild', '<!-- wp:image --><figure class="wp-block-image"><img src="https://x.ch/a.png" alt=""/></figure><!-- /wp:image -->'],
    ['fremdes Bild im Attribut', '<!-- wp:cover {"url":"https://x.ch/a.png"} --><div class="wp-block-cover"></div><!-- /wp:cover -->'],
    ['fremder Hintergrund', '<!-- wp:group --><div style="background:url(//x.ch/a.png)"></div><!-- /wp:group -->'],
    ['Bild ohne alt', '<!-- wp:image --><figure><img src="/wp-content/themes/cmx-website/assets/a.svg"/></figure><!-- /wp:image -->'],
    ['Formular', p('<form action="/x"></form>')],
    ['nicht geschlossen', '<!-- wp:group --><div></div>'],
    ['falsch verschachtelt', '<!-- wp:group --><!-- wp:columns --><!-- /wp:group --><!-- /wp:columns -->'],
    ['kaputte Attribute', '<!-- wp:heading {"level":1,} --><h1>x</h1><!-- /wp:heading -->'],
    ['Text ausserhalb', `${p('x')}\nfrei`],
  ])('Seite mit %s wird abgelehnt', (_n, html) => {
    expect(() => wp().write(P, html)).toThrow(SiteRuleError);
  });

  it('Links nach aussen, tel: und mailto: sind erlaubt; Stile und theme.json ohne fremde Adressen', () => {
    const ws = wp();
    ws.write(P, p('<a href="https://www.sbb.ch/">SBB</a> <a href="tel:+41310000000">Telefon</a> <a href="mailto:a@b.ch">Mail</a>'));
    expect(ws.issues()).toEqual([]);
    const css = ws.files.get('theme/style.css')!.text!;
    expect(() => ws.write('theme/style.css', `${css}\n@import "https://x.ch/a.css";`)).toThrow(SiteRuleError);
    expect(() => ws.write('theme/style.css', `${css}\na{background:url(https://x.ch/a.png)}`)).toThrow(SiteRuleError);
    const json = JSON.parse(ws.files.get('theme/theme.json')!.text!);
    expect(() => ws.write('theme/theme.json', JSON.stringify({ ...json, version: 2 }))).toThrow(/version/);
    json.settings.typography.fontFamilies[0].fontFace = [{ fontFamily: 'X', src: ['https://x.ch/a.woff2'] }];
    expect(() => ws.write('theme/theme.json', JSON.stringify(json))).toThrow(/fremden/);
    ws.write('theme/style.css', 'body{}');
    expect(ws.issues()[0]).toContain('Theme Name');
  });
});
