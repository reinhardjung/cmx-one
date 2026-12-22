import { expect, test } from '@playwright/test';
import { boot } from './helpers';

/** Kachel „Auslastung“ über der Serverliste (Regel 103) statt der Textzeile über der Tabelle. */
test('Serverliste: „Auslastung“ ist eine eigene Kachel, auch bei schon angepassten Kacheln, und lässt sich ausblenden', async ({ page }) => {
  // eigene Reihenfolge aus der Zeit vor der neuen Kachel
  await page.addInitScript(() => localStorage.setItem('cmx.dashboard.order', JSON.stringify({ 'server:servers:recent': 1, 'server:servers:count': 2 })));
  await boot(page, 'servers?module=server');
  const strip = page.getByTestId('module-overview');
  await expect(strip.getByTestId('overview-usage')).toContainText('Auslastung');
  await expect(page.getByTestId('monitoring-note')).toHaveCount(0);
  await strip.getByTestId('overview-count').getByRole('button', { name: 'Kachel Bestand ausblenden' }).click();
  await expect(strip.getByTestId('overview-count')).toHaveCount(0);
  await expect(strip.getByTestId('overview-usage')).toBeVisible();
  await strip.getByRole('button', { name: 'Kachel Auslastung ausblenden' }).click();
  await expect(strip.getByTestId('overview-usage')).toHaveCount(0);
});
