import { expect, test, type Page } from '@playwright/test';
import { boot, selectOption, waitList } from './helpers';

/** 27.12.2026 (Regel 139): Werte aus Nachschlagetabellen direkt im Auswahlfeld hinzufügen. */
const add = async (page: Page, testId: string, text: string, option = `„${text}“ hinzufügen`) => {
  await page.getByTestId(testId).getByRole('combobox').fill(text);
  await page.getByRole('option', { name: option }).click();
};
const openArticle = async (page: Page) => {
  await boot(page, 'articles?module=business');
  await waitList(page);
  await page.getByRole('link', { name: 'Wartung' }).click();
  await expect(page.getByTestId('variant-color').first()).toBeVisible();
};

test('Artikel: Farbe und MWST-Satz hinzufügen, übrige Eingaben bleiben, danach überall wählbar', async ({ page }) => {
  await openArticle(page);
  await page.getByTestId('field-title').fill('Wartung Plus');
  const color = page.getByTestId('variant-color').first();
  await color.getByRole('combobox').click();
  await expect(page.getByRole('option')).toHaveText(['schwarz', 'weiss', 'silber', 'rot', 'grün', 'blau']);
  await color.getByRole('combobox').fill('türkis');
  await expect(page.getByRole('option')).toHaveText(['„türkis“ hinzufügen']);
  await page.keyboard.press('Enter');
  await expect(color.getByTestId('creatable-value')).toHaveText('türkis');
  // gleiche Schreibweise mit Grossbuchstaben und Leerzeichen: vorhandener Wert, kein Hinzufügen
  await color.getByRole('combobox').fill(' TÜRKIS ');
  await expect(page.getByRole('option')).toHaveText(['türkis']);
  await page.keyboard.press('Enter');
  const vat = page.getByTestId('field-article-vat');
  await vat.getByRole('combobox').fill('8.1');
  await expect(page.getByRole('option')).toHaveText(['8,1 %']);
  await add(page, 'field-article-vat', '7.7');
  await expect(vat.getByTestId('creatable-value')).toHaveText('7.7');
  await expect(page.getByTestId('field-title')).toHaveValue('Wartung Plus');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(color.getByTestId('creatable-value')).toHaveText('türkis');
  await expect(vat.getByTestId('creatable-value')).toHaveText('7.7');
  await page.goto('/#/receipts/new?module=business');
  await selectOption(page, 'field-vat-rate', '7.7 %');
});

test('Deaktivierter Wert wird wieder aktiviert, nicht doppelt angelegt', async ({ page }) => {
  await openArticle(page);
  const color = page.getByTestId('variant-color').first();
  await color.getByRole('combobox').click();
  await page.keyboard.press('Escape');
  await page.getByTestId('open-lookups').click();
  await expect(page.getByTestId('lookup-type-article.color')).toHaveAttribute('aria-selected', 'true');
  await page.getByTestId('lookup-active').first().click();
  await expect(page.getByText('„schwarz“ deaktiviert')).toBeVisible();
  await page.getByTestId('lookup-dialog').getByRole('button', { name: 'Schliessen' }).first().click();
  await add(page, 'variant-color', 'Schwarz', '„schwarz“ wieder aktivieren');
  await expect(color.getByTestId('creatable-value')).toHaveText('schwarz');
});

test('Zahlungsart hinzufügen', async ({ page }) => {
  await boot(page, 'receipts/new?module=business');
  await add(page, 'field-paymentMethod', 'TWINT Business');
  await expect(page.getByTestId('field-paymentMethod').getByTestId('creatable-value')).toHaveText('TWINT Business');
});

test('Inventar-Tag hinzufügen', async ({ page }) => {
  await boot(page, 'inventory/new?module=inventory');
  await add(page, 'inv-tags', 'Leihgerät');
  await expect(page.getByTestId('inv-tags').getByRole('button', { name: 'Leihgerät entfernen' })).toBeVisible();
});

test('Stundensatz: freier Betrag gilt sofort, Hinzufügen nimmt ihn in die Tabelle auf', async ({ page }) => {
  await boot(page, 'time/new?module=projects');
  await page.getByTestId('time-billable').click();
  const rate = page.getByTestId('time-rate');
  await rate.getByRole('combobox').fill('15');
  await page.getByTestId('time-description').click();
  await expect(rate.getByTestId('creatable-value')).toHaveText('15');
  await add(page, 'time-rate', '187.5');
  await expect(rate.getByTestId('creatable-value')).toHaveText('187.5');
  await rate.getByRole('combobox').fill('187,50');
  await expect(page.getByRole('option')).toHaveText(['187.5']);
});

test('Status und Service-Level öffnen die Nachschlagetabelle im neuen Tab', async ({ page }) => {
  await boot(page, 'tickets/new?module=tickets');
  await page.getByTestId('field-status').getByRole('combobox').fill('Eskaliert');
  const [tab] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('option', { name: 'Status hinzufügen' }).click()]);
  await expect(tab.getByTestId('lookup-type-project.ticketStatus')).toHaveAttribute('aria-selected', 'true');
  await expect(tab.getByTestId('lookup-new')).toHaveValue('Eskaliert');
});

test('Ohne Schreibrecht gibt es kein Hinzufügen', async ({ page }) => {
  await boot(page, 'articles?module=business', { role: 'readonly' });
  await waitList(page);
  await page.getByRole('link', { name: 'Wartung' }).click();
  await expect(page.getByTestId('variant-color').first().getByRole('combobox')).toBeDisabled();
});
