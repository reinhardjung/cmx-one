import { expect, test } from '@playwright/test';
import { BACKEND, boot, selectOption, waitList } from './helpers';

const NOTEBOOK = '00000000-000f-4000-8000-000000000001'; // INV-00001

/** Bereich „Inventar“ (17.12.2026): eigene Navigation, Sets, Scanner mit Korb, Im Einsatz, QR-Etiketten */

test('Inventar: eigener Bereich mit Geräten, Sets, Im Einsatz, Übergaben und Scanner', async ({ page }) => {
  await boot(page, 'inventory?module=inventory');
  for (const key of ['inventory', 'inventory-sets', 'inventory-usage', 'inventory-handovers', 'inventory-scan']) await expect(page.getByTestId(`nav-${key}`).first()).toBeVisible();
  await waitList(page);
  await expect(page.getByRole('row', { name: /INV-00001/ })).toBeVisible();
  // Nachschlagetabellen nur über das Symbol in der Kopfzeile, kein eigener Knopf
  await expect(page.getByTestId('inventory-lookups')).toHaveCount(0);
  await page.getByTestId('nav-inventory-sets').first().click();
  await expect(page.getByTestId('page-inventory-sets').first()).toBeVisible();
  await expect(page.getByRole('row', { name: /DV-\d{2}-0001/ })).toContainText('Arbeitsplatz Toni');
  // Set öffnet als Seite wie Geräte (Regel 33), nicht als Dialog
  await page.getByRole('row', { name: /DV-\d{2}-0001/ }).getByRole('link').first().click();
  await expect(page.getByTestId('set-editor')).toBeVisible();
  await expect(page.getByTestId('set-name')).toHaveValue('Arbeitsplatz Toni');
  await expect(page.getByTestId('device-dialog')).toHaveCount(0);
  // alte Adresse (Reiter unter Business) führt auf die neue Seite
  await page.goto('/#/inventory?module=business&tab=handovers');
  await expect(page.getByTestId('page-inventory-handovers').first()).toBeVisible();
});

test('Inventar: Scanner sammelt Codes und verkauft sie gemeinsam; Im Einsatz zeigt den Kunden', async ({ page }) => {
  // QR-Code mit der Kamera-App gescannt → Scan-Seite mit Code → Korb
  await boot(page, 'inventory-scan?module=inventory&code=INV-00003');
  const basket = page.getByTestId('scan-basket');
  await expect(basket.getByTestId('scan-row')).toHaveCount(1);
  await expect(basket).toContainText('Netzteil 65 W');
  // USB-Scanner/Hand: Kurzform und unbekannter Code
  await page.getByTestId('scan-input').fill('inv-4');
  await page.getByTestId('scan-input').press('Enter');
  await page.getByTestId('scan-input').fill('GIBTSNICHT');
  await page.getByTestId('scan-input').press('Enter');
  await expect(basket.getByTestId('scan-row')).toHaveCount(3);
  await expect(basket).toContainText('Unbekannter Code');
  await basket.getByRole('button', { name: 'GIBTSNICHT aus dem Korb entfernen' }).click();
  await expect(basket).toContainText('Korb · 2 Geräte');
  // Verkauf ohne Kunde wird abgewiesen, mit Kunde gespeichert
  // Übergabe als eigene Seite (Regel 33), kein Dialog
  await page.getByTestId('scan-sale').click();
  const editor = page.getByTestId('handover-editor');
  await expect(editor).toContainText('Verkauf erfassen');
  await expect(editor.getByTestId('handover-items')).toContainText('Netzteil 65 W');
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('handover-error')).toContainText('Kunden');
  await selectOption(page, 'handover-contact', 'Bergwerk Studio');
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('handover-pdf')).toContainText('Lieferschein');
  await page.getByTestId('handover-pdf').getByRole('button', { name: 'Schliessen' }).first().click();
  await expect(basket).toContainText('Noch nichts gescannt');
  // Im Einsatz: Bergwerk Studio mit dem verkauften Netzteil (der defekte Access Point bleibt defekt)
  await page.goto('/#/inventory-usage?module=inventory');
  const group = page.getByTestId('usage-groups').locator('[data-section="Bergwerk Studio"]');
  await expect(group).toContainText('Netzteil 65 W');
  await expect(group).toContainText('Verkauft');
  await expect(group).not.toContainText('Access Point');
});

test('Inventar: Status für den Korb setzen und QR-Etikett drucken', async ({ page }) => {
  // Set-Nummer: Die Datenbank vergibt sie mit dem laufenden Jahr, die Beispieldaten ohne Backend tragen 2026
  const year = BACKEND ? new Intl.DateTimeFormat('en', { year: '2-digit', timeZone: 'Europe/Zurich' }).format(new Date()) : '26';
  await boot(page, `inventory-scan?module=inventory&code=dv ${year} 1`);
  await expect(page.getByTestId('scan-basket')).toContainText('Set mit 2 Geräten');
  await page.getByTestId('scan-status').click();
  await selectOption(page, 'scan-status-select', 'Daten gelöscht');
  await page.getByTestId('scan-status-save').click();
  await expect(page.getByTestId('scan-basket')).toContainText('Noch nichts gescannt');
  await page.goto('/#/inventory?module=inventory');
  await waitList(page);
  await expect(page.getByRole('row', { name: /INV-00001/ })).toContainText('Daten gelöscht');
  await page.goto(`/#/inventory/${NOTEBOOK}?module=inventory`);
  await expect(page.getByTestId('inventory-editor')).toBeVisible();
  await page.getByTestId('inv-label-print').click();
  const sheet = page.getByTestId('inventory-labels');
  await expect(sheet.getByTestId('inventory-label')).toHaveCount(1);
  await expect(sheet).toContainText('INV-00001');
  await expect(sheet.locator('svg[aria-label^="QR-Code"]')).toHaveCount(1);
});
