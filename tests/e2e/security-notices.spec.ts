import { expect, test } from '@playwright/test';
import { BACKEND, boot } from './helpers';

/** Aktuelle Warnungen des BACS auf der Startseite (24.12.2026, Regel 126) */
test('Startseite: Kachel „Aktuelle Warnungen“ mit Link zum BACS, ausblendbar', async ({ page }) => {
  test.skip(BACKEND, 'Mit Backend erst nach dem ersten Abruf beim BACS');
  await boot(page, 'dashboard?module=start');
  const tile = page.getByTestId('tile-securityNotices');
  await expect(tile.getByRole('listitem')).toHaveCount(2);
  await expect(tile).toContainText('Quelle: BACS');
  const link = tile.getByRole('link').first();
  await expect(link).toHaveAttribute('href', /^https:\/\/www\.bacs\.admin\.ch\/de\//);
  await expect(link).toHaveAttribute('target', '_blank');
  await tile.getByRole('button', { name: 'Kachel Aktuelle Warnungen ausblenden' }).click();
  await expect(tile).toHaveCount(0);
});
