import { expect, test } from '@playwright/test';
import { BACKEND, boot, selectOption, waitList } from './helpers';

/**
 * WordPress-Wartung (20.12.2026, Ersatz für WP Remote): Karten „WordPress“, „Prüfungen“ und „Mailversand“ im Instanz-Editor,
 * Sicherheitslücke sichtbar, sichere Updates über das Symbol der Aktionsleiste, Bericht-Adresse prüfen, Kacheln.
 */
test('Instanz WordPress: Sicherheitslücke, sichere Updates, Prüfungen, Kacheln', async ({ page }) => {
  test.skip(BACKEND, 'WordPress-Zustand braucht Termix und einen Hosting-Server');
  await boot(page, 'instances?module=server');
  await waitList(page);
  await page.getByText('Team Wiki', { exact: true }).first().click();
  // keine WordPress-Instanz: keine Karten, keine Symbole
  await expect(page.getByTestId('instance-editor')).toBeVisible();
  await expect(page.getByTestId('wp-card')).toHaveCount(0);
  await expect(page.getByTestId('instance-wp-update')).toHaveCount(0);
  await selectOption(page, 'field-application', 'WordPress');
  await page.getByTestId('editor-save').click();
  const card = page.getByTestId('wp-card');
  await expect(card).toContainText('WordPress 6.7.1');
  await expect(card.getByTestId('wp-vuln')).toContainText('Contact Form 7 5.9.0');
  await expect(card.getByTestId('wp-vuln')).toContainText('behoben ab 5.9.5');
  // Mailversand (Regel 91): SMTP der Instanz für wp_mail, ohne Formular-Adresse und Empfänger
  const mail = page.getByTestId('website-forms');
  await expect(mail).toContainText('ohne SMTP-Plugin');
  await expect(mail.getByTestId('website-forms-endpoint')).toHaveCount(0);
  await expect(mail.getByTestId('website-forms-recipient')).toHaveCount(0);
  await mail.getByTestId('website-forms-from-name').fill('Team Wiki');
  await mail.getByTestId('website-forms-save').click();
  await expect(mail.getByRole('textbox', { name: 'Absender', exact: true })).toHaveValue(/^web-.*@example\.invalid$/);
  // Testmail prüft die eingegebenen Werte, auch vor dem Speichern
  await mail.getByTestId('website-forms-from-name').fill('Team Wiki AG');
  await page.getByTestId('website-forms-test').click();
  await expect(page.getByText('Testmail gesendet').last()).toBeVisible();
  // sichere Updates: Komponente mit Sicherheitslücke steht oben und ist vorgewählt
  await page.getByTestId('instance-wp-update').click();
  const dlg = page.getByTestId('wp-update');
  await expect(dlg.getByTestId('wp-update-items')).toContainText('Contact Form 7 5.9.0 → 5.9.8');
  await expect(dlg).toContainText('Sicherheitslücke');
  await dlg.getByTestId('wp-update-run').click();
  await expect(card.getByTestId('wp-run').first()).toContainText('Erfolgreich');
  await expect(card.getByTestId('wp-vuln')).toHaveCount(0);
  await expect(card).toContainText('Keine bekannten Sicherheitslücken');
  // Prüfungen: Malware-Prüfung, Bericht-Adresse geprüft
  const checks = page.getByTestId('wp-checks');
  await checks.getByTestId('wp-scan-run').click();
  await expect(checks.getByTestId('wp-scan')).toContainText('ohne Funde');
  await checks.getByTestId('wp-report-email').fill('kein-mail');
  await checks.getByTestId('wp-report-email-save').click();
  await expect(checks).toContainText('Gültige E-Mail-Adresse');
  await checks.getByTestId('wp-report-email').fill('info@kunde.ch');
  await checks.getByTestId('wp-report-email-save').click();
  await expect(checks.getByTestId('wp-report-email-save')).toHaveCount(0);
  // Kacheln über der Instanzliste
  await page.goto('/#/instances?module=server');
  await waitList(page);
  await expect(page.getByTestId('instances-kpi-wp-vulns')).toContainText('0');
});
