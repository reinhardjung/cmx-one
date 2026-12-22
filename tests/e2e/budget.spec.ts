import { expect, test } from '@playwright/test';
import { boot, mockOnly } from './helpers';

test('Budgetposten erfassen und im Business-Dashboard mit Plan, Ist und Forecast sehen', async ({ page }) => {
  await boot(page, 'budget/new?module=business');
  await page.getByTestId('budget-title').fill('Löhne Test');
  await page.getByTestId('budget-category').fill('Personal');
  await page.getByTestId('budget-amount').fill('12500');
  await page.getByRole('button', { name: 'Speichern' }).first().click();
  // Quelle „bestimmte Kontakte“ braucht einen Kontakt
  await expect(page.getByTestId('budget-editor')).toContainText('Bitte mindestens einen Kontakt wählen.');
  await page.getByTestId('budget-source').click();
  await page.getByRole('option', { name: 'Ohne Beleg' }).click();
  await page.getByRole('button', { name: 'Speichern' }).first().click();
  await expect(page).toHaveURL(/budget\/[0-9a-f-]{36}/);

  await page.goto('/#/budget?module=business');
  await expect(page.getByRole('row', { name: /Löhne Test/ })).toContainText('Personal');

  await page.goto('/#/dashboard?module=business');
  for (const t of ['budget-income', 'budget-expense', 'budget-profit']) for (const w of ['Plan', 'Ist', 'Forecast']) await expect(page.getByTestId(t)).toContainText(w);
  const row = page.getByTestId('budget-table').getByRole('row', { name: /Löhne Test/ });
  await expect(row).toContainText('Im Plan');
  await expect(row).toContainText("12'500");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(row).toContainText('Im Plan');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await row.getByRole('button', { name: 'Löhne Test' }).click();
  await expect(page.getByTestId('budget-editor')).toBeVisible();
});

test('Mitglieder sehen weder das Budget noch seine Kacheln', async ({ page }) => {
  mockOnly();
  await boot(page, 'dashboard?module=business', { role: 'member' });
  await expect(page.getByTestId('kpi-income').first()).toBeVisible();
  await expect(page.getByTestId('chart-cash').getByRole('table')).toBeAttached();
  for (const t of ['nav-budget', 'tile-budget', 'budget-income', 'budget-table']) await expect(page.getByTestId(t), t).toHaveCount(0);
  await page.goto('/#/budget?module=business');
  await expect(page.locator('main')).not.toContainText('Miete Büro');
  await expect(page.getByRole('table')).toHaveCount(0);
});
