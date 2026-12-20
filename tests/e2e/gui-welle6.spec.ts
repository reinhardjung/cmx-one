import { expect, test } from '@playwright/test';
import { boot, waitList } from './helpers';

/** GUI-Welle 6: Dashboards, Übersicht über den Listen, Nachschlagetabellen und Einstellungen wie CMX One 1.17 (G09). */

test('Start-Dashboard: Reiter mit eigenen Kennzahlen und Karten wie im Original', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  for (const t of ['Serverstatus', 'Projekte im Blick', 'Benötigt Aufmerksamkeit', 'Dein Bestand', 'Laufende Projekte', 'Termine heute', 'Fällige Aufgaben', 'Offene Tickets']) await expect(page.getByRole('heading', { name: t, exact: true })).toBeVisible();
  await expect(page.getByTestId('attention-item').first()).toContainText('Staging');
  // Server-Reiter: drei Kennzahlen und eine Karte je Server; „N Instanzen“ filtert den Reiter Instanzen
  await page.getByRole('tab', { name: /^Server/ }).click();
  await expect(page.getByTestId('tile-ram')).toContainText('Arbeitsspeicher belegt');
  await expect(page.getByTestId('dash-server-card')).toHaveCount(6);
  await page.getByRole('button', { name: 'Instanzen auf Atelier Web anzeigen' }).click();
  await expect(page.getByTestId('dash-filter')).toContainText('Server: Atelier Web');
  await expect(page.getByTestId('dash-instance-card')).toHaveCount(2);
  await page.getByRole('button', { name: 'Filter aufheben' }).click();
  await expect(page.getByTestId('dash-instance-card')).toHaveCount(9);
  // Kontakte, Artikel, Tickets
  await page.getByRole('tab', { name: /^Kontakte/ }).click();
  await expect(page.getByRole('heading', { name: 'Nächste Geburtstage' })).toBeVisible();
  await expect(page.getByTestId('tile-customers')).toContainText('Kunden');
  await page.getByRole('tab', { name: /^Artikel/ }).click();
  await expect(page.getByTestId('dash-article-card')).toHaveCount(3);
  await page.getByRole('tab', { name: /^Tickets/ }).click();
  await expect(page.getByTestId('dash-ticket-card').first()).toBeVisible();
  // Datensatz-Karte per × ausblenden, über den Dialog wieder einblenden
  await page.getByRole('tab', { name: /^Server/ }).click();
  await page.getByRole('button', { name: 'Kachel Staging ausblenden' }).click();
  await expect(page.getByTestId('dash-server-card')).toHaveCount(5);
  await page.getByTestId('dashboard-menu').click();
  await page.getByTestId('dashboard-menu-panel').getByText('Staging', { exact: true }).click();
  await expect(page.getByTestId('dash-server-card')).toHaveCount(6);
});

test('Modul-Dashboards: Karte je Bereich, Zusatzkacheln (Finanzen, Meeting), Server mit Reitern', async ({ page }) => {
  await boot(page, 'dashboard?module=business');
  await expect(page.getByText('Dein Überblick für Business.')).toBeVisible();
  await expect(page.getByTestId('tile-receipts')).toContainText('2');
  // Finanzen als einzelne Kacheln (15.12.2026), Umsatz als eigene Karte
  await expect(page.getByTestId('fin-open-count')).toHaveText('1');
  await expect(page.getByTestId('tile-revenue').getByTestId('fin-month-invoiced')).toHaveText('CHF 765.35');
  await expect(page.getByTestId('tile-lentInventory')).toContainText('Notebook Arbeitsplatz 1');
  await expect(page.getByRole('tab')).toHaveCount(0);
  await page.goto('/#/dashboard?module=meeting');
  await expect(page.getByTestId('dash-meeting-start')).toHaveCount(0);
  await expect(page.getByTestId('tile-recentCalls')).toContainText('Noch keine Gespräche.');
  await page.goto('/#/dashboard?module=server');
  await expect(page.getByRole('tab')).toHaveCount(3);
  await expect(page.getByTestId('tile-monitoring').getByTestId('monitoring-row').first()).toContainText('Staging');
});

