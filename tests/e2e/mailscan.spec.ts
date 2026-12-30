import { expect, test, type Page } from '@playwright/test';
import { BACKEND, boot, mockOnly, selectOption } from './helpers';

/** MailScan (Regel 125): Seite unter System mit Kundenpostfächern, Betriebsart und Sperrliste; eigenes Postfach in den Einstellungen. */
async function newMailscan(page: Page) {
  await page.getByTestId('page-add').first().click();
  await expect(page.getByTestId('mailscan-editor')).toBeVisible();
  await expect(page.getByTestId('mailscan-user')).toBeVisible();
}
async function fillMailbox(page: Page) {
  await newMailscan(page);
  await page.getByTestId('mailscan-user').getByRole('combobox').fill('info@kunde.example');
  await page.getByTestId('mailscan-password').fill('Kunde-Geheim-1');
  await page.getByTestId('mailscan-host').fill('imap.kunde.invalid');
}
const row = (page: Page, text: string) => page.locator('tbody tr').filter({ hasText: text });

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
  await fillMailbox(page);
  await page.getByTestId('editor-save').click();
  await expect(page.getByText(/Verbindung fehlgeschlagen/).first()).toBeVisible();
  await expect(page).toHaveURL(/mailscan\/new/);
});

test('Pausiertes Postfach: Seite, Liste, Kontakt öffnen, Papierkorb', async ({ page }) => {
  await boot(page, 'mailscan?module=system');
  await fillMailbox(page);
  await selectOption(page, 'field-contact', 'Atelier Nord');
  await page.getByText('Dieses Postfach prüfen').click();
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('mailscan-state')).toContainText('Pausiert');
  await expect(page).toHaveURL(/mailscan\/[0-9a-f-]{36}/);
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/shot/mailscan-seite.png' });
  await page.goto('/#/mailscan?module=system');
  const r = row(page, 'info@kunde.example');
  await expect(r).toContainText('Atelier Nord');
  await expect(r).toContainText('Extern');
  await expect(r).toContainText('0 geprüft, 0 erkannt');
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/shot/mailscan-liste.png', fullPage: true });
  await r.getByRole('link', { name: 'Atelier Nord' }).click();
  await expect(page).toHaveURL(/contacts\//);
  await page.goto('/#/mailscan?module=system');
  await row(page, 'info@kunde.example').getByText('info@kunde.example').click();
  await expect(page.getByTestId('mailscan-editor')).toBeVisible();
  // das Kennwort kommt nie zurück
  await expect(page.getByTestId('mailscan-password')).toHaveValue('');
  if (process.env.SHOT) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: '/tmp/shot/mailscan-mobil.png', fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await page.getByTestId('mailscan-trash').click();
  await expect(page.getByTestId('page-mailscan').first()).toBeVisible();
  await expect(row(page, 'info@kunde.example')).toHaveCount(0);
});

test('Postfach auswählen: Kontakt und IMAP-Server sind ausgefüllt', async ({ page }) => {
  mockOnly();
  await boot(page, 'mailscan?module=system');
  await newMailscan(page);
  // eigener Mailserver: IMAP-Server bekannt; Port, Verschlüsselung und Ordner unter „Erweitert“
  await selectOption(page, 'mailscan-user', 'info@cmx.example Info');
  await expect(page.getByTestId('mailscan-host')).toHaveValue('mail.cmx.example');
  await expect(page.getByLabel('IMAP-Port')).toBeHidden();
  await page.getByText('Erweitert').click();
  await expect(page.getByLabel('IMAP-Port')).toHaveValue('993');
  // Adresse eines Kontakts: Kontakt ausgefüllt, der IMAP-Server fehlt noch
  await page.getByTestId('mailscan-user').getByRole('combobox').fill('kim@');
  await page.getByRole('option', { name: /^kim@bergwerk/ }).click();
  await expect(page.getByTestId('field-contact')).toContainText('Bergwerk');
  await expect(page.getByTestId('mailscan-host')).toHaveValue('');
  // beim zweiten Postfach derselben Domain ist er bekannt
  await page.getByTestId('mailscan-host').fill('imap.bergwerk.example');
  await page.getByTestId('mailscan-password').fill('Geheim-1');
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('mailscan-state')).toBeVisible();
  await page.goto('/#/mailscan?module=system');
  await newMailscan(page);
  await page.getByTestId('mailscan-user').getByRole('combobox').fill('buero@bergwerk.example.invalid');
  await page.getByTestId('mailscan-password').click();
  await expect(page.getByTestId('mailscan-host')).toHaveValue('imap.bergwerk.example');
});

test('Kundenpostfach anlegen, beobachten, „Kein Spam“', async ({ page }) => {
  test.skip(BACKEND, 'braucht ein Postfach und die KI; der Ablauf steht in tests/server/spam.test.ts');
  await boot(page, 'mailscan?module=system');
  await expect(page.getByText('Neue Mails werden nicht geprüft.')).toBeVisible();
  await fillMailbox(page);
  await selectOption(page, 'field-contact', 'Atelier Nord');
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('mailscan-state')).toContainText('KI-Prüfung aus');
  await page.goto('/#/mailscan?module=system');
  await selectOption(page, 'spam-mode', 'Nur beobachten');
  const r = row(page, 'info@kunde.example');
  await expect(r).toContainText('14 geprüft, 2 erkannt');
  await expect(r).toContainText('Wird geprüft');
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/shot/mailscan-liste-mock.png', fullPage: true });
  await r.getByText('info@kunde.example').click();
  const items = page.getByTestId('spam-item');
  await expect(items).toHaveCount(2);
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/shot/mailscan-seite-mock.png', fullPage: true });
  await items.first().getByTestId('spam-restore').click();
  await expect(items.first()).toContainText('kein Spam');
  await expect(page.getByLabel('service@paket-info.example: wieder prüfen')).toBeVisible();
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
