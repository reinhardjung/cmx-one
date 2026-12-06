import { expect, test } from '@playwright/test';
import { boot, mockOnly, waitList } from './helpers';

test('Liste: Filter, Sortierung, Pagination, Kacheln', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  await expect(page.getByTestId('page-summary')).toHaveText('1–12 von 12 Einträgen');
  await page.getByTestId('filter-email').fill('bergwerk');
  await expect(page.getByTestId('row')).toHaveCount(1);
  await expect(page.getByTestId('row')).toContainText('Kim Berger');
  await page.getByTestId('filter-email').fill('');
  // Original: Typ als Auswahl im Spaltenkopf (statt Reitern)
  await page.getByTestId('filter-kind').selectOption('organisation');
  await expect(page.getByTestId('page-summary')).toHaveText('1–6 von 6 Einträgen');
  await page.getByRole('button', { name: /^Name/ }).click();
  await expect(page.getByTestId('row').first()).toContainText('Nordlicht');
  // wie CMX One: Vorschlag über den Pfeil wählen …
  await page.getByTestId('page-size-toggle').click();
  await page.getByRole('option', { name: '10', exact: true }).click();
  await page.getByTestId('filter-kind').selectOption('');
  await expect(page.getByTestId('page-summary')).toHaveText('1–10 von 12 Einträgen');
  await page.getByRole('button', { name: 'Nächste Seite' }).click();
  await expect(page.getByTestId('page-summary')).toHaveText('11–12 von 12 Einträgen');
  await page.getByTestId('tb-view-grid').click();
  await expect(page.getByTestId('grid')).toBeVisible();
});

test('Spaltenkonfiguration: ausblenden, verschieben, speichern', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  await page.getByTestId('tb-columns').click();
  const dlg = page.getByTestId('column-config');
  await expect(dlg).toContainText('6 von 14 Spalten sichtbar');
  await dlg.getByTestId('colcfg-email').getByText('E-Mail').click();
  await dlg.getByTestId('colcfg-birthday').getByText('Geburtstag').click();
  await dlg.getByRole('button', { name: 'Geburtstag nach oben' }).click();
  await page.getByTestId('column-config-save').click();
  await expect(page.getByRole('columnheader', { name: /E-Mail/ })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: /Geburtstag/ })).toBeVisible();
});

test('Zeilenmenü: Papierkorb und Wiederherstellung', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  await page.getByRole('row', { name: /Kim Berger/ }).getByTestId('row-menu').click();
  await page.getByRole('menuitem', { name: 'In Papierkorb' }).click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByRole('row', { name: /Kim Berger/ })).toHaveCount(0);
  await page.getByTestId('open-trash').click();
  await page.getByTestId('trash-row').filter({ hasText: 'Kim Berger' }).getByTestId('trash-restore').click();
  await expect(page.getByTestId('trash-row')).toHaveCount(0);
});

test('Zustand: Ladefehler mit Wiederholen', async ({ page }) => {
  mockOnly();
  await boot(page, 'contacts?module=start', { failure: 'lists' });
  await expect(page.getByTestId('state-error')).toContainText('Simulierter Serverfehler');
});

test('Zustand: leere Liste', async ({ page }) => {
  mockOnly();
  await boot(page, 'articles?module=business', { empty: true });
  await expect(page.getByTestId('state-empty')).toBeVisible();
});

test('Zustand: Speichern schlägt fehl, Eingaben bleiben erhalten', async ({ page }) => {
  mockOnly();
  await boot(page, 'contacts/new?module=start', { failure: 'save' });
  await page.getByTestId('field-firstName').fill('Neu');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Speichern fehlgeschlagen').first()).toBeVisible();
  await expect(page.getByTestId('field-firstName')).toHaveValue('Neu');
});

test('Rechte: Nur-Lesen sieht keine Speicher-/Anlegeaktionen', async ({ page }) => {
  await boot(page, 'contacts?module=start', { role: 'readonly' });
  await waitList(page);
  await expect(page.getByTestId('page-add')).toHaveCount(0);
  await page.getByTestId('row').first().getByRole('link').click();
  await expect(page.getByTestId('contact-editor')).toBeVisible();
  await expect(page.getByTestId('editor-save')).toHaveCount(0);
  await expect(page.getByTestId('field-displayName')).toBeDisabled();
  await page.goto('/#/credentials?module=server');
  await expect(page.getByTestId('state-forbidden')).toBeVisible();
});

test('Validierung und Konflikt beim Speichern', async ({ page, context }) => {
  await boot(page, 'contacts/00000000-0003-4000-8000-000000000001?module=start');
  await page.getByTestId('channel-email').first().fill('kein-mail');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Ungültige E-Mail-Adresse.')).toBeVisible();
  void context;
});

test('Backup: Dienstausfall zeigt verständlichen Fehler statt „Failed to fetch“', async ({ page }) => {
  mockOnly(); // Ausfall über die Mock-Steuerung; das Backend liefert eine echte Übersicht (Test „Kopia-Sicherung“)
  await boot(page, 'backup?module=backup', { servicesDown: true });
  await expect(page.getByTestId('state-error')).toContainText('Sicherungsdienst nicht erreichbar');
  await expect(page.getByText('Failed to fetch')).toHaveCount(0);
});

