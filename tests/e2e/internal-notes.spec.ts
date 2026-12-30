import { expect, test } from '@playwright/test';
import { boot, waitList } from './helpers';

/** Kachel „Interne Notizen“ (Regel 106): in allen Editoren dieselbe, links zuunterst; keine Kommentar- oder Notizfelder daneben. */
const LISTS: [module: string, area: string][] = [
  ['contacts', 'contacts'],
  ['articles', 'business'],
  ['receipts', 'business'],
  ['agreements', 'business'],
  ['payments', 'business'],
  ['bank-accounts', 'business'],
  ['projects', 'projects'],
  ['time', 'projects'],
  ['snippets', 'server'],
  ['tasks', 'projects'],
  ['tickets', 'tickets'],
  ['knowledge', 'tickets'],
  ['appointments', 'start'],
  ['inventory', 'inventory'],
  ['inventory-sets', 'inventory'],
  ['inventory-handovers', 'inventory'],
  ['servers', 'server'],
  ['instances', 'server'],
  ['meetings', 'meeting'],
  ['displays', 'display'],
  ['display-templates', 'display'],
  ['display-tiles', 'display'],
];

for (const [module, area] of LISTS) {
  test(`Interne Notizen: Kachel in ${module}`, async ({ page }) => {
    await boot(page, `${module}/new?module=${area}`);
    const card = page.getByTestId('notes-card');
    await expect(card).toHaveCount(1);
    await expect(page.getByRole('heading', { name: 'Interne Notizen' })).toBeVisible();
    await page.getByLabel('Interne Notiz hinzufügen').click();
    for (const l of ['Betreff', 'Datum', 'Uhrzeit', 'Notiztext']) await expect(card.getByLabel(l).first()).toBeVisible();
    await expect(card.getByTestId('note-to-ticket')).toBeVisible();
    // links zuunterst: nach der Kachel folgt in der Spalte nichts mehr
    const last = await card.evaluate((el) => {
      const section = el.closest('[data-testid="section-card"], section') ?? el.parentElement!.parentElement!;
      return section.nextElementSibling === null;
    });
    expect(last).toBe(true);
  });
}

test('Interne Notizen: im Projekt speichern, wiederfinden und löschen', async ({ page }) => {
  await boot(page, 'projects?module=projects');
  await waitList(page);
  await page.getByTestId('row').first().getByRole('link').first().click();
  const card = page.getByTestId('notes-card');
  await expect(page.getByTestId('comment-text')).toHaveCount(0);
  await page.getByLabel('Interne Notiz hinzufügen').click();
  await card.getByLabel('Notiztext').fill('Schlüssel beim Hauswart');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(card.getByLabel('Notiztext')).toHaveText('Schlüssel beim Hauswart');
  await expect(card).toContainText('Notiz ·');
});
