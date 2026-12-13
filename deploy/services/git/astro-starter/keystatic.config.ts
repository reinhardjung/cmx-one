import { config, fields, singleton } from '@keystatic/core';

// Lokal: Keystatic schreibt in src/content/, danach committen und pushen → CI baut, CMX liefert aus.
export default config({
  storage: { kind: 'local' },
  ui: { brand: { name: 'Website' } },
  singletons: {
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
