import { expect, test, type Page } from '@playwright/test';
import { boot } from './helpers';

/** GitHub meldet eine neuere Version; zählt die Abfragen */
async function newerVersion(page: Page) {
  const calls: string[] = [];
  await page.route('https://api.github.com/**', (r) => {
    calls.push(r.request().url());
    return r.fulfill({ json: [{ name: 'v99.0.0' }] });
  });
  return calls;
}

/** Tooltip der Versionsangabe */
const hint = (page: Page) => page.getByTestId('app-version').locator('[aria-label]');

test('Fusszeile: Administration sieht den Hinweis auf eine neue Version', async ({ page }) => {
  await newerVersion(page);
  await boot(page, 'dashboard', { role: 'admin' });
  await expect(page.getByTestId('app-version-update')).toHaveText(/99\.0\.0 verfügbar/);
  await expect(hint(page)).toHaveAttribute('aria-label', /^Neue Version 99\.0\.0 verfügbar/);
});

test('Fusszeile: Update-Ticket enthält einen anklickbaren Link auf System → Updates dieser Installation', async ({ page }) => {
  await newerVersion(page);
  await boot(page, 'dashboard', { role: 'admin' });
  await page.getByTestId('app-version-update').click();
  const url = `${new URL(page.url()).origin}/#/system-updates?module=system`;
  const text = page.getByTestId('ticket-editor').getByLabel('Beschreibung');
  await expect(text).toHaveValue(new RegExp(url.replace(/[.?/]/g, '\\$&')));
  await expect(text).toHaveValue(/sudo \.\/cmx\.sh update 99\.0\.0/);
  const link = page.getByTestId('ticket-links').getByRole('link');
  await expect(link).toHaveAttribute('href', url);
  const [tab] = await Promise.all([page.waitForEvent('popup'), link.click()]);
  await expect(tab.getByTestId('page-system-updates')).toBeVisible();
});

for (const role of ['member', 'readonly']) {
  test(`Fusszeile: ${role} sieht nur die eigene Version, ohne Hinweis und ohne Abfrage`, async ({ page }) => {
    const calls = await newerVersion(page);
    await boot(page, 'dashboard', { role });
    const check = async () => {
      await expect(page.getByTestId('app-version')).toHaveText(/^Version \d+\.\d+\.\d+$/);
      await expect(hint(page)).toHaveAttribute('aria-label', /^CMX One \d+\.\d+\.\d+ – Quellcode \(AGPL\)$/);
    };
    await page.waitForLoadState('networkidle');
    await check();
    expect(calls).toEqual([]);
    // War im selben Tab vorher die Administration angemeldet, darf die gemerkte Version nicht erscheinen
    await page.evaluate(() => sessionStorage.setItem('cmx-latest-version', '99.0.0'));
    await page.reload();
    await check();
  });
}
