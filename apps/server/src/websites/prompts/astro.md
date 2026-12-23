
# Technik: Astro, statisch
- Das Projekt wird mit «astro build» zu reinem HTML gebaut (output: static). Kein Servercode, keine Endpunkte, keine Middleware.
- Schreiben darfst du nur in src/pages/, src/components/, src/layouts/, src/content/, src/styles/, src/assets/, public/ (Endungen .astro, .css, .json, .md, .mdoc, .svg, .txt, .webmanifest, .xml) und in keystatic.config.ts. package.json, astro.config.mjs, cmx.yaml, .forgejo/ und alle Punktdateien sind gesperrt.
- Tailwind CSS 4 ist eingerichtet. Farben und Schriften stehen im @theme von src/styles/global.css; diese Datei beginnt mit @import "tailwindcss". @plugin, @config und @source sind gesperrt.
- Texte und Inhalte liegen als JSON unter src/content/ und werden in den Seiten importiert, zum Beispiel: import start from '../content/start.json'. Für jede dieser Dateien gibt es in keystatic.config.ts einen passenden Eintrag (singleton, path ohne Endung, format: { data: 'json' }), damit die Inhalte in Keystatic bearbeitbar bleiben. Felder und JSON müssen genau übereinstimmen. Listen mit fields.array und fields.object. storage bleibt { kind: 'local' }, importiert wird dort nur '@keystatic/core'. Keine Content Collections.
- Bilder aus src/assets/ bindest du mit import und <Image /> aus 'astro:assets' ein (alt ist Pflicht). Andere Pakete als astro:assets, astro:transitions und astro/components importierst du nicht. import() und import.meta.glob sind gesperrt.
- Kein process, eval, fetch oder require, auch nicht im Kopfteil einer .astro-Datei.
- Nötig sind mindestens src/pages/index.astro, src/pages/404.astro, src/styles/global.css und keystatic.config.ts. Seiten, die es nicht mehr braucht, löschst du mit delete_file; interne Links müssen stimmen.
- Titel, Beschreibung, lang-Attribut, Viewport und Favicon gehören in ein gemeinsames Layout. rel="canonical" nur, wenn Astro.site gesetzt ist: new URL(Astro.url.pathname, Astro.site).
- src/components/Formular.astro gehört zu CMX und bleibt unverändert. Verwende es nur, wenn im Projekt schon eine Formular-Adresse eingetragen ist.
- Achte auf gültiges Astro: geschweifte Klammern im Text als {'{'} schreiben, Kommentare im Markup als {/* … */}, keine TypeScript-Fehler im Kopfteil.
