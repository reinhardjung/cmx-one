import { expect, test } from '@playwright/test';
import { boot, waitList } from './helpers';

/** Spaltenfilter mit festen Werten: Vorschläge beim Hineinklicken, Tippen grenzt ein, Pfeiltasten und Enter wählen (27.12.2026). */
test('Belegliste: „re“ schlägt Rechnung vor, Enter wählt sie; Währung mit Code und Namen, Standardwährung zuoberst', async ({ page }) => {
  await boot(page, 'receipts?module=business');
  await waitList(page);
  const type = page.getByTestId('filter-type');
  const options = page.getByTestId('filter-type-options').getByRole('option');
  await type.click();
  await expect(options).toHaveText(['Offerte', 'Auftragsbestätigung', 'Lieferschein', 'Rechnung', 'Gutschrift', 'Quittung']);
  await type.pressSequentially('re');
  await expect(options).toHaveText(['Alle', 'Rechnung']);
  await type.press('Enter');
  await expect(type).toHaveValue('Rechnung');
  await waitList(page);
  await expect(page.getByTestId('row').first()).toBeVisible();
  await expect(page.getByTestId('row').filter({ hasNotText: 'Rechnung' })).toHaveCount(0);

  // Hineinspringen mit Tab öffnet die Liste ebenfalls, Pfeiltasten wählen
  const cur = page.getByTestId('filter-currency');
  await cur.focus();
  const curOptions = page.getByTestId('filter-currency-options').getByRole('option');
  await expect(curOptions.first()).toHaveText('CHF – Schweizer Franken');
  await expect(cur).toHaveValue('');
  await cur.press('ArrowDown');
  await cur.press('ArrowUp');
  await cur.press('Enter');
  await expect(cur).toHaveValue('CHF');
  await expect(page.getByTestId('row').first()).toBeVisible();

  await page.getByTestId('filter-paymentStatus').click();
  await page.getByTestId('filter-paymentStatus-options').getByText('Bezahlt', { exact: true }).click();
  await expect(page.getByTestId('filter-paymentStatus')).toHaveValue('Bezahlt');
  await expect(page.getByTestId('row').filter({ hasText: 'Teilweise bezahlt' })).toHaveCount(0);
});

test('Filter aus der Adresse und Kachel-Filter wirken weiter zusammen mit der Auswahl', async ({ page }) => {
  await boot(page, 'receipts?module=business&f.type=Rechnung');
  await waitList(page);
  await expect(page.getByTestId('filter-type')).toHaveValue('Rechnung');
  await expect(page.getByTestId('row').first()).toBeVisible();
  await page.goto('/#/receipts?module=business&tile=open');
  await expect(page.getByTestId('tile-filter')).toBeVisible();
  await expect(page.getByTestId('filter-type')).toHaveValue('');
  await expect(page.getByTestId('row').first()).toBeVisible();
  await page.getByTestId('filter-type').click();
  await page.getByTestId('filter-type-options').getByText('Offerte').click();
  await expect(page.getByTestId('row')).toHaveCount(0);
  await expect(page.getByTestId('tile-filter')).toBeVisible();
});

test('Andere Listen: feste Werte sind ebenfalls auswählbar', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await waitList(page);
  await page.getByTestId('filter-kind').click();
  await expect(page.getByTestId('filter-kind-options').getByRole('option')).toHaveText(['Produkt', 'Dienstleistung']);
  await page.getByTestId('filter-kind-options').getByText('Dienstleistung').click();
  await expect(page.getByTestId('row').first()).toBeVisible();
  await expect(page.getByTestId('row').filter({ hasText: 'Produkt' })).toHaveCount(0);
});

test('Artikelliste: Status ist eine Auswahl und trifft genau den angezeigten Status', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await waitList(page);
  const status = page.getByTestId('filter-status');
  const options = page.getByTestId('filter-status-options').getByRole('option');
  await status.click();
  await expect(options).toHaveText(['Lieferbar', 'Begrenzt lieferbar', 'Nicht lieferbar', 'Ausgelaufen']);
  // letzte Spalten: die Liste bleibt ganz im Fenster
  const box = (await page.getByTestId('filter-status-options').boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(1440);
  await status.pressSequentially('nicht');
  await status.press('Enter');
  await expect(status).toHaveValue('Nicht lieferbar');
  await status.fill('');
  await status.click();
  await options.getByText('Lieferbar', { exact: true }).click();
  await expect(status).toHaveValue('Lieferbar');
  await expect(page.getByTestId('row').first()).toBeVisible();
  await expect(page.getByTestId('row').filter({ hasText: /Nicht lieferbar|Begrenzt lieferbar|Ausgelaufen/ })).toHaveCount(0);
});

test('Angeschnittenes Filterfeld: Hineinspringen rollt es ins Bild und die Liste bleibt offen', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await boot(page, 'receipts?module=business');
  await waitList(page);
  const field = page.getByTestId('filter-paymentStatus');
  const before = (await field.boundingBox())!.x;
  await field.focus();
  await expect.poll(async () => (await field.boundingBox())!.x).toBeLessThan(before);
  await page.waitForTimeout(300);
  const list = page.getByTestId('filter-paymentStatus-options');
  await expect(list.getByRole('option')).toHaveText(['Nicht erfasst', 'Offen', 'Teilweise bezahlt', 'Bezahlt', 'Überfällig']);
  expect(Math.abs((await list.boundingBox())!.x - (await field.boundingBox())!.x)).toBeLessThan(2);
});
