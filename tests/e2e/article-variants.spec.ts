import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { boot, mockOnly } from './helpers';

const HOSTING = '00000000-0004-4000-8000-000000000001'; // A-110
const WARTUNG = '00000000-0004-4000-8000-000000000003'; // A-120

const newArticle = async (page: Page, title: string) => {
  await page.goto('/#/articles?module=business');
  await expect(page.getByTestId('row').first()).toBeVisible();
  await page.goto('/#/articles/new?module=business');
  await expect(page.getByTestId('article-structure')).toBeVisible();
  await page.getByTestId('field-title').fill(title);
};
const save = async (page: Page) => {
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/articles\/[0-9a-f-]{36}/);
  await expect(page.getByTestId('editor-save')).toBeVisible();
};
const addComponent = async (page: Page, article: string | RegExp, quantity: string) => {
  await page.getByRole('button', { name: 'Komponente hinzufügen' }).first().click();
  const row = page.getByTestId('article-part').last();
  await row.getByRole('combobox').click();
  await page.getByRole('option', { name: article }).click();
  await row.getByTestId('part-quantity').fill(quantity);
};
/** «+» oben rechts in der Karte «Varianten» */
const addVariant = (page: Page) => page.getByRole('button', { name: 'Variante hinzufügen', exact: true }).first().click();
/** T-Shirt mit S (20), M (25, mit Stückliste) und L (30) */
const tShirt = async (page: Page) => {
  await newArticle(page, 'T-Shirt');
  await page.getByTestId('variant-vk').fill('20');
  await addVariant(page);
  await page.getByTestId('variant-name').nth(0).fill('S');
  await page.getByTestId('variant-name').nth(1).fill('M');
  await page.getByTestId('variant-vk').nth(1).fill('25');
  await addVariant(page);
  await page.getByTestId('variant-name').nth(2).fill('L');
  await page.getByTestId('variant-vk').nth(2).fill('30');
  await save(page);
  await expect(page.getByTestId('article-shape')).toHaveText('3 Varianten');
};
const pickInReceipt = async (page: Page, option: RegExp) => {
  await page.goto('/#/receipts/new?module=business');
  await page.getByTestId('add-position').click();
  await page.getByRole('menuitem', { name: 'Artikel', exact: true }).click();
  await page.getByTestId('position-article-select').getByRole('combobox').click();
  await page.getByRole('option', { name: option }).click();
};
const switchTo = async (page: Page, name: string) => {
  await page.getByTestId('position-variant').getByRole('combobox').click();
  await page.getByRole('option', { name, exact: true }).click();
};
/** laufender Teil der Nummer: gegen das Backend sind Nummern früherer Tests schon vergeben */
const number = (page: Page) => page.getByTestId('field-article-number').inputValue();

// Reiny 27.12.2026, Regel 147; Karte seit 29.12.2026 immer gleich, Regel 166
test('Einfacher Artikel: gleiche Karte, Bezeichnung freiwillig, eine Nummer für beide Felder', async ({ page }) => {
  await boot(page, 'articles/new?module=business');
  await newArticle(page, 'Netzwerkkabel');
  await expect(page.getByTestId('field-article-number')).toHaveAttribute('placeholder', 'wird automatisch vergeben');
  await expect(page.getByTestId('variant-card')).toHaveCount(1);
  await expect(page.getByLabel('Variante entfernen')).toHaveCount(0);
  await expect(page.getByTestId('variant-name')).toHaveValue('');
  await page.getByTestId('field-article-number').fill('K-1');
  await expect(page.getByTestId('variant-number')).toHaveValue('K-1');
  await page.getByTestId('variant-number').fill('');
  await expect(page.getByTestId('field-article-number')).toHaveValue('');
  await page.getByTestId('variant-vk').fill('9');
  await save(page);
  await expect(page.getByTestId('variant-number')).toHaveValue(await number(page));
  await expect(page.getByTestId('field-article-number')).toHaveValue(/^1\d{4}$/);
  await expect(page.getByTestId('article-structure')).toHaveCount(0);
  await expect(page.getByTestId('article-shape')).toHaveCount(0);
});

