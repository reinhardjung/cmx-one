import { expect, test, type Locator } from '@playwright/test';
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
  // Original CMX One: Aktionen als Symbole in der Kopfzeile; Fälligkeit „heute 10 14 30 Monatsende“
  await expect(page.getByTestId('receipt-pdf')).toHaveAttribute('aria-label', 'Beleg als PDF herunterladen');
  await expect(page.getByTestId('receipt-duplicate')).toBeVisible();
  await expect(page.getByTestId('receipt-archive')).toBeVisible();
  await expect(page.getByRole('group', { name: 'Fälligkeit Schnellwahl' }).getByRole('button', { name: '10', exact: true })).toBeVisible();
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
  await expect(page.getByTestId('positions').getByTestId('position-article').getByTestId('position-note')).toHaveText('Monatlich im Voraus');
});

test('Regel 108: „+“ neben jeder Position – gleiche Auswahl wie oben, neue Position direkt darunter und im Bild', async ({ page }) => {
  await boot(page, `receipts/${ENT02}?module=business`);
  const list = page.getByTestId('positions');
  const numbers = list.getByTestId('position-number');
  await expect(numbers.first()).toBeVisible();
  const before = await numbers.allTextContents();
  const entries = async (trigger: Locator) => {
    await trigger.click();
    const texts = await page.getByRole('menuitem').allTextContents();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menuitem')).toHaveCount(0);
    return texts;
  };
  const plus = list.getByTestId('add-position-below');
  await expect(plus).toHaveCount(before.length);
  expect(await entries(plus.first())).toEqual(await entries(page.getByTestId('add-position')));
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    const count = await numbers.count();
    await plus.first().click();
    await page.getByRole('menuitem', { name: 'Artikel', exact: true }).click();
    await expect(numbers).toHaveCount(count + 1);
    await expect(numbers.nth(1)).toHaveText('2 Artikel');
    // im Bild und nicht unter der festen Kopfzeile (Handy: Karte höher als der Platz)
    await expect(async () => {
      const [n, save] = [(await numbers.nth(1).boundingBox())!, (await page.getByTestId('editor-save').boundingBox())!];
      expect(n.y).toBeGreaterThanOrEqual(save.y + save.height);
      expect(n.y + n.height).toBeLessThan(size.height);
    }).toPass({ timeout: 5000 });
    await expect(numbers.nth(count)).toHaveText(new RegExp(`^${count + 1} `));
  }
  // rechnet weiter und bleibt nach dem Speichern an derselben Stelle
  const total = page.locator('[data-section="Gesamtsumme"]');
  const added = list.getByTestId('position-article').first();
  // nur vorhandene Artikel, kein freier Titel (Regel 137)
  await expect(added.getByTestId('position-title')).toHaveCount(0);
  await added.getByTestId('position-article-select').getByRole('combobox').click();
  await page.getByRole('option', { name: /Support-Stunde/ }).click();
  await added.getByTestId('position-price').fill('1000');
  await list.getByTestId('position-article').nth(1).getByTestId('position-remove').click();
  await expect(added.getByTestId('position-total')).toHaveValue('1000.00');
  const sum = await total.innerText();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(numbers).toHaveText([before[0]!, '2 Artikel', ...before.slice(1).map((t, i) => t.replace(/^\d+/, String(i + 3)))]);
  await expect(added.getByTestId('position-unit')).toHaveValue('Stunde');
  expect(await total.innerText()).toBe(sum);
});

test('Regel 108: Kopfkarte über die ganze Breite, rechts Zuständig, Projekt und Kontakt, Dateien – am Handy ohne seitliches Schieben', async ({ page }) => {
  await boot(page, `receipts/${ENT02}?module=business`);
  const head = page.getByTestId('receipt-head');
  await expect(head.getByTestId('field-subject')).toHaveValue('Hosting Übersicht');
  await expect(head.getByLabel('Belegnummer')).toBeVisible();
  await expect(head.getByRole('radio', { name: 'Verkauf' })).toBeChecked();
  await expect(page.getByText('Geschäftsvorgang mit einem Kunden')).toBeVisible();
  const editor = page.getByTestId('receipt-editor');
  const titles = await editor.locator('[data-section]').evaluateAll((els) => els.map((e) => e.getAttribute('data-section')));
  const from = titles.indexOf('Zuständig');
  expect(titles[0]).toBe('Beschreibung');
  expect(titles.slice(from, from + 4)).toEqual(['Zuständig', 'Projekt und Kontakt', 'Dateien', 'Gesamtsumme']);
  expect(titles).not.toContain('Projektzuordnung');
  const card = editor.locator('[data-section="Projekt und Kontakt"]');
  await expect(card.getByTestId('field-receipt-contact')).toBeVisible();
  await expect(card.getByTestId('field-postal')).not.toHaveValue('');
  // Kopfkarte reicht bis zum rechten Rand der rechten Spalte
  const [h, c] = [(await head.boundingBox())!, (await card.boundingBox())!];
  expect(Math.abs(h.x + h.width - (c.x + c.width))).toBeLessThan(2);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => card.evaluate((e) => e.getBoundingClientRect().right)).toBeLessThanOrEqual(390);
});

test('Original/G19: Belegliste mit Original-Spalten und Überfällig-Markierung, Zahlungsübersicht mit Anzahl und Betrag', async ({ page }) => {
  await boot(page, 'payments?module=business');
  // Kennzahlen als einzelne Kacheln der Modulübersicht (15.12.2026)
  await expect(page.getByTestId('pay-open-count')).toHaveText('1');
  await expect(page.getByTestId('overview-m-pay-open')).toContainText('CHF 765.35');
  await expect(page.getByTestId('pay-overdue-count')).toHaveText('0');
  await expect(page.getByTestId('pay-open-row')).toContainText('Hosting Übersicht');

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
  // mehrere offene Posten möglich: genau einer ist seit 20.11.2026 überfällig
  await expect(page.getByTestId('pay-open-row').filter({ hasText: 'überfällig seit 20.11.2026' }).first()).toBeVisible();
});
