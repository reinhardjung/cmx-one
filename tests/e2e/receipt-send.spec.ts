import { expect, test, type Page } from '@playwright/test';
import { BACKEND, boot, chooseIn, FIXED_NOW } from './helpers';

/** Beleg mit einem Klick verschicken (28.12.2026, Regel 151) */
const RECEIPT = '00000000-0005-4000-8000-000000000002';

async function mailbox(page: Page) {
  await page.getByTestId('open-settings').click();
  await page.getByRole('tab', { name: 'Belege' }).click();
  await page.getByTestId('smtp-host').fill('smtp.example.invalid');
  await page.getByTestId('smtp-from').fill('rechnung@example.invalid');
  await page.getByTestId('smtp-save').click();
  await expect(page.getByText('Versandeinstellungen gespeichert')).toBeVisible();
  await page.getByRole('button', { name: 'Schliessen' }).last().click();
}
async function open(page: Page) {
  await boot(page, `receipts/${RECEIPT}?module=business`);
  await expect(page.getByTestId('editor-title')).toHaveText('Hosting Übersicht');
}
/** Zweite E-Mail der Art «Rechnung» beim Kontakt des Belegs eintragen, zurück zum Beleg */
async function billingEmail(page: Page) {
  // das Label öffnet den Kontakt in einem neuen Tab, der Mock hat je Tab eigene Daten: darum hier im selben Tab
  await page.goto(`/${await page.getByTestId('field-receipt-contact').getByTestId('label-contact').getAttribute('href')}`);
  const card = page.getByTestId('org-channel-list');
  await card.getByTestId('add-email').click();
  const row = card.getByTestId('channel-row').last();
  await chooseIn(page, row.getByTestId('channel-label'), 'Rechnung');
  await row.getByTestId('channel-email').fill('buchhaltung@example.invalid');
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('editor-save')).toHaveText('Speichern');
  await page.goto(`/#/receipts/${RECEIPT}?module=business`);
  await expect(page.getByTestId('editor-title')).toHaveText('Hosting Übersicht');
}

test('Ein Klick sendet ohne Fenster; fünf Sekunden zum Abbrechen; danach wieder bereit', async ({ page }) => {
  test.skip(BACKEND, 'der Mock übernimmt den Mailserver');
  await open(page);
  await mailbox(page);
  const btn = page.getByTestId('receipt-send');
  await expect(btn).toHaveText(/^Senden/);
  const width = (await btn.boundingBox())!.width;
  await btn.click();
  await expect(page.getByTestId('send-dialog')).toHaveCount(0);
  await expect(btn).toBeDisabled();
  expect((await btn.boundingBox())!.width).toBeCloseTo(width, 0);
  await page.getByTestId('receipt-send-cancel').click();
  await expect(page.getByText('Versand abgebrochen')).toBeVisible();
  await expect(btn).toBeEnabled();
  await btn.click();
  await expect(page.getByTestId('receipt-send-cancel')).toBeVisible();
  await page.clock.setFixedTime(new Date(FIXED_NOW.getTime() + 6000));
  await expect(page.getByText('Beleg versendet')).toBeVisible();
  await expect(btn).toBeEnabled();
  await expect(page.getByTestId('receipt-send-menu')).toBeVisible();
});

test('Pfeil: Rechnungs-E-Mail vorgewählt, andere Adresse wählen sendet nicht; vor 9:00 wird geplant und lässt sich aufheben', async ({ page }) => {
  await open(page);
  await mailbox(page);
  await billingEmail(page);
  const btn = page.getByTestId('receipt-send');
  const panel = page.getByTestId('receipt-send-panel');
  await page.getByTestId('receipt-send-menu').click();
  await expect(panel.getByRole('radio', { name: 'buchhaltung@example.invalid' })).toBeChecked();
  await panel.getByText('zentrale@bw-studio.example.invalid').click();
  await panel.getByRole('button', { name: 'Morgen' }).click();
  await expect(page.getByTestId('receipt-send-date')).toHaveValue('27.11.2026');
  await expect(page.getByTestId('receipt-send-time')).toHaveValue('09:00');
  await page.keyboard.press('Escape');
  await expect(btn).toHaveText(/^Senden am 27\.11\. 9:00/);
  await expect(panel).toHaveCount(0);
  await page.getByTestId('receipt-head').hover(); // nach der Tastatur gilt erst eine Mausbewegung wieder als Darüberfahren
  await btn.hover();
  await expect(page.getByRole('tooltip')).toHaveText('Beleg wird versendet an zentrale@bw-studio.example.invalid');
  // nichts versendet, nur gewählt
  await expect(page.getByTestId('receipt-send-cancel')).toHaveCount(0);
  test.skip(BACKEND, 'ab hier zählt die Uhr des Servers');
  await page.getByTestId('receipt-send-menu').click();
  await panel.getByRole('button', { name: 'Jetzt' }).click();
  await page.keyboard.press('Escape');
  await expect(btn).toHaveText(/^Senden(Wird versendet)?$/);

  // nachts: Vorgabe 9:00
  await page.clock.setFixedTime(new Date('2026-11-26T03:12:00+01:00'));
  await page.reload();
  await expect(btn).toHaveText(/^Senden um 9:00/);
  await btn.click();
  await expect(btn).toHaveText(/^Geplant 9:00/);
  await expect(btn).toBeDisabled();
  await page.reload();
  await expect(btn).toHaveText(/^Geplant 9:00/);
  // Beleg geändert: die Mail enthielte das alte PDF
  await page.getByTestId('field-subject').fill('Hosting Dezember');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Geplanter Versand aufgehoben')).toBeVisible();
  await expect(btn).toHaveText(/^Senden um 9:00/);
});

