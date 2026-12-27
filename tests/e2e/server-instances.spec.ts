import { expect, test, type Page, type Locator } from '@playwright/test';
import { BACKEND, boot, mockOnly, selectOption } from './helpers';

/** 27.12.2026 (Regel 149): Instanzen direkt am Server zuordnen und lösen; betriebene Websites bleiben an ihrem Server. */
const STAGING = '00000000-0007-4000-8000-000000000005';
const card = (page: Page) => page.getByTestId('server-editor').locator('[data-section="Instanzen"]');
const row = (page: Page, name: string) => card(page).getByTestId('server-instance').filter({ hasText: name });
/** Die Zeile nennt unter dem Namen Domain und bisherigen Server, darum nicht exakt */
const pick = (page: Page, name: string) => page.getByRole('option', { name: new RegExp(`^${name}`) }).click();
const openAssign = (page: Page) => card(page).getByLabel('Instanz zuordnen').first().click();

test('Server: Instanz lösen und zuordnen, vom anderen Server erst nach Rückfrage, offene Eingaben bleiben', async ({ page }) => {
  await boot(page, `servers/${STAGING}?module=server`);
  await expect(row(page, 'Website Staging')).toBeVisible();
  await page.getByTestId('field-name').fill('Noch nicht gespeichert');

  await row(page, 'Website Staging').getByTestId('server-instance-release').click();
  await expect(card(page)).toContainText('Keine Instanzen auf diesem Server.');
  // gelöst, nicht gelöscht: ohne Server direkt wieder zuordnen
  await openAssign(page);
  await pick(page, 'Website Staging');
  await expect(row(page, 'Website Staging')).toBeVisible();
  await expect(card(page).getByTestId('server-instance-assign')).toHaveCount(0);

  // gehört zu einem anderen Server: Rückfrage, Abbrechen ändert nichts
  await openAssign(page);
  await pick(page, 'Bildarchiv');
  const dlg = page.getByTestId('confirm-dialog');
  await expect(dlg).toContainText('„Bildarchiv“ ist');
  await dlg.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(row(page, 'Bildarchiv')).toHaveCount(0);
  await card(page).getByTestId('server-instance-assign').getByRole('combobox').fill('Bild');
  await pick(page, 'Bildarchiv');
  await dlg.getByTestId('confirm-ok').click();
  await expect(row(page, 'Bildarchiv')).toBeVisible();
  await expect(page.getByTestId('field-name')).toHaveValue('Noch nicht gespeichert');
});

test('Server: „Instanz hinzufügen“ öffnet eine neue Instanz mit Name und Server im neuen Tab', async ({ page }) => {
  await boot(page, `servers/${STAGING}?module=server`);
  await expect(page.getByTestId('field-name')).toHaveValue(/.+/);
  const serverName = await page.getByTestId('field-name').inputValue();
  await openAssign(page);
  await card(page).getByTestId('server-instance-assign').getByRole('combobox').fill('Neue Website');
  const [tab] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('option', { name: 'Instanz hinzufügen' }).click()]);
  await expect(tab.getByTestId('field-name')).toHaveValue('Neue Website');
  await expect(tab.getByTestId('field-server')).toContainText(serverName);
  if (!BACKEND) return; // Der Mock speichert je Tab
  await tab.getByTestId('editor-save').click();
  await expect(tab.getByText('Gespeichert').first()).toBeVisible();
  await tab.close();
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(row(page, 'Neue Website')).toBeVisible();
});

/** Karten darüber laden nach und verschieben den Knopf: warten, bis er eine Sekunde am selben Ort steht, erst dann (einmal) klicken */
async function settled(target: Locator) {
  let last = '';
  let since = Date.now();
  await expect.poll(async () => {
    const now = JSON.stringify(await target.evaluate((e) => { const r = e.getBoundingClientRect(); return [r.top + (e.closest('main')?.scrollTop ?? 0), r.left]; }));
    if (now !== last) [last, since] = [now, Date.now()];
    return Date.now() - since;
  }, { intervals: [100], timeout: 15_000 }).toBeGreaterThan(1_000);
}

test('Betriebene Website: Server fest in Instanz und Server, nach „Vom Server entfernen“ wieder frei', async ({ page }) => {
  mockOnly();
  await boot(page, 'instances/new?module=server');
  await page.getByTestId('field-name').fill('Website Kunde');
  await selectOption(page, 'field-application', 'Astro');
  await selectOption(page, 'field-server', 'Bergwerk Apps');
  await page.getByTestId('field-domain').fill('kunde.example.ch');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/#\/instances\/[0-9a-f-]+/);
  const url = page.url();
  const server = page.getByTestId('field-server').getByRole('combobox');
  await expect(server).toBeEnabled();
  const hosting = page.getByTestId('instance-hosting');
  await settled(hosting.getByTestId('instance-provision'));
  await hosting.getByTestId('instance-provision').click();
  await expect(server).toBeDisabled();
  await expect(page.getByTestId('server-fixed')).toContainText('zieht durch eine andere Zuordnung nicht um');
  await expect(hosting.getByTestId('hosting-step-proxy')).toHaveAttribute('data-state', 'ok', { timeout: 30_000 });

  // am eigenen Server kein Lösen, an einem anderen nicht wählbar
  await page.goto('/#/servers/00000000-0007-4000-8000-000000000002?module=server');
  await expect(row(page, 'Website Kunde')).toBeVisible();
  await expect(row(page, 'Website Kunde').getByTestId('server-instance-release')).toHaveCount(0);
  await page.goto(`/#/servers/${STAGING}?module=server`);
  await expect(row(page, 'Website Staging')).toBeVisible();
  await openAssign(page);
  await pick(page, 'Website Kunde');
  await expect(card(page)).toContainText('Website Kunde: Die Website läuft auf ihrem Server');
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0);

  await page.goto(url);
  await settled(hosting.getByTestId('instance-remove'));
  await hosting.getByTestId('instance-remove').click();
  await page.getByTestId('instance-remove-confirm').fill('kunde.example.ch');
  await page.getByTestId('instance-remove-run').click();
  await expect(server).toBeEnabled({ timeout: 30_000 });
});
