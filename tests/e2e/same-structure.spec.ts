import { expect, test } from '@playwright/test';
import { boot, waitList } from './helpers';

/** Regel 176: Alle Module sind aufgebaut wie Kontakte. Den Quelltext prüft tests/unit/module-structure.test.ts, hier die Bedienung. */
const PAGES = ['contacts?module=contacts', 'agreements?module=business', 'budget?module=business', 'inventory-sets?module=inventory', 'inventory-handovers?module=inventory', 'netscan?module=system', 'webscan?module=system', 'sitescan?module=system', 'mailscan?module=system'];
for (const path of PAGES)
  test(`Kopf wie Kontakte: ${path.split('?')[0]}`, async ({ page }) => {
    await boot(page, path);
    await waitList(page);
    await expect(page.getByTestId('dashboard-lock')).toHaveCount(1);
    await expect(page.getByTestId('page-add')).toHaveCount(1);
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
  });

test('Bankkonten und Transaktionen: „+“ neben dem Titel öffnet die eigene Seite, Filter in jeder Spalte', async ({ page }) => {
  await boot(page, 'payments?module=business&tab=accounts');
  await waitList(page);
  await expect(page.getByTestId('page-add')).toHaveCount(1);
  await page.getByTestId('page-add').click();
  await expect(page).toHaveURL(/#\/bank-accounts\/new/);
  await page.getByTestId('account-label').fill('Sparkonto Test');
  await page.getByTestId('account-iban').fill('CH93 0076 2011 6238 5295 7');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/#\/bank-accounts\/[0-9a-f-]{36}/);
  await page.getByTestId('editor-back').click();
  await expect(page.getByTestId('row').filter({ hasText: 'Sparkonto Test' })).toHaveCount(1);
  await page.goto('/#/payments?module=business&tab=transactions');
  await expect(page.getByTestId('page-add')).toHaveCount(1);
  await page.getByTestId('page-add').click();
  await expect(page).toHaveURL(/#\/payments\/new/);
});

test('Zuständig bei Set, Wissen und E-Mail-Absender', async ({ page }) => {
  await boot(page, 'inventory-sets/new?module=inventory');
  await expect(page.getByTestId('field-responsible')).toHaveCount(1);
  for (const path of ['knowledge/new?module=tickets', 'senders/new?module=system']) {
    await page.goto(`/#/${path}`);
    await expect(page.getByTestId('field-responsible'), path).toHaveCount(1);
  }
});

test('Beleg: Label „Bankverbindung“ öffnet das gewählte Bankkonto', async ({ page }) => {
  await boot(page, 'receipts/new?module=business');
  await expect(page.getByTestId('label-bankAccount')).toHaveAttribute('href', /#\/bank-accounts\/[0-9a-f-]{36}\?/);
});

test('Ticket-E-Mail-Eingang entfernen (Regel 177)', async ({ page }) => {
  await boot(page, 'ticket-inboxes/new?module=tickets');
  const ed = page.getByTestId('inbox-editor');
  await ed.getByTestId('inbox-label').fill('Support');
  await ed.getByLabel('E-Mail-Adresse des Postfachs').fill('weg@example.invalid');
  await ed.getByLabel('Benutzername').fill('weg@example.invalid');
  await ed.getByTestId('inbox-password').fill('Imap-Geheim-1');
  await ed.getByLabel('IMAP-Server').fill('imap.example.invalid');
  await ed.getByLabel('SMTP-Server').fill('smtp.example.invalid');
  await ed.getByTestId('field-responsible').getByRole('combobox').first().click();
  await page.getByRole('option').first().click();
  await ed.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/ticket-inboxes\/[0-9a-f-]{36}/);
  await page.getByTestId('inbox-trash').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Bestätigen', exact: true }).click();
  await expect(page.getByText('E-Mail-Eingang entfernt').first()).toBeVisible();
  await expect(page).not.toHaveURL(/ticket-inboxes\//);
});
