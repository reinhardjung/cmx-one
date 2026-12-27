import { expect, test, type Page } from '@playwright/test';
import { boot } from './helpers';

const addPart = async (page: Page, article: string, quantity: string) => {
  await page.locator('[data-section="Stückliste"]').getByRole('button', { name: 'Teil hinzufügen' }).first().click();
  const row = page.getByTestId('article-part').last();
  await row.getByRole('combobox').click();
  await page.getByRole('option', { name: article }).click();
  await row.getByTestId('part-quantity').fill(quantity);
};

/** Reiny 27.12.2026, Regel 147 */
test('Stückliste: Artikel aus Teilen, im Beleg aufklappen und anpassen, Materialliste', async ({ page }) => {
  await boot(page, 'articles/new?module=business');
  await page.getByTestId('field-title').fill('Arbeitsplatz einrichten');
  await page.getByRole('button', { name: 'Variante hinzufügen' }).first().click();
  await page.getByTestId('variant-number').fill('A-200');
  await addPart(page, 'A-110 · Managed Hosting', '1');
  await addPart(page, 'A-100 · Support-Stunde', '2');
  // 49 + 2 × 140; die Preisfelder füllen sich und sind gesperrt
  await expect(page.getByTestId('article-parts-sum')).toContainText('329.00');
  await expect(page.getByTestId('variant-vk')).toHaveValue('329');
  await expect(page.getByTestId('variant-vk')).toHaveAttribute('readonly', '');
  await expect(page.getByTestId('variant-ek')).toHaveAttribute('readonly', '');

  // Reihenfolge mit der Tastatur
  await page.getByTestId('part-handle').nth(1).focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('part-quantity').first()).toHaveValue('2');

  // fester Preis: VK von Hand, zurück auf gerechnet
  await page.getByText('Fester Preis').click();
  await page.getByTestId('variant-vk').fill('300');
  await expect(page.getByTestId('variant-vk')).toHaveValue('300');
  await page.getByText('Aus den Teilen gerechnet').click();
  await expect(page.getByTestId('variant-vk')).toHaveValue('329');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/articles\/[0-9a-f-]{36}/);

  // ein Artikel mit Stückliste steht nicht zur Wahl
  await page.locator('[data-section="Stückliste"]').getByRole('button', { name: 'Teil hinzufügen' }).first().click();
  await page.getByTestId('article-part').last().getByRole('combobox').click();
  await expect(page.getByRole('option').first()).toBeVisible();
  await expect(page.getByRole('option', { name: /Arbeitsplatz einrichten/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByTestId('part-remove').last().click();

  await page.goto('/#/receipts/new?module=business');
  await expect(page.getByTestId('receipt-pdf')).toBeVisible();
  await expect(page.getByTestId('receipt-material')).toHaveCount(0);
  await page.getByTestId('add-position').click();
  await page.getByRole('menuitem', { name: 'Artikel', exact: true }).click();
  const position = page.getByTestId('position-article');
  await position.getByTestId('position-article-select').getByRole('combobox').click();
  await page.getByRole('option', { name: 'A-200 · Arbeitsplatz einrichten' }).click();
  await position.getByTestId('position-quantity').fill('3');
  await expect(position.getByTestId('position-total')).toHaveValue('987.00');
  const toggle = position.getByTestId('position-parts-toggle');
  await expect(toggle).toContainText('Stückliste · 2 Teile');
  await expect(toggle).toContainText('nur intern');
  await expect(position.getByTestId('position-part')).toHaveCount(0);
  await toggle.click();
  await expect(position.getByTestId('position-part').first()).toContainText('Support-Stunde');
  await position.getByTestId('position-part-quantity').first().fill('2.5');
  await expect(position.getByTestId('position-part').first()).toContainText('(Artikel: 2)');
  await expect(position.getByTestId('position-part').first()).toContainText('7.5');
  await expect(position.getByTestId('position-price')).toHaveValue('399');
  await position.getByText('Teile auf dem Beleg aufführen (ohne Preise)').click();
  await expect(toggle).not.toContainText('nur intern');
  await expect(page.getByTestId('receipt-material')).toBeVisible();
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/receipts\/[0-9a-f-]{36}/);
  await page.reload();
  await expect(page.getByTestId('position-price')).toHaveValue('399');
  await page.getByTestId('position-parts-toggle').click();
  await expect(page.getByTestId('position-part-quantity').first()).toHaveValue('2.5');
  await expect(page.getByRole('checkbox', { name: /Teile auf dem Beleg/ })).toBeChecked();
});

test('Stückliste: «Beleg erstellen» übernimmt die Teile; leere Zeile meldet sich beim Speichern', async ({ page }) => {
  await boot(page, 'articles/00000000-0004-4000-8000-000000000003?module=business');
  await page.locator('[data-section="Stückliste"]').getByRole('button', { name: 'Teil hinzufügen' }).first().click();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Bitte einen Artikel aus der Liste wählen.').first()).toBeVisible();
  await page.getByTestId('part-remove').click();
  await addPart(page, 'A-100 · Support-Stunde', '1');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.getByTestId('article-create-receipt').click();
  await expect(page.getByTestId('position-parts-toggle')).toContainText('Stückliste · 1 Teil');
  await expect(page.getByTestId('position-price')).toHaveValue('140');
});
