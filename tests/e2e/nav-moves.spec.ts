import { expect, test } from '@playwright/test';
import { boot, mockOnly } from './helpers';

/** Verschobene Menüpunkte (22.12.2026, Regel 101) */
test('Alarme: im Bereich Tickets unter Kontakte, nicht mehr unter Monitor; alter Link und Kachel führen dorthin', async ({ page }) => {
  mockOnly();
  await boot(page, 'monitoring/alarms?module=monitoring');
  const nav = page.getByRole('navigation', { name: 'Tickets Navigation' });
  await expect(nav.getByRole('link')).toHaveText(['Dashboard', 'Tickets', 'Wissen', 'Fernwartung', 'Kontakte', 'Alarme', 'Server', 'Instanzen', 'Dateien']);
  await expect(nav.getByRole('link', { name: 'Alarme' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('navigation', { name: 'Brotkrumen' })).toHaveText(/Tickets.*Alarme/);
  await expect(page.getByTestId('monitor-facts')).toBeVisible();

  await page.getByTestId('rail-monitoring').click();
  await expect(page.getByRole('navigation', { name: 'Monitor Navigation' }).getByRole('link', { name: 'Alarme' })).toHaveCount(0);
  await page.getByTestId('monitor-tile-alarms').click();
  await expect(page).toHaveURL(/#\/monitoring\/alarms\?module=tickets$/);
  await expect(nav).toBeVisible();
});

test('Alarme: ohne Administrationsrecht weder im Menü noch über den Link', async ({ page }) => {
  mockOnly();
  await boot(page, 'support?module=tickets', { role: 'member' });
  const nav = page.getByRole('navigation', { name: 'Tickets Navigation' });
  await expect(nav.getByRole('link', { name: 'Kontakte' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Alarme' })).toHaveCount(0);
  await page.goto('/#/monitoring/alarms?module=tickets');
  await expect(page.getByTestId('monitor-facts')).toHaveCount(0);
  await expect(page.getByText('diesen Bereich')).toBeVisible();
});

test('Server und Instanzen: im Bereich Tickets unter Alarme, dieselben Seiten; im Bereich Server bleiben sie (Reiny 25.12.2026)', async ({ page }) => {
  mockOnly();
  await boot(page, 'support?module=tickets');
  const nav = page.getByRole('navigation', { name: 'Tickets Navigation' });
  for (const [name, path] of [['Server', 'servers'], ['Instanzen', 'instances']] as const) {
    await nav.getByRole('link', { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`#/${path}\\?module=tickets$`));
    await expect(nav.getByRole('link', { name, exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    await expect(page.getByTestId('row').first()).toBeVisible();
  }
  await page.getByTestId('rail-server').click();
  await expect(page.getByRole('navigation', { name: 'Server Navigation' }).getByRole('link')).toContainText(['Dashboard', 'Server', 'Instanzen']);
});

for (const [key, label, start] of [['projects', 'Projekte', 'projects'], ['tickets', 'Tickets', 'support']] as const) {
  test(`Dateien: im Bereich ${label} der letzte Menüpunkt, dieselbe Seite; der Bereich bleibt aktiv (Reiny 27.12.2026)`, async ({ page }) => {
    mockOnly();
    await boot(page, `${start}?module=${key}`);
    const nav = page.getByRole('navigation', { name: `${label} Navigation` });
    const link = nav.getByRole('link', { name: 'Dateien', exact: true });
    await expect(nav.getByRole('link').last()).toHaveText('Dateien');
    await link.click();
    await expect(page).toHaveURL(new RegExp(`#/files\\?module=${key}$`));
    await expect(link).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('navigation', { name: 'Brotkrumen' })).toHaveText(new RegExp(`${label}.*Dateien`));
    await expect(page.getByRole('heading', { level: 1, name: 'Dateien' })).toBeVisible();
    await page.getByTestId('row').first().getByRole('link').first().click();
    await expect(page.getByTestId('file-panel')).toBeVisible();
    await expect(link).toHaveAttribute('aria-current', 'page');
  });
}

test('Alarme bleiben gefüllt, wenn der Bereich Monitor ausgeblendet ist', async ({ page }) => {
  mockOnly();
  await boot(page, 'dashboard?module=start');
  await page.getByTestId('open-settings').waitFor();
  await page.goto('/#/monitoring?module=monitoring');
  await page.getByTestId('dashboard-menu').click();
  await page.getByTestId('cfg-module-monitoring').click();
  await expect(page.getByTestId('rail-monitoring')).toHaveCount(0);
  await page.goto('/#/monitoring/alarms?module=tickets');
  await expect(page.getByTestId('monitor-fact').first()).toBeVisible();
});

test('Bereich Display mit Displays, Vorlagen und Kacheln; Tresor, Zugangsdaten und Newsletter in Office statt Business', async ({ page }) => {
  mockOnly();
  await boot(page, 'displays?module=display');
  await expect(page.getByTestId('rail-display')).toBeVisible();
  await expect(page.getByTestId('nav-displays')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('navigation', { name: 'Display Navigation' }).getByRole('link')).toHaveText(['Displays', 'Vorlagen', 'Kacheln']);
  // Lesezeichen aus der kurzen Zeit unter Inventar
  await page.goto('/#/displays?module=inventory');
  await expect(page.getByRole('navigation', { name: 'Display Navigation' })).toBeVisible();
  await expect(page.getByTestId('row').filter({ hasText: 'Empfang' })).toBeVisible();

  await page.goto('/#/dashboard?module=business');
  await expect(page.getByTestId('tile-receipts')).toBeVisible();
  for (const k of ['vault', 'credentials', 'newsletter']) {
    await expect(page.getByTestId(`nav-${k}`), k).toHaveCount(0);
    await expect(page.getByTestId(`tile-${k}`), k).toHaveCount(0);
    await page.goto(`/#/${k}?module=business`);
    await expect(page.getByRole('navigation', { name: 'Office Navigation' }).getByTestId(`nav-${k}`), k).toHaveAttribute('aria-current', 'page');
    await page.goto('/#/dashboard?module=business');
    await expect(page.getByTestId('tile-receipts')).toBeVisible();
  }
});

test('Mitglieder sehen Newsletter und Alarme weder im Menü noch als Karte im Dashboard', async ({ page }) => {
  mockOnly();
  await boot(page, 'dashboard?module=meeting', { role: 'member' });
  await expect(page.getByTestId('tile-credentials')).toBeVisible();
  await expect(page.getByTestId('nav-newsletter')).toHaveCount(0);
  await expect(page.getByTestId('tile-newsletter')).toHaveCount(0);
  await page.goto('/#/dashboard?module=tickets');
  await expect(page.getByTestId('tile-tickets')).toBeVisible();
  await expect(page.getByTestId('tile-mon-alarms')).toHaveCount(0);
});
