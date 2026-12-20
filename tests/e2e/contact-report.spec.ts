import { expect, test } from '@playwright/test';
import { BACKEND, boot } from './helpers';

/**
 * Kundenbericht pro Kontakt (20.12.2026, Regel 77): Symbol „Kundenbericht als PDF“ in der Aktionsleiste des Kontakts
 * (vor der vCard), nur für die Administration. Mit Backend entsteht das PDF und wird heruntergeladen.
 */
const BERGWERK = '00000000-0003-4000-8000-000000000066';

test('Kontakt: Kundenbericht als PDF (Administration)', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  await expect(page.getByTestId('editor-title')).toHaveText('Bergwerk Studio');
  const btn = page.getByTestId('contact-report');
  await expect(btn).toBeEnabled();
  await expect(btn).toHaveAttribute('aria-label', 'Kundenbericht als PDF');
  // Reihenfolge nach Regel 69: Download/Export ganz rechts, Bericht vor der vCard
  const order = await page.locator('[data-testid="contact-report"], [data-testid="export-vcard"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(order).toEqual(['contact-report', 'export-vcard']);
  if (BACKEND) {
    const [download] = await Promise.all([page.waitForEvent('download'), btn.click()]);
    expect(download.suggestedFilename()).toMatch(/^Kundenbericht Bergwerk Studio \d{4}-\d{2}-25 bis \d{4}-\d{2}-\d{2}\.pdf$/);
    const head = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c).subarray(0, 5).toString('latin1'));
    expect(head).toBe('%PDF-');
    await expect(page.getByText('Kundenbericht erstellt').first()).toBeVisible();
  } else {
    await btn.click();
    await expect(page.getByText('Kundenbericht nicht erstellt').first()).toBeVisible();
  }
});

test('Kontakt: kein Kundenbericht ohne Administration', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`, { role: 'member' });
  await expect(page.getByTestId('editor-title')).toHaveText('Bergwerk Studio');
  await expect(page.getByTestId('export-vcard')).toBeVisible();
  await expect(page.getByTestId('contact-report')).toHaveCount(0);
});
