import { expect, test } from '@playwright/test';
import { boot, waitList } from './helpers';

/** Neue verbindliche visuelle Testreferenzen (4 Viewports × 2 Farbmodi) für zentrale Ansichten. */
const VIEWPORTS = [
  { w: 1920, h: 1080 },
  { w: 1440, h: 900 },
  { w: 1024, h: 768 },
  { w: 390, h: 844 },
];
const VIEWS = [
  { name: 'dashboard', hash: 'dashboard?module=start' },
  { name: 'contacts', hash: 'contacts?module=start' },
  { name: 'contact-editor', hash: 'contacts/00000000-0003-4000-8000-000000000066?module=start' },
  { name: 'receipt-editor', hash: 'receipts/00000000-0005-4000-8000-000000000002?module=business' },
  { name: 'inventory', hash: 'inventory?module=business' },
  { name: 'calendar', hash: 'calendar?module=projects' },
];

for (const scheme of ['light', 'dark'] as const) {
  for (const vp of VIEWPORTS) {
    for (const v of VIEWS) {
      test(`${v.name} ${vp.w}x${vp.h} ${scheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width: vp.w, height: vp.h });
        await boot(page, v.hash);
        // Erst auf den Inhalt warten, sonst kann unter Last die Ladeanzeige fotografiert werden
        if (v.name.endsWith('editor')) await expect(page.getByTestId('editor-title')).toBeVisible({ timeout: 30_000 });
        if (v.name === 'contacts') await expect(page.getByTestId('contact-dashboard')).not.toContainText('werden geladen', { timeout: 30_000 });
        await waitList(page);
        await page.waitForTimeout(400);
        await expect(page).toHaveScreenshot(`${v.name}-${vp.w}x${vp.h}-${scheme}.png`, { mask: [page.locator('[data-testid="app-version"]')] });
      });
    }
  }
}
