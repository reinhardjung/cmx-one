import { expect, test, type Page } from '@playwright/test';
import { boot, mockOnly, selectOption, waitList } from './helpers';

/** Kacheln, Vorlagen und Displays (Regel 113) */
const save = async (page: Page) => {
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
};
/** mitgelieferte Vorlagen stehen in der Liste (Regel 130) */
const openReady = async (page: Page, name: string) => {
  await boot(page, 'display-templates?module=display');
  await page.getByTestId('card').getByText(name, { exact: true }).first().click();
  await expect(page.getByTestId('template-editor').getByTestId('placed-tile').first()).toBeVisible();
};

test('Kachel in vier Schritten: Datenquelle, welche, was, Typ; für Dashboards freigeben', async ({ page }) => {
  await boot(page, 'display-tiles?module=display');
  await page.getByTestId('page-add').click();
  const ed = page.getByTestId('tile-editor');
  await page.getByTestId('tile-name').fill('Aktuell überfällig');
  await selectOption(page, 'tile-source', 'Belege');
  await selectOption(page, 'tile-metric', 'Überfällige Rechnungen');
  // nur passende Typen, je mit Vorschau
  await expect(ed.getByTestId('tile-type-camera')).toHaveCount(0);
  await ed.getByTestId('tile-type-gauge').click();
  await expect(ed.getByTestId('tile-type-gauge')).toHaveAttribute('aria-checked', 'true');
  await expect(ed.getByTestId('tile-preview').locator('.cmx-tile[data-type="gauge"]')).toBeVisible();
  // nur zwei Designs (Entscheid 22.12.2026)
  await expect(ed.getByText('Bunt', { exact: true })).toHaveCount(0);
  await ed.getByTestId('tile-type-number').click();
  await ed.getByTestId('tile-dashboard').getByText('Für Dashboards freigeben').click();
  await save(page);
  await page.goto('/#/display-tiles?module=display');
  const card = page.getByTestId('card').filter({ hasText: 'Aktuell überfällig' }).first();
  await expect(card.locator('.cmx-tile[data-type="number"]')).toBeVisible();
});

test('Vorlage: mitgelieferte öffnen, Kachel dazu, verschieben, Grösse ändern, entfernen', async ({ page }) => {
  await openReady(page, 'IT-Lage');
  const ed = page.getByTestId('template-editor');
  const tiles = ed.getByTestId('placed-tile');
  const before = await tiles.count();
  const tile = tiles.filter({ hasText: 'Offene Vorfälle' });
  // Hell oder Dunkel ist hier nur Vorschau und ändert die Vorlage nicht
  await ed.getByRole('tab', { name: 'Hell' }).click();
  await expect(ed.getByTestId('template-screen')).toHaveAttribute('data-design', 'light');
  await tile.focus();
  await expect(ed.getByTestId('tile-size')).toBeVisible();
  await tile.getByTestId('remove-tile').click();
  await expect(tiles).toHaveCount(before - 1);
  await ed.getByRole('button', { name: 'Offene Vorfälle hinzufügen' }).click();
  await expect(tiles).toHaveCount(before);
  // Ziehen an der Ecke verkleinert die Kachel
  const chart = tiles.filter({ hasText: 'Antwortzeit' });
  await chart.focus();
  const was = await chart.getAttribute('aria-label');
  const box = (await chart.getByTestId('handle-se').boundingBox())!;
  await page.mouse.move(box.x + 5, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x - 160, box.y + 5, { steps: 6 });
  await page.mouse.up();
  await expect(chart).not.toHaveAttribute('aria-label', was!);
  await save(page);
  const now = await chart.getAttribute('aria-label');
  await page.reload();
  await expect(tiles).toHaveCount(before);
  await expect(chart).toHaveAttribute('aria-label', now!);
});

test('Vorlage «Öffentlich» nimmt keine Beträge; «+» legt direkt eine Kachel an', async ({ page }) => {
  await boot(page, 'display-templates/new?module=display');
  const ed = page.getByTestId('template-editor');
  await expect(ed.getByTestId('placed-tile')).toHaveCount(0);
  const amount = ed.getByTestId('tile-option').filter({ hasText: 'Grösste offene Posten' });
  await expect(amount).toContainText('Nur intern');
  await expect(amount).toBeDisabled();
  await ed.getByTestId('template-usage').getByText('Intern', { exact: true }).click();
  await expect(amount).toBeEnabled();
  await page.getByTestId('template-name').fill('Büro');
  await ed.getByRole('button', { name: 'Neue Kachel anlegen' }).last().click();
  await page.getByTestId('tile-name').fill('Uhr am Empfang');
  await selectOption(page, 'tile-source', 'Uhr, Wetter, Text');
  await selectOption(page, 'tile-metric', 'Uhr und Datum');
  await page.getByTestId('editor-save').click();
  await expect(ed.getByTestId('placed-tile')).toHaveCount(1);
  await expect(page.getByTestId('template-name')).toHaveValue('Büro');
});

