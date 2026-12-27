import { expect, test, type Page } from '@playwright/test';
import { boot, waitList } from './helpers';

/** Beträge und Standardspalten der Artikelliste (Regel 119) */
const DEFAULT = [
  ['title', 240],
  ['number', 130],
  ['structure', 130],
  ['kind', 130],
  ['brand', 150],
  ['category', 190],
  ['status', 170],
  ['purchase', 96],
  ['price', 96],
] as const;

const shownColumns = (page: Page) => page.locator('thead [data-testid^="col-drag-"]').evaluateAll((xs) => xs.map((x) => x.getAttribute('data-testid')!.replace('col-drag-', '')));

/** je Betragsspalte: Position des Dezimalzeichens in jeder Zeile und Ausrichtung des Kopfs */
const amountColumns = (page: Page) =>
  page.locator('.cmx-table').evaluate((table) => {
    const heads = [...table.querySelectorAll('thead th')];
    return heads.flatMap((th, i) => {
      if (!th.classList.contains('cmx-amount')) return [];
      const points: number[] = [];
      for (const tr of table.querySelectorAll('tbody tr')) {
        const walker = document.createTreeWalker(tr.children[i]!, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const at = n.textContent!.lastIndexOf('.');
          if (at < 0) continue;
          const range = document.createRange();
          range.setStart(n, at);
          range.setEnd(n, at + 1);
          points.push(range.getBoundingClientRect().left);
        }
      }
      return [{ label: th.textContent!.trim(), head: getComputedStyle(th).textAlign, points }];
    });
  });

async function expectAligned(page: Page, labels: string[], empty = false) {
  if (!empty) await expect(page.getByTestId('row').first()).toBeVisible();
  const cols = await amountColumns(page);
  expect(cols.map((c) => c.label)).toEqual(labels);
  for (const c of cols) {
    expect(c.head, c.label).toBe('right');
    if (c.points.length) expect(Math.max(...c.points) - Math.min(...c.points), c.label).toBeLessThan(1);
  }
  return cols;
}

test('Artikelliste: Standardspalten, „Standard“ stellt sie her, eigene Auswahl bleibt', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await waitList(page);
  await expect.poll(() => shownColumns(page)).toEqual(DEFAULT.map(([k]) => k));
  for (const [key, width] of DEFAULT) expect(await page.locator('thead th').filter({ has: page.getByTestId(`col-drag-${key}`) }).evaluate((x) => (x as HTMLElement).style.minWidth), key).toBe(`${width}px`);

  await page.getByTestId('tb-columns').click();
  await expect(page.getByTestId('column-config')).toContainText('9 von 18 Spalten sichtbar');
  await page.getByTestId('column-config-all').click();
  await page.getByTestId('column-config-save').click();
  await expect.poll(async () => (await shownColumns(page)).length).toBe(18);
  // Bestand-Filter wirkt weiter, sobald die Spalte eingeblendet ist
  await expect(page.getByTestId('filter-__stock')).toBeVisible();
  await expectAligned(page, ['EK', 'VK', 'Kosten', 'Deckungsbeitrag']);

  // selbst gespeicherte Spalten überleben das Neuladen
  await page.goto('/#/contacts?module=start');
  await waitList(page);
  await page.goto('/#/articles?module=business');
  await waitList(page);
  await expect.poll(async () => (await shownColumns(page)).length).toBe(18);

  await page.getByTestId('tb-columns').click();
  await page.getByTestId('column-config-default').click();
  await page.getByTestId('column-config-save').click();
  await expect.poll(() => shownColumns(page)).toEqual(DEFAULT.map(([k]) => k));
});

test('Beträge stehen in den Listen rechtsbündig unter dem Dezimalzeichen', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await waitList(page);
  const articles = await expectAligned(page, ['EK', 'VK']);
  expect(articles[1]!.points.length).toBeGreaterThan(1);
  for (const [hash, labels] of [
    ['receipts?module=business', ['Gesamt']],
    ['budget?module=business', ['Plan']],
    ['time?module=projects', ['Betrag']],
  ] as const) {
    await page.goto(`/#/${hash}`);
    await waitList(page);
    await expectAligned(page, [...labels]);
  }
  // Zahlungen (in den Testdaten leer): Kopf rechtsbündig, das Filterfeld bleibt unter der Beschriftung
  await page.goto('/#/payments?module=business&tab=transactions');
  await waitList(page);
  await expect(page.getByTestId('filter-amount')).toBeVisible();
  await expectAligned(page, ['Betrag', 'Rest'], true);
  const label = (await page.getByTestId('col-drag-amount').boundingBox())!;
  const filter = (await page.getByTestId('filter-amount').boundingBox())!;
  expect(filter.y).toBeGreaterThanOrEqual(label.y + label.height);
  expect(Math.abs(filter.x + filter.width - label.x - label.width)).toBeLessThan(2);
});

test('Belegliste: PDF und E-Mail nur so breit wie die Klickfläche, Symbol im Kopf über dem in der Zeile, auch bei gespeicherten Breiten', async ({ page }) => {
  await page.setViewportSize({ width: 1664, height: 900 });
  await boot(page, 'receipts?module=business');
  const check = async () => {
    await expect(page.getByTestId('row').first()).toBeVisible();
    // „Bestand“ ist im Standard ausgeblendet (27.12.2026)
    await expect(page.getByTestId('filter-__stock')).toHaveCount(0);
    for (const [key, button] of [['pdf', 'row-pdf'], ['mail', 'row-mail']] as const) {
      const th = page.locator('thead th').filter({ has: page.getByTestId(`col-drag-${key}`) });
      expect((await th.boundingBox())!.width, key).toBeLessThanOrEqual(44);
      const head = (await th.locator('svg').boundingBox())!;
      const row = (await page.getByTestId(button).first().locator('svg').boundingBox())!;
      expect(Math.abs(head.x + head.width / 2 - row.x - row.width / 2), key).toBeLessThan(1);
    }
  };
  await check();
  await page.getByTestId('tb-columns').click();
  await expect(page.getByLabel('Breite PDF anzeigen')).toHaveCount(0);
  await page.getByTestId('column-config-save').click();
  await check();
});
