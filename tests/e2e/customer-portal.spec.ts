import { expect, test } from '@playwright/test';
import { boot } from './helpers';

/** Regel 152: Kundenportal je E-Mail-Adresse am Kontakt freischalten */
test('Symbol neben jeder E-Mail-Adresse: Rahmen = aus, ausgefüllt = an, wird mit dem Kontakt gespeichert', async ({ page }) => {
  await boot(page, 'contacts/00000000-0003-4000-8000-000000000001?module=start');
  const rows = page.getByTestId('channel-row');
  await expect(rows.first()).toBeVisible();
  const icons = page.getByTestId('channel-portal');
  // nur bei E-Mail-Adressen
  expect(await icons.count()).toBe(await page.getByTestId('channel-email').count());
  const icon = icons.first();
  await expect(icon).toBeEnabled();
  await expect(icon).toHaveAttribute('aria-pressed', 'false');
  const look = () => icon.evaluate((e) => ({ bg: getComputedStyle(e).backgroundColor, border: getComputedStyle(e).borderTopColor }));
  const off = await look();
  expect(off.bg).not.toBe(off.border);
  await icon.click();
  await expect(icon).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(0, 0);
  await expect.poll(async () => { const l = await look(); return l.bg === l.border; }).toBe(true);
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('channel-portal').first()).toHaveAttribute('aria-pressed', 'true');
  // andere Art als E-Mail oder leere Adresse: kein Symbol
  await page.getByTestId('channel-email').first().fill('');
  await expect(icons).toHaveCount((await page.getByTestId('channel-email').count()) - 1);
});