test('Display: eigene Vorlagen zuweisen und im Wechsel zeigen', async ({ page }) => {
  mockOnly();
  await boot(page, 'displays?module=display');
  await waitList(page);
  await page.getByTestId('row').filter({ hasText: 'Empfang' }).getByRole('link').first().click();
  await page.getByTestId('display-screen-select').getByRole('combobox').click();
  const own = page.getByRole('listbox');
  await expect(own).toContainText('Vorlagen');
  await expect(own).toContainText('Feste Bildschirme');
  await page.getByRole('option', { name: 'Support', exact: true }).click();
  await expect(page.getByTestId('display-preview').locator('.cmx-screen')).toHaveCount(1);
  await page.getByTestId('display-design').getByText('Hell').click();
  await page.getByRole('button', { name: 'Weitere Vorlage im Wechsel zeigen' }).last().click();
  const steps = page.getByTestId('display-rotation').getByRole('listitem');
  await expect(steps).toHaveCount(2);
  // Dauer in Minuten: Vorgabe 1, jede Zahl mit Komma oder Punkt, auch getippt
  await expect(page.getByLabel('Minuten für Vorlage 1')).toHaveValue('1');
  await expect(page.getByLabel('Minuten für Vorlage 2')).toHaveValue('1');
  // Hell oder Dunkel gilt für alle Vorlagen des Displays
  await expect(page.getByTestId('display-preview').locator('.cmx-screen[data-design=light]')).toHaveCount(2);
  await page.getByLabel('Minuten für Vorlage 2').fill('');
  await page.getByLabel('Minuten für Vorlage 2').pressSequentially('0,1');
  await expect(page.getByLabel('Minuten für Vorlage 2')).toHaveValue('0,1');
  await steps.nth(1).getByRole('button', { name: 'Früher zeigen' }).last().click();
  await save(page);
  await page.goto('/#/displays?module=display');
  await expect(page.getByTestId('row').filter({ hasText: 'Empfang' })).toContainText('Buchhaltung, Support');
  await expect(page.getByTestId('row').filter({ hasText: 'Empfang' })).toContainText('Hell');
  await page.getByTestId('row').filter({ hasText: 'Empfang' }).getByRole('link').first().click();
  await expect(page.getByLabel('Minuten für Vorlage 1')).toHaveValue('0.1');
});

test('Mitgelieferte Vorlage: vom festen Bildschirm umstellen, bearbeiten, frisch anlegen', async ({ page }) => {
  mockOnly();
  await boot(page, 'displays?module=display');
  await waitList(page);
  await page.getByTestId('row').filter({ hasText: 'Empfang' }).getByRole('link').first().click();
  await selectOption(page, 'display-screen-select', 'Tickets');
  await page.getByTestId('display-make-editable').click();
  await expect(page.getByTestId('display-preview').locator('.cmx-screen')).toHaveCount(1);
  await save(page);
  await page.getByTestId('display-edit-template').click();
  await expect(page.getByTestId('template-name')).toHaveValue('Support');
  await page.goto('/#/display-templates?module=display');
  await page.getByTestId('page-add-menu').click();
  await page.getByRole('menuitem', { name: 'Mitgelieferte „Support“ frisch anlegen' }).click();
  await expect(page.getByTestId('template-name')).toHaveValue('Support 2');
});

test('Kamera: Freigabe für öffentliche Displays ist standardmässig aus und bleibt gespeichert', async ({ page }) => {
  mockOnly();
  await boot(page, 'nvr-live?module=system');
  const sw = page.getByTestId('camera-row').filter({ hasText: 'Parkplatz' }).getByRole('switch');
  await expect(sw).not.toBeChecked();
  await page.getByTestId('camera-row').filter({ hasText: 'Parkplatz' }).getByText('Darf öffentlich gezeigt werden').click();
  await expect(sw).toBeChecked();
  await page.reload();
  await expect(sw).toBeChecked();
});

test('Anzeige-Seite: eigene Vorlagen im Wechsel, Hochformat dreht das Raster', async ({ page }) => {
  mockOnly(); // Antwort des Servers nachgestellt; die echte deckt tests/server/display-tiles.test.ts ab
  const data = { state: 'ok', message: '', unit: 'count', currency: '', value: 7, of: null, compare: null, compareText: '', caption: '', health: null, series: { names: [], points: [] }, parts: [], table: { columns: [], rows: [] }, images: [], weather: null };
  const tile = (title: string, format: 'landscape' | 'portrait') => ({ x: 0, y: 0, w: format === 'portrait' ? 6 : 4, h: 2, view: { type: 'number', source: 'tickets', title, better: 'less', warn: null, crit: null, target: null, text: '', data } });
  await page.route('**/api/v1/display/pair', (r) => r.fulfill({ json: { code: '123456', secret: 's', expiresAt: '2030-01-01T00:00:00Z' } }));
  await page.route('**/api/v1/display/view', (r) =>
    r.fulfill({
      json: {
        state: 'ready', region: { country: 'CH', timeZone: 'Europe/Zurich' }, name: 'Empfang', screen: 'vorlagen', design: 'light', options: { ticketGroups: [], greeting: '', line: '', wifiSsid: '', wifiPassword: '', wifiShowPassword: false }, company: 'Muster AG', feeds: [], weather: null, reloadToken: 'a', serverTime: '2026-12-22T10:00:00Z',
        templates: [
          { format: 'landscape', seconds: 5, tiles: [tile('Erste Vorlage', 'landscape')] },
          { format: 'portrait', seconds: 5, tiles: [tile('Zweite Vorlage', 'portrait')] },
        ],
      },
    }),
  );
  await page.addInitScript(() => localStorage.setItem('cmx.display.secret', 's'));
  await page.goto('/display');
  await expect(page.getByText('Erste Vorlage')).toBeVisible();
  await expect(page.getByText('Zweite Vorlage')).toBeVisible({ timeout: 8_000 });
  await expect(page.getByTestId('template-screen')).toHaveAttribute('data-design', 'light');
  const screen = (await page.locator('.cmx-screen > .screen').boundingBox())!;
  expect(screen.height).toBeGreaterThan(screen.width);
  expect(screen.height).toBeLessThanOrEqual(901);
  await expect(page.getByText('Erste Vorlage')).toBeVisible({ timeout: 8_000 });
});
