import { parseCsv, readZip } from '@cmx/contracts';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { boot, pickView, waitList } from './helpers';

/** Export und Import über die Knöpfe der Listen (Regeln 34 und 37); den Inhalt jedes Feldes prüft tests/server/portability.test.ts */
const LISTS: [resource: string, path: string][] = [
  ['contacts', 'contacts?module=business'], ['articles', 'articles?module=business'], ['receipts', 'receipts?module=business'], ['agreements', 'agreements?module=business'], ['budgetItems', 'budget?module=business'],
  ['transactions', 'payments?module=business&tab=transactions'], ['bankAccounts', 'payments?module=business&tab=accounts'], ['inventory', 'inventory?module=inventory'], ['devices', 'inventory-sets?module=inventory'],
  ['handovers', 'inventory-handovers?module=inventory'], ['projects', 'projects?module=projects'], ['tasks', 'tasks?module=projects'], ['timeEntries', 'time?module=projects'], ['tickets', 'tickets?module=tickets'],
  ['knowledge', 'knowledge?module=tickets'], ['servers', 'servers?module=server'], ['instances', 'instances?module=server'], ['snippets', 'snippets?module=server'], ['sshKeys', 'keys?module=server'],
];

async function exported(page: Page): Promise<{ path: string; name: string }> {
  const dl = page.waitForEvent('download');
  await page.getByTestId('tb-export').click();
  const d = await dl;
  return { path: (await d.path())!, name: d.suggestedFilename() };
}
/** Werte einer Spalte im Export */
async function column(file: { path: string; name: string }, col: string): Promise<string[]> {
  const bytes = readFileSync(file.path);
  const main = file.name.endsWith('.csv') ? bytes : (await readZip(new Uint8Array(bytes))).find((e) => !e.name.startsWith('manifest'))!.data;
  const [head, ...rows] = parseCsv(new TextDecoder().decode(main).replace(/^\uFEFF/, ''));
  if (!head) return []; // leere Liste
  const i = head.findIndex((h) => h.replace(/[:?].*$/, '') === col);
  return rows.map((r) => r[i]!).sort();
}

test('jede Liste: Knopf exportiert alles, dieselbe ZIP lässt sich wieder einspielen', async ({ page }) => {
  test.setTimeout(180_000);
  await boot(page, 'contacts?module=business');
  for (const [resource, path] of LISTS) {
    await page.goto(`/#/${path}`);
    await waitList(page);
    await expect(page.getByTestId('tb-export'), resource).toHaveAccessibleName('Exportieren (ZIP): alle');
    const file = await exported(page);
    expect(file.name).toMatch(new RegExp(`^cmx-${resource}-`));
    const count = (await column(file, 'id')).length;
    await page.getByTestId('tb-import').click();
    // auch bei den Kontakten: ZIP direkt ablegen, ohne vorher das Format umzustellen
    await page.locator('section[aria-label*="importieren"] input[type=file]').first().setInputFiles(file.path);
    if (count) {
      await expect(page.getByTestId('import-preview'), resource).toContainText(`${count} bereits vorhanden`);
      await page.getByText('Mit der Sicherung überschreiben').click();
    }
    await page.getByTestId('import-run').click();
    await expect(page.getByText(`0 neu, ${count} überschrieben, 0 übersprungen`, { exact: false }).first(), resource).toBeVisible();
    await expect(page.getByTestId('import-preview')).toHaveCount(0);
    await expect(page.getByTestId('import-report'), resource).toHaveCount(0);
  }
});

