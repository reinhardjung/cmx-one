import { expect, test } from '@playwright/test';
import { boot, waitList } from './helpers';

/** Phase 5 / O10, O14: Tresor (Notizen) und Zugangsdaten (Passwort nur auf Abruf) – gegen Mock und echtes Backend. */
test('Tresor: Notiz ohne Passphrase anlegen und wieder öffnen', async ({ page }) => {
  await boot(page, 'vault?module=files');
  // Hinweis steht seit 15.12.2026 unter dem Titel der Kachel „Verschlüsselung“ (vault-info ist ihr Inhalt)
  await expect(page.getByTestId('overview-security')).toContainText('jeder Zugriff eines Administrators wird protokolliert');
  await page.getByTestId('page-add').click();
  await page.getByTestId('vault-note-title').fill('WLAN Büro');
  await page.getByTestId('vault-note-text').fill('Testnetz / nur-ein-beispiel');
  await page.getByTestId('vault-note-save').click();
  // Tresor wie die übrigen Module: Liste mit Zeilen
  const item = page.getByTestId('row').filter({ hasText: 'WLAN Büro' });
  await expect(item).toBeVisible();
  await expect(item).toContainText('Notiz');
  await item.getByText('WLAN Büro', { exact: true }).click();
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

test('Altversion 6.3: Tresor Ende-zu-Ende – einrichten, verschlüsselte Notiz, sperren, falsche/richtige Passphrase', async ({ page }) => {
  await boot(page, 'vault?module=files');
  const panel = page.getByTestId('vault-e2e');
  await expect(panel).toContainText('Nicht eingerichtet');
  await panel.getByTestId('e2e-setup').click();
  const dlg = page.getByTestId('e2e-dialog');
  await dlg.getByTestId('e2e-pass').fill('kurz');
  await dlg.getByTestId('e2e-pass2').fill('kurz');
  await expect(dlg.getByText('Mindestens 12 Zeichen.')).toBeVisible();
  await dlg.getByTestId('e2e-pass').fill('Mein Tresor bleibt geheim');
  await dlg.getByTestId('e2e-pass2').fill('Mein Tresor bleibt geheim');
  await expect(dlg.getByTestId('e2e-submit')).toBeDisabled(); // Verlust-Hinweis bestätigen
  await dlg.getByText('Mir ist klar').click();
  await dlg.getByTestId('e2e-submit').click();
  await expect(panel).toContainText('Entsperrt');
  // verschlüsselte Notiz
  await page.getByTestId('page-add').click();
  const nd = page.getByTestId('vault-note-dialog');
  await expect(nd.getByRole('checkbox', { name: 'Ende-zu-Ende verschlüsseln' })).toBeChecked();
  await nd.getByTestId('vault-note-title').fill('Safe-Kombination');
  await nd.getByTestId('vault-note-text').fill('12-34-56');
  await nd.getByTestId('vault-note-save').click();
  const item = page.getByTestId('row').filter({ has: page.getByTestId('vault-item-e2e') });
  await expect(item).toContainText('Safe-Kombination');
  // Sperren: Titel nicht mehr lesbar
  await panel.getByTestId('e2e-lock').click();
  await expect(item).toContainText('Verschlüsselter Eintrag');
  await expect(item).not.toContainText('Safe-Kombination');
  await panel.getByTestId('e2e-unlock-pass').fill('falsche Passphrase!!');
  await panel.getByTestId('e2e-unlock').click();
  await expect(panel.getByTestId('e2e-error')).toHaveText('Passphrase ist falsch.');
  await panel.getByTestId('e2e-unlock-pass').fill('Mein Tresor bleibt geheim');
  await panel.getByTestId('e2e-unlock').click();
  await expect(item).toContainText('Safe-Kombination');
  await item.getByText('Safe-Kombination', { exact: true }).click();
  await expect(nd.getByTestId('vault-note-text')).toHaveValue('12-34-56');
  await expect(nd.getByTestId('vault-note-e2e')).toBeVisible();
});
