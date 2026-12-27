import { expect, test } from '@playwright/test';
import { BACKEND, backendSql, boot } from './helpers';

const ARTICLE = (n: number) => `00000000-0004-4000-8000-00000000000${n}`;

/** 27.12.2026: Artikel ohne Nummer fehlten in der Auswahl („Keine Treffer“). */
test('Artikelauswahl: alle Artikel ohne Eingabe, Suche über den Titel, archivierte fehlen', async ({ page }) => {
  await boot(page, `articles/${ARTICLE(2)}?module=business`);
  // Altbestand ohne Nummer: in der Maske vergibt CMX One neu immer eine (Regel 147)
  if (BACKEND) {
    await backendSql('UPDATE article_variant SET number = $2 WHERE article_id = $1', [ARTICLE(2), '']);
    await backendSql('UPDATE article SET number = $2 WHERE id = $1', [ARTICLE(2), '']);
  } else {
    await page.getByTestId('theme-toggle').click(); // erst eine gespeicherte Änderung legt den Stand im Browser ab
    await expect.poll(() => page.evaluate(() => !!sessionStorage.getItem('cmx.mock.state.v3'))).toBe(true);
    await page.evaluate((id) => {
      const st = JSON.parse(sessionStorage.getItem('cmx.mock.state.v3')!);
      const a = st.collections.articles.find((x: { id: string }) => x.id === id);
      a.number = a.variants[0].number = '';
      sessionStorage.setItem('cmx.mock.state.v3', JSON.stringify(st));
    }, ARTICLE(2));
  }
  await page.reload();
  await page.goto(`/#/articles/${ARTICLE(3)}?module=business`);
  await expect(page.getByTestId('field-article-number')).toHaveValue('A-120');
  await page.getByTestId('article-archive').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByText('Archiviert', { exact: true }).first()).toBeVisible();

  await page.goto('/#/receipts/new?module=business');
  await page.getByTestId('add-position').click();
  await page.getByRole('menuitem', { name: 'Artikel', exact: true }).click();
  const position = page.getByTestId('position-article');
  const field = position.getByTestId('position-article-select');
  await field.getByRole('combobox').click();
  await expect(page.getByRole('option')).toHaveText(['A-110 · Managed Hosting', 'Support-Stunde', 'Artikel hinzufügen']);
  await field.getByRole('combobox').fill('support');
  await expect(page.getByRole('option')).toHaveText(['Support-Stunde', /Artikel hinzufügen/]);
  await page.getByRole('option').first().click();
  await expect(field.getByTestId('creatable-value')).toHaveText('Support-Stunde');
  await expect(position.getByTestId('position-price')).toHaveValue(/140/);
  await expect(position.getByTestId('position-unit')).toHaveValue('Stunde');

  // Kundenserver lassen sich wählen
  await page.getByTestId('add-position').click();
  await page.getByRole('menuitem', { name: 'Server', exact: true }).click();
  const server = page.getByTestId('position-server-select');
  await server.getByRole('combobox').click();
  await page.getByRole('option', { name: 'Atelier Web' }).click();
  await expect(server.getByTestId('creatable-value')).toHaveText('Atelier Web');

  // dieselbe Auswahl bei erfassten Leistungen
  await page.goto('/#/tasks/00000000-000d-4000-8000-000000000001?module=projects');
  await page.getByTestId('confirm-ok').click(); // der offene Beleg wird verworfen
  await page.locator('[data-section="Artikel"]').getByRole('button', { name: 'Artikel erfassen' }).first().click();
  await page.getByTestId('work-item-article').getByRole('combobox').click();
  await page.getByRole('option', { name: 'Support-Stunde', exact: true }).click();
  await expect(page.getByTestId('work-item-title')).toHaveValue('Support-Stunde');
  await expect(page.getByTestId('work-item-price')).toHaveValue(/140/);
});
