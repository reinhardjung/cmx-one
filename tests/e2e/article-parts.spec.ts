import { expect, test, type Page } from '@playwright/test';
import { boot, FIXED_NOW } from './helpers';

const addPart = async (page: Page, article: string, quantity: string) => {
  await page.getByRole('button', { name: 'Komponente hinzufügen' }).first().click();
  const row = page.getByTestId('article-part').last();
  await row.getByRole('combobox').click();
  await page.getByRole('option', { name: article }).click();
  await row.getByTestId('part-quantity').fill(quantity);
};

/** Reiny 27.12.2026, Regel 147 */
test('Stückliste: Artikel aus Teilen, im Beleg aufklappen und anpassen, Materialliste', async ({ page }) => {
  await boot(page, 'articles/new?module=business');
  await page.getByTestId('field-title').fill('Arbeitsplatz einrichten');
  await page.getByText('Mit Stückliste', { exact: true }).click();
  await expect(page.locator('[data-section="Stückliste"]')).not.toContainText('Variante');
  await page.getByTestId('field-article-number').fill('A-200');
  // ohne Komponente lässt sich nicht speichern, der Grund steht in der Karte
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('article-parts-error')).toBeVisible();
  await addPart(page, 'A-110 · Managed Hosting', '1');
  await addPart(page, 'A-100 · Support-Stunde', '2');
  // 49 + 2 × 140; die Preisfelder füllen sich und sind gesperrt
  await expect(page.getByTestId('article-parts-sum')).toContainText('329.00');
  await expect(page.getByTestId('variant-vk')).toHaveValue('329');
  await expect(page.getByTestId('variant-vk')).toHaveAttribute('readonly', '');

  // Reihenfolge mit der Tastatur
  await page.getByTestId('part-handle').nth(1).focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('part-quantity').first()).toHaveValue('2');

  // fester Preis: VK von Hand, zurück auf gerechnet
  await page.getByText('Fester Preis').click();
  await page.getByTestId('variant-vk').fill('300');
  await expect(page.getByTestId('variant-vk')).toHaveValue('300');
  await page.getByText('Aus den Teilen gerechnet').click();
  await expect(page.getByTestId('variant-vk')).toHaveValue('329');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/articles\/[0-9a-f-]{36}/);

  await expect(page.getByTestId('article-shape')).toHaveText('Stückliste');
  await expect(page.getByTestId('article-structure')).toHaveCount(0);

  // der Artikel selbst steht nicht zur Wahl (Kreis)
  await page.getByRole('button', { name: 'Komponente hinzufügen' }).first().click();
  await page.getByTestId('article-part').last().getByRole('combobox').click();
  await expect(page.getByRole('option').first()).toBeVisible();
  await expect(page.getByRole('option', { name: /Arbeitsplatz einrichten/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByTestId('part-remove').last().click();

  await page.goto('/#/receipts/new?module=business');
  await expect(page.getByTestId('receipt-pdf')).toBeVisible();
  await expect(page.getByTestId('receipt-material')).toHaveCount(0);
  await page.getByTestId('add-position').click();
  await page.getByRole('menuitem', { name: 'Artikel', exact: true }).click();
  const position = page.getByTestId('position-article');
  await position.getByTestId('position-article-select').getByRole('combobox').click();
  await page.getByRole('option', { name: 'A-200 · Arbeitsplatz einrichten' }).click();
  await position.getByTestId('position-quantity').fill('3');
  await expect(position.getByTestId('position-total')).toHaveValue('987.00');
  const toggle = position.getByTestId('position-parts-toggle');
  await expect(toggle).toContainText('Stückliste · 2 Teile');
  await expect(toggle).toContainText('nur intern');
  await expect(position.getByTestId('position-part')).toHaveCount(0);
  await toggle.click();
  await expect(position.getByTestId('position-part').first()).toContainText('Support-Stunde');
  await position.getByTestId('position-part-quantity').first().fill('2.5');
  await expect(position.getByTestId('position-part').first()).toContainText('(Artikel: 2)');
  await expect(position.getByTestId('position-part').first()).toContainText('7.5');
  await expect(position.getByTestId('position-price')).toHaveValue('399');
  await position.getByText('Teile auf dem Beleg aufführen (ohne Preise)').click();
  await expect(toggle).not.toContainText('nur intern');
  await expect(page.getByTestId('receipt-material')).toBeVisible();
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/receipts\/[0-9a-f-]{36}/);
  await page.reload();
  await expect(page.getByTestId('position-price')).toHaveValue('399');
  await page.getByTestId('position-parts-toggle').click();
  await expect(page.getByTestId('position-part-quantity').first()).toHaveValue('2.5');
  await expect(page.getByRole('checkbox', { name: /Teile auf dem Beleg/ })).toBeChecked();
});

