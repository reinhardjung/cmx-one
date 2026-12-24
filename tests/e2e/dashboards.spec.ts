import { expect, test, type Page } from '@playwright/test';
import { boot, mockOnly } from './helpers';

const id = (n: number) => `00000000-0000-4000-8000-0000000000${n}`;
/** freigegebene Kacheln in den Mock-Daten anlegen (Erstellen unter Display → Kacheln ist dort geprüft) */
async function seedTiles(page: Page) {
  // erst eine gespeicherte Änderung legt den Stand der Mock-Daten im Browser ab
  await page.getByTestId('theme-toggle').click();
  await expect.poll(() => page.evaluate(() => !!sessionStorage.getItem('cmx.mock.state.v3'))).toBe(true);
  await page.evaluate(
    ([a, b, c]) => {
      const st = JSON.parse(sessionStorage.getItem('cmx.mock.state.v3')!);
      const base = { title: '', subjects: [], period: 'last30', compare: false, better: 'less', warn: null, crit: null, target: null, text: '', dashboard: true, notes: [], createdAt: '2026-11-20T10:00:00Z', updatedAt: '2026-11-20T10:00:00Z', version: 1 };
      st.displayTiles = [
        { ...base, id: a, name: 'Offene Tickets', source: 'tickets', metric: 'open', type: 'number' },
        { ...base, id: b, name: 'Kamera Parkplatz', source: 'cameras', metric: 'image', type: 'camera', subjects: [{ id: 'parkplatz', label: 'Parkplatz' }] },
        { ...base, id: c, name: 'Nicht freigegeben', source: 'tickets', metric: 'new', type: 'number', dashboard: false },
      ];
      sessionStorage.setItem('cmx.mock.state.v3', JSON.stringify(st));
    },
    [id(11), id(12), id(13)],
  );
  await page.reload();
}

test('Freigegebene Kacheln und Kameras je Dashboard auswählen, ansehen und entfernen', async ({ page }) => {
  mockOnly();
  await boot(page, 'dashboard?module=business');
  await seedTiles(page);
  await page.getByTestId('dashboard-menu').click();
  await page.getByRole('tab', { name: /Freigegebene Kacheln/ }).click();
  const picker = page.getByTestId('released-picker');
  await expect(picker.getByRole('checkbox')).toHaveCount(2);
  await expect(picker).not.toContainText('Nicht freigegeben');
  for (const name of ['Offene Tickets', 'Kamera Parkplatz']) {
    await picker.getByRole('checkbox', { name }).check({ force: true });
    await expect(picker.getByRole('checkbox', { name })).toBeChecked();
  }
  await page.keyboard.press('Escape');
  const tiles = page.getByTestId('released-tile');
  await expect(tiles).toHaveCount(2);
  await expect(tiles.nth(1).locator('img')).toBeVisible();

  // bleibt nach dem Neuladen, gilt nur für dieses Dashboard
  await page.reload();
  await expect(tiles).toHaveCount(2);
  await page.goto('/#/dashboard?module=projects');
  await expect(page.getByTestId('tile-projects')).toBeVisible();
  await expect(tiles).toHaveCount(0);
  await page.goto('/#/dashboard?module=business');
  await page.getByRole('button', { name: 'Kachel Kamera Parkplatz entfernen' }).click();
  await expect(tiles).toHaveCount(1);
});

test('Auswahl auch über einer Modulliste, selbst wenn alle eingebauten Kacheln ausgeblendet sind', async ({ page }) => {
  mockOnly();
  await boot(page, 'tickets?module=tickets');
  await seedTiles(page);
  await page.getByTestId('dashboard-menu').click();
  await page.getByTestId('tiles-toggle-all').click();
  await expect(page.getByTestId('module-overview')).toHaveCount(0);
  await page.getByRole('tab', { name: /Freigegebene Kacheln/ }).click();
  await page.getByRole('checkbox', { name: 'Offene Tickets' }).check({ force: true });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('released-tile')).toHaveCount(1);
});

for (const mode of ['hell', 'dunkel'])
  test(`Business, Tickets und Server mit Diagrammen (${mode})`, async ({ page }) => {
    await boot(page, 'dashboard?module=business');
    if (mode === 'dunkel') {
      await page.getByTestId('theme-toggle').click();
      await expect(page.locator('html')).toHaveClass(/dark/);
    }
    for (const t of ['kpi-income', 'kpi-expenses', 'kpi-profit', 'fin-open', 'chart-cash', 'chart-years', 'chart-age', 'chart-expected']) await expect(page.getByTestId(t).first(), t).toBeVisible();
    await expect(page.getByTestId('chart-cash').getByRole('table')).toContainText('Einnahmen');
    await page.goto('/#/support?module=tickets');
    for (const t of ['overview-m-open', 'overview-per-day', 'overview-by-status']) await expect(page.getByTestId(t), t).toBeVisible();
    await page.goto('/#/dashboard?module=server');
    await expect(page.getByTestId('chart-disk').first()).toBeVisible();
    // nichts ragt über den Rand hinaus, auch auf dem Handy
    await page.setViewportSize({ width: 390, height: 844 });
    for (const r of ['dashboard?module=server', 'dashboard?module=business', 'support?module=tickets']) {
      await page.goto(`/#/${r}`);
      await expect(page.locator('.cmx-dash-tile').first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), r).toBeLessThanOrEqual(0);
    }
  });

test('Business: Modul-Kacheln stehen vor Umsatz und Diagrammen (24.12.2026)', async ({ page }) => {
  await boot(page, 'dashboard?module=business');
  // jede Modul-Kachel zeigt eine Zahl, auch Verträge
  for (const t of ['contacts', 'articles', 'receipts', 'agreements', 'payments', 'budget', 'projects', 'servers', 'instances', 'files']) await expect(page.getByTestId(`tile-${t}`).locator('b'), t).toHaveText(/^\d+/);
  const top = async (id: string) => (await page.getByTestId(id).first().boundingBox())!.y;
  for (const t of ['tile-contacts', 'tile-files', 'kpi-income', 'chart-cash']) await expect(page.getByTestId(t).first(), t).toBeVisible();
  expect(await top('tile-contacts')).toBeLessThan(await top('kpi-income'));
  expect(await top('tile-files')).toBeLessThan(await top('kpi-income'));
  expect(await top('kpi-income')).toBeLessThan(await top('chart-cash'));
});
