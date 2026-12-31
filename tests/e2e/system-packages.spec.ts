import { expect, test } from '@playwright/test';
import { boot, mockOnly } from './helpers';

/** System → Pakete (Regel 136, 27.12.2026): dieselbe Auswahl wie im Installer, Menüs folgen den Paketen */

test('Pakete: Guard und Mail ausschalten, Hinweise, danach sind ihre Menüs weg', async ({ page }) => {
  mockOnly();
  await boot(page, 'system-packages?module=system');
  await expect(page.getByTestId('page-system-packages')).toBeVisible();
  await expect(page.getByTestId('rail-monitoring')).toBeVisible();
  await expect(page.getByTestId('packages-apply')).toBeDisabled();
  await expect(page.getByTestId('packages-verdict')).toContainText('mindestens 24 GB RAM');
  // der Shop hält Business fest
  await expect(page.getByTestId('package-business').getByRole('checkbox')).toBeDisabled();
  for (const k of ['guard', 'mail', 'web']) await page.getByTestId(`package-${k}`).getByText(k[0]!.toUpperCase() + k.slice(1), { exact: true }).click();
  await page.getByTestId('packages-ai').getByText('Kleine KI').click();
  await expect(page.getByTestId('packages-verdict')).toContainText('mindestens 12 GB RAM');
  await page.getByTestId('packages-apply').click();
  const dlg = page.getByTestId('packages-confirm');
  await expect(dlg).toContainText('Ausschalten: Mail, Web, Guard');
  await expect(dlg).toContainText('kommt beim Absender zurück');
  await expect(dlg).toContainText('auf den Kunden-Servern weiter');
  await dlg.getByTestId('packages-confirm-start').click();
  await expect(page.getByTestId('updates-run')).toContainText('Wartet auf Server');
  // Umstellung fertig: Die Seite lädt sich neu, die Menüs passen
  await expect(page.getByTestId('rail-monitoring')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId('rail-server')).toHaveCount(0);
  await expect(page.getByTestId('rail-business')).toBeVisible();
  await expect(page.getByTestId('nav-webscan')).toHaveCount(0);
  await expect(page.getByTestId('footer-service-uptime')).toHaveCount(0);
  // E-Mail-Absender bleibt (Kern), Einstellungen ausgeschalteter Pakete fehlen
  await page.goto('/#/dashboard?module=start');
  await page.getByTestId('open-settings').click();
  await expect(page.getByRole('tab', { name: 'E-Mail-Absender' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Online-Shop' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'WordPress-Vorlage' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('tile-contacts').first()).toBeVisible();
  await expect(page.getByTestId('tile-servers')).toHaveCount(0);
});

test('Pakete: Virenschutz einzeln ausschalten (Regel 188)', async ({ page }) => {
  mockOnly();
  await boot(page, 'system-packages?module=system');
  const row = page.getByTestId('package-virus');
  await expect(row).toContainText('braucht 1 GB RAM');
  await expect(row.getByRole('checkbox')).toBeChecked();
  await row.getByText('Virenschutz', { exact: true }).click();
  await page.getByTestId('packages-apply').click();
  await expect(page.getByTestId('packages-confirm')).toContainText('werden nicht mehr geprüft');
  await expect(page.getByTestId('packages-confirm')).not.toContainText('Ausschalten:');
  await page.getByTestId('packages-confirm-start').click();
  await expect(page.getByTestId('package-virus').getByRole('checkbox')).not.toBeChecked({ timeout: 15_000 });
  await expect(page.getByTestId('packages-apply')).toBeDisabled();
});

test('Pakete: nur für die Administration', async ({ page }) => {
  mockOnly();
  await boot(page, 'system-packages?module=system', { role: 'member' });
  await expect(page.getByTestId('page-system-packages')).toHaveCount(0);
});
