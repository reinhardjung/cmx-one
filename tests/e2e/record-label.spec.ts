import { expect, test } from '@playwright/test';
import { boot, chooseIn } from './helpers';

/** Regel 175: Label öffnet den gewählten Datensatz, sonst die Liste, immer im neuen Tab */
const RECORD = (path: string) => new RegExp(`#/${path}/[0-9a-f-]{36}\\?`);
const LIST = (path: string) => new RegExp(`#/${path}\\?`);

test('Label „Kontakt“: ohne Wahl alle Kontakte, mit Wahl dieser Kontakt, Eingaben bleiben', async ({ page }) => {
  await boot(page, 'netscan/new?module=system');
  const field = page.getByTestId('field-contact');
  const label = field.getByTestId('label-contact');
  await expect(label).toHaveText('Kontakt');
  await expect(label).toHaveAttribute('href', LIST('contacts'));
  await chooseIn(page, field, 'Atelier Nord');
  await expect(label).toHaveAttribute('href', RECORD('contacts'));
  await expect(page.getByText('Kontakt öffnen')).toHaveCount(0);
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/shot/label-kontakt.png' });
  const popup = page.waitForEvent('popup');
  await label.click();
  const tab = await popup;
  await expect(tab.getByTestId('field-companyName')).toHaveValue('Atelier Nord');
  await tab.close();
  await expect(field.getByTestId('creatable-value')).toHaveText('Atelier Nord');
});

test('Beleg: Kontakt und Artikel über das Label', async ({ page }) => {
  await boot(page, 'receipts/00000000-0005-4000-8000-000000000002?module=business');
  const contact = page.getByTestId('field-receipt-contact');
  await expect(contact.getByTestId('label-contact')).toHaveAttribute('href', RECORD('contacts'));
  await expect(contact.getByText('öffnen')).toHaveCount(0);
  await expect(page.getByTestId('position-article-select').first().getByTestId('label-article')).toHaveAttribute('href', /#\/articles\/[0-9a-f-]{36}\?.*variant=/);
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/shot/label-beleg.png', fullPage: true });
});

test('Instanz: Server über das Label', async ({ page }) => {
  await boot(page, 'instances/new?module=server');
  const server = page.getByTestId('field-server');
  await expect(server.getByTestId('label-server')).toHaveAttribute('href', LIST('servers'));
  await server.getByRole('combobox').click();
  await page.getByRole('option').first().click();
  await expect(server.getByTestId('label-server')).toHaveAttribute('href', RECORD('servers'));
});

test('Gesperrtes Feld: Das Label öffnet den Kontakt trotzdem', async ({ page }) => {
  await boot(page, 'receipts/00000000-0005-4000-8000-000000000002?module=business', { role: 'readonly' });
  const field = page.getByTestId('field-receipt-contact');
  await expect(field.getByRole('combobox')).toBeDisabled();
  const popup = page.waitForEvent('popup');
  await field.getByTestId('label-contact').click();
  await expect(await popup).toHaveURL(RECORD('contacts'));
});
