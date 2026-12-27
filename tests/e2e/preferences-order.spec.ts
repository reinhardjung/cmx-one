import { expect, test } from '@playwright/test';
import { chooseIn, BACKEND, boot } from './helpers';

test('Ansicht: Von zwei schnellen Änderungen gilt die letzte, auch wenn die erste langsam gespeichert wird', async ({ page }) => {
  test.skip(!BACKEND, 'braucht echte Anfragen an den Server');
  await boot(page, 'dashboard?module=start');
  const tile = page.getByTestId('overview-cards').getByTestId('tile-recentContacts');
  await expect(tile).toBeVisible();
  let started = 0;
  let saved = 0;
  await page.route('**/api/v1/me/preferences', async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    if (started++ === 0) await new Promise((done) => setTimeout(done, 1000));
    await route.continue();
  });
  page.on('response', (r) => {
    if (r.url().endsWith('/me/preferences') && r.request().method() === 'PATCH') saved += 1;
  });
  await chooseIn(page, tile.getByTestId('tile-size'), 'klein');
  await chooseIn(page, tile.getByTestId('tile-size'), 'gross');
  await expect.poll(() => saved).toBe(2);
  await expect(tile).toHaveAttribute('data-size', 'large');
  await page.reload();
  await expect(tile).toHaveAttribute('data-size', 'large');
});
