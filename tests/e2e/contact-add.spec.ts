import { expect, test, type Page } from '@playwright/test';
import { boot } from './helpers';

/** „Kontakt hinzufügen“ am Ende jeder Kontaktauswahl (29.12.2026, Regel 170) */
async function addFrom(page: Page, testId: string, name: string) {
  const field = page.getByTestId(testId);
  await field.getByRole('combobox').fill(name);
  const opened = page.waitForEvent('popup');
  await page.getByRole('option', { name: 'Kontakt hinzufügen' }).click();
  return { field, tab: await opened };
}

test('Kontakt hinzufügen: neuer Tab mit dem Namen, nach dem Speichern im offenen Formular gewählt', async ({ page }) => {
  // Mock: jeder Tab hat eigene Daten, darum nur mit dem echten Backend
  test.skip(process.env.CMX_E2E_BACKEND !== '1', 'braucht gemeinsame Daten beider Tabs');
  await boot(page, 'netscan/new?module=system');
  if (process.env.SHOT) {
    await page.getByTestId('field-contact').getByRole('combobox').fill('Neue Muster AG');
    await page.screenshot({ path: '/tmp/shot/kontakt-hinzufuegen.png' });
  }
  const { field, tab } = await addFrom(page, 'field-contact', 'Neue Muster AG');
  await expect(tab.getByTestId('field-companyName')).toHaveValue('Neue Muster AG');
  if (process.env.SHOT) await tab.screenshot({ path: '/tmp/shot/kontakt-tab.png' });
  // andere Kontaktart: der Name kommt mit
  await tab.getByTestId('field-kind').getByRole('combobox').click();
  await tab.getByRole('option', { name: 'Person' }).click();
  await expect(tab.getByTestId('field-lastName')).toHaveValue('AG');
  await tab.getByTestId('field-kind').getByRole('combobox').click();
  await tab.getByRole('option', { name: 'Organisation' }).click();
  await expect(tab.getByTestId('field-companyName')).toHaveValue('Neue Muster AG');
  await tab.getByTestId('editor-save').click();
  await expect(tab).toHaveURL(/contacts\/[0-9a-f-]{36}/);
  await expect(field.getByTestId('creatable-value')).toHaveText('Neue Muster AG');
  await tab.close();

  // Beleg: Anschrift kommt wie bei der Wahl von Hand mit
  await page.goto('/#/receipts/new?module=business');
  await page.getByTestId('confirm-ok').click();
  const second = await addFrom(page, 'field-receipt-contact', 'Zweite GmbH');
  await second.tab.getByTestId('editor-save').click();
  await expect(second.field.getByTestId('creatable-value')).toHaveText('Zweite GmbH');
  await expect(page.getByLabel(/Postanschrift/)).toHaveValue(/Zweite GmbH/);
  await second.tab.close();

  // Termin: weitere Person
  await page.goto('/#/appointments/new?module=projects');
  await page.getByTestId('confirm-ok').click();
  const third = await addFrom(page, 'appt-contacts-add', 'Mia Muster');
  await expect(third.tab.getByTestId('field-firstName')).toHaveValue('Mia');
  await expect(third.tab.getByTestId('field-lastName')).toHaveValue('Muster');
  await third.tab.getByTestId('editor-save').click();
  await expect(page.getByTestId('appt-contacts-chip')).toHaveText(/Mia Muster|Muster Mia|Muster, Mia/);
});
