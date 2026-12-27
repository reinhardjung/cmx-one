import { expect, test } from '@playwright/test';
import { boot } from './helpers';

/** Feste Auswahl (Regel 142): Farbmarke im Feld, lange Listen mit Suchfeld, vollständig mit der Tastatur bedienbar. */
test('Kontakt: Status als Farbmarke, Kanton per Tastatur suchen und wählen ohne zu speichern', async ({ page }) => {
  await boot(page, 'contacts/00000000-0003-4000-8000-000000000066?module=start');
  await expect(page.getByTestId('editor-title')).toBeVisible();
  const fixed = (label: string) => page.locator('[data-select=fixed]').filter({ hasText: label }).first();
  await expect(fixed('Status').getByRole('button').first()).toContainText('Aktiv');

  const canton = fixed('Kanton');
  await canton.getByRole('button').first().focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('select-search')).toBeVisible();
  await page.keyboard.type('zür');
  await expect(page.getByRole('option')).toHaveText(['Zürich']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(canton).toContainText('Zürich');
  // Enter hat gewählt, nicht gespeichert: Der Editor ist noch offen und lässt sich speichern
  await expect(page.getByTestId('editor-save')).toBeEnabled();
  await expect(page).toHaveURL(/contacts\/00000000-0003/);
});
