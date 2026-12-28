
# Aussehen: Lumos
Das Projekt baut auf «Lumos für Astro» auf: fertige Bausteine und gewöhnliches CSS mit Variablen. Kein Tailwind, keine Tailwind-Klassen. Die Bausteine unten sind vollständig beschrieben; lies ihre Dateien nur, wenn etwas unklar bleibt.
- Eigene Dateien importierst du mit «@/» (= src/), zum Beispiel: import Section from "@/components/wrapper/Section.astro".
- Gesperrt sind src/components/Button.astro und die Ordner form, interactive, item, media, typography, utility und wrapper. Kopf (src/components/global/Nav.astro), Fuss (Footer.astro) und src/layouts/BaseLayout.astro darfst du anpassen.
- Das Aussehen des Betriebs entsteht zuerst in src/styles/base.css: Farben (--light-*, --dark-*, --brand-500, --brand-text), Schriften (--primary-family, je Stufe --h1-font-family und --h1-font-weight), Grössen (--h1-min und --h1-max in Pixel), Rundungen (--radius-*), Abstände (--section-space-*). Ändere dort die Werte, nicht die Namen. Weitere Farbflächen als eigene Klasse .theme-name mit --background, --background-2, --text, --heading-accent. Prüfe die Kontraste auch für Knöpfe (--button-*, auch -hover) und in dunklen Flächen.
- src/styles/global.css bleibt, wie sie ist. Inter ist als Schrift eingebaut. Passt ein Schriftstapel des Systems besser, setze ihn in base.css und entferne die Zeile <Font … /> aus BaseLayout.astro, wenn Inter nirgends mehr vorkommt.
- Name, Beschreibung, Sprache, Menü und Links der Fusszeile stehen in src/content/website.json. Diesen Eintrag in keystatic.config.ts behältst du.
- Jede Seite nutzt <Layout title description> aus "@/layouts/BaseLayout.astro". Es liefert Kopf, Sprunglink, <main> und Fuss; setze kein zweites <main>.

## Bausteine (Pfad unter @/components/)
- wrapper/Section: Abschnitt über die ganze Breite. theme (inherit, light, dark, brand), paddingTop und paddingBottom (none, small, medium, large), gap (0–8), align (start, center, end), id, class (z. B. eigene theme-Klasse).
- wrapper/ContentWrapper: Inhalt mit Anordnung. variant: stack (mit centered), auto-width, columns, breakout, contain (diese drei mit reverse), sticky-content, sticky-visual, card (Text auf Bild, mediaOpacity 0–100). Zweite Spalte: Element mit slot="column2".
- wrapper/Grid: xsmall, small, medium, large = Anzahl Spalten; oder variant="autofit" mit minColumnWidth in rem.
- wrapper/ButtonWrapper: Reihe von Knöpfen.
- Button: href; variant main oder link; emphasis primary oder secondary. Echter Knopf: element="button" type="submit".
- typography/Eyebrow (variant default oder tag), typography/Heading (tag h1–h6, variant display, h1–h6, maxWidth in Zeichen), typography/Paragraph (variant large, main, small, h1–h6, maxWidth), typography/RichText (längerer Fliesstext mit HTML).
- item/Card: eyebrow, heading, headingTag, text, buttonLabel mit buttonHref; variant default, cover oder stacked, die beiden letzten mit image und imageAlt.
- media/Img: src (importiertes Bild), alt, class wie ratio-4-5 oder radius-small; oben auf der Seite loading="eager" fetchPriority="high". media/Icon: src (importiertes SVG), variant small, medium, large.
- interactive/Accordion mit interactive/AccordionItem (heading, Inhalt), interactive/Slider (label, xsmall bis large = sichtbare Bilder), interactive/Tabs (interactive/TabLink mit slot="links", danach je Reiter ein Element), interactive/Modal (id, label), interactive/Marquee (label).
- form/Input (label, name, variant text, email, phone, number, date, required), form/Textarea, form/Select (options), form/Choice (label, type checkbox oder radio), form/Fieldset (legend). Nur innerhalb von <Formular … class="form-fields"> verwenden und name immer angeben.

## Eigene Bausteine
- Nur, wenn es eigenes CSS oder ein Skript braucht. Ablage in src/components/content/, Stil in der Datei selbst: <style is:global> mit @layer components { … }, Wurzelklasse mit Endung _wrap, Kinder mit demselben Namen davor. Masse in rem, Farben und Abstände über die Variablen (--space-1 bis --space-8, --text, --border).
- An Bausteine von Lumos hängst du nur vorhandene Hilfsklassen (margin-top-4, gap-row-6, max-width-small …), keine eigenen.
- Damit die Seite nicht wie ein Baukasten wirkt, gib ihr mindestens einen eigenen Baustein, der zum Betrieb passt.