test('Vorlage je Belegtyp und Signatur in den Einstellungen, „Text anpassen“ übernimmt sie', async ({ page }) => {
  await open(page);
  await mailbox(page);
  await page.getByTestId('open-settings').click();
  await page.getByRole('tab', { name: 'Belege' }).click();
  const box = page.getByTestId('receipt-mail-settings');
  await box.getByTestId('receipt-mail-subject').fill('Deine {Belegart} {Nummer}');
  await expect(box.getByTestId('receipt-mail-preview-subject')).toHaveText('Deine Rechnung RE-2026-0142');
  await box.getByTestId('receipt-mail-signature').fill('<b>Meine Signatur</b><script>alert(1)</script>');
  const mail = box.frameLocator('iframe');
  await expect(mail.getByText('Meine Signatur')).toBeVisible();
  await expect(mail.getByText('Online bezahlen')).toBeVisible();
  await expect(mail.getByText('Zahlbar bis')).toBeVisible();
  await box.getByTestId('receipt-mail-save').click();
  await expect(page.getByText('E-Mail zum Beleg gespeichert')).toBeVisible();
  await expect(box.getByTestId('receipt-mail-signature')).toHaveValue('<b>Meine Signatur</b>');
  await page.getByRole('button', { name: 'Schliessen' }).last().click();
  await page.getByTestId('receipt-send-menu').click();
  await page.getByTestId('receipt-send-edit').click();
  await expect(page.getByTestId('send-subject')).toHaveValue(/^Deine \S+ ENT-02$/);
  await expect(page.getByTestId('send-to')).toHaveValue('zentrale@bw-studio.example.invalid');
});

test('Ohne Postfach: Adresse anklicken und Text ändern geht, nur der Sendeknopf ist gesperrt', async ({ page }) => {
  await open(page);
  await billingEmail(page);
  await page.getByTestId('receipt-send').click();
  const dlg = page.getByTestId('send-dialog');
  await expect(dlg.getByTestId('send-not-configured')).toBeVisible();
  await expect(dlg.getByTestId('send-to')).toHaveValue('buchhaltung@example.invalid');
  await dlg.getByRole('button', { name: 'zentrale@bw-studio.example.invalid' }).click();
  await expect(dlg.getByTestId('send-to')).toHaveValue('zentrale@bw-studio.example.invalid');
  await dlg.getByTestId('send-subject').fill('Mein Betreff');
  await dlg.getByText(/^Ja, alles geprüft/).click();
  await expect(dlg.getByTestId('send-submit')).toBeDisabled();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/fenster.png` });
  // Postfach über den Link im Hinweis eintragen: das Angefangene bleibt, der Knopf wird frei
  await dlg.getByTestId('open-mail-settings').click();
  await page.getByTestId('smtp-host').fill('smtp.example.invalid');
  await page.getByTestId('smtp-from').fill('rechnung@example.invalid');
  await page.getByTestId('smtp-save').click();
  await expect(page.getByText('Versandeinstellungen gespeichert')).toBeVisible();
  await page.getByRole('button', { name: 'Schliessen' }).last().click();
  await expect(dlg.getByTestId('send-not-configured')).toHaveCount(0);
  await expect(dlg.getByTestId('send-subject')).toHaveValue('Mein Betreff');
  await expect(dlg.getByTestId('send-submit')).toBeEnabled();
});

test('Ungespeichert ist der Knopf gesperrt, ohne Postfach führt er zu den Einstellungen', async ({ page }) => {
  await open(page);
  await page.getByTestId('receipt-send').click();
  await expect(page.getByTestId('send-not-configured')).toBeVisible();
  await page.getByRole('button', { name: 'Abbrechen' }).last().click();
  await page.getByTestId('field-subject').fill('Neu');
  await expect(page.getByTestId('receipt-send')).toBeDisabled();
  await expect(page.getByTestId('receipt-send')).toHaveAccessibleName(/Zuerst speichern/);
});
