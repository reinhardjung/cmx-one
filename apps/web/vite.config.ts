import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Build-Modi
 *  - preview: Frontend Edition mit Mock-Adapter (isolierte Entwicklung / Test)
 *  - production: nur produktiver HTTP-Adapter. Mock-Adapter und Mock-Anmeldung sind ausgeschlossen.
 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const adapter = mode === 'production' ? 'http' : (env.VITE_CMX_ADAPTER ?? 'mock');
  if (mode === 'production' && env.VITE_CMX_ADAPTER === 'mock') {
    throw new Error('SICHERHEIT: Der Mock-Adapter ist in Produktionsbuilds verboten (SECURITY.md).');
  }
  return {
    plugins: [react(), tailwindcss()],
    define: {
      __CMX_ADAPTER__: JSON.stringify(adapter),
      __CMX_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.1.0'),
    },
    server: { port: 5173, strictPort: true },
    build: { sourcemap: mode !== 'production', chunkSizeWarningLimit: 1500 },
  };
});
