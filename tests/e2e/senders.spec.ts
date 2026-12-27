import { expect, test, type Page } from '@playwright/test';
import { boot, mockOnly, selectOption } from './helpers';

/** Regel 146: Einstellungen → E-Mail-Absender (erfundene Daten, verschickt wird nichts) */
async function add(page: Page, from: string, host: string) {
  await page.getByTestId('sender-add').click();
  await expect(page).toHaveURL(/#\/senders\/new/);
  await page.getByLabel('Absender-E-Mail').fill(from);
  await page.getByLabel('SMTP-Server').fill(host);
  await page.getByLabel('Benutzername').fill(from);
  await page.getByLabel('Passwort').fill('geheim');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/#\/senders\/[0-9a-f-]{36}/);
}

test('Absender-Konten anlegen, testen, je Zweck wählen; Newsletter nur mit Amazon SES', async ({ page }) => {
  mockOnly();
  await boot(page, 'contacts?module=business');
  await page.getByTestId('open-settings').click();
  await page.getByRole('tab', { name: 'E-Mail-Absender' }).click();
  await expect(page.getByTestId('senders-empty')).toBeVisible();
  await expect(page.getByTestId('sender-choice')).toHaveCount(0);

  await add(page, 'post@example.ch', 'mail.example.ch');
  await page.getByTestId('sender-test').click();
  await expect(page.getByText('Testmail gesendet').first()).toBeVisible();
  await page.getByTestId('editor-back').click();
  // das erste Konto genügt für alles ausser dem Newsletter
  await expect(page.getByTestId('sender-item')).toContainText('Standard');
  await expect(page.getByTestId('sender-reports-hint')).toContainText('post@example.ch');
  await expect(page.getByTestId('sender-alarms-hint')).toContainText('post@example.ch');
  await expect(page.getByTestId('sender-newsletter-hint')).toContainText('Der Newsletter ist ausgeschaltet');
  await page.getByTestId('sender-newsletter').getByRole('combobox').click();
  await expect(page.getByRole('option')).toHaveText(['Kein Konto, Versand aus']);
  await page.getByRole('option').click();

  await add(page, 'news@example.ch', 'email-smtp.eu-central-1.amazonaws.com');
  await page.getByTestId('editor-back').click();
  await selectOption(page, 'sender-newsletter', 'news@example.ch');
  await page.getByTestId('sender-choice-save').click();
  await expect(page.getByText('E-Mail-Absender gespeichert').first()).toBeVisible();
  await expect(page.getByTestId('sender-newsletter-hint')).toContainText('news@example.ch über Amazon SES');

  // gewählt = nicht entfernbar
  await page.getByTestId('sender-item').getByRole('button', { name: 'news@example.ch' }).click();
  await page.getByTestId('sender-trash').click();
  await page.getByRole('dialog').getByTestId('confirm-ok').click();
  await expect(page.getByText(/wird noch gebraucht für: Newsletter/).first()).toBeVisible();
});

test('Newsletter ohne Konto: die Seite sagt, warum nichts verschickt wird, und führt zur Einstellung', async ({ page }) => {
  mockOnly();
  await boot(page, 'newsletter?module=business');
  await page.getByTestId('newsletter-off').getByTestId('open-senders').click();
  await expect(page.getByTestId('senders')).toBeVisible();
});
