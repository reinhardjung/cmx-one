import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };

/**
 * Server-Bundle über Vite (bereits im Stack, kein zusätzliches Build-Werkzeug).
 * @cmx/contracts wird eingebunden; `pg` bleibt externe Laufzeitabhängigkeit.
 */
export default defineConfig({
  define: { __CMX_VERSION__: JSON.stringify(pkg.version) },
  ssr: { noExternal: ['@cmx/contracts'], external: ['pg'] },
  build: {
    ssr: 'src/main.ts',
    outDir: 'dist',
    target: 'node22',
    emptyOutDir: true,
    sourcemap: true,
    minify: false,
    rollupOptions: { output: { format: 'es', entryFileNames: 'main.js' } },
  },
});