test('Übersicht über den Listen: eine Karte mit Spalten, × je Spalte, gilt für das Benutzerkonto', async ({ page }) => {
  await boot(page, 'servers?module=server');
  await waitList(page);
  const strip = page.getByTestId('module-overview');
  // „Bestand“ ist eine Kennzahl-Kachel wie auf den Dashboards (StatTile, ohne Überschrift; 15.12.2026)
  await expect(strip.getByTestId('overview-count')).toContainText('Bestand');
  await strip.getByRole('button', { name: 'Kachel Bestand ausblenden' }).click();
  await expect(strip.getByTestId('overview-count')).toHaveCount(0);
  await page.reload();
  await waitList(page);
  await expect(page.getByTestId('module-overview').getByRole('heading', { name: 'Zuletzt geändert' })).toBeVisible();
  await expect(page.getByTestId('module-overview').getByTestId('overview-count')).toHaveCount(0);
  // Bereich gilt je Modul: Server im Modul Start unverändert
  await page.goto('/#/servers?module=start');
  await waitList(page);
  await expect(page.getByTestId('module-overview').getByTestId('overview-count')).toContainText('Bestand');
});

test('Nachschlagetabellen und Einstellungen je Bereich (Original): Titel mit Bereich, Platzhalter ohne eigene Einstellungen', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await waitList(page);
  await page.getByTestId('open-lookups').click();
  const dlg = page.getByTestId('lookup-dialog');
  await expect(dlg.getByRole('heading', { name: 'Nachschlagetabellen · Artikel' })).toBeVisible();
  await expect(dlg.getByTestId('lookup-type-article.brand')).toBeVisible();
  await expect(dlg.getByTestId('lookup-type-contact.category')).toHaveCount(0);
  await dlg.getByRole('button', { name: 'Schliessen' }).last().click();
  await page.getByTestId('open-settings').click();
  const set = page.getByTestId('settings-dialog');
  await expect(set.getByRole('heading', { name: 'Einstellungen · Business' })).toBeVisible();
  await expect(set.getByRole('tab', { name: 'Banken' })).toBeVisible();
  await expect(set.getByRole('tab', { name: 'Postfach' })).toHaveCount(0);
  await set.getByRole('button', { name: 'Schliessen' }).last().click();
  // Shop hat seit 20.12.2026 „Online-Shop“; Platzhalter an einem Bereich ohne eigene Einstellungen (Inventar)
  await page.goto('/#/dashboard?module=shop');
  await page.getByTestId('open-settings').click();
  await expect(set.getByRole('tab', { name: 'Online-Shop' })).toBeVisible();
  await set.getByRole('button', { name: 'Schliessen' }).last().click();
  await page.goto('/#/inventory?module=inventory');
  await page.getByTestId('open-settings').click();
  await expect(set.getByTestId('settings-placeholder')).toContainText('Einstellungen für Inventar sind noch nicht festgelegt.');
  await set.getByTestId('settings-show-all').click();
  await expect(set.getByRole('heading', { name: 'Einstellungen · Start' })).toBeVisible();
  await expect(set.getByRole('tab', { name: 'Postfach' })).toBeVisible();
});

test('Dashboard-Schloss: öffnen, Kacheln per Drag & Drop verschieben, Reihenfolge bleibt; schliessen fixiert', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  const lock = page.getByTestId('dashboard-lock');
  await expect(lock).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('[data-dashboard-tile]').first()).toHaveAttribute('draggable', 'false');
  await lock.click();
  await expect(lock).toHaveAttribute('aria-pressed', 'true');
  const order = (id: string) => page.locator(`[data-dashboard-tile$="metric-${id}"]`).evaluate((el) => Number(getComputedStyle(el).order));
  await page.locator('[data-dashboard-tile$="metric-tickets"]').dragTo(page.locator('[data-dashboard-tile$="metric-servers"]'), { targetPosition: { x: 5, y: 20 } });
  expect(await order('tickets')).toBeLessThan(await order('servers'));
  await lock.click();
  await expect(lock).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  expect(await order('tickets')).toBeLessThan(await order('servers'));
});
