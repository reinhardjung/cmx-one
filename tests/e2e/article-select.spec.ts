import { expect, test } from '@playwright/test';
import { boot } from './helpers';

const ARTICLE = (n: number) => `00000000-0004-4000-8000-00000000000${n}`;

/** 27.12.2026: Artikel ohne Nummer fehlten in der Auswahl („Keine Treffer“). */
test('Artikelauswahl: alle Artikel ohne Eingabe, Suche über den Titel, archivierte fehlen', async ({ page }) => {
  await boot(page, `articles/${ARTICLE(2)}?module=business`);
  await page.getByTestId('variant-number').fill('');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.goto(`/#/articles/${ARTICLE(3)}?module=business`);
  await expect(page.getByTestId('variant-number')).toHaveValue('A-120');
  await page.getByTestId('article-archive').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByText('Archiviert', { exact: true }).first()).toBeVisible();

  await page.goto('/#/receipts/new?module=business');
  await page.getByTestId('add-position').click();
  await page.getByRole('menuitem', { name: 'Artikel', exact: true }).click();
  const position = page.getByTestId('position-article');
  const field = position.getByTestId('position-article-select');
  await field.getByRole('combobox').click();
  await expect(page.getByRole('option')).toHaveText(['A-110 · Managed Hosting', 'Support-Stunde', 'Artikel hinzufügen']);
  await field.getByRole('combobox').fill('support');
  await expect(page.getByRole('option')).toHaveText(['Support-Stunde', /Artikel hinzufügen/]);
  await page.getByRole('option').first().click();
  await expect(field.getByTestId('creatable-value')).toHaveText('Support-Stunde');
  await expect(position.getByTestId('position-price')).toHaveValue(/140/);
  await expect(position.getByTestId('position-unit')).toHaveValue('Stunde');

  // Kundenserver lassen sich wählen
  await page.getByTestId('add-position').click();
  await page.getByRole('menuitem', { name: 'Server', exact: true }).click();
  const server = page.getByTestId('position-server-select');
  await server.getByRole('combobox').click();
  await page.getByRole('option', { name: 'Atelier Web' }).click();
  await expect(server.getByTestId('creatable-value')).toHaveText('Atelier Web');

  // dieselbe Auswahl bei erfassten Leistungen
  await page.goto('/#/tasks/00000000-000d-4000-8000-000000000001?module=projects');
  await page.locator('[data-section="Artikel"]').getByRole('button', { name: 'Artikel erfassen' }).first().click();
  await page.getByTestId('work-item-article').getByRole('combobox').click();
  await page.getByRole('option', { name: 'Support-Stunde', exact: true }).click();
  await expect(page.getByTestId('work-item-title')).toHaveValue('Support-Stunde');
  await expect(page.getByTestId('work-item-price')).toHaveValue(/140/);
});
