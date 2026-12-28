import { config, fields, singleton } from '@keystatic/core';

const links = (label: string) =>
  fields.array(fields.object({ label: fields.text({ label: 'Text' }), href: fields.text({ label: 'Ziel, z. B. /kontakt' }) }), {
    label,
    itemLabel: (p) => p.fields.label.value,
  });

// Lokal: Keystatic schreibt in src/content/, danach committen und pushen → CI baut, CMX liefert aus.
export default config({
  storage: { kind: 'local' },
  ui: { brand: { name: 'Website' } },
  singletons: {
    website: singleton({
      label: 'Website: Name, Menü, Fusszeile',
      path: 'src/content/website',
      format: { data: 'json' },
      schema: {
        name: fields.text({ label: 'Name der Website' }),
        description: fields.text({ label: 'Beschreibung für Suchmaschinen', multiline: true }),
        locale: fields.text({ label: 'Sprache', defaultValue: 'de-CH' }),
        menu: links('Menü'),
        footerLinks: links('Links in der Fusszeile'),
      },
    }),
    start: singleton({
      label: 'Startseite',
      path: 'src/content/start',
      format: { data: 'json' },
      schema: {
        kicker: fields.text({ label: 'Überzeile' }),
        title: fields.text({ label: 'Titel' }),
        lead: fields.text({ label: 'Einleitung', multiline: true }),
        cta: fields.text({ label: 'Knopf-Text' }),
        ctaHref: fields.text({ label: 'Knopf-Ziel', defaultValue: '#kontakt' }),
        email: fields.text({ label: 'Kontakt-E-Mail' }),
      },
    }),
  },
});
