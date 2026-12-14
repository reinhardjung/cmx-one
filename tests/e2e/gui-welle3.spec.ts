import { expect, test } from '@playwright/test';
import { BACKEND, boot, waitList } from './helpers';

/** GUI-Welle 3: Belege und Zahlungen (G15–G19). */
const ENT02 = '00000000-0005-4000-8000-000000000002';

test('G18: Belegnummer Typkürzel + JJMMTT + hhmmss beim Anlegen, Kürzel folgt dem Belegtyp bis zum Versand', async ({ page }) => {
  await boot(page, 'receipts/new?module=business');
  await expect(page.getByTestId('field-bank')).toBeVisible();
  await page.getByTestId('field-subject').fill('Nummerntest');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await expect(page.getByTestId('receipt-duplicate')).toBeVisible();
  const field = page.getByLabel('Belegnummer');
  await expect(field).toHaveValue(/^OF-\d{6}-\d{6}$/);
  const number = await field.inputValue();
  if (!BACKEND) expect(number).toBe('OF-261126-100000'); // feste Testzeit 26.11.2026 10:00 Zürich
  // 14.12.2026: Typ ändern passt das Kürzel an (Zeitstempel bleibt), solange nicht versendet
  await page.getByRole('radio', { name: 'Rechnung' }).check({ force: true });
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await expect(field).toHaveValue(number.replace(/^OF-/, 'RE-'));
});

test('Original: Positionen als Karten – Verschieben per Tastatur, Notiz, Aktionen als Symbole', async ({ page }) => {
  await boot(page, `receipts/${ENT02}?module=business`);
  await expect(page.getByTestId('editor-title')).toHaveText('Hosting Übersicht');
  // Original CMX One: Aktionen als Symbole in der Kopfzeile; Fälligkeit „heute 10 14 30 Monatsende“; Projektzuordnung rechts
  await expect(page.getByTestId('receipt-pdf')).toHaveAttribute('aria-label', 'Beleg als PDF herunterladen');
  await expect(page.getByTestId('receipt-duplicate')).toBeVisible();
  await expect(page.getByTestId('receipt-archive')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Fälligkeit Schnellwahl' }).getByRole('button', { name: '10', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Projektzuordnung' })).toBeVisible();
  await expect(page.getByTestId('bank-iban')).toContainText('CH93 0076 2011 6238 5295 7');

  const list = page.getByTestId('positions');
  await expect(list.getByTestId('position-section').getByTestId('position-number')).toHaveText('1 Abschnitt');
  await expect(list.getByTestId('position-article').getByTestId('position-total')).toHaveValue('588.00');
  // Serverposition (3) per Tastatur nach oben
  await list.getByTestId('position-server').getByTestId('position-handle').focus();
  await page.keyboard.press('ArrowUp');
  await expect(list.getByTestId('position-server').getByTestId('position-number')).toHaveText('2 Server');
  await expect(list.getByTestId('position-server').getByTestId('position-handle')).toBeFocused();
  // Zusätzliche Notiz direkt in der Karte
  await list.getByTestId('position-article').getByTestId('position-note').fill('Monatlich im Voraus');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('positions').getByTestId('position-number').nth(1)).toHaveText('2 Server');
  await expect(page.getByTestId('positions').getByTestId('position-article').getByTestId('position-note')).toHaveValue('Monatlich im Voraus');
});

test('Original/G19: Belegliste mit Original-Spalten und Überfällig-Markierung, Zahlungsübersicht mit Anzahl und Betrag', async ({ page }) => {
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
  // Original CMX One: Betreff, Belegnummer, Belegart, Kontakt, Gesamt, Währung, Zahlungsstatus, Fälligkeit
  for (const h of ['Betreff', 'Belegnummer', 'Belegart', 'Kontakt', 'Gesamt', 'Währung', 'Zahlungsstatus', 'Fälligkeit']) await expect(page.getByRole('columnheader', { name: new RegExp(`^${h}`) }).first()).toBeVisible();
  const row = page.getByTestId('row').filter({ hasText: 'Hosting Übersicht' });
  await expect(row.getByTestId('receipt-overdue')).toHaveText('20.11.2026');
  await expect(row).toContainText('Überfällig');
  await page.goto('/#/payments?module=business');
  await expect(page.getByTestId('pay-overdue-count')).toHaveText('1');
  await expect(page.getByTestId('pay-open-row')).toContainText('überfällig seit 20.11.2026');
});
