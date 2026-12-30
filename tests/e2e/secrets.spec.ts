import { expect, test } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import { boot, selectOption, waitList } from './helpers';

/** Phase 5 / O10, O14: Tresor (Notizen) und Zugangsdaten (Passwort nur auf Abruf) – gegen Mock und echtes Backend. */
test('Tresor: Notiz ohne Passphrase anlegen und wieder öffnen', async ({ page }) => {
  await boot(page, 'vault?module=files');
  // Hinweis steht seit 15.12.2026 unter dem Titel der Kachel „Verschlüsselung“ (vault-info ist ihr Inhalt)
  await expect(page.getByTestId('overview-security')).toContainText('jeder Zugriff eines Administrators wird protokolliert');
  await page.getByTestId('page-add').click();
  await page.getByTestId('vault-note-title').fill('WLAN Büro');
  await page.getByTestId('vault-note-text').fill('Testnetz / nur-ein-beispiel');
  await page.getByTestId('editor-save').click();
  await expect(page).not.toHaveURL(/vault\/new/);
  await page.getByTestId('editor-back').click();
  // Tresor wie die übrigen Module: Liste mit Zeilen
  const item = page.getByTestId('row').filter({ hasText: 'WLAN Büro' });
  await expect(item).toBeVisible();
  await expect(item).toContainText('Notiz');
  await item.getByText('WLAN Büro', { exact: true }).click();
  await expect(page.getByTestId('vault-note-text')).toHaveText('Testnetz / nur-ein-beispiel');
});

test('Zugangsdaten: anlegen, Passwort nur auf Abruf anzeigen', async ({ page }) => {
  await boot(page, 'credentials?module=server');
  await waitList(page);
  await page.getByTestId('page-add').click();
  // eigene Seite statt Fenster (Regel 107)
  await expect(page).toHaveURL(/#\/credentials\/new\?module=server$/);
  const ed = page.getByTestId('credential-editor');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(ed.getByRole('heading', { level: 2 })).toHaveText(['Zugangsdaten', 'Notiz', 'Zuständig', 'Kontakt', 'Freigeben für (nur lesen)']);
  await page.getByTestId('credential-title').fill('Datenbank-Admin');
  await page.getByTestId('credential-username').fill('dbadmin');
  await page.getByTestId('credential-password').fill('E2E-Pw-123');
  await selectOption(page, 'field-contact', 'Atelier Nord');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/#\/credentials\/[0-9a-f-]{36}\?module=server$/);
  await expect(ed.getByTestId('credential-password')).toHaveValue('');
  await page.reload();
  await expect(ed.getByTestId('field-contact').getByTestId('label-contact')).toHaveAttribute('href', /#\/contacts\/[0-9a-f-]{36}\?/);
  await page.getByTestId('editor-back').click();
  const row = page.getByRole('row', { name: /Datenbank-Admin/ });
  await expect(row).toContainText('dbadmin');
  await expect(row).not.toContainText('E2E-Pw-123');
  await row.getByText('Datenbank-Admin').click();
  await expect(page.getByTestId('credential-password-view')).toHaveValue('••••••••••••');
  await page.getByTestId('credential-reveal').click();
  await expect(page.getByTestId('credential-password-view')).toHaveValue('E2E-Pw-123');
  // anderes Feld ändern: Passwort bleibt, die Anzeige ist nach dem Speichern wieder verdeckt
  await page.getByTestId('credential-username').fill('dbadmin2');
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('credential-password-view')).toHaveValue('••••••••••••');
  await page.getByTestId('credential-reveal').click();
  await expect(page.getByTestId('credential-password-view')).toHaveValue('E2E-Pw-123');
  // frühere Links öffnen dieselbe Seite
  const id = /credentials\/([0-9a-f-]{36})/.exec(page.url())![1];
  await page.goto(`/#/credentials?module=server&id=${id}`);
  await expect(page).toHaveURL(new RegExp(`#/credentials/${id}\\?module=server$`));
  await expect(page.getByTestId('credential-title')).toHaveValue('Datenbank-Admin');
});

test('SSH-Keys: hochladen, auf eigener Seite bearbeiten, privater Schlüssel abgewiesen', async ({ page }) => {
  await boot(page, 'keys?module=server');
  await waitList(page);
  const body = Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from('ssh-ed25519'), Buffer.from([0, 0, 0, 32]), randomBytes(32)]).toString('base64');
  await page.getByTestId('sshkey-input').setInputFiles({ name: 'laptop.pub', mimeType: 'text/plain', buffer: Buffer.from(`ssh-ed25519 ${body} laptop@example.invalid\n`) });
  const row = page.getByRole('row', { name: /laptop@example.invalid/ });
  await expect(row).toBeVisible();
  await page.getByTestId('sshkey-input').setInputFiles({ name: 'id_ed25519', mimeType: 'text/plain', buffer: Buffer.from('-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----') });
  await expect(page.getByTestId('sshkey-error')).toContainText('id_ed25519');
  await row.getByText('laptop@example.invalid').click();
  await expect(page).toHaveURL(/#\/keys\/[0-9a-f-]{36}\?module=server$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const ed = page.getByTestId('sshkey-editor');
  await expect(ed.getByRole('heading', { level: 2 })).toHaveText(['SSH-Key', 'Zuständig', 'Kontakt']);
  await expect(ed.getByTestId('sshkey-public')).toContainText(body);
  await expect(ed.getByTestId('sshkey-fingerprint')).toHaveValue(/^SHA256:/);
  await ed.getByTestId('sshkey-name').fill('Laptop Büro');
  await selectOption(page, 'field-contact', 'Atelier Nord');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(ed.getByTestId('sshkey-name')).toHaveValue('Laptop Büro');
  await expect(ed.getByTestId('field-contact').getByTestId('label-contact')).toHaveAttribute('href', /#\/contacts\/[0-9a-f-]{36}\?/);
  // Anzeigefenster bleibt im Zeilenmenü
  await page.getByTestId('editor-back').click();
  await expect(page.getByRole('row', { name: /Laptop Büro/ })).toBeVisible();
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
  const nd = page.getByTestId('vault-note-editor');
  await expect(nd.getByRole('checkbox', { name: 'Ende-zu-Ende verschlüsseln' })).toBeChecked();
  await nd.getByTestId('vault-note-title').fill('Safe-Kombination');
  await nd.getByTestId('vault-note-text').fill('12-34-56');
  await page.getByTestId('editor-save').click();
  await expect(page).not.toHaveURL(/vault\/new/);
  const noteUrl = page.url();
  await page.getByTestId('editor-back').click();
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
  await expect(nd.getByTestId('vault-note-text')).toHaveText('12-34-56');
  await expect(nd.getByTestId('vault-note-e2e')).toBeVisible();
  // direkt geöffnet und gesperrt: kein Klartext, erst nach der Passphrase lesbar
  await page.goto('/#/vault?module=files');
  await panel.getByTestId('e2e-lock').click();
  await page.goto(noteUrl);
  const locked = page.getByTestId('vault-note-locked');
  await expect(locked).toBeVisible();
  await expect(page.getByTestId('vault-note-text')).toHaveCount(0);
  await locked.getByTestId('e2e-unlock-pass').fill('Mein Tresor bleibt geheim');
  await locked.getByTestId('e2e-unlock').click();
  await expect(nd.getByTestId('vault-note-text')).toHaveText('12-34-56');
});