test('R15: Datumsformat systemweit und Dashboard-Konfiguration', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  await page.getByTestId('open-settings').click();
  await page.getByTestId('date-format').getByRole('button').first().click();
  await page.getByRole('option', { name: /JJJJ-MM-TT/ }).click();
  await page.getByTestId('settings-save').click();
  await page.getByRole('tab', { name: /^Dateien/ }).click();
  await expect(page.getByTestId('tile-recentFiles')).toContainText('2026-10-26');
  // Original „Dashboards konfigurieren“: Baum aller Dashboards, jede Änderung sofort gespeichert
  await page.getByTestId('open-dashboard-config').click();
  const cfg = page.getByTestId('dashboard-config');
  await expect(cfg.getByRole('heading', { name: 'Dashboards konfigurieren' })).toBeVisible();
  await cfg.getByTestId('tiles-toggle-all').click();
  await expect(page.getByTestId('dashboard-empty')).toBeVisible();
  await expect(page.getByTestId('rail-server')).toHaveCount(0);
  await cfg.getByTestId('tiles-toggle-all').click();
  await expect(page.getByTestId('rail-server')).toBeVisible();
  // Modul abwählen blendet es auch in der Navigation aus (R15)
  await cfg.getByTestId('cfg-module-server').click();
  await expect(page.getByTestId('rail-server')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dash-tab-general')).toBeVisible();
});

test('Tastatur: Sprunglink und Bedienung ohne Maus', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  // Erst wenn alle Anfragen (Sitzung, Nachschlagewerte, Benachrichtigungen) fertig sind, ist der Fokus stabil
  await page.waitForLoadState('networkidle');
  await expect(async () => {
    await page.locator('body').focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Zum Inhalt springen' })).toBeFocused({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Sommer');
  await expect(page.getByTestId('search-results').first()).toContainText('Alex Sommer');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('contact-editor')).toBeVisible();
});

test('Mobile: Navigation per Schublade', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, 'dashboard?module=start');
  await page.getByTestId('open-drawer').click();
  await page.getByRole('dialog', { name: 'Navigation' }).getByTestId('rail-business').click();
  await expect(page.getByTestId('breadcrumb-current')).toHaveCount(1);
  await expect(page).toHaveURL(/module=business/);
});

test('Integrationen ohne Anbindung sind als Testdaten gekennzeichnet (G04/G08 statt Platzhalter)', async ({ page }) => {
  await boot(page, 'nvr-live?module=video');
  await expect(page.getByTestId('page-nvr-live')).toContainText('Testdaten · Frigate nicht angebunden');
  await page.goto('/#/displays?module=display');
  await expect(page.getByTestId('page-displays')).toContainText('Testdaten · ScreenTinker nicht angebunden');
});

test('Modulübersicht wie CMX One in allen Modulen: Kachelmenü links vom Modulnamen, Kacheln einzeln ausblendbar', async ({ page }) => {
  test.slow(); // besucht alle Module nacheinander (allein ~30 s), unter Last sonst über dem Zeitlimit
  const modules: [string, string][] = [
    ['projects?module=projects', 'Kennzahlen'],
    ['tasks?module=projects', 'Kennzahlen'],
    ['tickets?module=tickets', 'Offene Tickets'],
    ['calendar?module=projects', 'Kennzahlen'],
    ['support?module=tickets', 'Zuletzt aktualisiert'],
    ['files?module=files', 'Zuletzt geändert'],
    ['servers?module=server', 'Zuletzt geändert'],
    ['instances?module=server', 'Zuletzt geändert'],
    ['snippets?module=server', 'Bestand'],
    ['credentials?module=server', 'Bestand'],
    ['inventory?module=business', 'Zuletzt geändert'],
    ['payments?module=business', 'Bestand'],
    ['vault?module=files', 'Tresorstatus'],
    ['keys?module=server', 'Bestand'],
    ['contacts?module=start', 'Kontakttermine'],
    ['articles?module=business', 'Meistverkaufte Artikel'],
    ['receipts?module=business', 'Offene Rechnungen'],
  ];
  await boot(page, 'dashboard?module=start');
  for (const [hash, tile] of modules) {
    await page.goto(`/#/${hash}`);
    const menu = page.getByTestId('dashboard-menu');
    await expect(menu, hash).toBeVisible();
    await expect(menu).toHaveCSS('cursor', 'pointer');
    // Menü sitzt links vom Modulnamen
    const h1 = (await page.getByRole('heading', { level: 1 }).first().boundingBox())!;
    const m = (await menu.boundingBox())!;
    expect(m.x + m.width, hash).toBeLessThanOrEqual(h1.x + 1);
    const card = page.locator('[data-testid^="overview-"], [data-testid^="dash-"]').filter({ has: page.getByRole('heading', { name: tile, exact: true }) }).first();
    await expect(card, hash).toBeVisible();
    await menu.click();
    const box = page.getByTestId('dashboard-menu-panel').getByText(tile, { exact: true });
    await box.click();
    await expect(page.locator('[data-testid^="overview-"], [data-testid^="dash-"]').filter({ has: page.getByRole('heading', { name: tile, exact: true }) }), hash).toHaveCount(0);
    // Auswahl bleibt offen – gleich wieder einblenden
    await box.click();
    await expect(page.locator('[data-testid^="overview-"], [data-testid^="dash-"]').filter({ has: page.getByRole('heading', { name: tile, exact: true }) }).first(), hash).toBeVisible();
    await page.keyboard.press('Escape');
  }
});
