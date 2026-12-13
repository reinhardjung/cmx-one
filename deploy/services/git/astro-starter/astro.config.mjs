// CMX One – Kunden-Website. Art kommt aus CMX (Actions-Variable CMX_SITE_TYPE):
//   static → reines HTML in dist/ (Caddy liefert aus)
//   server → Node-Server (Formulare, Shop), rootless Podman auf dem Hosting-Server, lauscht auf HOST/PORT
// Inhalte pflegen: `npm run cms` startet Keystatic unter http://localhost:4321/keystatic (schreibt ins Repo, dann pushen).
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';
import react from '@astrojs/react';
import keystatic from '@keystatic/astro';
import tailwindcss from '@tailwindcss/vite';

const server = process.env.CMX_SITE_TYPE === 'server';
const cms = process.env.KEYSTATIC === '1';

export default defineConfig({
  site: process.env.SITE_URL,
  output: server ? 'server' : 'static',
  adapter: server || cms ? node({ mode: 'standalone' }) : undefined,
  integrations: [react(), ...(cms ? [keystatic()] : [])],
  vite: { plugins: [tailwindcss()] },
  server: { host: true },
});
