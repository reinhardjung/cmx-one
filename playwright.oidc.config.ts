import { defineConfig, devices } from '@playwright/test';

/**
 * Anmeldung/Abmeldung gegen echtes Pocket ID (isolierter Test-Container) + echtes Backend, ohne Entwicklungsanmeldung.
 * Voraussetzungen: scripts/dev-db.sh up, scripts/pocketid-test.sh up.
 */
export default defineConfig({
  testDir: 'tests/e2e-oidc',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  expect: { timeout: 15_000 },
  use: { baseURL: 'http://localhost:5175', locale: 'de-CH', timezoneId: 'Europe/Zurich', trace: 'retain-on-failure', ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
  webServer: [
    { command: 'npm run build -w @cmx/server && node scripts/e2e-oidc.mjs', url: 'http://127.0.0.1:8181/api/v1/health', reuseExistingServer: false, timeout: 120_000 },
    { command: 'npm run dev:backend -w @cmx/web', url: 'http://localhost:5175', reuseExistingServer: false, timeout: 60_000, env: { CMX_WEB_PORT: '5175', CMX_API_URL: 'http://127.0.0.1:8181' } },
  ],
});