test('Drei Varianten: -01 bis -03; nach dem Löschen von L zählt die nächste weiter', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await tShirt(page);
  const main = await number(page);
  for (const [i, n] of ['-01', '-02', '-03'].entries()) await expect(page.getByTestId('variant-number').nth(i)).toHaveValue(main + n);
  await page.getByTestId('variant-card').nth(2).getByLabel('Variante entfernen', { exact: true }).last().click();
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('article-shape')).toHaveText('2 Varianten');
  await addVariant(page);
  // die Bezeichnung ist Pflicht
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('variant-name').nth(2)).toHaveAttribute('aria-invalid', 'true');
  await page.getByTestId('variant-name').nth(2).fill('XL');
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('variant-number').nth(2)).toHaveValue(`${main}-04`);

  // Liste: Spalte «Aufbau» und Suche nach der Hauptnummer
  await page.goto('/#/articles?module=business');
  await expect(page.getByRole('row', { name: new RegExp(main) })).toContainText('3 Varianten');
});

test('Variante duplizieren: Kopie direkt darunter, Cursor in der Bezeichnung, eigene Stückliste', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await newArticle(page, 'Halterung');
  await addComponent(page, /A-100 · Support-Stunde/, '2');
  await page.getByTestId('variant-duplicate').click();
  await expect(page.getByTestId('variant-card')).toHaveCount(2);
  const copy = page.getByTestId('variant-name').nth(1);
  await expect(copy).toBeFocused();
  await expect(copy).toHaveValue(/Kopie/);
  await page.getByTestId('variant-name').nth(0).fill('klein');
  await copy.fill('gross');
  const parts = page.getByTestId('variant-parts-toggle').nth(1);
  if ((await parts.getAttribute('aria-expanded')) !== 'true') await parts.click();
  await page.getByTestId('variant-card').nth(1).getByTestId('part-quantity').fill('5');
  await save(page);
  await expect(page.getByTestId('variant-vk').nth(0)).toHaveValue('280');
  await expect(page.getByTestId('variant-vk').nth(1)).toHaveValue('700');
});

test('«+» neben dem Titel fügt direkt darunter ein, auch bei einer Variante', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await newArticle(page, 'Kabel');
  await page.getByTestId('variant-name').fill('1 m');
  await page.getByTestId('variant-add-below').click();
  await expect(page.getByTestId('variant-name').nth(1)).toBeFocused();
  await page.getByTestId('variant-name').nth(1).fill('5 m');
  await page.getByTestId('variant-add-below').first().click();
  await page.getByTestId('variant-name').nth(1).fill('3 m');
  for (const [i, n] of ['1 m', '3 m', '5 m'].entries()) await expect(page.getByTestId('variant-name').nth(i)).toHaveValue(n);
});

test('Umschalter: Tastatur, Rückfrage nur bei Verlust, Nummer und Preis bleiben', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await newArticle(page, 'Paket');
  const group = page.getByTestId('article-structure');
  await expect(group.getByRole('radio', { name: 'Mit Varianten' })).toBeChecked();
  await page.getByTestId('field-article-number').fill('P-77');
  await page.getByTestId('variant-vk').fill('50');
  await group.getByRole('radio', { name: 'Mit Varianten' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('[data-section="Stückliste"]')).toBeVisible();
  await expect(page.getByTestId('field-article-number')).toHaveValue('P-77');
  await expect(page.getByTestId('variant-vk')).toHaveValue('50');
  await group.getByText('Mit Varianten').click();
  await addVariant(page);
  await group.getByText('Mit Stückliste').click();
  await expect(page.getByText('Zu «Mit Stückliste» wechseln?')).toBeVisible();
  await page.getByRole('button', { name: 'Abbrechen' }).last().click();
  await expect(page.getByTestId('variant-card')).toHaveCount(2);
  await group.getByText('Mit Stückliste').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('variant-card')).toHaveCount(0);
  await expect(page.getByTestId('field-article-number')).toHaveValue('P-77');
  await expect(page.getByTestId('variant-vk')).toHaveValue('50');
});

