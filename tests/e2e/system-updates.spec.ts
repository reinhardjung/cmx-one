import { expect, test } from '@playwright/test';
import { boot, mockOnly } from './helpers';

/** System → Updates (17.12.2026): Versionen sehen, eine wählen oder „Neueste“, Rückfrage, Auftrag an den Server */

test('Updates: Versionen unter System, neueste per Kachel, Auftrag nach Rückfrage', async ({ page }) => {
  mockOnly();
  await boot(page, 'system-updates?module=system');
  await expect(page.getByTestId('nav-system-updates').first()).toBeVisible();
  await expect(page.getByTestId('page-system-updates')).toBeVisible();
  const rows = page.getByTestId('updates-release');
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(2)).toContainText('Installiert');
  await expect(rows.nth(3).getByTestId('updates-install')).toHaveText('Zurück auf diese');
  // Kachel „Neueste“ = Latest
  await page.getByTestId('updates-latest').click();
  const dlg = page.getByTestId('updates-confirm');
  await expect(dlg).toContainText('sichert zuerst');
  await dlg.getByTestId('updates-confirm-start').click();
  await expect(dlg).toHaveCount(0);
  await expect(page.getByTestId('updates-run')).toContainText('Wartet auf Server');
  // solange ein Auftrag wartet, keine weitere Version wählbar
  await expect(rows.first().getByTestId('updates-install')).toBeDisabled();
});

test('Updates: nur für die Administration', async ({ page }) => {
  mockOnly();
  await boot(page, 'system-updates?module=system', { role: 'member' });
  await expect(page.getByTestId('page-system-updates')).toHaveCount(0);
});
