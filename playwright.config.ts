import { defineConfig, devices } from '@playwright/test';

/**
 * E2E- und visuelle Regressionstests der Frontend Edition (Mock-Adapter, keine produktiven Dienste).
 * Visuelle Referenzen liegen unter tests/e2e/__screenshots__ und sind die neuen verbindlichen Testreferenzen.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  // CI (Linux): visuelle Referenzen stammen von macOS (Schriftbild weicht ab) → dort auslassen
  testIgnore: process.env.CMX_SKIP_VISUAL ? ['visual.spec.ts'] : [],
  fullyParallel: true,
  workers: 4,
  retries: 0,
  timeout: 60_000,
  // in CI zusätzlich als GitHub-Anmerkungen (öffentlich lesbar, auch ohne Anmeldung)
  reporter: process.env.GITHUB_ACTIONS ? [['list'], ['github']] : [['list']],
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFilePath}/{arg}{ext}',
  expect: { timeout: 10_000, toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled' } },
  use: {
    baseURL: 'http://localhost:5173',
    locale: 'de-CH',
    timezoneId: 'Europe/Zurich',
    trace: 'retain-on-failure',
    ...devices['Desktop Chrome'],
    viewport: { width: 1440, height: 900 },
  },
  // Gebautes Frontend statt Vite-Dev-Server (18.12.2026): rund doppelt so schnell und ohne Neuladen der Seite,
  // wenn der Dev-Server während der Tests Module nachbereitet (Ursache wackeliger Klicktests auf CI)
  webServer: {
    command: 'npm run serve:e2e -w @cmx/web',
    url: 'http://localhost:5173',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
