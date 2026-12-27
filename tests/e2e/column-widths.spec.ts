import { expect, test, type Page } from '@playwright/test';
import { boot, waitList } from './helpers';

/** Spaltenbreiten in Listen verstellen (Regel 49, 27.12.2026) */
const head = (page: Page, key: string) => page.locator(`thead th[data-col="${key}"]`);
const width = async (page: Page, key: string) => Math.round((await head(page, key).boundingBox())!.width);
const order = (page: Page) => page.locator('thead th[data-col]').evaluateAll((xs) => xs.map((x) => x.getAttribute('data-col')));

async function drag(page: Page, key: string, dx: number) {
  const b = (await page.getByTestId(`col-resize-${key}`).boundingBox())!;
  const x = b.x + b.width / 2;
  await page.mouse.move(x, b.y + 12);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, b.y + 14, { steps: 3 });
  await page.mouse.move(x + dx, b.y + 14, { steps: 3 });
  await page.mouse.up();
}

/** keine Zelle zeichnet über ihren Rand hinaus, alle Zellen einer Spalte liegen unter dem Kopf */
async function expectClean(page: Page) {
  const bad = await page.locator('.cmx-table').evaluate((t) => {
    const heads = [...t.querySelectorAll<HTMLTableCellElement>('thead th[data-col]')];
    const row = t.querySelector('tbody tr')!;
    return heads.flatMap((th) => {
      const td = row.children[th.cellIndex] as HTMLElement;
      const clipped = (el: HTMLElement) => el.scrollWidth <= el.clientWidth + 1 || getComputedStyle(el).overflowX === 'hidden';
      const a = th.getBoundingClientRect();
      const b = td.getBoundingClientRect();
      return clipped(th) && clipped(td) && Math.abs(a.left - b.left) < 1 && Math.abs(a.right - b.right) < 1 ? [] : [th.dataset.col];
    });
  });
  expect(bad).toEqual([]);
  // Filterfelder stehen in jeder Breite unter der Überschrift und in ihrer Spalte
  const off = await page.locator('thead th[data-col]').evaluateAll((ths) =>
    ths.flatMap((th) => {
      const f = th.querySelector('.cmx-field')?.getBoundingClientRect();
      const l = th.querySelector('.cmx-col-label')!.getBoundingClientRect();
      const t = th.getBoundingClientRect();
      return f && (f.top < l.bottom || f.left < t.left || f.right > t.right || f.width < 15) ? [(th as HTMLElement).dataset.col] : [];
    }),
  );
  expect(off).toEqual([]);
}

test('Belege: Breite am Spaltenrand ziehen, bleibt gespeichert, „Standard“ setzt zurück', async ({ page }) => {
  await boot(page, 'receipts?module=business');
  await waitList(page);
  await expect(page.getByTestId('row').first()).toBeVisible();
  // Schloss zu: nichts verstellbar
  await expect(page.locator('.cmx-col-resize')).toHaveCount(0);
  const keys = await order(page);
  const sorted = await page.locator('thead th[aria-sort]').count();
  const before = await width(page, 'number');
  const other = await width(page, 'subject');
  await page.getByTestId('dashboard-lock').click();
  await expect(page.getByTestId('col-resize-pdf')).toHaveCount(0);

  await drag(page, 'number', 70);
  expect(Math.abs((await width(page, 'number')) - before - 70)).toBeLessThanOrEqual(1);
  expect(Math.abs((await width(page, 'subject')) - other)).toBeLessThanOrEqual(1); // nur die gezogene ändert sich
  await drag(page, 'number', -900);
  expect(await width(page, 'number')).toBe(30);
  await expectClean(page);
  // Auswahlfilter bleibt auch in der schmalen Spalte bedienbar
  await drag(page, 'type', -900);
  await page.getByTestId('filter-type').click({ position: { x: 5, y: 18 } });
  await expect(page.getByTestId('filter-type-options')).toBeVisible();
  await page.keyboard.press('Escape');
  // auch bei 30 px wieder breiter
  await drag(page, 'number', 90);
  expect(await width(page, 'number')).toBe(120);
  expect(await order(page)).toEqual(keys);
  expect(await page.locator('thead th[aria-sort]').count()).toBe(sorted);

  await page.goto('/#/contacts?module=start');
  await waitList(page);
  await page.goto('/#/receipts?module=business');
  await page.reload();
  await waitList(page);
  await expect(page.locator('.cmx-col-resize')).toHaveCount(0);
  expect(await width(page, 'number')).toBe(120);
  expect(Math.abs((await width(page, 'subject')) - other)).toBeLessThanOrEqual(1);

  await page.getByTestId('tb-columns').click();
  await expect(page.getByLabel('Breite Belegnummer')).toHaveValue('120');
  await page.getByTestId('column-config-default').click();
  await page.getByTestId('column-config-save').click();
  await expect.poll(() => width(page, 'number')).toBe(before);
});

test('Spalten konfigurieren: Klick und Tab ins Feld „Breite“ markieren die Zahl, Mindestbreite 30', async ({ page }) => {
  await boot(page, 'receipts?module=business');
  await waitList(page);
  await page.getByTestId('tb-columns').click();
  const field = page.getByLabel('Breite Belegnummer');
  await field.click();
  await page.keyboard.type('240');
  await expect(field).toHaveValue('240');
  // zweiter Klick setzt nur den Cursor
  await field.click({ position: { x: 14, y: 18 } });
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await expect(field).toHaveValue('24');
  await page.keyboard.press('Tab');
  await expect(field).toHaveValue('30');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.type('45');
  await expect(field).toHaveValue('45');
  await page.keyboard.press('ArrowUp');
  await expect(field).toHaveValue('46');
  await page.getByTestId('column-config-save').click();
  await expect.poll(() => width(page, 'number')).toBe(46);
  await expectClean(page);
});

for (const list of ['contacts?module=business', 'articles?module=business', 'servers?module=server', 'tickets?module=tickets']) {
  test(`Alle Spalten auf 30 px bleiben sauber: ${list}`, async ({ page }) => {
    await boot(page, list);
    await waitList(page);
    await expect(page.getByTestId('row').first()).toBeVisible();
    await page.getByTestId('dashboard-lock').click();
    for (const key of await order(page)) {
      if (await page.getByTestId(`col-resize-${key}`).count()) {
        await drag(page, key!, -900);
        expect(await width(page, key!), key!).toBe(30);
      }
    }
    await expectClean(page);
  });
}

test('Handy: Karten ohne Anfasser', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, 'receipts?module=business');
  await expect(page.getByTestId('card').first()).toBeVisible();
  await page.getByTestId('dashboard-lock').click();
  await expect(page.locator('.cmx-col-resize:visible')).toHaveCount(0);
});
