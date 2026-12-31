import { expect, test } from '@playwright/test';
import { BACKEND, boot } from './helpers';

const NOTEBOOK = '00000000-000f-4000-8000-000000000001'; // INV-00001

/** Regel 189: Linux-PC am Gerät im Inventar aufnehmen, trennen (mit Rückfrage) und wieder verbinden */
test('Überwachung am Gerät: Befehl für den PC, trennen und wieder verbinden', async ({ page }) => {
  await boot(page, `inventory/${NOTEBOOK}?module=inventory`);
  const card = page.getByTestId('device-watch');
  if (BACKEND) {
    // hier ist kein Wazuh eingerichtet: keine Karte (Ablauf mit echtem Server: tests/server/device-watch.test.ts)
    const r = page.waitForResponse((x) => x.url().endsWith(`/inventory/${NOTEBOOK}/watch`));
    await page.reload();
    expect(await (await r).json()).toMatchObject({ configured: false });
    await expect(page.getByTestId('inventory-editor').or(page.getByRole('textbox', { name: 'Bezeichnung' })).first()).toBeVisible();
    await expect(card).toHaveCount(0);
    return;
  }
  await expect(card).toContainText('Einverständnis des Kunden');
  await card.getByTestId('device-watch-start').click();
  await expect(card.getByTestId('device-watch-command')).toContainText('| sudo bash');
  await expect(card).toContainText('auf dem PC des Kunden');
  await expect(card.getByTestId('device-watch-net')).toHaveText('Mit dem Netz verbunden', { timeout: 15_000 });
  // Abbrechen trennt nicht
  await card.getByTestId('device-watch-separate').click();
  const dialog = page.getByRole('dialog', { name: 'Gerät trennen?' }).or(page.getByRole('alertdialog', { name: 'Gerät trennen?' }));
  await expect(dialog).toContainText('Nur die Überwachung bleibt verbunden');
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(card.getByTestId('device-watch-net')).toHaveText('Mit dem Netz verbunden');
  await card.getByTestId('device-watch-separate').click();
  await dialog.getByRole('button', { name: 'Gerät trennen' }).click();
  await expect(card.getByTestId('device-watch-net')).toHaveText('Vom Netz getrennt', { timeout: 15_000 });
  await expect(card.getByTestId('device-watch-end')).toHaveCount(0);
  await card.getByTestId('device-watch-connect').click();
  await expect(card.getByTestId('device-watch-net')).toHaveText('Mit dem Netz verbunden', { timeout: 15_000 });
});
