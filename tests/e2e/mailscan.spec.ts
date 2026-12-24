import { expect, test, type Page } from '@playwright/test';
import { BACKEND, boot, mockOnly, selectOption } from './helpers';

/** MailScan (Regel 125): Seite unter System mit Kundenpostfächern, Betriebsart und Sperrliste; eigenes Postfach in den Einstellungen. */
async function addMailbox(page: Page) {
  await page.getByLabel('Postfach hinzufügen').click();
  const dlg = page.getByTestId('mailscan-dialog');
  await expect(dlg.getByTestId('mailscan-save')).toBeDisabled();
  await dlg.getByTestId('mailscan-user').getByRole('combobox').fill('info@kunde.example');
  await dlg.getByTestId('mailscan-password').fill('Kunde-Geheim-1');
  await dlg.getByTestId('mailscan-host').fill('imap.kunde.invalid');
  return dlg;
}

test('Sperrliste: Domain sperren und wieder aufheben', async ({ page }) => {
  await boot(page, 'mailscan?module=system');
  const blocked = page.getByTestId('spam-blocked');
  const input = blocked.getByRole('textbox', { name: 'Adresse oder Domain' });
  await expect(blocked.getByTestId('spam-block')).toBeDisabled();
  await input.fill('*@Werbung-Test.example');
  await blocked.getByTestId('spam-block').click();
  await expect(blocked.getByRole('listitem')).toHaveText(['werbung-test.example']);
  await expect(input).toHaveValue('');
  await blocked.getByLabel('werbung-test.example: Sperre aufheben').click();
  await expect(blocked).toContainText('Noch niemand gesperrt.');
});

test('Kundenpostfach: ohne Verbindung wird nichts gespeichert', async ({ page }) => {
  test.skip(!BACKEND, 'im Mock ist jede Verbindung erfolgreich');
  await boot(page, 'mailscan?module=system');
  const dlg = await addMailbox(page);
  await dlg.getByTestId('mailscan-save').click();
  await expect(dlg.getByTestId('mailscan-error')).toContainText('Verbindung fehlgeschlagen');
  await dlg.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(page.getByText('info@kunde.example')).toHaveCount(0);
});

test('Postfach auswählen: Kunde und IMAP-Server sind ausgefüllt', async ({ page }) => {
  mockOnly();
  await boot(page, 'mailscan?module=system');
  await page.getByLabel('Postfach hinzufügen').click();
  const dlg = page.getByTestId('mailscan-dialog');
  // eigener Mailserver: IMAP-Server bekannt; Port, Verschlüsselung und Ordner unter „Erweitert“
  await selectOption(page, 'mailscan-user', 'info@cmx.example Info');
  await expect(dlg.getByTestId('mailscan-host')).toHaveValue('mail.cmx.example');
  await expect(dlg.getByLabel('IMAP-Port')).toBeHidden();
  await dlg.getByText('Erweitert').click();
  await expect(dlg.getByLabel('IMAP-Port')).toHaveValue('993');
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/ms1.png' });
  // Adresse eines Kontakts: Kunde ausgefüllt, der IMAP-Server fehlt noch
  await dlg.getByTestId('mailscan-user').getByRole('combobox').fill('kim@');
  await page.getByRole('option', { name: /^kim@bergwerk/ }).click();
  await expect(dlg.getByTestId('mailscan-contact')).toContainText('Bergwerk');
  await expect(dlg.getByTestId('mailscan-host')).toHaveValue('');
  // beim zweiten Postfach derselben Domain ist er bekannt
  await dlg.getByTestId('mailscan-host').fill('imap.bergwerk.example');
  await dlg.getByTestId('mailscan-password').fill('Geheim-1');
  await dlg.getByTestId('mailscan-save').click();
  await expect(dlg).toHaveCount(0);
  await page.getByLabel('Postfach hinzufügen').click();
  await dlg.getByTestId('mailscan-user').getByRole('combobox').fill('buero@bergwerk.example.invalid');
  await dlg.getByTestId('mailscan-password').click();
  await expect(dlg.getByTestId('mailscan-host')).toHaveValue('imap.bergwerk.example');
});

test('Kundenpostfach anlegen, beobachten, „Kein Spam“, entfernen', async ({ page }) => {
  test.skip(BACKEND, 'braucht ein Postfach und die KI; der Ablauf steht in tests/server/spam.test.ts');
  await boot(page, 'mailscan?module=system');
  await expect(page.getByText('Neue Mails werden nicht geprüft.')).toBeVisible();
  const dlg = await addMailbox(page);
  await selectOption(page, 'mailscan-contact', 'Atelier Nord');
  await dlg.getByTestId('mailscan-save').click();
  await expect(dlg).toHaveCount(0);
  await selectOption(page, 'spam-mode', 'Nur beobachten');
  const box = page.getByTestId('mailscan-box').filter({ hasText: 'info@kunde.example' });
  await expect(box).toContainText('Atelier Nord');
  await expect(box).toContainText('Extern');
  await expect(box).toContainText('14 geprüft, 2 erkannt');
  await box.getByRole('link').click();
  const items = page.getByTestId('spam-item');
  await expect(items).toHaveCount(2);
  await items.first().getByTestId('spam-restore').click();
  await expect(items.first()).toContainText('kein Spam');
  await expect(page.getByLabel('service@paket-info.example: wieder prüfen')).toBeVisible();
  await page.getByTestId('mailscan-remove').click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: 'Entfernen' }).click();
  await expect(page.getByTestId('page-mailscan')).toBeVisible();
  await expect(page.getByText('info@kunde.example')).toHaveCount(0);
});

test('Ohne Administration: nur das eigene Postfach in den Einstellungen', async ({ page }) => {
  await boot(page, 'dashboard?module=start', { role: 'member' });
  await page.getByTestId('open-settings').click();
  const dlg = page.getByTestId('settings-dialog');
  await dlg.getByRole('tab', { name: 'MailScan' }).click();
  await expect(dlg.getByTestId('spam-items')).toBeVisible();
  await expect(dlg.getByTestId('spam-manage')).toHaveCount(0);
  await page.goto('/#/mailscan?module=system');
  await expect(page.getByTestId('page-mailscan')).toHaveCount(0);
});
