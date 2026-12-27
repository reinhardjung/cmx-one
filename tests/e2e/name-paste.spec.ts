import { expect, test, type Locator, type Page } from '@playwright/test';
import { boot } from './helpers';

/** Regel 145: ganzer Name per Kopieren und Einsetzen füllt Vorname und Nachname. */
async function paste(page: Page, field: Locator, text: string) {
  await page.evaluate((t) => navigator.clipboard.writeText(t), text);
  await field.focus();
  await page.keyboard.press('ControlOrMeta+v');
}

test.beforeEach(async ({ context, page }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await boot(page, 'contacts/new?module=business');
});

test('Namen einfügen: Kontaktkopf teilt auf, Anzeigename folgt, Rückgängig leert beide Felder', async ({ page }) => {
  const first = page.getByTestId('field-firstName');
  const last = page.getByTestId('field-lastName');
  await paste(page, first, 'Christoph Mayer');
  await expect(first).toHaveValue('Christoph');
  await expect(last).toHaveValue('Mayer');
  await expect(first).toBeFocused();
  await expect(page.getByTestId('field-displayName')).toHaveAttribute('placeholder', 'Christoph Mayer');

  await page.keyboard.press('ControlOrMeta+z');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(first).toHaveValue('');
  await expect(last).toHaveValue('');

  await paste(page, last, 'Peter von Allmen');
  await expect(first).toHaveValue('Peter');
  await expect(last).toHaveValue('von Allmen');
});

test('Namen einfügen: Ansprechpartner teilt nur bei sich auf, getippte Namen bleiben im Feld', async ({ page }) => {
  await page.getByLabel('Ansprechpartner hinzufügen', { exact: true }).click();
  const card = page.getByTestId('person-card');
  await paste(page, card.getByLabel('Nachname'), 'Mayer, Christoph');
  await expect(card.getByLabel('Vorname')).toHaveValue('Christoph');
  await expect(card.getByLabel('Nachname')).toHaveValue('Mayer');
  const first = page.getByTestId('field-firstName');
  await expect(first).toHaveValue('');
  await first.pressSequentially('Anna Maria');
  await expect(first).toHaveValue('Anna Maria');
  await expect(page.getByTestId('field-lastName')).toHaveValue('');
});
