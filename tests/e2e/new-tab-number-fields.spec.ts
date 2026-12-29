import { expect, test, type Locator, type Page } from '@playwright/test';
import { boot, pickView, waitList } from './helpers';

/** Regel 171: CMD-/Strg-Klick und mittlere Maustaste öffnen den Eintrag im neuen Tab, die Liste bleibt stehen. */
async function opensTab(page: Page, entry: Locator, opts: Parameters<Locator['click']>[0], url: RegExp) {
  const before = page.url();
  const [tab] = await Promise.all([page.context().waitForEvent('page'), entry.click(opts)]);
  await expect(tab).toHaveURL(url);
  expect(page.url()).toBe(before);
  // genau ein neuer Tab
  await page.waitForTimeout(150);
  expect(page.context().pages()).toHaveLength(2);
  await tab.close();
}

for (const [name, hash, url] of [
  ['Kontakte', 'contacts?module=contacts', /#\/contacts\/[0-9a-f-]{36}/],
  ['Artikel', 'articles?module=business', /#\/articles\/[0-9a-f-]{36}/],
  ['Belege', 'receipts?module=business', /#\/receipts\/[0-9a-f-]{36}/],
  ['Server', 'servers?module=server', /#\/servers\/[0-9a-f-]{36}/],
  ['Displays', 'displays?module=display', /#\/displays\/[0-9a-f-]{36}/],
] as const)
  test(`Neuer Tab: ${name}`, async ({ page }) => {
    await boot(page, hash);
    await waitList(page);
    const cell = page.getByTestId('row').first().getByRole('cell').nth(1);
    await opensTab(page, cell, { modifiers: ['ControlOrMeta'] }, url);
    await opensTab(page, cell, { button: 'middle' }, url);
    // der Titel ist je nach Liste ein Link: auch dort genau ein Tab
    await opensTab(page, page.getByTestId('row').first().locator('.cmx-primary-cell').locator('a, button, span').first(), { modifiers: ['ControlOrMeta'] }, url);
    // der gewöhnliche Klick bleibt im selben Tab
    await cell.click();
    await expect(page).toHaveURL(url);
    expect(page.context().pages()).toHaveLength(1);
  });

test('Neuer Tab: Kachelansicht; Häkchen in der Zeile bleibt ein Häkchen', async ({ page }) => {
  await boot(page, 'projects?module=projects');
  await waitList(page);
  await page.getByTestId('row').first().getByRole('checkbox').first().click({ modifiers: ['ControlOrMeta'], force: true });
  await page.waitForTimeout(150);
  expect(page.context().pages()).toHaveLength(1);
  await pickView(page, 'Kacheln');
  const card = page.locator('[data-entry]').filter({ has: page.getByRole('meter') }).first();
  await opensTab(page, card, { modifiers: ['ControlOrMeta'] }, /#\/projects\/[0-9a-f-]{36}/);
  await opensTab(page, card, { button: 'middle' }, /#\/projects\/[0-9a-f-]{36}/);
});

const marked = (l: Locator) => l.evaluate((el: HTMLInputElement) => window.getSelection()?.toString() ?? `${el.selectionStart}`);

test('Zahlenfelder: Klick und Tab markieren alles, zweiter Klick nicht; Artikelnummer bleibt', async ({ page }) => {
  await boot(page, 'articles/new?module=business');
  const ek = page.getByTestId('variant-ek');
  const vk = page.getByTestId('variant-vk');
  await vk.fill('1234.5');
  await page.getByTestId('field-article-number').fill('ABC-77');
  await vk.click();
  await expect.poll(() => marked(vk)).toMatch(/1.?234\.50?/);
  await page.keyboard.type('9');
  await expect(vk).toHaveValue('9');
  await vk.click();
  await expect.poll(() => marked(vk)).toBe('');
  await page.getByTestId('field-article-number').click();
  expect(await marked(page.getByTestId('field-article-number'))).toBe('');
  await ek.fill('55');
  await vk.click();
  await ek.focus();
  await expect.poll(() => marked(ek)).toMatch(/^55/);
});

test('Rote Meldung verschwindet beim Ausfüllen, die übrigen bleiben', async ({ page }) => {
  await boot(page, 'displays/new?module=display');
  await page.getByTestId('editor-save').click();
  const [code, name] = [page.getByTestId('display-code'), page.getByTestId('display-name')];
  await expect(code).toHaveAttribute('aria-invalid', 'true');
  await expect(name).toHaveAttribute('aria-invalid', 'true');
  await name.fill('Empfang 2');
  await expect(name).not.toHaveAttribute('aria-invalid', 'true');
  await expect(code).toHaveAttribute('aria-invalid', 'true');
  // die drei Schritte stehen beim Anmelden, nicht mehr beim angemeldeten Bildschirm
  await expect(page.getByTestId('display-steps')).toContainText('denselben Link');
});
