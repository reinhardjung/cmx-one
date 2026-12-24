import { expect, test } from '@playwright/test';
import { BACKEND, boot, mockOnly } from './helpers';

/** NetScan (24.12.2026, Regel 124): Seite unter System direkt über WebScan */
test('NetScan: Befehl, Hochladen und Bericht', async ({ page }) => {
  test.setTimeout(120_000);
  await boot(page, 'netscan?module=system');
  const nav = page.getByRole('navigation', { name: 'System Navigation' });
  await expect(nav.getByRole('link')).toHaveText(['Daten', 'Backup', 'Video', 'Updates', 'NetScan', 'WebScan', 'MailScan']);
  await expect(page.getByTestId('netscan-command')).toContainText('bash cmx-netscan.sh');
  await expect(page.getByTestId('netscan-download')).toHaveAttribute('href', /cmx-netscan-v3-2\.zip$/);
  await expect(page.getByText('Noch keine Berichte')).toBeVisible();
  const input = page.getByTestId('page-netscan').locator('input[type=file]');
  if (!BACKEND) {
    await input.setInputFiles({ name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from('x') });
    await expect(page.getByText('nur mit dem echten Server')).toBeVisible();
    return;
  }
  await input.setInputFiles({ name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from('x') });
  await expect(page.getByText(/weder eine ZIP-Datei/)).toBeVisible();
  // ohne Chromium auf dem Server (CI) entsteht kein PDF
  const download = page.waitForEvent('download', { timeout: 60_000 }).catch(() => null);
  await input.setInputFiles('tests/fixtures/netscan-inventur.json');
  const row = page.getByTestId('netscan-report');
  await expect(row.or(page.getByText(/PDF kann nicht erstellt werden/))).toBeVisible({ timeout: 60_000 });
  if (await row.count()) {
    await expect(row).toContainText('Netzwerkdokumentation Familie Muster 2026-12-18');
    expect((await download)?.suggestedFilename()).toBe('Netzwerkdokumentation Familie Muster 2026-12-18.pdf');
  }
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/ns1.png' });
});

test('NetScan: nicht ohne Administrationsrecht', async ({ page }) => {
  mockOnly();
  await boot(page, 'netscan?module=system', { role: 'member' });
  await expect(page.getByText('diesen Bereich')).toBeVisible();
  await expect(page.getByTestId('page-netscan')).toHaveCount(0);
});
