import { expect, test } from '@playwright/test';
import { boot, mockOnly } from './helpers';

/**
 * Mail-Dashboard (erscheint im Menü nur ohne eigene Domain): stürzte beim Öffnen ab, weil die Kacheln das Postfach
 * ausserhalb ihres Providers lasen (23.12.2026).
 */
test('Mail-Dashboard öffnet ohne Absturz, auch ohne Postfach und mit VIP-Absender', async ({ page }) => {
  mockOnly();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await boot(page, 'mail');
  await expect(page.getByTestId('page-mail')).toBeVisible();
  await expect(page.getByTestId('overview-unread')).toBeVisible();
  await expect(page.getByTestId('overview-recent')).not.toContainText('Wird geladen');
  await expect(page.getByTestId('overview-senders')).not.toContainText('Wird geladen');

  await page.getByRole('button', { name: 'VIP-Absender hinzufügen' }).first().click();
  await page.getByTestId('vip-address').locator('input').or(page.getByTestId('vip-address')).last().fill('chefin@example.ch');
  await page.getByTestId('vip-save').click();
  await expect(page.getByTestId('mail-vip')).toContainText('0 ungelesen');
  expect(errors).toEqual([]);
});
