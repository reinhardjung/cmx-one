import { defineConfig, devices } from '@playwright/test';

/**
 * Dieselben E2E-Abläufe gegen das echte Backend (apps/server + PostgreSQL, synthetische Daten).
 * Voraussetzung: scripts/dev-db.sh up. Je Test wird die Datenbank aus der Vorlage neu erzeugt (seriell).
 * Visuelle Referenzen bleiben der Frontend Edition vorbehalten (Kennzeichnung „simuliert“ unterscheidet sich).
 */
process.env.CMX_E2E_BACKEND = '1';

export default defineConfig({
  testDir: 'tests/e2e',
  testIgnore: ['visual.spec.ts'],
  globalSetup: './tests/e2e/warmup.backend.ts',
  // Tests einzeln auf die CI-Teilläufe verteilen (gleichmässig, 18.12.2026); je Lauf weiter seriell (workers: 1)
  fullyParallel: true,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: process.env.GITHUB_ACTIONS ? [['list'], ['github']] : [['list']],
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://localhost:5174',
    locale: 'de-CH',
    timezoneId: 'Europe/Zurich',
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
  },
  webServer: [
    { command: 'npm run build -w @cmx/server && node scripts/e2e-backend.mjs', url: 'http://127.0.0.1:8180/api/v1/health', reuseExistingServer: false, timeout: 120_000 },
    { command: 'npm run serve:e2e:backend -w @cmx/web', url: 'http://localhost:5174', reuseExistingServer: false, timeout: 120_000, env: { CMX_WEB_PORT: '5174', CMX_API_URL: 'http://127.0.0.1:8180' } },
  ],
});
