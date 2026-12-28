import { expect, test } from '@playwright/test';
import { BACKEND, boot, selectOption } from './helpers';

/** Kachel „Besucher“ (Regel 153): erst bei einer von CMX gehosteten Website, Schalter am Anfang aus, dann Zahlen und Datenschutz-Absatz */
test('Instanz: Besucher zählen einschalten, Zahlen und Datenschutz-Absatz, ausschalten', async ({ page, context }) => {
  test.skip(BACKEND, 'Hosting braucht Termix');
  test.slow();
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await boot(page, 'instances/new?module=server');
  await page.getByTestId('field-name').fill('Blog Kunde');
  await selectOption(page, 'field-application', 'WordPress');
  await selectOption(page, 'field-server', 'Bergwerk Apps');
  await page.getByTestId('field-domain').fill('blog.kunde.example.ch');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/#\/instances\/[0-9a-f-]+/);
  const hosting = page.getByTestId('instance-hosting');
  await expect(hosting.getByTestId('instance-provision')).toBeVisible();
  // noch nicht auf dem Server: keine Kachel
  const card = page.getByTestId('website-stats');
  await expect(card).toHaveCount(0);
  await hosting.getByTestId('instance-provision').click();
  // danach ohne Neuladen da, Schalter aus, keine Zahlen
  await expect(card).toBeVisible({ timeout: 40_000 });
  const toggle = card.getByRole('switch', { name: 'Besucher zählen' });
  await expect(toggle).not.toBeChecked();
  await expect(card.getByTestId('website-stats-visitors')).toHaveCount(0);
  await expect(card.getByTestId('website-stats-privacy')).toHaveCount(0);
  await card.getByText('Besucher zählen', { exact: true }).click();
  await expect(page.getByText('Besucher werden gezählt').last()).toBeVisible();
  await expect(toggle).toBeChecked();
  await expect(card.getByTestId('website-stats-visitors')).toHaveText(/^1.284$/);
  await expect(card.getByTestId('website-stats-pageviews')).toHaveText(/^3.967$/);
  await expect(card).not.toContainText('sobald die Website live ist');
  await expect(card.getByTestId('website-stats-pages')).toContainText('/angebot');
  await expect(card.getByTestId('website-stats-sources')).toContainText('google.com');
  await card.getByTestId('website-stats-privacy-copy').click();
  await expect(page.getByText('Absatz kopiert').last()).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('keine Cookies gesetzt und keine IP-Adressen gespeichert');
  await page.setViewportSize({ width: 1440, height: 1500 });
  await card.scrollIntoViewIfNeeded();
  if (process.env.CMX_SHOT) await page.locator('section,div').filter({ has: card }).last().screenshot({ path: process.env.CMX_SHOT });
  await card.getByText('Besucher zählen', { exact: true }).click();
  await expect(page.getByText('Zählen ausgeschaltet').last()).toBeVisible();
  await expect(toggle).not.toBeChecked();
  await expect(card.getByTestId('website-stats-visitors')).toHaveCount(0);
});
