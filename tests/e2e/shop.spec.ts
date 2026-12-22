import { expect, test } from '@playwright/test';
import { boot } from './helpers';

// Online-Shop (Reiny 20.12.2026): Versand je Artikel, nur bei nicht-digitalen Produkten; Freischaltung in den Einstellungen
test('Artikel: Versandart und Versandkosten nur für nicht-digitale Produkte', async ({ page }) => {
  await boot(page, 'articles/new?module=business');
  await expect(page.getByTestId('field-article-shipping-cost')).toBeVisible();
  await page.getByText('Digital (kein Versand)').click();
  await expect(page.getByTestId('field-article-shipping-cost')).toHaveCount(0);
  await page.getByText('Digital (kein Versand)').click();
  await expect(page.getByTestId('field-article-shipping-cost')).toBeVisible();
});

test('Einstellungen · Online-Shop: Freischalten braucht einen Absender', async ({ page }) => {
  await boot(page, 'dashboard?module=shop');
  await page.getByTestId('open-settings').click();
  const dlg = page.getByTestId('settings-dialog');
  await dlg.getByRole('tab', { name: 'Online-Shop' }).click();
  const panel = dlg.getByTestId('shop-settings');
  await expect(panel.getByTestId('shop-settings-state')).toContainText('Nicht freigeschaltet');
  await panel.getByText('Online-Shop freigeschaltet').click();
  await panel.getByTestId('shop-settings-save').click();
  await expect(panel.getByText('Bitte wählen.')).toBeVisible();
  await expect(panel.getByTestId('shop-settings-state')).toContainText('Nicht freigeschaltet');
});

test('Einstellungen · Belege: Payrexx-Zugang mit API-Schlüssel (nur schreibend)', async ({ page }) => {
  await boot(page, 'receipts?module=business');
  await page.getByTestId('open-settings').click();
  const dlg = page.getByTestId('settings-dialog');
  await dlg.getByRole('tab', { name: 'Belege' }).click();
  const box = dlg.getByTestId('payrexx-settings');
  await expect(box.getByTestId('payrexx-state')).toHaveText('Kein API-Schlüssel');
  await expect(box.getByTestId('payrexx-check')).toBeDisabled();
  await box.getByTestId('payrexx-secret').fill('api-geheim');
  await box.getByTestId('payrexx-save').click();
  await expect(box.getByTestId('payrexx-state')).toHaveText('Schlüssel gespeichert, Instanz fehlt');
  await expect(box.getByTestId('payrexx-secret')).toHaveValue('');
  await expect(box.getByTestId('payrexx-webhook')).toHaveValue(/\/api\/v1\/payrexx\/webhook$/);
});
