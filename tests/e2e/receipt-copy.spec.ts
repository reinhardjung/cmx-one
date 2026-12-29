import { expect, test } from '@playwright/test';
import { boot } from './helpers';

/** 29.12.2026 (Regel 165): Beleg als anderen Typ duplizieren, im Editor und im Zeilenmenü der Liste. */

test('Beleg: „Duplizieren“ öffnet das Menü, die Rechnung öffnet sich, beide verweisen aufeinander', async ({ page }) => {
  await boot(page, 'receipts?module=business');
  await page.getByRole('row', { name: /Offerte/ }).first().getByTestId('row-menu').click();
  await page.getByRole('menuitem', { name: 'Bearbeiten' }).click();
  await expect(page.getByTestId('receipt-editor')).toBeVisible();
  const offer = page.url();
  await page.getByTestId('receipt-duplicate').click();
  await expect(page.getByRole('menuitem')).toHaveText(['Duplizieren', 'Als Auftragsbestätigung duplizieren', 'Als Lieferschein duplizieren', 'Als Rechnung duplizieren', 'Als Rechnung und Lieferschein duplizieren']);
  await page.getByRole('menuitem', { name: 'Als Rechnung duplizieren' }).click();
  await expect(page.getByText('Duplikat angelegt')).toBeVisible();
  await expect(page).not.toHaveURL(offer);
  await expect(page.getByTestId('receipt-created-from')).toHaveText(/^Erstellt aus Offerte \S+$/);
  await expect(page.getByRole('radio', { name: 'Rechnung', exact: true })).toBeChecked();
  await page.getByTestId('receipt-created-from').getByRole('link').click();
  await expect(page).toHaveURL(offer);
  await expect(page.getByTestId('receipt-copies')).toHaveText(/^Daraus erstellt: Rechnung RE-\S+$/);
});

test('Belegliste: Zeilenmenü ohne den eigenen Typ, Rechnung und Lieferschein auf einmal', async ({ page }) => {
  await boot(page, 'receipts?module=business');
  await page.getByRole('row', { name: /Rechnung/ }).first().getByTestId('row-menu').click();
  await expect(page.getByRole('menuitem', { name: /duplizieren$/ })).toHaveText(['Als Offerte duplizieren', 'Als Auftragsbestätigung duplizieren', 'Als Lieferschein duplizieren']);
  await page.keyboard.press('Escape');
  await page.getByRole('row', { name: /Offerte/ }).first().getByTestId('row-menu').click();
  await page.getByRole('menuitem', { name: 'Als Rechnung und Lieferschein duplizieren' }).click();
  await expect(page.getByTestId('receipt-created-from')).toContainText('Erstellt aus Offerte');
  await expect(page.getByRole('radio', { name: 'Rechnung', exact: true })).toBeChecked();
  // die beiden neuen Belege sind auch voneinander aus erreichbar
  await page.getByTestId('receipt-related').getByRole('link', { name: /^Lieferschein LS-/ }).click();
  await expect(page.getByRole('radio', { name: 'Lieferschein', exact: true })).toBeChecked();
  await expect(page.getByTestId('receipt-related')).toHaveText(/^Gehört auch dazu: Rechnung RE-\S+$/);
  await page.getByTestId('receipt-created-from').getByRole('link').click();
  await expect(page.getByTestId('receipt-copies')).toHaveText(/^Daraus erstellt: Rechnung RE-\S+, Lieferschein LS-\S+$/);
});

test('Andere Module: „Duplizieren“ bleibt ein einfacher Knopf; reines Duplizieren im Beleg ohne Verweis', async ({ page }) => {
  await boot(page, 'receipts?module=business');
  await page.getByRole('row', { name: /Offerte/ }).first().getByTestId('row-menu').click();
  await page.getByRole('menuitem', { name: 'Duplizieren', exact: true }).click();
  await expect(page.getByTestId('receipt-editor')).toBeVisible();
  await expect(page.getByTestId('receipt-created-from')).toHaveCount(0);
  await page.goto('/#/contacts?module=start');
  await page.getByRole('row', { name: /Kim Berger/ }).getByTestId('row-menu').click();
  await expect(page.getByRole('menuitem', { name: /uplizieren/ })).toHaveText(['Duplizieren']);
});

test('Menü beginnt an der linken Kante des Duplizieren-Symbols und bleibt am Handy im Bild', async ({ page }) => {
  await boot(page, 'receipts?module=business');
  await page.getByRole('row', { name: /Offerte/ }).first().getByTestId('row-menu').click();
  await page.getByRole('menuitem', { name: 'Bearbeiten' }).click();
  const button = page.getByTestId('receipt-duplicate');
  const popover = page.locator('[data-slot="dropdown-popover"]');
  await button.click();
  await expect.poll(async () => Math.abs((await popover.boundingBox())!.x - (await button.boundingBox())!.x)).toBeLessThan(3);
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 844 });
  await button.click();
  await expect(popover).toBeVisible();
  await expect.poll(async () => { const b = (await popover.boundingBox())!; return b.x >= 0 && b.x + b.width <= 390; }).toBe(true);
});
