import { expect, test } from '@playwright/test';
import { boot, pickView, selectOption, waitList } from './helpers';

/** GUI-Welle 4: Arbeit organisieren (G24 Kennzahlenleiste, G25 Termine, G26 Zeiterfassung, G29 Tickets/Projekt-Editor). */
const TASK_1 = '00000000-000d-4000-8000-000000000001';
const PROJ_WEBSITE = '00000000-0006-4000-8000-000000000004';

test('Original statt G24: Aufgaben (auch Kanban) mit Kennzahlen und „Anstehende Aufgaben“ in der Übersichtsleiste, Kalender mit Kennzahlen', async ({ page }) => {
  await boot(page, 'tasks?module=projects');
  await waitList(page);
  await expect(page.getByTestId('m-open')).toHaveText('2');
  await expect(page.getByTestId('m-progress')).toHaveText('1');
  await expect(page.getByTestId('m-time')).toHaveText('2 h 30 min');
  await expect(page.getByTestId('module-overview').getByRole('heading', { name: 'Anstehende Aufgaben' })).toBeVisible();
  await pickView(page, 'Kanban');
  await expect(page.getByTestId('kanban')).toBeVisible();
  await expect(page.getByTestId('m-open')).toBeVisible();
  await page.goto('/#/calendar?module=projects');
  await expect(page.getByTestId('m-today')).toHaveText('1');
  await expect(page.getByTestId('m-week')).toHaveText('1');
  await expect(page.getByRole('heading', { name: 'Anstehende Aufgaben' })).toHaveCount(0);
});

test('G25: Termine im Kalender – anlegen mit Uhrzeit, Teilnehmenden, Ort, Erinnerung; ganztägig; Videokonferenz erzeugen', async ({ page }) => {
  await boot(page, 'calendar?module=projects');
  // Seed-Termin am 26.11. um 14:00, mehrtägiger ganztägiger Termin am 30.11. und 1.12.
  await expect(page.getByTestId('cal-day-2026-11-26').getByTestId('cal-appointment')).toContainText('14:00Kick-off Kundenportal');
  await expect(page.getByTestId('cal-day-2026-11-30').getByTestId('cal-appointment')).toContainText('ganztägig');
  await expect(page.getByTestId('cal-day-2026-12-01').getByTestId('cal-appointment')).toContainText('Workshop Website');
  // Doppelklick auf einen Tag legt einen Termin für diesen Tag an
  // oben im Feld (neben der Tageszahl), nicht auf einen Eintrag
  await page.getByTestId('cal-day-2026-11-27').dblclick({ position: { x: 90, y: 10 } });
  await expect(page.getByTestId('appointment-editor')).toBeVisible();
  await expect(page.getByTestId('appt-start-date')).toHaveValue('27.11.2026');
  await page.getByTestId('appt-title').fill('Abnahme Website');
  await page.getByTestId('appt-start-time').fill('16:00');
  // Ende zieht mit, wenn es vor dem Beginn läge
  await expect(page.getByTestId('appt-end-time')).toHaveValue('17:00');
  await page.getByTestId('appt-location').fill('Atelier Nord, Zürich');
  await page.getByTestId('appt-contacts-add').click();
  await page.getByRole('option', { name: 'Alex Sommer' }).click();
  await expect(page.getByTestId('appt-contacts-chip')).toHaveText(/Alex Sommer/);
  await page.getByTestId('appt-reminder').click();
  await page.getByRole('option', { name: '1 Stunde vorher' }).click();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  // Videokonferenz aus dem Termin
  await page.getByTestId('appt-meeting').click();
  await expect(page.getByTestId('appt-meeting-link')).toContainText('Abnahme Website');
  await expect(page.getByRole('button', { name: 'Meeting öffnen' })).toBeVisible();
  // ganztägig: Uhrzeiten verschwinden
  await page.getByTestId('appt-allday').click();
  await expect(page.getByTestId('appt-start-time')).toHaveCount(0);
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.getByRole('button', { name: 'Zurück zur Liste' }).first().click();
  await expect(page.getByTestId('page-calendar')).toBeVisible();
  await expect(page.getByTestId('cal-day-2026-11-27').getByTestId('cal-appointment')).toContainText('Abnahme Website');
  // Ende vor Beginn wird abgewiesen
  await page.getByTestId('cal-day-2026-11-27').getByTestId('cal-appointment').click();
  await page.getByTestId('appt-allday').click();
  await page.getByTestId('appt-end-date').fill('26.11.2026');
  await page.getByTestId('appt-end-date').blur();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Ende liegt vor dem Beginn.')).toBeVisible();
});

