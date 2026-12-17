import { chromium, type FullConfig } from '@playwright/test';

/**
 * Vorlauf für die Backend-E2E (17.12.2026): Der Vite-Dev-Server bereitet beim ersten Seitenaufruf alle Module vor
 * und lädt die Seite dabei teils neu. Das traf bisher immer den ersten Test (J1, Kalender-Abgleich) und liess ihn
 * auf CI ab und zu in die Zeitüberschreitung laufen. Hier einmal anmelden und die App vollständig laden.
 */
export default async function warmup(config: FullConfig) {
  const use = config.projects[0]!.use;
  const browser = await chromium.launch(use.launchOptions);
  try {
    const page = await browser.newPage({ baseURL: use.baseURL });
    await page.request.post('/api/v1/dev/login', { data: { role: 'admin' } });
    for (const hash of ['contacts?module=start', 'calendar?module=projects']) {
      await page.goto(`/#/${hash}`, { timeout: 120_000 });
      await page.waitForLoadState('networkidle', { timeout: 120_000 }).catch(() => undefined);
    }
  } finally {
    await browser.close();
  }
}
