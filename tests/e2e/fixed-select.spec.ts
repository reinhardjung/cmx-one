import { expect, test, type Locator } from '@playwright/test';
import { boot } from './helpers';

/** Regel 142: feste Auswahlen sehen aus und verhalten sich wie „Einheit“, vollständig mit der Tastatur bedienbar. */
test('Kontakt: Kanton per Tastatur suchen und wählen ohne zu speichern, lange Liste rollt mit', async ({ page }) => {
  await boot(page, 'contacts/00000000-0003-4000-8000-000000000066?module=start');
  await expect(page.getByTestId('editor-title')).toBeVisible();
  const canton = page.getByLabel('Kanton').first();
  await canton.click();
  const list = page.getByRole('listbox');
  await expect(list).toBeVisible();
  for (let i = 0; i < 15; i++) await page.keyboard.press('ArrowDown');
  const row = (await list.locator('[data-active]').boundingBox())!;
  const box = (await list.boundingBox())!;
  expect(row.y).toBeGreaterThanOrEqual(box.y);
  expect(row.y + row.height).toBeLessThanOrEqual(box.y + box.height);
  await page.keyboard.type('zür');
  await expect(page.getByRole('option')).toHaveText(['Zürich']);
  await page.keyboard.press('Enter');
  await expect(list).toHaveCount(0);
  await expect(canton.locator('xpath=..').getByTestId('creatable-value')).toHaveText('Zürich');
  // Enter hat gewählt, nicht gespeichert: Der Editor ist noch offen und lässt sich speichern
  await expect(page.getByTestId('editor-save')).toBeEnabled();
  await expect(page).toHaveURL(/contacts\/00000000-0003/);
});

test('Artikel: Status und Einheit haben geschlossen und offen dieselbe Optik', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await page.getByRole('link', { name: 'Wartung' }).first().click();
  await expect(page.getByTestId('editor-title')).toBeVisible();
  const look = async (input: Locator) => {
    const style = (el: Element) => {
      const s = getComputedStyle(el);
      return [s.borderRadius, s.border, s.backgroundColor, s.boxShadow, s.padding, s.fontSize, (el as HTMLElement).offsetHeight].join(' ');
    };
    const closed = await input.locator('xpath=..').evaluate(style);
    await input.click();
    const list = page.getByRole('listbox');
    const open = await list.evaluate((el) => {
      const s = getComputedStyle(el);
      const r = getComputedStyle(el.querySelector('[role=option]')!);
      return [s.borderRadius, s.border, s.backgroundColor, s.boxShadow, s.padding, r.borderRadius, r.padding, r.fontSize].join(' ');
    });
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await input.blur();
    return { closed, open };
  };
  expect(await look(page.getByLabel('Status').first())).toEqual(await look(page.locator('[data-lookup-type="article.unit"]').getByRole('combobox').first()));
});
