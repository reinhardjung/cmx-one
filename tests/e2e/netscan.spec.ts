import { expect, test } from '@playwright/test';
import { BACKEND, boot, mockOnly } from './helpers';

/** NetScan (24.12.2026, Regel 124): Seite unter System direkt über WebScan */
test('NetScan: Befehl, Hochladen und Bericht', async ({ page }) => {
  test.setTimeout(120_000);
  await boot(page, 'netscan?module=system');
  const nav = page.getByRole('navigation', { name: 'System Navigation' });
  await expect(nav.getByRole('link')).toHaveText(['Daten', 'Backup', 'Video', 'Updates', 'Pakete', 'NetScan', 'WebScan', 'MailScan']);
  await expect(page.getByTestId('netscan-command')).toContainText(/bash ~\/Downloads\/cmx-netscan-[\d.]+\.sh/);
  if (BACKEND) {
    const script = page.waitForEvent('download');
    await page.getByTestId('netscan-download').click();
    expect((await script).suggestedFilename()).toMatch(/^cmx-netscan-[\d.]+\.sh$/);
  }
  await expect(page.getByText('Noch keine Netze')).toBeVisible();
  const input = page.getByTestId('page-netscan').locator('input[type=file]');
  if (!BACKEND) {
    await input.setInputFiles({ name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from('x') });
    await expect(page.getByText('nur mit dem echten Server')).toBeVisible();
    return;
  }
  await input.setInputFiles({ name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from('x') });
  await expect(page.getByText(/weder eine ZIP-Datei/)).toBeVisible();
  // die Datei zeigt, was gescannt wurde; der beim Scannen eingegebene Name ist vorgeschlagen
  await input.setInputFiles('tests/fixtures/netscan-inventur.json');
  await expect(page.getByTestId('netscan-facts')).toContainText('192.168.10.0/24');
  await expect(page.getByTestId('netscan-facts')).toContainText('18.12.2026 - 14:32');
  const customer = page.getByTestId('netscan-customer');
  await expect(customer.getByTestId('creatable-value')).toHaveText('Familie Muster');
  await customer.getByRole('combobox').fill('Muster AG, Lager');
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/ns2.png' });
  // ohne Chromium auf dem Server (CI) entsteht kein PDF
  const download = page.waitForEvent('download', { timeout: 60_000 }).catch(() => null);
  await page.getByTestId('netscan-create').click();
  const row = page.getByTestId('netscan-network');
  await expect(row.or(page.getByText(/PDF kann nicht erstellt werden/))).toBeVisible({ timeout: 60_000 });
  if (await row.count()) {
    await expect(row).toContainText('Muster AG, Lager');
    expect((await download)?.suggestedFilename()).toBe('Netzwerkdokumentation Muster AG Lager 2026-12-18.pdf');
    await page.getByTestId('netscan-network-toggle').click();
    await expect(page.getByTestId('netscan-scan')).toContainText('20 Geräte, 13 Hinweise');
    // dasselbe Netz noch einmal: Kunde vorgeschlagen
    await input.setInputFiles('tests/fixtures/netscan-inventur.json');
    await expect(customer.getByTestId('creatable-value')).toHaveText('Muster AG, Lager');
    await expect(page.getByText('Dieses Netz wurde schon einmal gescannt.')).toBeVisible();
  }
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/ns1.png' });
});

test('NetScan: nicht ohne Administrationsrecht', async ({ page }) => {
  mockOnly();
  await boot(page, 'netscan?module=system', { role: 'member' });
  await expect(page.getByText('diesen Bereich')).toBeVisible();
  await expect(page.getByTestId('page-netscan')).toHaveCount(0);
});