test('Stückliste: «Beleg erstellen» übernimmt die Teile; leere Zeile meldet sich beim Speichern', async ({ page }) => {
  await boot(page, 'articles/00000000-0004-4000-8000-000000000003?module=business');
  await page.getByRole('button', { name: 'Komponente hinzufügen' }).first().click();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Bitte einen Artikel aus der Liste wählen.').first()).toBeVisible();
  await page.getByTestId('part-remove').click();
  await addPart(page, 'A-100 · Support-Stunde', '1');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.getByTestId('article-create-receipt').click();
  await expect(page.getByTestId('position-parts-toggle')).toContainText('Stückliste · 1 Teil');
  await expect(page.getByTestId('position-price')).toHaveValue('140');
});

const SUPPORT = '00000000-0004-4000-8000-000000000002'; // A-100
const HOSTING = '00000000-0004-4000-8000-000000000001'; // A-110
const WARTUNG = '00000000-0004-4000-8000-000000000003'; // A-120

/** Reiny 27.12.2026: Löschen führt zur Stückliste, in der der Artikel steckt, und danach zurück */
test('Stückliste: Löschen eines verwendeten Artikels führt zur Fundstelle und zurück', async ({ page }) => {
  await boot(page, `articles/${WARTUNG}?module=business`);
  await addPart(page, 'A-100 · Support-Stunde', '1');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();

  // eine Fundstelle: direkt dorthin
  await page.goto(`/#/articles/${SUPPORT}?module=business`);
  await page.getByTestId('article-trash').click();
  await expect(page).toHaveURL(new RegExp(`articles/${WARTUNG}`));
  const note = page.getByTestId('part-removing');
  await expect(note).toBeInViewport();
  await expect(note).toContainText('«Support-Stunde» lässt sich erst löschen');
  // der Pfeil führt zum Artikel statt zur Liste
  await page.getByRole('button', { name: 'Zurück zur Liste' }).click();
  await expect(page).toHaveURL(new RegExp(`articles/${SUPPORT}`));

  // zwei Fundstellen: Liste zum Anklicken
  await page.goto(`/#/articles/${HOSTING}?module=business`);
  await addPart(page, 'A-100 · Support-Stunde', '1');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.goto(`/#/articles/${SUPPORT}?module=business`);
  await page.getByTestId('article-trash').click();
  await expect(page.getByTestId('part-in-use-link')).toHaveText(['Managed Hosting', 'Wartung']);
  await page.getByTestId('part-in-use-link').first().click();
  await expect(note).toBeVisible();
  await page.getByTestId('part-remove').click();
  await page.getByTestId('editor-save').click();
  await expect(note).toContainText('ist hier entfernt');
  await page.getByTestId('part-removing-back').click();
  await expect(page.getByTestId('field-title')).toHaveValue('Support-Stunde');

  // noch eine Fundstelle; ungespeichert entfernt fragt der Rückweg nach (die Rückfrage ruht kurz nach dem Speichern, darum die Uhr weiterstellen)
  await page.clock.setFixedTime(new Date(FIXED_NOW.getTime() + 60_000));
  await page.getByTestId('article-trash').click();
  await expect(page).toHaveURL(new RegExp(`articles/${WARTUNG}`));
  await page.getByTestId('part-remove').click();
  await page.getByTestId('part-removing-back').click();
  await page.getByRole('button', { name: 'Speichern und verlassen' }).click();
  await expect(page.getByTestId('field-title')).toHaveValue('Support-Stunde');
  await page.getByTestId('article-trash').click();
  await expect(page).toHaveURL(/articles\?/);
  await expect(page.getByText('Managed Hosting').first()).toBeVisible();
  await expect(page.getByText('Support-Stunde')).toHaveCount(0);
});

test('Stückliste: Löschen aus der Liste nennt die Fundstellen; mit dem Artikel zusammen geht es', async ({ page }) => {
  await boot(page, `articles/${WARTUNG}?module=business`);
  await addPart(page, 'A-100 · Support-Stunde', '1');
  await addPart(page, 'A-110 · Managed Hosting', '1');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.goto('/#/articles?module=business');
  const mark = async (name: string) => page.getByRole('row', { name: new RegExp(name) }).getByRole('checkbox').first().click({ force: true });
  const removeMarked = async () => {
    await page.getByTestId('delete-selected').click();
    await page.getByTestId('confirm-ok').click();
  };
  await mark('Support-Stunde');
  await mark('Managed Hosting');
  await removeMarked();
  await expect(page.getByTestId('part-in-use')).toContainText('«Managed Hosting» steckt in');
  await expect(page.getByTestId('part-in-use-link')).toHaveText(['Wartung', 'Wartung']);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('part-in-use')).toHaveCount(0); // sonst trifft der Klick noch das schliessende Fenster
  await mark('Wartung');
  await removeMarked();
  await expect(page.getByText('3 Einträge in den Papierkorb verschoben')).toBeVisible();
  await expect(page.getByTestId('part-in-use')).toHaveCount(0);
});
