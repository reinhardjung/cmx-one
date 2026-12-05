import { expect, test } from '@playwright/test';
import { boot } from './helpers';
test('dbg-save', async ({ page }) => {
  page.on('response', async (r) => { if (r.url().includes('/api/v1/receipts') && r.request().method() !== 'GET') console.log('RESP', r.status(), (await r.text()).slice(0, 400)); });
  page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text().slice(0, 300)));
  await boot(page, 'receipts/new?module=business');
  await expect(page.getByTestId('field-bank')).toBeVisible();
  await page.getByTestId('field-subject').fill('Nummerntest');
  await page.getByTestId('editor-save').click();
  await page.waitForTimeout(4000);
});