test('G26: Timer in der Aufgabe, eigene Seite mit Verrechnung und Satz, Übernahme aus der Zeiterfassung in eine Rechnung', async ({ page }) => {
  await boot(page, `tasks/${TASK_1}?module=projects`);
  const card = page.locator('[data-section="Zeiterfassung"]');
  await expect(page.getByTestId('time-total')).toHaveText('Total 1 h 30 min');
  await page.getByTestId('time-start').click();
  await expect(page.getByTestId('time-stop')).toBeVisible();
  await page.getByTestId('time-stop').click();
  // nach dem Stopp: Seite zum Ergänzen
  await expect(page.getByTestId('time-editor')).toBeVisible();
  await page.getByTestId('time-description').fill('Bilder übertragen');
  await page.getByTestId('time-billable').click();
  await page.getByTestId('time-rate').getByRole('combobox').fill('150');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.getByTestId('editor-back').click();
  await expect(card.getByTestId('time-entry').filter({ hasText: 'Bilder übertragen' })).toContainText('verrechenbar');
  // ungültige Dauer
  await card.getByRole('button', { name: 'Arbeitszeit erfassen' }).first().click();
  await page.getByTestId('time-duration').fill('abc');
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('time-editor').getByText('Dauer als h:mm (z. B. 1:30) oder in Minuten.')).toBeVisible();
  await page.getByTestId('time-duration').fill('2:00');
  await page.getByTestId('editor-save').click();
  await expect(page).not.toHaveURL(/time\/new/);
  await page.getByTestId('editor-back').click();

  // Zeiterfassung: offen verrechenbar, Auswahl übernehmen
  await page.goto('/#/time?module=projects');
  await waitList(page);
  await page.getByRole('tab', { name: 'Offen verrechenbar' }).click();
  await waitList(page);
  const rows = page.getByTestId('row');
  await expect(rows).toHaveCount(4); // Seed: 3 verrechenbare + neuer Eintrag
  await rows.filter({ hasText: 'Bilder übertragen' }).getByRole('checkbox').check({ force: true });
  await rows.filter({ hasText: 'Inhalte gesichtet' }).getByRole('checkbox').check({ force: true });
  await page.getByTestId('time-bill-selected').click();
  await expect(page.getByTestId('positions')).toBeVisible();
  await expect(page.getByTestId('editor-title')).toHaveText('Arbeitszeit Website Atelier');
  await expect(page.getByTestId('positions').getByTestId('position-article')).toHaveCount(2);
  await expect(page.getByTestId('positions').getByTestId('position-title').first()).toHaveValue('Inhalte gesichtet');
  // Auswertung
  await page.goto('/#/time?module=projects');
  await page.getByRole('tab', { name: 'Verrechnet' }).click();
  await waitList(page);
  await expect(page.getByTestId('row')).toHaveCount(2);
  await page.getByRole('tab', { name: 'Auswertung' }).click();
  await page.getByRole('button', { name: 'Dieses Jahr' }).click();
  await expect(page.getByTestId('report-projects')).toContainText('Website Atelier');
  await expect(page.getByTestId('report-users')).toContainText('Kim Berger');
});

