import { expect, test } from '@playwright/test';
import { boot, waitList } from './helpers';

/** Welle 1 der GUI-Änderungen (docs/GUI-AENDERUNGEN.md): G02, G07, G12, G23, G27. */

const BERGWERK = '00000000-0003-4000-8000-000000000066';

test('G12 Spalten: „Alle anzeigen“ und „Standard“', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  await page.getByTestId('tb-columns').click();
  const dlg = page.getByTestId('column-config');
  await expect(dlg).toContainText('5 von 8 Spalten sichtbar');
  await dlg.getByTestId('column-config-all').click();
  await expect(dlg).toContainText('8 von 8 Spalten sichtbar');
  await expect(dlg.getByTestId('column-config-all')).toBeDisabled();
  await dlg.getByTestId('column-config-default').click();
  await expect(dlg).toContainText('5 von 8 Spalten sichtbar');
  await dlg.getByTestId('column-config-all').click();
  await page.getByTestId('column-config-save').click();
  await expect(page.getByRole('columnheader', { name: /Geburtstag/ })).toBeVisible();
});

test('G02 Datumsfeld: Schweizer Eingabe, Anzeige nach Einstellung, ungültig wird gemeldet', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  const field = page.getByLabel('Kunde seit', { exact: true });
  await field.fill('3.4.25');
  await field.press('Tab');
  await expect(field).toHaveValue('03.04.2025');
  await field.fill('11/02/2026');
  await field.press('Tab');
  await expect(page.getByText(/Ungültiges Datum – Format TT\.MM\.JJJJ/)).toBeVisible();
  await field.fill('heute');
  await field.press('Tab');
  await expect(field).toHaveValue('26.11.2026');
});

test('G02 Datumsfeld: Kalenderauswahl übernimmt das Datum', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  const field = page.getByLabel('Kunde seit', { exact: true });
  await field.fill('01.11.2026');
  await field.press('Tab');
  await field.locator('xpath=..').getByRole('button', { name: 'Kalender öffnen' }).click();
  await page.getByRole('dialog', { name: 'Datum wählen' }).getByRole('button', { name: /15\. November 2026/ }).click();
  await expect(field).toHaveValue('15.11.2026');
});

test('G02 Datumsfeld: Kalender per Tastatur erreichbar', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  const field = page.getByLabel('Kunde seit', { exact: true });
  await field.focus();
  await page.keyboard.press('Tab');
  await expect(field.locator('xpath=..').getByRole('button', { name: 'Kalender öffnen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Datum wählen' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Datum wählen' })).toHaveCount(0);
});

test('G07 Telefon: Listen als Karten ohne Umschalter', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, 'contacts?module=start');
  await waitList(page);
  await expect(page.getByTestId('grid')).toBeVisible();
  await expect(page.getByTestId('tb-view-list')).toHaveCount(0);
  await expect(page.getByRole('table')).toBeHidden();
});

test('G23 Projekte: Zeitleiste, Aufgaben mit „Nur meine“, überfällig markiert, 100 % nicht rot', async ({ page }) => {
  await boot(page, 'projects?module=projects');
  await waitList(page);
  await expect(page.getByRole('navigation', { name: 'Projekte Navigation' }).getByRole('link', { name: 'Zeitleiste' })).toBeVisible();
  // „Archiv aufräumen“ fällig am 13.11.2026, geplant → überfällig; „Büro-Umzug“ abgeschlossen → nicht überfällig
  await expect(page.getByRole('row', { name: /Archiv aufräumen/ }).getByTestId('due-overdue')).toBeVisible();
  await expect(page.getByRole('row', { name: /Büro-Umzug/ }).getByTestId('due-overdue')).toHaveCount(0);
  const done = page.getByRole('meter', { name: 'Fortschritt Büro-Umzug' });
  await expect(done.locator('span').last()).not.toHaveCSS('color', 'rgb(220, 38, 38)');
  await page.goto('/#/tasks?module=projects');
  await expect(page.getByRole('heading', { name: 'Aufgaben', exact: true })).toBeVisible();
  await page.getByTestId('filter-only-mine').click();
  await waitList(page);
  await expect(page.getByTestId('row').first()).toContainText('Testbenutzer');
});

test('G27 Tickets: ein Modul, altes Support-Lesezeichen, Hilfe öffnet neues Ticket', async ({ page }) => {
  await boot(page, 'support?module=support');
  await expect(page.getByTestId('page-support')).toBeVisible();
  const rail = page.getByRole('navigation', { name: 'Module' });
  await expect(rail.getByRole('link', { name: 'Support' })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Tickets Navigation' }).getByRole('link', { name: 'Dashboard' })).toBeVisible();
  await page.getByTestId('open-support-ticket').click();
  await expect(page.getByTestId('ticket-editor')).toBeVisible();
});
