import { defineConfig } from 'vitest/config';

/** Backend-Tests gegen echte PostgreSQL (scripts/dev-db.sh up). Je Test eine frische Kopie der Vorlagen-DB. */
export default defineConfig({
  define: { __CMX_VERSION__: JSON.stringify('test'), __CMX_ADAPTER__: JSON.stringify('http') },
  test: {
    include: ['tests/server/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['tests/server/global-setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
