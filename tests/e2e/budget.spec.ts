import { expect, test } from '@playwright/test';
import { boot, mockOnly, selectOption } from './helpers';

test('Budgetposten erfassen und im Business-Dashboard mit Plan, Ist und Forecast sehen', async ({ page }) => {
  await boot(page, 'budget/new?module=business');
  await page.getByTestId('budget-title').fill('Löhne Test');
  await page.getByTestId('budget-category').getByRole('combobox').fill('Personal');
  await page.getByTestId('budget-amount').fill('12500');
  await page.getByRole('button', { name: 'Speichern' }).first().click();
  // Quelle „bestimmte Kontakte“ braucht einen Kontakt
  await expect(page.getByTestId('budget-editor')).toContainText('Bitte mindestens einen Kontakt wählen.');
  // nach dem fehlgeschlagenen Speichern springt der Cursor ins Feld mit dem Fehler
  await expect(page.getByTestId('budget-contacts').getByRole('combobox')).toBeFocused();
  await selectOption(page, 'budget-source', 'Ohne Beleg');
  await page.getByRole('button', { name: 'Speichern' }).first().click();
  await expect(page).toHaveURL(/budget\/[0-9a-f-]{36}/);

  await page.goto('/#/budget?module=business');
  await expect(page.getByRole('row', { name: /Löhne Test/ })).toContainText('Personal');

  await page.goto('/#/dashboard?module=business');
  for (const t of ['budget-income', 'budget-expense', 'budget-profit']) for (const w of ['Plan', 'Ist', 'Forecast']) await expect(page.getByTestId(t)).toContainText(w);
  const row = page.getByTestId('budget-table').getByRole('row', { name: /Löhne Test/ });
  await expect(row).toContainText('Im Plan');
  await expect(row).toContainText("12'500");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(row).toContainText('Im Plan');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await row.getByRole('button', { name: 'Löhne Test' }).click();
  await expect(page.getByTestId('budget-editor')).toBeVisible();
});

test('Mitglieder sehen weder das Budget noch seine Kacheln', async ({ page }) => {
  mockOnly();
  await boot(page, 'dashboard?module=business', { role: 'member' });
  await expect(page.getByTestId('kpi-income').first()).toBeVisible();
  await expect(page.getByTestId('chart-cash').getByRole('table')).toBeAttached();
  for (const t of ['nav-budget', 'tile-budget', 'budget-income', 'budget-table']) await expect(page.getByTestId(t), t).toHaveCount(0);
  await page.goto('/#/budget?module=business');
  await expect(page.locator('main')).not.toContainText('Miete Büro');
  await expect(page.getByRole('table')).toHaveCount(0);
});

test('Bankbuchung dem Budget zuordnen: Vorschlag, automatische Wiederholung, Ist und fehlende Abbuchung (Regel 115)', async ({ page }) => {
  const { camt053 } = await import('../../packages/fixtures/src/camt');
  const debit = (date: string, amount: number, party: string, ref: string) => ({ amount, credit: false, date, ref: 'Dauerauftrag', party, acctSvcrRef: ref });
  await boot(page, 'payments?module=business');
  await page.getByRole('button', { name: 'Importhistorie / CAMT importieren' }).click();
  const xml = camt053('CH9300762011623852957', [debit('2026-10-01', 2400, 'Immo Muster AG', 'E-1'), debit('2026-11-02', 2350, 'Immo Muster AG', 'E-2'), debit('2026-11-20', 45, 'Papeterie Beispiel', 'E-3')]);
  await page.getByTestId('camt-dialog').locator('input[type=file]').setInputFiles({ name: 'auszug.xml', mimeType: 'application/xml', buffer: Buffer.from(xml) });
  await page.getByTestId('camt-confirm').click();
  await expect(page.getByText('CAMT importiert')).toBeVisible();

  await page.goto('/#/payments?module=business&tab=transactions');
  const rows = page.getByRole('row', { name: /Immo Muster AG/ });
  await expect(rows.filter({ hasText: 'Vorschlag: Miete Büro' })).toHaveCount(1);
  await rows.filter({ hasText: 'Vorschlag: Miete Büro' }).getByText('01.10.2026').first().click();
  await expect(page.getByTestId('budget-booking-suggestion')).toContainText('Miete Büro');
  await page.getByRole('button', { name: 'Übernehmen' }).click();
  await page.getByRole('button', { name: 'Speichern' }).first().click();
  await expect(page.getByText('1 weitere Buchung automatisch zugeordnet')).toBeVisible();
  await page.getByTestId('budget-booking-row').getByRole('link', { name: 'Miete Büro' }).click();

  const list = page.getByTestId('budget-bookings');
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list.getByRole('listitem').first()).toContainText('Automatisch');
  await list.getByRole('link').first().click();
  await expect(page.getByTestId('budget-booking-auto')).toContainText('01.10.2026');

  await page.goto('/#/dashboard?module=business');
  const table = page.getByTestId('budget-table');
  await expect(table.getByRole('row', { name: /Miete Büro/ })).toContainText("2'350");
  await expect(table.getByTestId('budget-open-debits')).toContainText('1 Abbuchung ohne Zuordnung, noch nicht im Ist: 45');

  // Zuordnung entfernen: der Kontoauszug reicht über den 1. November hinaus, also fehlt die Abbuchung
  await page.goBack();
  await page.getByLabel('Budgetposten entfernen').click();
  // Die Zeile ist schon vor dem Speichern weg. Erst die neue Meldung zeigt, dass gespeichert ist; wer vorher weitergeht, bekommt die Rückfrage.
  const saved = page.getByText('Gespeichert', { exact: true });
  await expect(saved).toHaveCount(0);
  await page.getByRole('button', { name: 'Speichern' }).first().click();
  await expect(saved).toBeVisible();
  await expect(page.getByTestId('budget-booking-row')).toHaveCount(0);
  await page.goto('/#/dashboard?module=business');
  await expect(table.getByRole('row', { name: /Miete Büro/ })).toContainText('Abbuchung fehlt');
  await expect(table.getByRole('row', { name: /Miete Büro/ })).toContainText('fällig am 01.11.2026');
});

test('Mitglieder sehen in Zahlungen nichts vom Budget', async ({ page }) => {
  await boot(page, 'payments/new?module=business', { role: 'member' });
  await expect(page.getByTestId('transaction-editor')).toBeVisible();
  await expect(page.getByTestId('allocations')).toBeVisible();
  await expect(page.getByTestId('budget-booking')).toHaveCount(0);
  await page.goto('/#/payments?module=business&tab=transactions');
  await expect(page.getByRole('columnheader', { name: 'Zuordnungsstatus' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Budget' })).toHaveCount(0);
});
