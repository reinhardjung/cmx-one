import { expect, test } from '@playwright/test';
import { boot, mockOnly } from './helpers';

/** System → Updates (17.12.2026): CMX One und Zusatzdienste, Version wählen oder „Neueste“, Rückfrage, Auftrag */

test('Updates: Übersicht aller Dienste, CMX One per Kachel „Neueste“', async ({ page }) => {
  mockOnly();
  await boot(page, 'system-updates?module=system');
  await expect(page.getByTestId('nav-system-updates').first()).toBeVisible();
  const rows = page.getByTestId('updates-service');
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toContainText('CMX One');
  await expect(page.locator('[data-key="stalwart"]')).toContainText('Update verfügbar');
  await page.getByTestId('updates-latest').click();
  const dlg = page.getByTestId('updates-confirm');
  await expect(dlg).toContainText('sichert zuerst');
  await dlg.getByTestId('updates-confirm-start').click();
  await expect(dlg).toHaveCount(0);
  await expect(page.getByTestId('updates-run')).toContainText('Wartet auf Server');
  // Reihenfolge (24.12.2026, Reiny): zuerst die Liste der Dienste, darunter das Update-Protokoll
  const list = (await page.getByTestId('updates-services').boundingBox())!;
  const run = (await page.getByTestId('updates-run').boundingBox())!;
  expect(run.y).toBeGreaterThanOrEqual(list.y + list.height);
});

test('Updates: CMX One zuoberst, darunter die Dienste alphabetisch von A bis Z', async ({ page }) => {
  mockOnly();
  await boot(page, 'system-updates?module=system');
  await expect(page.getByTestId('updates-service').locator('td:first-child')).toHaveText(['CMX One', 'Pocket ID', 'Stalwart (Mailserver)', 'Uptime Kuma', 'Wazuh']);
});

test('Updates: CMX-Versionen mit Rückweg auf ältere', async ({ page }) => {
  mockOnly();
  await boot(page, 'system-updates/cmx?module=system');
  const rows = page.getByTestId('updates-release');
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(2)).toContainText('Installiert');
  await expect(rows.nth(3).getByTestId('updates-install')).toHaveText('Zurück auf diese');
});

test('Updates: Dienst mit Versionen, Hinweisen und Zurücksetzen', async ({ page }) => {
  mockOnly();
  await boot(page, 'system-updates?module=system');
  await page.locator('[data-key="stalwart"]').click();
  await expect(page.getByRole('heading', { name: 'Stalwart (Mailserver)' })).toBeVisible();
  const rows = page.getByTestId('updates-version');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText('v1.3.0');
  await expect(rows.nth(2)).toContainText('Mit CMX One getestet');
  await expect(rows.nth(3)).toContainText('Vorherige');
  await rows.nth(1).getByTestId('updates-install').click();
  const dlg = page.getByTestId('updates-confirm');
  await expect(dlg).toContainText('eine Stunde überwacht');
  await expect(dlg).toContainText('nicht mit CMX One getestet');
  await dlg.getByRole('button', { name: 'Abbrechen' }).click();
  // Letztes Update: Programm und Daten zurück
  await page.getByTestId('updates-restore').click();
  await expect(dlg).toContainText('geht verloren');
  await dlg.getByTestId('updates-confirm-start').click();
  await expect(page.getByTestId('updates-run')).toContainText('Wartet auf Server');
  await expect(rows.first().getByTestId('updates-install')).toBeDisabled();
  // Titel führt zur Übersicht
  await page.getByTestId('page-title-link').click();
  await expect(page.getByTestId('updates-services')).toBeVisible();
});

test('Updates: Wazuh-Hauptversion wird gekennzeichnet', async ({ page }) => {
  mockOnly();
  await boot(page, 'system-updates?module=system');
  const big = page.locator('[data-key="wazuh"]').getByTestId('updates-newest');
  await expect(big).toHaveText('5.0.0');
  await expect(big).toHaveClass(/text-\[var\(--danger\)\]/);
  await expect(big).toHaveAttribute('title', /Neue Hauptversion/);
  await expect(page.locator('[data-key="stalwart"]').getByTestId('updates-newest')).not.toHaveClass(/danger/);
  await page.locator('[data-key="wazuh"]').click();
  await expect(page.getByTestId('updates-version').nth(1)).toContainText('Nicht gesund – automatisch zurück');
  await expect(page.getByTestId('updates-version').first()).toContainText('Neue Hauptversion');
});

test('Updates: nur für die Administration', async ({ page }) => {
  mockOnly();
  await boot(page, 'system-updates?module=system', { role: 'member' });
  await expect(page.getByTestId('page-system-updates')).toHaveCount(0);
});