test('Umwandeln: hin und zurück mit Rückfrage, ohne Stückliste gesperrt', async ({ page }) => {
  await boot(page, `articles/${HOSTING}?module=business`);
  await page.getByTestId('article-convert').click();
  await expect(page.getByRole('menuitem', { name: /In Stückliste umwandeln/ })).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Escape');
  await page.goto(`/#/articles/${WARTUNG}?module=business`);
  await expect(page.getByTestId('field-title')).toHaveValue('Wartung');
  await addComponent(page, /A-100 · Support-Stunde/, '1');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.getByTestId('article-convert').click();
  await page.getByRole('menuitem', { name: /In Stückliste umwandeln/ }).click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('article-shape')).toHaveText('Stückliste');
  await expect(page.getByTestId('field-article-number')).toHaveValue('A-120');
  await expect(page.getByTestId('article-part')).toHaveCount(1);
  await page.getByTestId('article-convert').click();
  await page.getByRole('menuitem', { name: 'In Artikel mit Varianten umwandeln' }).click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('article-shape')).toHaveCount(0);
  await expect(page.getByTestId('variant-card')).toHaveCount(1);
  await expect(page).toHaveURL(new RegExp(WARTUNG));
});

test('Verschachtelt: Artikel mit Stückliste ist wählbar, Kreise nicht; Preis zählt nichts doppelt', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await newArticle(page, 'PC Pro');
  await page.getByText('Mit Stückliste', { exact: true }).click();
  await addComponent(page, /A-110 · Managed Hosting/, '2');
  await save(page);
  const inner = page.url();
  await newArticle(page, 'Willkommenspaket');
  await page.getByText('Mit Stückliste', { exact: true }).click();
  await addComponent(page, /PC Pro/, '1');
  await addComponent(page, /A-100 · Support-Stunde/, '1');
  await expect(page.getByTestId('variant-vk')).toHaveValue('238');
  await save(page);
  // PC Pro steckt im Paket: Das Paket darf nicht in den PC
  await page.goto(inner);
  await expect(page.getByTestId('field-title')).toHaveValue('PC Pro');
  await page.getByRole('button', { name: 'Komponente hinzufügen' }).first().click();
  await page.getByTestId('article-part').last().getByRole('combobox').click();
  await expect(page.getByRole('option', { name: /Support-Stunde/ })).toBeVisible();
  await expect(page.getByRole('option', { name: /Willkommenspaket|PC Pro/ })).toHaveCount(0);
});

test('Beleg: Variante wechseln, mit und ohne geänderten Preis; verwendete Variante bleibt', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await tShirt(page);
  const article = page.url();
  const main = await number(page);
  await pickInReceipt(page, new RegExp(`${main}-01 · T-Shirt · S`));
  await page.getByTestId('position-quantity').fill('2');
  await expect(page.getByTestId('position-price')).toHaveValue('20');
  await switchTo(page, 'M');
  await expect(page.getByTestId('variant-switch')).toHaveCount(0);
  await expect(page.getByTestId('position-price')).toHaveValue('25');
  await expect(page.getByTestId('position-quantity')).toHaveValue('2');
  await expect(page.getByTestId('position-article-select')).toContainText(`${main}-02`);
  await page.getByTestId('position-price').fill('19');
  await switchTo(page, 'L');
  await page.getByTestId('variant-switch-keep').click();
  await expect(page.getByTestId('position-article-select')).toContainText(`${main}-03`);
  await expect(page.getByTestId('position-price')).toHaveValue('19');
  await switchTo(page, 'M');
  await page.getByTestId('variant-switch-take').click();
  await expect(page.getByTestId('position-price')).toHaveValue('25');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/receipts\/[0-9a-f-]{36}/);

  // Nummern gesperrt, M nicht löschbar: Die Meldung nennt die Fundstelle, die Variante bleibt
  await page.goto(article);
  await expect(page.getByTestId('field-article-number')).toBeDisabled();
  await page.getByTestId('variant-card').nth(1).getByLabel('Variante entfernen', { exact: true }).last().click();
  await expect(page.getByTestId('variant-card')).toHaveCount(2);
  await page.getByTestId('editor-save').click();
  await expect(page.getByText(/Setze stattdessen den Status auf «Ausgelaufen»/).first()).toBeVisible();
  await expect(page.getByTestId('variant-card')).toHaveCount(3);
});

test('Gesperrter Beleg: Variante lässt sich nicht wechseln', async ({ page }) => {
  mockOnly();
  await boot(page, 'articles?module=business');
  await tShirt(page);
  const main = await number(page);
  await pickInReceipt(page, new RegExp(`${main}-01`));
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/receipts\/[0-9a-f-]{36}/);
  // die heutige Sperre: Belege nur lesen
  await page.waitForTimeout(300); // der Mock schreibt seinen Stand verzögert
  await page.evaluate(() => sessionStorage.setItem('cmx.mock.controls.v1', JSON.stringify({ latency: 0, role: 'readonly' })));
  await page.reload();
  await expect(page.getByTestId('position-variant').getByRole('combobox')).toBeDisabled();
});

