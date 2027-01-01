import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { readFileSync } from 'node:fs';

/** Eine Version für alles: die des Wurzelpakets (wie apps/server), nicht die des Arbeitsbereichs. */
const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };

/**
 * Build-Modi
 *  - preview: Frontend Edition mit Mock-Adapter (isolierte Entwicklung / Test)
 *  - backend: Entwicklung gegen apps/server (HTTP-Adapter, Proxy /api und /auth → CMX_API_URL)
 *  - production: nur produktiver HTTP-Adapter. Mock-Adapter und Mock-Anmeldung sind ausgeschlossen.
 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const adapter = mode === 'production' || mode === 'backend' ? 'http' : (env.VITE_CMX_ADAPTER ?? 'mock');
  const api = process.env.CMX_API_URL ?? 'http://127.0.0.1:8080';
  if (mode === 'production' && env.VITE_CMX_ADAPTER === 'mock') {
    throw new Error('SICHERHEIT: Der Mock-Adapter ist in Produktionsbuilds verboten (SECURITY.md).');
  }
  return {
    plugins: [react(), tailwindcss()],
    define: {
      __CMX_ADAPTER__: JSON.stringify(adapter),
      __CMX_VERSION__: JSON.stringify(pkg.version),
    },
    server: {
      port: Number(process.env.CMX_WEB_PORT ?? 5173),
      strictPort: true,
      proxy: adapter === 'http' ? { '/api': { target: api }, '/auth': { target: api }, '/dav': { target: api }, '/mcp': { target: api }, '/user': { target: api }, '/artikel': { target: api }, '/geraet': { target: api }, '/netscan': { target: api }, '/beleg': { target: api }, '/termin': { target: api } } : undefined,
    },
    build: { sourcemap: mode !== 'production', chunkSizeWarningLimit: 1500 },
  };
});
