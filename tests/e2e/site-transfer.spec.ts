import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { BACKEND, boot, selectOption } from './helpers';

/** Website exportieren und importieren (Regel 134): genau zwei Bedienelemente, nur für die Administration */
const PW = 'ein langes Kennwort';

async function newSite(page: Page, type: 'Astro' | 'WordPress', domain: string) {
  await boot(page, 'instances/new?module=server');
  await page.getByTestId('field-name').fill('Kunde AG');
  await selectOption(page, 'field-application', type);
  await selectOption(page, 'field-server', 'Bergwerk Apps');
  await page.getByTestId('field-domain').fill(domain);
  await expect(page.getByTestId('instance-site-export')).toHaveCount(0);
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/#\/instances\/[0-9a-f-]{36}/);
}
const importMenu = async (page: Page) => {
  await page.goto('/#/instances?module=server');
  await page.getByTestId('page-add-menu').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('menuitem', { name: 'Website importieren …' }).click();
  return chooser;
};

test('Exportieren: Kennwort zweimal, Fortschritt, Datei; Importieren: falsches Kennwort, dann weiter in der neuen Instanz', async ({ page }) => {
  await newSite(page, 'WordPress', 'blog.kunde.example.ch');
  await page.getByTestId('instance-site-export').click();
  const dlg = page.getByTestId('site-export-dialog');
  await dlg.getByTestId('site-export-password').fill('kurz');
  await dlg.getByTestId('site-export-run').click();
  await expect(dlg).toContainText('Mindestens 12 Zeichen.');
  await dlg.getByTestId('site-export-password').fill(PW);
  await dlg.getByTestId('site-export-repeat').fill(PW + 'x');
  await dlg.getByTestId('site-export-run').click();
  await expect(dlg).toContainText('Die beiden Kennwörter stimmen nicht überein.');
  await dlg.getByTestId('site-export-repeat').fill(PW);
  await dlg.getByTestId('site-export-run').click();
  if (BACKEND) {
    // Testserver ohne Termix: klare Meldung statt eines hängenden Dialogs
    await expect(dlg.locator('p.text-\\[var\\(--danger\\)\\]')).toBeVisible();
    await dlg.getByRole('button', { name: 'Abbrechen' }).click();
    await (await importMenu(page)).setFiles({ name: 'website.cmxsite', mimeType: 'application/octet-stream', buffer: Buffer.from('PK etwas ganz anderes, lang genug für den Kopf') });
    const imp = page.getByTestId('site-import-dialog');
    await imp.getByTestId('site-import-password').fill(PW);
    await expect(imp.getByTestId('site-import-server')).toContainText('Bergwerk Apps');
    await imp.getByTestId('site-import-run').click();
    await expect(imp.getByTestId('site-import-error')).toContainText('keine Export-Datei');
    return;
  }
  await expect(dlg.getByTestId('site-export-running')).toBeVisible();
  // schliessen bricht nichts ab
  await dlg.getByRole('button', { name: 'Schliessen' }).last().click();
  await page.getByTestId('instance-site-export').click();
  await expect(dlg.getByTestId('site-export-ready')).toContainText('blog.kunde.example.ch 2026-11-26.cmxsite ist bereit');
  const wait = page.waitForEvent('download');
  await dlg.getByTestId('site-export-download').click();
  const d = await wait;
  expect(d.suggestedFilename()).toBe('blog.kunde.example.ch 2026-11-26.cmxsite');
  const text = readFileSync(await d.path(), 'utf8');
  await dlg.getByRole('button', { name: 'Schliessen' }).last().click();

  // im selben CMX One gibt es die Domain schon
  await (await importMenu(page)).setFiles({ name: d.suggestedFilename(), mimeType: 'application/octet-stream', buffer: Buffer.from(text) });
  const imp = page.getByTestId('site-import-dialog');
  await expect(imp.getByTestId('site-import-name')).toContainText('blog.kunde.example.ch 2026-11-26.cmxsite');
  await expect(imp.getByTestId('site-import-server')).toContainText('Bergwerk Apps');
  await expect(imp.getByTestId('site-import-run')).toBeDisabled();
  await imp.getByTestId('site-import-password').fill(PW);
  await imp.getByTestId('site-import-run').click();
  await expect(imp.getByTestId('site-import-error')).toContainText('gibt es in diesem CMX One schon');
  await imp.getByRole('button', { name: 'Abbrechen' }).click();

  await (await importMenu(page)).setFiles({ name: 'neu.cmxsite', mimeType: 'application/octet-stream', buffer: Buffer.from(text.replaceAll('blog.kunde.example.ch', 'neu.kunde.example.ch')) });
  await imp.getByTestId('site-import-password').fill('falsches Kennwort');
  await imp.getByTestId('site-import-run').click();
  await expect(imp).toContainText('Kennwort prüfen.');
  await imp.getByTestId('site-import-password').fill(PW);
  await imp.getByTestId('site-import-run').click();
  await expect(page).toHaveURL(/#\/instances\/[0-9a-f-]{36}/);
  await expect(page.getByTestId('field-domain')).toHaveValue('neu.kunde.example.ch');
  const card = page.getByTestId('instance-hosting');
  await expect(card.getByTestId('hosting-step-fetch')).toHaveAttribute('data-state', 'ok', { timeout: 20_000 });
  await expect(card.getByTestId('hosting-step-proxy')).toHaveAttribute('data-state', 'ok', { timeout: 20_000 });
});

test('Ohne Administration gibt es keines der beiden Bedienelemente', async ({ page }) => {
  await boot(page, 'instances?module=server', { role: 'member' });
  await expect(page.getByTestId('page-add')).toBeVisible();
  await page.getByTestId('page-add').click();
  await expect(page).toHaveURL(/#\/instances\/new/);
  await expect(page.getByText('Website importieren …')).toHaveCount(0);
});
