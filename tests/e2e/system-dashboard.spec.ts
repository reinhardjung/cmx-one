import { expect, test } from '@playwright/test';
import { BACKEND, boot, mockOnly } from './helpers';

/** Dashboard im Bereich System (Regel 185) */
test('System: Dashboard ist der erste Punkt, die Kacheln öffnen ihre Seiten', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  await page.getByTestId('rail-system').click();
  await expect(page).toHaveURL(/#\/system\?module=system$/);
  await expect(page.getByRole('navigation', { name: 'System Navigation' }).getByRole('link').first()).toHaveText('Dashboard');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dashboard');
  for (const k of ['updates', 'backup', 'disk', 'tickets', 'handbooks', 'files', 'scans']) await expect(page.getByTestId(`overview-${k}`)).toBeVisible();
  // der Testserver hat kein Update-Verzeichnis und meldet darum keinen freien Platz
  await expect(page.getByTestId('overview-disk')).toContainText(BACKEND ? 'vom Server nicht gemeldet' : /\d GB/);

  await page.getByTestId('overview-updates').getByRole('button', { name: /^Updates/ }).click();
  await expect(page).toHaveURL(/#\/system-updates\?/);
  await page.goBack();
  await page.getByTestId('overview-tickets').getByRole('button', { name: /^System-Tickets/ }).click();
  await expect(page).toHaveURL(/#\/tickets\?.*tile=open/);
  await page.goBack();
  // eine Zeile öffnet genau diese Datei
  const row = page.getByTestId('overview-files').getByRole('listitem').first().getByRole('link');
  const name = (await row.locator('span > span').first().textContent())!;
  await row.click();
  await expect(page.getByTestId('file-panel').getByRole('heading', { level: 2 })).toHaveText(name);
});

test('Handbücher: Suche nach Namen, Klick öffnet im neuen Tab und rückt nach vorn', async ({ page }) => {
  test.skip(BACKEND, 'im Testlauf mit Backend sind keine Handbücher abgelegt');
  await boot(page, 'system?module=system');
  const tile = page.getByTestId('overview-handbooks');
  const rows = tile.getByTestId('handbooks-list').getByRole('link');
  await expect(rows.first()).toContainText('Alarmregeln CMX One');
  await expect(rows.first()).toContainText('noch nicht angesehen');
  const search = tile.getByTestId('handbooks-search');
  await search.fill('fire WEB');
  await expect(rows).toHaveCount(1);
  const popup = page.waitForEvent('popup');
  await rows.first().click();
  await (await popup).close();
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(rows.first()).toContainText('Web-Firewall');
  await expect(rows.first()).toContainText('heute');
  await search.fill('xyz');
  await expect(tile).toContainText('Kein Handbuch mit diesem Namen.');
});

test('System-Dashboard nur für die Administration', async ({ page }) => {
  mockOnly();
  await boot(page, 'system?module=system', { role: 'member' });
  await expect(page.getByTestId('page-system')).toHaveCount(0);
  await expect(page.getByText('diesen Bereich')).toBeVisible();
});
