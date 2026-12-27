import { expect, test, type Page } from '@playwright/test';
import { BACKEND, boot, selectOption } from './helpers';

/** 27.12.2026 (Regel 137): Fehlendes aus dem Beleg erfassen, Instanzen als Position, Vorlagen für Texte und Abschnitte. */
const add = async (page: Page, kind: string) => {
  await page.getByTestId('add-position').click();
  await page.getByRole('menuitem', { name: kind, exact: true }).click();
};
/** Zurück zum Beleg-Tab: Headless meldet den Tabwechsel nicht von selbst als Fokus */
const back = async (page: Page) => {
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
};

test('Beleg: „hinzufügen“ öffnet die Verwaltung mit dem Namen im neuen Tab', async ({ page }) => {
  await boot(page, 'receipts/new?module=business');
  await page.getByTestId('field-subject').fill('Noch nicht gespeichert');
  for (const [kind, id, field] of [
    ['Artikel', 'article', 'field-title'],
    ['Server', 'server', 'field-name'],
    ['Instanz', 'instance', 'field-name'],
  ] as const) {
    await add(page, kind);
    const select = page.getByTestId(`position-${id}-select`);
    await select.getByRole('combobox').fill('Susi');
    const [tab] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('option', { name: `${kind} hinzufügen` }).click()]);
    await expect(tab.getByTestId(field)).toHaveValue('Susi');
    await tab.close();
  }
  for (const [kind, id] of [['Abschnitt', 'section'], ['Text', 'text']] as const) {
    await add(page, kind);
    await page.getByTestId(`position-${id}-select`).getByRole('combobox').fill('Vorarbeiten');
    const [tab] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('option', { name: `${kind} hinzufügen` }).click()]);
    await expect(tab.getByTestId(`lookup-type-receipt.${id}`)).toHaveAttribute('aria-selected', 'true');
    await expect(tab.getByTestId('lookup-new')).toHaveValue('Vorarbeiten');
    await tab.close();
  }
  await expect(page.getByTestId('field-subject')).toHaveValue('Noch nicht gespeichert');
});

test('Beleg: nur Vorhandenes ist wählbar, Server und Instanz immer als „Stück“', async ({ page }) => {
  await boot(page, 'receipts/new?module=business');
  await add(page, 'Server');
  const server = page.getByTestId('position-server-select').getByRole('combobox');
  await expect(page.getByTestId('position-unit')).toHaveValue('Stück');
  await expect(page.getByTestId('position-unit')).toHaveAttribute('readonly', '');
  await server.fill('Susi');
  await page.getByTestId('position-price').click();
  await expect(server).toHaveValue('');
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('position-server')).toContainText('Bitte einen Server aus der Liste wählen.');
  // die Liste klappt beim Sprung zum Feld nicht auf und verdeckt den Grund nicht
  await expect(server).toBeFocused();
  await expect(page.getByRole('option')).toHaveCount(0);
  await expect(page).toHaveURL(/receipts\/new/);
  await selectOption(page, 'position-server-select', 'Atelier Web');
});

test('Beleg: im neuen Tab Erfasstes ist nach der Rückkehr wählbar, der offene Beleg bleibt', async ({ page }) => {
  test.skip(!BACKEND, 'Der Mock speichert je Tab');
  await boot(page, 'receipts/new?module=business');
  await add(page, 'Server');
  await page.getByTestId('position-price').fill('250');
  await page.getByTestId('position-server-select').getByRole('combobox').fill('Susi');
  let [tab] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('option', { name: 'Server hinzufügen' }).click()]);
  await expect(tab.getByTestId('field-name')).toHaveValue('Susi');
  await tab.getByTestId('editor-save').click();
  await expect(tab.getByText('Gespeichert').first()).toBeVisible();
  await tab.close();
  await back(page);
  await selectOption(page, 'position-server-select', 'Susi');
  await expect(page.getByTestId('position-price')).toHaveValue(/250/);

  await add(page, 'Text');
  await page.getByTestId('position-text-select').getByRole('combobox').fill('Garantie');
  [tab] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('option', { name: 'Text hinzufügen' }).click()]);
  await tab.getByLabel('Zusätzliche Notiz für neuen Wert').fill('Zwei Jahre ab Lieferung.');
  await tab.getByTestId('lookup-save-new').click();
  await expect(tab.getByTestId('lookup-label').first()).toHaveValue('Garantie');
  await tab.close();
  await back(page);
  await selectOption(page, 'position-text-select', 'Garantie');
  const text = page.getByTestId('position-text');
  await expect(text.getByTestId('position-title')).toHaveValue('Garantie');
  await expect(text.getByTestId('position-note')).toContainText('Zwei Jahre ab Lieferung.');
  // Kopie: im Beleg frei änderbar
  await text.getByTestId('position-title').fill('Garantie und Service');
  await expect(page.getByTestId('position-server-select').getByTestId('creatable-value')).toHaveText('Susi');
});
