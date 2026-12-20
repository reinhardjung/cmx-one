import { expect, test } from '@playwright/test';
import { boot } from './helpers';

/** Issue 9 (20.12.2026): Rabatt pro Belegposition – „50“ = CHF 50.00, „10%“ = 10 %. */
test('Belege: Rabatt pro Position als Betrag in CHF oder in Prozent', async ({ page }) => {
  await boot(page, 'receipts/00000000-0005-4000-8000-000000000001?module=business');
  const disc = page.getByLabel('Position 2 Rabatt');
  const total = page.getByLabel('Position 2 Gesamt');
  await expect(total).toHaveValue('588.00');
  await disc.fill('50');
  await expect(total).toHaveValue('538.00');
  await disc.blur();
  await expect(disc).toHaveValue('50.00');
  await disc.fill('10%');
  await expect(total).toHaveValue('529.20');
  await disc.blur();
  await expect(disc).toHaveValue('10%');
  await disc.fill('12.5');
  await expect(total).toHaveValue('575.50');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Position 2 Rabatt')).toHaveValue('12.50');
  await expect(page.getByLabel('Position 2 Gesamt')).toHaveValue('575.50');
});
