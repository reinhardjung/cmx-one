import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { BACKEND, backendSql, boot } from './helpers';

/** Regel 155: Zahlungsdatei für das E-Banking (erfundene Daten) */
const RECEIPT = '00000000-0005-4000-8000-000000000002';

/** Aus einem Beleg der Testdaten wird eine bestätigte Lieferantenrechnung */
async function withBill(page: Page) {
  await boot(page, 'payments?module=business');
  // das Backend prüft das Ausführungsdatum gegen die echte Uhr
  await page.clock.setFixedTime(new Date());
  if (BACKEND) await backendSql("UPDATE receipt SET area = 'purchase', origin = 'received', status = 'accepted', payment_status = 'open' WHERE id = $1", [RECEIPT]);
  else {
    await page.getByTestId('page-payments').waitFor();
    // eine Änderung, damit der Testspeicher geschrieben wird
    await page.goto(`/#/receipts/${RECEIPT}?module=business`);
    await page.getByLabel('Betreff').fill('Hosting');
    await page.getByTestId('editor-save').click();
    await expect(page.getByText('Gespeichert').first()).toBeVisible();
    await page.evaluate((id) => {
      const s = JSON.parse(sessionStorage.getItem('cmx.mock.state.v3')!);
      Object.assign(s.collections.receipts.find((x: { id: string }) => x.id === id), { area: 'purchase', origin: 'received', status: 'accepted', paymentStatus: 'open' });
      sessionStorage.setItem('cmx.mock.state.v3', JSON.stringify(s));
    }, RECEIPT);
    await page.goto('/#/payments?module=business');
  }
  await page.reload();
}

test('Zahlungsdatei erstellen, herunterladen, sperren und zurücknehmen', async ({ page }) => {
  await withBill(page);
  await expect(page.getByTestId('pay-bill-row')).toHaveCount(1);
  await expect(page.getByTestId('pay-files-list')).toContainText('Noch keine Zahlungsdatei erstellt.');
  await page.getByTestId('pay-file-create').click();
  const dialog = page.getByTestId('pay-file-dialog');
  await expect(dialog.getByTestId('pay-file-total')).toHaveText('Noch keine Rechnung gewählt');
  await expect(dialog.getByTestId('pay-file-save')).toBeDisabled();
  await dialog.getByTestId('pay-file-pick').click();
  // ohne IBAN stehen die Felder offen, und die Datei lässt sich nicht erstellen
  await expect(dialog.getByText('IBAN fehlt.')).toBeVisible();
  await expect(dialog.getByTestId('pay-file-save')).toBeDisabled();
  await dialog.getByTestId('pay-file-iban').fill('CH44 3199 9123 0008 8901 2');
  await expect(dialog.getByText('Zu dieser QR-IBAN gehört die QR-Referenz der Rechnung.')).toBeVisible();
  await dialog.getByTestId('pay-file-iban').fill('CH56 0483 5012 3456 7800 9');
  await dialog.getByTestId('pay-file-name').fill('Muster Lieferant AG');
  await dialog.getByTestId('pay-file-town').fill('Zürich');
  await expect(dialog.getByTestId('pay-file-total')).toContainText('1 Zahlung · CHF 765.35');
  if (process.env.CMX_SHOT) await page.screenshot({ path: `${process.env.CMX_SHOT}-1.png` });
  const loading = page.waitForEvent('download');
  await dialog.getByTestId('pay-file-save').click();
  const file = await loading;
  expect(file.suggestedFilename()).toMatch(/^Zahlung \d{4}-\d\d-\d\d [0-9A-F]{6}\.xml$/);
  const xml = await readFile(await file.path(), 'utf8');
  expect(xml).toContain('<IBAN>CH5604835012345678009</IBAN>');
  expect(xml).toContain('<InstdAmt Ccy="CHF">765.35</InstdAmt>');

  const order = page.getByTestId('pay-order-dialog');
  await expect(order).toContainText('Noch nicht bezahlt');
  if (process.env.CMX_SHOT) await page.screenshot({ path: `${process.env.CMX_SHOT}-2.png` });
  await order.getByRole('button', { name: 'Schliessen', exact: true }).click();
  await expect(page.getByTestId('pay-bill-row')).toContainText('in Zahlungsdatei');
  // die Rechnung ist gesperrt
  await page.getByTestId('pay-file-create').click();
  await expect(dialog.getByTestId('pay-file-item')).toContainText('In Datei vom');
  await expect(dialog.getByRole('checkbox')).toBeDisabled();
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();

  await page.getByTestId('pay-file-row').getByRole('button').click();
  await order.getByRole('button', { name: 'Zurücknehmen' }).click();
  await page.getByTestId('confirm-ok').click();
  await expect(order.getByTestId('pay-order-item')).toContainText('Zurückgenommen');
  await expect(order.getByTestId('pay-order-download')).toBeDisabled();
  await order.getByRole('button', { name: 'Schliessen', exact: true }).click();
  await expect(page.getByTestId('pay-bill-row')).toContainText('fällig');
});

test('auf dem Handy passt das Fenster in die Breite', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await withBill(page);
  await page.getByTestId('pay-file-create').click();
  const dialog = page.getByTestId('pay-file-dialog');
  await dialog.getByTestId('pay-file-pick').click();
  await expect(dialog.getByTestId('pay-file-iban')).toBeVisible();
  if (process.env.CMX_SHOT) await page.screenshot({ path: `${process.env.CMX_SHOT}-3.png` });
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});
