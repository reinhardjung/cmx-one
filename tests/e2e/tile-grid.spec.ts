import { expect, test, type Page } from '@playwright/test';
import { boot } from './helpers';

/** Kacheln je Zeile in sichtbarer Reihenfolge; prüft zugleich, dass jede Zeile die ganze Breite füllt (Regel 110) */
async function rows(page: Page): Promise<string[][]> {
  const r = await page.getByTestId('module-overview').evaluate((grid) => {
    const g = grid.getBoundingClientRect();
    const out: { top: number; height: number; right: number; keys: string[] }[] = [];
    const tiles = [...grid.children].map((el) => ({ key: (el as HTMLElement).dataset.dashboardTile!.split(':').pop()!, r: el.getBoundingClientRect() })).sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left);
    for (const t of tiles) {
      const row = out.find((x) => Math.abs(x.top - t.r.top) < 2);
      if (row) (row.keys.push(t.key), (row.right = t.r.right));
      else out.push({ top: t.r.top, height: t.r.height, right: t.r.right, keys: [t.key] });
    }
    return out.map((x) => ({ keys: x.keys, gap: g.right - x.right }));
  });
  for (const x of r) expect(x.gap, `Lücke rechts neben ${x.keys.join(', ')}`).toBeLessThan(2);
  return r.map((x) => x.keys);
}

test('Tickets: Kacheln ohne Lücken; Ausblenden, Verschieben und schmale Fenster teilen neu auf', async ({ page }) => {
  await boot(page, 'tickets?module=tickets');
  const strip = page.getByTestId('module-overview');
  await expect(strip.locator('> *')).toHaveCount(6);
  await expect.poll(async () => (await rows(page)).map((r) => r.length)).toEqual([4, 2]);
  const before = await rows(page);

  // letzte Liste vor die erste Kennzahl ziehen: die Reihenfolge der Person gilt, auch nach dem Neuladen
  const [first, last] = [before[0]![0]!, before[1]![1]!];
  const tile = (key: string) => strip.locator(`> [data-dashboard-tile$=":${key}"]`);
  await page.getByTestId('dashboard-lock').click();
  await tile(last).dragTo(tile(first), { targetPosition: { x: 5, y: 20 } });
  const expected = [last, ...before.flat().filter((k) => k !== last)];
  await expect.poll(async () => (await rows(page)).flat()).toEqual(expected);
  await page.reload();
  await expect(strip.locator('> *')).toHaveCount(6);
  await expect.poll(async () => (await rows(page)).flat()).toEqual(expected);

  await tile(first).getByRole('button', { name: /ausblenden/ }).click();
  await expect(strip.locator('> *')).toHaveCount(5);
  expect((await rows(page)).flat()).toEqual(expected.filter((k) => k !== first));

  await page.setViewportSize({ width: 390, height: 800 });
  await expect.poll(async () => (await rows(page)).map((r) => r.length)).toEqual([1, 1, 1, 1, 1]);
});

test('Unter den Zahlen steht nirgends „Einträge“ (22.12.2026)', async ({ page }) => {
  await boot(page, 'dashboard?module=business');
  const contacts = page.getByTestId('tile-contacts');
  await expect(contacts.locator('b')).toContainText(/\d/);
  await expect(contacts.locator('small')).toHaveCount(0);
  await expect(page.getByTestId('fin-open')).toContainText('CHF');
  await page.goto('/#/servers?module=server');
  const count = page.getByTestId('overview-count');
  await expect(count).toContainText(/\d/);
  await expect(count.locator('small')).toHaveCount(0);
});
