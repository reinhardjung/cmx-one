import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };

/**
 * Server-Bundle über Vite (bereits im Stack, kein zusätzliches Build-Werkzeug).
 * @cmx/contracts und jsqr (QR-Rechnungen im Belegeingang) werden eingebunden; `pg`, das Claude-SDK und die Messung von SiteScan
 * bleiben externe Laufzeitabhängigkeiten.
 */
export default defineConfig({
  define: { __CMX_VERSION__: JSON.stringify(pkg.version) },
  ssr: { noExternal: ['@cmx/contracts', 'jsqr'], external: ['pg', '@anthropic-ai/sdk', 'lighthouse', 'puppeteer-core'] },
  build: {
    ssr: true,
    outDir: 'dist',
    target: 'node22',
    emptyOutDir: true,
    sourcemap: true,
    minify: false,
    // dev-seed.js: nur Entwicklung/Test, verweigert Produktion und nicht-leere Datenbanken
    rollupOptions: { input: { main: 'src/main.ts', 'dev-seed': 'src/dev/seed-cli.ts', 'backup-worker': 'src/backup-main.ts', 'sitescan-worker': 'src/sitescan/worker.ts' }, output: { format: 'es', entryFileNames: '[name].js' } },
  },
});
