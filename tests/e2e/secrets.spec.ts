import { expect, test } from '@playwright/test';
import { boot, waitList } from './helpers';

/** Phase 5 / O10, O14: Tresor (Notizen) und Zugangsdaten (Passwort nur auf Abruf) – gegen Mock und echtes Backend. */
test('Tresor: Notiz ohne Passphrase anlegen und wieder öffnen', async ({ page }) => {
  await boot(page, 'vault?module=files');
  await expect(page.getByTestId('vault-info')).toContainText('jeder Zugriff eines Administrators wird protokolliert');
  await page.getByTestId('vault-new-note').click();
  await page.getByTestId('vault-note-title').fill('WLAN Büro');
  await page.getByTestId('vault-note-text').fill('Testnetz / nur-ein-beispiel');
  await page.getByTestId('vault-note-save').click();
  const item = page.getByTestId('vault-item').filter({ hasText: 'WLAN Büro' });
  await expect(item).toBeVisible();
  await item.getByRole('button', { name: 'WLAN Büro', exact: true }).click();
  await expect(page.getByTestId('vault-note-text')).toHaveValue('Testnetz / nur-ein-beispiel');
});

test('Zugangsdaten: anlegen, Passwort nur auf Abruf anzeigen', async ({ page }) => {
  await boot(page, 'credentials?module=server');
  await waitList(page);
  await page.getByTestId('page-add').click();
  const dlg = page.getByTestId('credential-dialog');
  await page.getByTestId('credential-title').fill('Datenbank-Admin');
  await page.getByTestId('credential-username').fill('dbadmin');
  await page.getByTestId('credential-password').fill('E2E-Pw-123');
  await page.getByTestId('credential-save').click();
  await expect(dlg).toBeHidden();
  const row = page.getByRole('row', { name: /Datenbank-Admin/ });
  await expect(row).toContainText('dbadmin');
  await expect(row).not.toContainText('E2E-Pw-123');
  await row.getByText('Datenbank-Admin').click();
  await expect(page.getByTestId('credential-password-view')).toHaveValue('••••••••••••');
  await page.getByTestId('credential-reveal').click();
  await expect(page.getByTestId('credential-password-view')).toHaveValue('E2E-Pw-123');
});