test('G26/G29: Projekt-Editor mit Karten und Summen; Zeit in Rechnung und in bestehenden Entwurf übernehmen', async ({ page }) => {
  await boot(page, `projects/${PROJ_WEBSITE}?module=projects`);
  const cards = page.getByTestId('project-cards');
  await expect(cards.getByTestId('project-tasks-sum')).toContainText('1 offen');
  await expect(cards.getByTestId('project-tasks-sum')).toContainText('Zeit 1 h 30 min');
  await expect(cards.getByTestId('project-receipts')).toContainText('Website-Konzept');
  await expect(cards.getByText('Noch keine Tickets.')).toBeVisible();
  await expect(page.getByTestId('time-total')).toHaveText('Total 2 h 00 min');
  // Satz fehlt beim direkten Projekteintrag → im Dialog gesperrt und nicht vorgewählt
  await page.getByTestId('bill-services').click();
  const bill = page.getByTestId('bill-services-dialog');
  await expect(bill.getByTestId('service-row')).toHaveCount(2);
  await expect(bill.getByTestId('service-row').filter({ hasText: 'Abstimmung mit Kunde' })).toContainText('Satz fehlt');
  await expect(bill.getByTestId('service-row').filter({ hasText: 'Abstimmung mit Kunde' }).getByRole('checkbox')).toBeDisabled();
  await expect(bill.getByTestId('service-sum')).toContainText('1 gewählt');
  await bill.getByRole('button', { name: 'Abbrechen' }).click();
  await page.getByTestId('time-entry').filter({ hasText: 'Abstimmung mit Kunde' }).click();
  await page.getByTestId('time-rate').getByRole('combobox').fill('120');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.getByTestId('editor-back').click();
  await page.getByTestId('bill-services').click();
  await expect(bill.getByTestId('service-sum')).toContainText('2 gewählt');
  await page.getByTestId('bill-services-run').click();
  await expect(page.getByTestId('positions').getByTestId('position-article')).toHaveCount(2);

  // neuer, noch nicht gespeicherter Beleg: Positionen → + → Leistungen
  await page.goto(`/#/receipts/new?module=business&contact=00000000-0003-4000-8000-000000000066`);
  await page.getByRole('radio', { name: 'Rechnung' }).check({ force: true });
  await page.getByTestId('field-subject').fill('Portal Dezember');
  const dlg = page.getByTestId('services-dialog');
  const openServices = async () => {
    await page.getByTestId('add-position').click();
    await page.getByRole('menuitem', { name: 'Leistungen' }).click();
  };
  await openServices();
  await expect(dlg.getByTestId('service-row')).toHaveCount(1);
  await expect(dlg.getByTestId('service-row')).toContainText('Workshop Rollen');
  await dlg.getByRole('checkbox', { name: 'Alle' }).check({ force: true });
  await page.getByTestId('services-run').click();
  await expect(dlg).toHaveCount(0);
  await expect(page.getByTestId('positions').getByTestId('position-title')).toHaveValue('Workshop Rollen');
  // „+“ neben einer Position: Leistungen kommen direkt darunter, nicht an den Schluss (Regel 108)
  const numbers = page.getByTestId('positions').getByTestId('position-number');
  await page.getByTestId('position-remove').click();
  for (const count of [1, 2]) {
    await page.getByTestId('add-position').click();
    await page.getByRole('menuitem', { name: 'Text', exact: true }).click();
    await expect(numbers).toHaveCount(count);
    await expect(page.getByRole('menuitem')).toHaveCount(0);
  }
  await page.getByTestId('add-position-below').first().click();
  await page.getByRole('menuitem', { name: 'Leistungen' }).click();
  await dlg.getByRole('checkbox', { name: 'Alle' }).check({ force: true });
  await page.getByTestId('services-run').click();
  await expect(numbers).toHaveText(['1 Text', '2 Artikel', '3 Text']);
  await page.getByTestId('position-text').last().getByTestId('position-remove').click();
  await page.getByTestId('position-text').first().getByTestId('position-remove').click();
  // schon im Entwurf: nicht nochmals wählbar
  await openServices();
  await expect(dlg).toContainText('Keine offenen Leistungen');
  await dlg.getByRole('button', { name: 'Abbrechen' }).click();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await expect(page).not.toHaveURL(/receipts\/new/);
  // zweiter Entwurf: bereits verrechnet, also nicht mehr angeboten
  await page.goto(`/#/receipts/new?module=business&contact=00000000-0003-4000-8000-000000000066&type=invoice`);
  await expect(page.getByTestId('field-subject')).toHaveValue('');
  await openServices();
  await expect(dlg).toContainText('Keine offenen Leistungen');
});

