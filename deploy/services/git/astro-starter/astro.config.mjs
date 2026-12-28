// CMX One – Kunden-Website, immer statisch: reines HTML in dist/, der Hosting-Server liefert aus (Entscheid 20.12.2026).
// Aussehen und Bausteine: Lumos für Astro (LUMOS.md). Formulare, Shop und Login laufen über CMX One, nicht in der Website.
// Inhalte pflegen: `npm run cms` startet Keystatic unter http://localhost:4321/keystatic (schreibt ins Repo, dann pushen).
import { defineConfig, fontProviders } from 'astro/config';
import node from '@astrojs/node';
import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';
import keystatic from '@keystatic/astro';
import { isNoindexRoute } from './src/utils/seo.ts';

const cms = process.env.KEYSTATIC === '1';
const site = process.env.SITE_URL;

export default defineConfig({
  site,
  output: 'static',
  // Node und React braucht nur Keystatic im Entwicklungsmodus
  adapter: cms ? node({ mode: 'standalone' }) : undefined,
  integrations: [
    ...(site ? [sitemap({ filter: (page) => !isNoindexRoute(new URL(page).pathname) })] : []),
    ...(cms ? [react(), keystatic()] : []),
  ],
  // Eigene Schrift: Datei nach src/assets/fonts/ legen, hier eintragen, in src/layouts/BaseLayout.astro mit <Font> laden
  fonts: [
    {
      name: 'Inter',
      cssVariable: '--font-inter',
      provider: fontProviders.local(),
      options: { variants: [{ weight: '100 900', style: 'normal', src: ['./src/assets/fonts/inter.woff2'] }] },
    },
  ],
  vite: { build: { cssTarget: 'safari15.4' } },
  server: { host: true },
});
