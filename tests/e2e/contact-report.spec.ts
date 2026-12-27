import { expect, test } from '@playwright/test';
import { BACKEND, boot } from './helpers';

/**
 * Kundenbericht pro Kontakt (20.12.2026, Regel 80): Symbol „Kundenbericht als PDF“ in der Aktionsleiste des Kontakts
 * (vor der vCard) und Karte „Kundenbericht“, nur für die Administration. Mit Backend entsteht das PDF und wird heruntergeladen.
 */
const BERGWERK = '00000000-0003-4000-8000-000000000066';

test('Kontakt: Kundenbericht als PDF (Administration)', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  await expect(page.getByTestId('editor-title')).toHaveText('Bergwerk Studio');
  const btn = page.getByTestId('contact-report');
  await expect(btn).toBeEnabled();
  await expect(btn).toHaveAttribute('aria-label', 'Kundenbericht als PDF');
  // Reihenfolge nach Regel 69: Download/Export ganz rechts, Bericht vor der vCard
  const order = await page.locator('[data-testid="contact-report"], [data-testid="export-vcard"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(order).toEqual(['contact-report', 'export-vcard']);
  if (BACKEND) {
    const [download] = await Promise.all([page.waitForEvent('download'), btn.click()]);
    expect(download.suggestedFilename()).toMatch(/^Kundenbericht Bergwerk Studio \d{4}-\d{2}-25 bis \d{4}-\d{2}-\d{2}\.pdf$/);
    const head = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c).subarray(0, 5).toString('latin1'));
    expect(head).toBe('%PDF-');
    await expect(page.getByText('Kundenbericht erstellt').first()).toBeVisible();
  } else {
    await btn.click();
    await expect(page.getByText('Kundenbericht nicht erstellt').first()).toBeVisible();
  }
});

test('Kontakt: Karte „Kundenbericht“ – aktivieren und Abschnitte wählen, sofort gespeichert', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  const card = page.getByTestId('contact-report-card');
  await expect(card).toBeVisible();
  await expect(card.getByTestId('contact-report-section-tickets')).toHaveCount(0);
  await card.getByText('Monatlich am 25. erstellen').click();
  for (const x of ['websites', 'servers', 'tickets', 'hours', 'devices', 'mailscan']) await expect(card.getByTestId(`contact-report-section-${x}`).getByRole('checkbox')).toBeChecked();
  // Aktuelle Warnungen (Regel 126): Vorgabe aus
  await expect(card.getByTestId('contact-report-section-warnings').getByRole('checkbox')).not.toBeChecked();
  await card.getByTestId('contact-report-section-hours').getByText('Geleistete Stunden').click();
  await expect(card.getByTestId('contact-report-section-hours').getByRole('checkbox')).not.toBeChecked();
  await expect(card.getByTestId('contact-report-recipient')).toContainText('Kundenberichte');
  // gespeichert: nach dem Neuladen gleich
  await page.reload();
  await expect(page.getByTestId('contact-report-card').getByTestId('contact-report-section-hours').getByRole('checkbox')).not.toBeChecked();
  await expect(page.getByTestId('contact-report-card').getByTestId('contact-report-section-tickets').getByRole('checkbox')).toBeChecked();
  // Editor bleibt ohne ungespeicherte Änderungen
  await expect(page.getByTestId('contact-report')).toBeEnabled();
  // Test „Jetzt senden“: mit Backend sofort an die eingetragene Adresse, in der Frontend-Edition nicht möglich
  const send = page.getByTestId('contact-report-card').getByTestId('contact-report-send');
  await expect(send).toBeVisible();
  if (!BACKEND) {
    await send.click();
    await expect(page.getByText('Kundenbericht nicht gesendet').first()).toBeVisible();
  }
});

test('Kundenbericht ohne Postfach: die Meldung führt zum Postfach und bleibt stehen, Eingaben am Kontakt bleiben', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  const name = page.getByRole('textbox', { name: 'Firma' }).first();
  await page.getByTestId('contact-report-send').click();
  const link = page.getByTestId('open-mail-settings');
  await expect(link).toHaveText('Einstellungen → Belege → Persönlicher E-Mail-Versand');
  await name.fill('Bergwerk geändert');
  await page.waitForTimeout(8000); // gewöhnliche Fehlermeldungen verschwinden nach 7 Sekunden
  await link.click();
  await expect(page.getByTestId('mail-settings').getByRole('heading')).toBeInViewport();
  await page.getByTestId('settings-dialog').getByRole('button', { name: 'Schliessen' }).last().click();
  await expect(name).toHaveValue('Bergwerk geändert');
});

test('Kontakt: kein Kundenbericht ohne Administration', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`, { role: 'member' });
  await expect(page.getByTestId('editor-title')).toHaveText('Bergwerk Studio');
  await expect(page.getByTestId('export-vcard')).toBeVisible();
  await expect(page.getByTestId('contact-report')).toHaveCount(0);
  await expect(page.getByTestId('contact-report-card')).toHaveCount(0);
});
