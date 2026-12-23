import { expect, test, type Page } from '@playwright/test';
import { boot } from './helpers';

/** GitHub meldet eine neuere Version; zählt die Abfragen */
async function newerVersion(page: Page) {
  const calls: string[] = [];
  await page.route('https://api.github.com/**', (r) => {
    calls.push(r.request().url());
    return r.fulfill({ json: [{ name: 'v99.0.0' }] });
  });
  return calls;
}

/** Tooltip der Versionsangabe */
const hint = (page: Page) => page.getByTestId('app-version').locator('[aria-label]');

test('Fusszeile: Administration sieht nur die installierte Version, die neueste erst beim Überfahren (Regel 118)', async ({ page }) => {
  await newerVersion(page);
  await boot(page, 'dashboard', { role: 'admin' });
  // erst wenn die neuere Version bekannt ist, sagt der sichtbare Text etwas aus
  await expect(hint(page)).toHaveAttribute('aria-label', /^Neue Version 99\.0\.0 verfügbar \(installiert: \d+\.\d+\.\d+\)$/);
  await expect(page.getByTestId('app-version')).toHaveText(/^Version \d+\.\d+\.\d+$/);
  await expect(page.getByText(/99\.0\.0/)).toHaveCount(0);
  // echte Mausbewegung auf die Version
  const box = (await page.getByTestId('app-version').getByRole('link').boundingBox())!;
  await page.mouse.move(10, 10);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
  await expect(page.getByRole('tooltip')).toHaveText(/^Neue Version 99\.0\.0 verfügbar/);
});

test('Fusszeile: Klick auf die Version öffnet für die Administration System → Updates im selben Tab (Regel 118)', async ({ page }) => {
  await newerVersion(page);
  await boot(page, 'dashboard', { role: 'admin' });
  await page.getByTestId('app-version').getByRole('link').click();
  await expect(page.getByTestId('page-system-updates')).toBeVisible();
  expect(new URL(page.url()).hash).toBe('#/system-updates?module=system');
});

test('Ticket: Link auf System → Updates in der Beschreibung ist anklickbar', async ({ page }) => {
  await boot(page, 'dashboard', { role: 'admin' });
  const url = `${new URL(page.url()).origin}/#/system-updates?module=system`;
  await page.goto(`/#/tickets/new?module=tickets&subject=Update&text=${encodeURIComponent(`Update in CMX One: ${url}`)}`);
  const link = page.getByTestId('ticket-editor').getByRole('textbox', { name: 'Beschreibung' }).locator('a');
  await expect(link).toHaveAttribute('href', url);
  const [tab] = await Promise.all([page.waitForEvent('popup'), link.click()]);
  await expect(tab.getByTestId('page-system-updates')).toBeVisible();
});

for (const role of ['member', 'readonly']) {
  test(`Fusszeile: ${role} sieht nur die eigene Version, ohne Hinweis und ohne Abfrage`, async ({ page }) => {
    const calls = await newerVersion(page);
    await boot(page, 'dashboard', { role });
    const check = async () => {
      await expect(page.getByTestId('app-version')).toHaveText(/^Version \d+\.\d+\.\d+$/);
      await expect(hint(page)).toHaveAttribute('aria-label', /^CMX One \d+\.\d+\.\d+ – Quellcode \(AGPL\)$/);
      await expect(page.getByTestId('app-source')).toHaveAttribute('href', 'https://github.com/reinhardjung/cmx-one');
    };
    await page.waitForLoadState('networkidle');
    await check();
    expect(calls).toEqual([]);
    // War im selben Tab vorher die Administration angemeldet, darf die gemerkte Version nicht erscheinen
    await page.evaluate(() => sessionStorage.setItem('cmx-latest-version', '99.0.0'));
    await page.reload();
    await check();
  });
}