test('Umfang: Markierte nur innerhalb des Filters, Filter mit ODER und Bestand', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  // Markierung bleibt beim Filtern stehen, exportiert wird nur, was zum Filter passt
  await page.getByRole('checkbox', { name: 'Kim Berger auswählen' }).check({ force: true });
  await page.getByRole('checkbox', { name: 'Alex Sommer auswählen' }).check({ force: true });
  await page.getByTestId('filter-name').fill('Berg');
  await expect(page.getByTestId('row').filter({ hasNotText: 'Berg' })).toHaveCount(0);
  expect(await column(await exported(page), 'displayName')).toEqual(['Kim Berger']);
  await page.getByTestId('filter-name').fill('Bergwerk');
  await expect(page.getByTestId('row').filter({ hasNotText: 'Bergwerk' })).toHaveCount(0);
  await page.getByTestId('tb-export').click();
  await expect(page.getByText('Keiner der markierten Einträge passt zum Filter.', { exact: false })).toBeVisible();

  await page.goto('/#/contacts?module=business');
  await page.reload();
  await waitList(page);
  await page.getByTestId('filter-name').fill('Bergwerk');
  await page.getByTestId('filter-email').fill('atelier');
  await page.getByTestId('tb-filter-mode').click();
  await expect(page.getByTestId('tb-filter-mode')).toHaveText('Mindestens eine Bedingung (ODER)');
  await expect(page.getByRole('row', { name: /Bergwerk Studio/ })).toHaveCount(1);
  const shown = await page.getByTestId('row').count();
  const names = await column(await exported(page), 'displayName');
  expect(names).toHaveLength(shown);
  expect(names).toContain('Bergwerk Studio');
  expect(names).toContain('Alex Sommer');

  await page.goto('/#/tasks?module=projects');
  await waitList(page);
  await expect(page.getByTestId('row').first()).toBeVisible();
  const active = await page.getByTestId('row').count();
  await page.getByTestId('row').first().locator('button[aria-label^="Aktionen für"]').click();
  await page.getByRole('menuitem', { name: 'Archivieren' }).click();
  await expect(page.getByTestId('row')).toHaveCount(active - 1);
  await page.getByTestId('filter-__stock').selectOption('archived');
  await expect(page.getByTestId('row')).toHaveCount(1);
  expect(await column(await exported(page), 'archived')).toEqual(['true']);

  // Suche auf der Seite «Dateien»: Name wie Inhalt
  await page.goto('/#/files?module=files');
  await waitList(page);
  await page.getByTestId('files-search').fill('Checkliste');
  for (const _ of ['Name', 'Inhalt']) {
    await expect(page.getByTestId('row')).toHaveCount(1);
    await expect(page.getByTestId('tb-export')).toHaveAccessibleName(/gefilterte$/);
    expect(await column(await exported(page), 'name')).toEqual(['Checkliste.pdf']);
    await page.getByTestId('files-search-content').click();
    await waitList(page);
  }
});

test('Kanban und Zeitleiste zeigen und exportieren dasselbe wie die gefilterte Liste', async ({ page }) => {
  await boot(page, 'projects?module=projects');
  await waitList(page);
  await expect(page.getByTestId('row').first()).toBeVisible();
  const active = await page.getByTestId('row').count();
  await page.getByTestId('row').first().locator('button[aria-label^="Aktionen für"]').click();
  await page.getByRole('menuitem', { name: 'Archivieren' }).click();
  await expect(page.getByTestId('row')).toHaveCount(active - 1);
  await page.getByTestId('filter-__stock').selectOption('archived');
  await expect(page.getByTestId('row')).toHaveCount(1);
  const [name] = await column(await exported(page), 'name');
  await pickView(page, 'Kanban');
  await expect(page.getByTestId('kanban-card')).toHaveCount(1);
  await expect(page.getByTestId('kanban-card')).toContainText(name!);
  await expect(page.getByTestId('tb-export')).toHaveAccessibleName('Exportieren (ZIP): gefilterte');
  expect(await column(await exported(page), 'name')).toEqual([name]);
  await pickView(page, 'Zeitleiste');
  expect(await column(await exported(page), 'name')).toEqual([name]);
});

test('nur Leserecht: weder Export noch Import', async ({ page }) => {
  await boot(page, 'snippets?module=server', { role: 'readonly' });
  await waitList(page);
  await expect(page.getByTestId('row').first()).toBeVisible();
  for (const id of ['tb-export', 'tb-import']) for (const b of await page.getByTestId(id).all()) await expect(b).toBeDisabled();
});
