import { expect, test, type Page } from '@playwright/test';
import { boot, mockOnly } from './helpers';

/** Regel 132: Titel, Beschreibung und Symbol öffnen alles, was die Kachel zählt; eine Zeile nur diesen Teil. */
const total = async (page: Page) => Number((await page.getByTestId('page-summary').textContent())!.match(/von (\d+)/)![1]);

test('Tickets «Nach Status»: Titel öffnet alle offenen, eine Zeile nur diesen Status; Filter ist sichtbar und entfernbar', async ({ page }) => {
  await boot(page, 'support?module=tickets');
  const card = page.getByRole('region', { name: 'Nach Status' });
  await card.getByRole('button', { name: 'Nach Status', exact: true }).click();
  await expect(page).toHaveURL(/#\/tickets\?.*tile=open/);
  await expect(page.getByTestId('tile-filter')).toContainText('Offene Tickets');
  await expect(page.getByTestId('row').filter({ hasText: 'Abgeschlossen' })).toHaveCount(0);
  const open = await total(page);

  await page.goBack();
  await card.getByRole('button', { name: /^Wartet/ }).click();
  await expect(page.getByTestId('tile-filter')).toContainText('Status: Wartet');
  await page.getByTestId('tile-filter-clear').click();
  await expect(page.getByTestId('tile-filter')).toHaveCount(0);
  await expect(page).not.toHaveURL(/tile=/);
  await expect.poll(() => total(page)).toBeGreaterThan(open);
});

test('Tastatur: Kachel und Zeile sind mit Enter erreichbar', async ({ page }) => {
  await boot(page, 'support?module=tickets');
  const card = page.getByRole('region', { name: 'Nach Status' });
  await card.getByRole('button', { name: /^Offen/ }).first().focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tile-filter')).toContainText('Status: Offen');
});

// Kennzahl und Liste stimmen auf mehreren Dashboards überein
for (const [hash, labels] of [
  ['tasks?module=projects', ['Offen', 'In Arbeit', 'Überfällig', 'Fällig in 7 Tagen']],
  ['projects?module=projects', ['Aktive Projekte', 'Offene Aufgaben', 'Abgeschlossen']],
  ['inventory?module=business', ['Im Lager', 'Verliehen', 'Defekt']],
  ['files?module=files', ['Ohne Zuordnung']],
] as const)
  test(`Zahl und Liste stimmen überein: ${hash}`, async ({ page }) => {
    await boot(page, hash);
    for (const label of labels) {
      await page.goto(`/#/${hash}`);
      const tile = page.locator('[data-dashboard-tile]').filter({ has: page.getByText(label, { exact: true }) }).first();
      const figure = async () => (await tile.innerText()).replace(label, '').match(/(?:^|\s)(\d+)(?=\s|$)/)?.[1];
      // die Zahl erscheint erst, wenn die Kachel geladen ist
      await expect.poll(figure, label).toBeTruthy();
      const value = Number(await figure());
      await tile.getByRole('button').first().click();
      await expect(page.getByTestId('tile-filter')).toBeVisible();
      await expect.poll(() => total(page), label).toBe(value);
    }
  });

test('Ausblenden und Verschieben öffnen keine Liste', async ({ page }) => {
  await boot(page, 'tasks?module=projects');
  const tile = page.locator('[data-dashboard-tile]').filter({ has: page.getByText('Überfällig', { exact: true }) }).first();
  await page.getByTestId('dashboard-lock').click();
  await tile.click({ position: { x: 60, y: 30 }, force: true });
  await expect(page).not.toHaveURL(/tile=/);
  await page.getByTestId('dashboard-lock').click();
  await tile.getByRole('button', { name: /ausblenden/ }).click();
  await expect(tile).toHaveCount(0);
  await expect(page).not.toHaveURL(/tile=/);
});

test('Freigegebene Kachel: Fläche öffnet die Liste, Zeile nur ihren Teil, × entfernt nur die Kachel', async ({ page }) => {
  mockOnly();
  await boot(page, 'dashboard?module=business');
  // erst eine gespeicherte Änderung legt den Stand der Mock-Daten im Browser ab
  await page.getByTestId('theme-toggle').click();
  await expect.poll(() => page.evaluate(() => !!sessionStorage.getItem('cmx.mock.state.v3'))).toBe(true);
  await page.evaluate(() => {
    const st = JSON.parse(sessionStorage.getItem('cmx.mock.state.v3')!);
    const base = { title: '', source: 'tickets', metric: 'open', subjects: [], period: 'last30', compare: false, better: 'less', warn: null, crit: null, target: null, text: '', dashboard: true, notes: [], createdAt: '2026-11-20T10:00:00Z', updatedAt: '2026-11-20T10:00:00Z', version: 1 };
    st.displayTiles = [
      { ...base, id: '00000000-0000-4000-8000-000000000011', name: 'Zahl', type: 'number' },
      { ...base, id: '00000000-0000-4000-8000-000000000012', name: 'Balken', type: 'bars' },
    ];
    sessionStorage.setItem('cmx.mock.state.v3', JSON.stringify(st));
  });
  await page.reload();
  await page.getByTestId('dashboard-menu').click();
  await page.getByRole('tab', { name: /Freigegebene Kacheln/ }).click();
  for (const name of ['Zahl', 'Balken']) await page.getByTestId('released-picker').getByRole('checkbox', { name }).check({ force: true });
  await page.keyboard.press('Escape');
  const tiles = page.getByTestId('released-tile');
  await expect(tiles).toHaveCount(2);
  await tiles.nth(0).click({ position: { x: 80, y: 100 } });
  await expect(page.getByTestId('tile-filter')).toContainText('Offene Tickets');
  await page.goBack();
  await tiles.nth(1).getByRole('button', { name: 'Wartet' }).click();
  await expect(page.getByTestId('tile-filter')).toContainText('Offene Tickets · Status: Wartet');
  await page.goBack();
  await tiles.nth(0).getByRole('button', { name: /entfernen/ }).click();
  await expect(tiles).toHaveCount(1);
  await expect(page).toHaveURL(/dashboard/);
});