// Reiny 29.12.2026, Regel 167
test('Artikelliste: Varianten aufklappen, Suche nach einer Variante, Klick öffnet den Artikel bei ihr', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await tShirt(page);
  const main = await number(page);
  await page.goto('/#/articles?module=business');
  const row = page.getByTestId('row').filter({ hasText: main });
  await expect(row).toContainText(/ab\s*20[.,]00/);
  // einfache Artikel haben kein Dreieck, vor dem Aufklappen ist nichts zu sehen
  await expect(page.getByTestId('row').filter({ hasText: 'A-100' }).getByTestId('row-toggle')).toHaveCount(0);
  await expect(page.getByTestId('subrow')).toHaveCount(0);
  await row.getByTestId('row-toggle').click();
  await expect(page).toHaveURL(/#\/articles\?/);
  await expect(page.getByTestId('subrow')).toHaveCount(3);
  await expect(page.getByTestId('subrow').nth(1)).toContainText(`${main}-02`);
  await expect(page.getByTestId('subrow').nth(1)).toContainText(/25[.,]00/);
  await row.getByTestId('row-toggle').click();
  await expect(page.getByTestId('subrow')).toHaveCount(0);
  // alle auf, die Wahl bleibt nach dem Neuladen
  await page.getByTestId('tb-subrows').click();
  await expect(page.getByTestId('subrow').filter({ hasText: `${main}-03` })).toBeVisible();
  await page.waitForTimeout(300); // der Mock schreibt seinen Stand verzögert
  await page.reload();
  await expect(page.getByTestId('subrow').filter({ hasText: `${main}-03` })).toBeVisible();
  await page.getByTestId('tb-subrows').click();
  await expect(page.getByTestId('subrow')).toHaveCount(0);
  // Suche nach der Nummer einer Variante klappt den Treffer auf
  await page.getByTestId('filter-number').fill(`${main}-03`);
  await expect(page.getByTestId('subrow')).toHaveCount(3);
  await page.getByTestId('subrow').nth(2).getByRole('link', { name: 'L', exact: true }).click();
  await expect(page).toHaveURL(/articles\/[0-9a-f-]{36}\?.*variant=/);
  await expect(page.getByTestId('variant-card').nth(2)).toBeInViewport();
});

// Reiny 29.12.2026, Regel 168
test('Preisliste: CSV mit Rabatt für den Partner, PDF für Kunden, nie mit Einkaufspreis', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await tShirt(page);
  await page.getByTestId('variant-ek').first().fill('7.77');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  const main = await number(page);
  await page.goto('/#/articles?module=business');
  await page.getByTestId('filter-number').fill(main);
  await expect(page.getByTestId('row')).toHaveCount(1);
  await page.getByTestId('tb-price-list').click();
  const dialog = page.getByTestId('price-list');
  await expect(dialog.getByTestId('price-list-info')).toContainText('3 Preise');
  await dialog.getByTestId('price-list-discount').fill('100');
  await expect(dialog.getByTestId('price-list-create')).toBeDisabled();
  await dialog.getByTestId('price-list-discount').fill('10');
  const [csv] = await Promise.all([page.waitForEvent('download'), dialog.getByTestId('price-list-create').click()]);
  expect(csv.suggestedFilename()).toMatch(/^Preisliste-\d{4}-\d\d-\d\d\.csv$/);
  const text = await readFile(await csv.path(), 'utf8');
  expect(text).toMatch(/^\uFEFFArtikel-Nummer;Titel;Bezeichnung/);
  expect(text).toContain(`${main}-02;T-Shirt;M;`);
  expect(text).toContain('22.50');
  expect(text).not.toContain('7.77');
  await page.getByTestId('tb-price-list').click();
  await dialog.getByText('PDF für Kunden').click();
  const [popup] = await Promise.all([page.waitForEvent('popup'), dialog.getByTestId('price-list-create').click()]);
  await popup.close();
  await expect(dialog).toHaveCount(0);
});
