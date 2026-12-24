import { expect, test, type Page } from '@playwright/test';
import { BACKEND, boot, selectOption } from './helpers';

/** Spamfilter (Regel 124): Sperrliste, Betriebsart und „Kein Spam“ in den Einstellungen. */
async function openPanel(page: Page) {
  await page.getByTestId('open-settings').click();
  const dlg = page.getByTestId('settings-dialog');
  await dlg.getByRole('tab', { name: 'Spamfilter' }).click();
  const panel = dlg.getByTestId('spam-settings');
  await expect(panel).toBeVisible();
  return panel;
}

test('Sperrliste: Domain sperren und wieder aufheben', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  const panel = await openPanel(page);
  const blocked = panel.getByTestId('spam-blocked');
  const input = blocked.getByRole('textbox', { name: 'Adresse oder Domain' });
  await expect(blocked.getByTestId('spam-block')).toBeDisabled();
  await input.fill('*@Werbung-Test.example');
  await blocked.getByTestId('spam-block').click();
  await expect(blocked.getByRole('listitem')).toHaveText(['werbung-test.example']);
  await expect(input).toHaveValue('');
  await blocked.getByLabel('werbung-test.example: Sperre aufheben').click();
  await expect(blocked).toContainText('Noch niemand gesperrt.');
});

test('KI-Prüfung ist zuerst aus; Beobachten zeigt Erkanntes, „Kein Spam“ merkt den Absender', async ({ page }) => {
  test.skip(BACKEND, 'braucht ein Postfach und die KI; der Ablauf steht in tests/server/spam.test.ts');
  await boot(page, 'dashboard?module=start');
  await page.getByTestId('open-settings').click();
  const dlg = page.getByTestId('settings-dialog');
  await dlg.getByRole('tab', { name: 'Postfach' }).click();
  await dlg.getByTestId('mailbox-host').fill('mail.beispiel.example');
  await dlg.getByTestId('mailbox-user').fill('ada@beispiel.example');
  await dlg.getByTestId('mailbox-password').fill('Post-Geheim-9');
  await dlg.getByTestId('mailbox-save').click();
  await expect(dlg.getByTestId('mailbox-save')).toBeDisabled();
  await dlg.getByRole('tab', { name: 'Spamfilter' }).click();
  const panel = dlg.getByTestId('spam-settings');
  await expect(panel).toContainText('Neue Mails werden nicht geprüft.');
  await selectOption(page, 'spam-mode', 'Nur beobachten');
  await expect(panel).toContainText('Verschoben wird nichts.');
  const items = panel.getByTestId('spam-item');
  await expect(items).toHaveCount(2);
  await items.first().getByTestId('spam-restore').click();
  await expect(items.first()).toContainText('kein Spam');
  await expect(panel.getByTestId('spam-allowed')).toContainText('service@paket-info.example');
});

test('Ohne Administration: weder Sperrliste noch Betriebsart', async ({ page }) => {
  await boot(page, 'dashboard?module=start', { role: 'member' });
  const panel = await openPanel(page);
  await expect(panel.getByTestId('spam-items')).toBeVisible();
  await expect(panel.getByTestId('spam-blocked')).toHaveCount(0);
  await expect(panel.getByTestId('spam-mode')).toHaveCount(0);
});
