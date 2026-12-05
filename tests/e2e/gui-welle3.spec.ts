import { expect, test } from '@playwright/test';
import { BACKEND, boot, waitList } from './helpers';

/** GUI-Welle 3: Belege und Zahlungen (G15–G19). */
const ENT02 = '00000000-0005-4000-8000-000000000002';

test('G18: Belegnummer Typkürzel + JJMMTT + hhmmss beim Anlegen, danach unveränderlich', async ({ page }) => {
  await boot(page, 'receipts/new?module=business');
  await expect(page.getByTestId('field-bank')).toBeVisible();
  await page.getByTestId('field-subject').fill('Nummerntest');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await expect(page.getByTestId('receipt-more')).toBeVisible();
  const sub = page.getByText(/^Offerte (OF-\d{6}-\d{6})$/);
  await expect(sub).toBeVisible();
  const number = ((await sub.textContent()) ?? '').replace('Offerte ', '');
  if (!BACKEND) expect(number).toBe('OF-261126-100000'); // feste Testzeit 26.11.2026 10:00 Zürich
  // Typ ändern ändert die Nummer nicht
  await page.getByRole('radio', { name: 'Rechnung' }).check({ force: true });
  await page.getByTestId('editor-save').click();
  await expect(page.getByText(`Rechnung ${number}`)).toBeVisible();
});

test('G15/G17: kompakte Positionstabelle – Verschieben per Tastatur, Notiz aufklappen, Aktionen beschriftet', async ({ page }) => {
  await boot(page, `receipts/${ENT02}?module=business`);
  await expect(page.getByTestId('editor-title')).toHaveText('Hosting Übersicht');
  // G15: sichtbar beschriftete Aktionen, seltene im Menü; Fälligkeit „+10 Tage“; Projekt nur einmal
  await expect(page.getByTestId('receipt-pdf')).toContainText('PDF');
  await expect(page.getByTestId('receipt-send')).toContainText('E-Mail');
  await page.getByTestId('receipt-more').click();
  await expect(page.getByRole('menuitem', { name: 'Duplizieren' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '+10 Tage' })).toBeVisible();
  await expect(page.getByText('Projektzuordnung')).toHaveCount(0);
  await expect(page.getByTestId('bank-iban')).toContainText('CH93 0076 2011 6238 5295 7');

  const table = page.getByTestId('positions-table');
  await expect(table.getByTestId('position-section')).toContainText('1');
  await expect(table.getByTestId('position-article').getByTestId('position-total')).toHaveText('CHF 588.00');
  // Serverposition (3) per Tastatur nach oben
  await table.getByTestId('position-server').getByTestId('position-handle').focus();
  await page.keyboard.press('ArrowUp');
  await expect(table.getByTestId('position-server').getByTestId('position-number')).toHaveText('2 Server');
  await expect(table.getByTestId('position-server').getByTestId('position-handle')).toBeFocused();
  // Notiz der Artikelposition aufklappen
  await table.getByTestId('position-article').getByTestId('position-expand').click();
  await table.getByTestId('position-note').fill('Monatlich im Voraus');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('positions-table').getByTestId('position-number').nth(1)).toHaveText('2 Server');
  await expect(page.getByTestId('positions-table').getByTestId('position-article').getByRole('button', { name: 'Notiz anzeigen' })).toBeVisible();
});

test('G16/G19: Belegliste mit Standardspalten und Überfällig-Markierung, Zahlungsübersicht mit Anzahl und Betrag', async ({ page }) => {
  await boot(page, 'payments?module=business');
  await expect(page.getByTestId('pay-range')).toHaveText('01.01.2026 – 31.12.2026');
  await expect(page.getByTestId('pay-open-count')).toHaveText('1');
  await expect(page.getByTestId('pay-open-amount')).toHaveText('CHF 765.35');
  await expect(page.getByTestId('pay-overdue-count')).toHaveText('0');
  await expect(page.getByTestId('pay-open-row')).toContainText('Hosting Übersicht');
  await page.getByRole('button', { name: 'Letztes Jahr' }).click();
  await expect(page.getByTestId('pay-range')).toHaveText('01.01.2025 – 31.12.2025');

  // Fälligkeit in die Vergangenheit → überfällig
  await page.goto(`/#/receipts/${ENT02}?module=business`);
  await expect(page.getByTestId('editor-title')).toHaveText('Hosting Übersicht');
  await page.getByTestId('field-due').fill('20.11.2026');
  await page.getByTestId('field-due').blur();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.goto('/#/receipts?module=business');
  await waitList(page);
  for (const h of ['Nummer', 'Typ', 'Betreff', 'Kunde', 'Belegdatum', 'Fällig', 'Betrag brutto', 'Offen', 'Zahlung', 'Status']) await expect(page.getByRole('columnheader', { name: new RegExp(`^${h}`) }).first()).toBeVisible();
  const row = page.getByTestId('row').filter({ hasText: 'Hosting Übersicht' });
  await expect(row.getByTestId('receipt-overdue')).toHaveText('20.11.2026');
  await expect(row).toContainText('Überfällig');
  await page.goto('/#/payments?module=business');
  await expect(page.getByTestId('pay-overdue-count')).toHaveText('1');
  await expect(page.getByTestId('pay-open-row')).toContainText('überfällig seit 20.11.2026');
});