test('Leistungen: Artikel in der Aufgabe erfassen und abrechnen, Projekt zum Festpreis mit Teilrechnung', async ({ page }) => {
  await boot(page, `tasks/${TASK_1}?module=projects`);
  const card = page.locator('[data-section="Artikel"]');
  await card.getByRole('button', { name: 'Artikel erfassen' }).first().click();
  await page.getByTestId('work-item-save').click();
  await expect(page.getByText('Bezeichnung ist erforderlich.').first()).toBeVisible();
  await page.getByTestId('work-item-title').fill('Anfahrt');
  await page.getByTestId('work-item-quantity').fill('2');
  await page.getByTestId('work-item-price').fill('35');
  await page.getByTestId('work-item-save').click();
  await expect(card.getByTestId('work-item')).toContainText('offen');
  await expect(card.getByTestId('work-items-open')).toContainText('70.00');
  await page.getByTestId('bill-services').click();
  const bill = page.getByTestId('bill-services-dialog');
  await expect(bill.getByTestId('service-row')).toHaveCount(2);
  await bill.getByRole('checkbox', { name: /Inhalte gesichtet/ }).uncheck({ force: true });
  await expect(bill.getByTestId('service-sum')).toContainText('70.00');
  await page.getByTestId('bill-services-run').click();
  await expect(page.getByTestId('positions').getByTestId('position-title')).toHaveValue('Anfahrt');
  await page.goto(`/#/tasks/${TASK_1}?module=projects`);
  await expect(card.getByTestId('work-item')).toContainText('verrechnet');

  await page.goto(`/#/projects/${PROJ_WEBSITE}?module=projects`);
  await selectOption(page, 'field-billing-mode', 'Festpreis');
  await page.getByTestId('field-fixed-price').fill('5000');
  await expect(page.getByTestId('bill-services')).toBeDisabled();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.getByTestId('bill-services').click();
  await expect(bill).toContainText('dienen nur zur Kontrolle');
  await expect(bill.getByTestId('service-row')).toHaveCount(1);
  await page.getByTestId('service-fixed-amount').fill('6000');
  await expect(page.getByTestId('bill-services-run')).toBeDisabled();
  await page.getByTestId('service-fixed-amount').fill('2000');
  await page.getByTestId('bill-services-run').click();
  await expect(page.getByTestId('positions').getByTestId('position-price')).toHaveValue(/2.?000/);
  await page.goto(`/#/projects/${PROJ_WEBSITE}?module=projects`);
  await expect(page.locator('[data-section="Projekt"]').first()).toContainText(/Verrechnet .*2.000\.00 · offen .*3.000\.00/);
});

test('Original statt G29: Ticketliste Titel (mit Nummer), Status, Verantwortlich, Priorität, Kontakt; Zeit im Ticket', async ({ page }) => {
  await boot(page, 'tickets?module=tickets');
  await waitList(page);
  for (const h of ['Titel', 'Status', 'Verantwortlich', 'Priorität', 'Kontakt']) await expect(page.getByRole('columnheader', { name: new RegExp(`^${h}`) }).first()).toBeVisible();
  for (const h of [/^Beschreibung/, /^Erstellt/, /^Nummer/]) await expect(page.getByRole('columnheader', { name: h })).toHaveCount(0);
  const row = page.getByTestId('row').filter({ hasText: 'Neues Postfach' });
  await expect(row).toContainText('Bergwerk Studio');
  await expect(row).toContainText('Kim Berger');
  await expect(row).toContainText(/T-\d{6}/);
  await page.getByTestId('filter-priority').selectOption('Dringend');
  await waitList(page);
  await expect(page.getByTestId('row').filter({ hasText: 'Neues Postfach' })).toHaveCount(0);
  await page.getByTestId('filter-priority').selectOption('');
  await waitList(page);
  await row.getByRole('link', { name: 'Neues Postfach' }).click();
  await expect(page.getByTestId('time-total')).toHaveText('Total 0 h 45 min');
  await expect(page.getByText('Erfasste Zeit (min)')).toHaveCount(0);
});
