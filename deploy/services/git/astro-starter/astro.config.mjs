// CMX One – Kunden-Website, immer statisch: reines HTML in dist/, der Hosting-Server liefert aus (Entscheid 20.12.2026).
// Formulare, Shop und Login laufen über CMX One, nicht in der Website.
// Inhalte pflegen: `npm run cms` startet Keystatic unter http://localhost:4321/keystatic (schreibt ins Repo, dann pushen).
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import react from '@astrojs/react';
import keystatic from '@keystatic/astro';
import tailwindcss from '@tailwindcss/vite';

const cms = process.env.KEYSTATIC === '1';

export default defineConfig({
  site: process.env.SITE_URL,
  output: 'static',
  // nur für Keystatic im Entwicklungsmodus
  adapter: cms ? node({ mode: 'standalone' }) : undefined,
  integrations: [react(), ...(cms ? [keystatic()] : [])],
  vite: { plugins: [tailwindcss()] },
  server: { host: true },
});
