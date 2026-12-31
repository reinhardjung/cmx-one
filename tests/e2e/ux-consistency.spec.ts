import { expect, test, type Page } from '@playwright/test';
import { boot, waitList } from './helpers';

/** Prüfung aller Masken vom 30.12.2026 (Regel 178): gleiche Köpfe, nichts abgeschnitten, kein stilles Speichern bei falschem Datum. */

test.describe('Ungültiges Datum', () => {
  const invalid = async (page: Page) => {
    await boot(page, 'time/new?module=projects');
    const date = page.getByTestId('time-date');
    await date.fill('31.02.2026');
    return date;
  };

  test('wird nicht gespeichert, die Meldung nennt das Feld', async ({ page }) => {
    const date = await invalid(page);
    await page.getByTestId('editor-save').click();
    await expect(page.getByText('Bitte prüfen: Datum.')).toBeVisible();
    await expect(page.getByText('Gespeichert', { exact: true })).toHaveCount(0);
    await expect(date).toHaveValue('31.02.2026');
    await expect(date).toBeFocused();
    await expect(page).toHaveURL(/time\/new/);
  });

  test('auch nicht mit Cmd/Ctrl+Enter', async ({ page }) => {
    await invalid(page);
    await page.keyboard.press('Control+Enter');
    await expect(page.getByText('Bitte prüfen: Datum.')).toBeVisible();
    await expect(page).toHaveURL(/time\/new/);
  });

  test('„Speichern und verlassen“ bleibt im Editor', async ({ page }) => {
    await boot(page, 'tasks/new?module=projects');
    await page.getByTestId('task-title').fill('Falsches Datum');
    await page.locator('main input[placeholder="TT.MM.JJJJ"]').first().fill('31.02.2026');
    await page.getByTestId('editor-back').click();
    await page.getByTestId('leave-save').click();
    await expect(page.getByText(/^Bitte prüfen: /)).toBeVisible();
    await expect(page).toHaveURL(/tasks\/new/);
  });

  test('„Abbrechen“ setzt das Feld zurück', async ({ page }) => {
    await boot(page, 'tasks?module=projects');
    await waitList(page);
    await page.getByTestId('row').first().click();
    // erst im Editor suchen: Die Liste hat dieselben Datumsfelder im Tabellenkopf und steht noch einen Moment da
    const date = page.getByTestId('task-editor').locator('input[placeholder="TT.MM.JJJJ"]').first();
    const before = await date.inputValue();
    await date.fill('31.02.2026');
    await page.getByTestId('task-title').fill('Geändert');
    await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
    await expect(date).toHaveValue(before);
    await expect(page.getByText(/Ungültiges Datum/)).toHaveCount(0);
  });

  test('gilt auch neben der Dateiliste', async ({ page }) => {
    await boot(page, 'files?module=business');
    await waitList(page);
    await page.getByTestId('row').first().click();
    await page.getByTestId('file-document-date').fill('31.02.2026');
    await page.getByRole('button', { name: 'Speichern', exact: true }).click();
    await expect(page.getByText('Bitte prüfen: Dokumentdatum.')).toBeVisible();
  });
});

test.describe('Am Handy ist nichts abgeschnitten', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  for (const path of ['instances/00000000-000a-4000-8000-000000000007?module=server', 'backup?module=system', 'system-updates?module=system', 'inventory-scan?module=inventory', 'inventory-usage?module=inventory', 'inventory/new?module=inventory', 'servers/new?module=server'])
    test(path.split('?')[0]!, async ({ page }) => {
      await boot(page, path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect.poll(() => cut(page)).toEqual([]);
    });
});

/** Bedienelemente, die rechts aus dem Bildschirm ragen und sich nicht heranschieben lassen */
const cut = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('main button, main input, main select, main .cmx-card, main td')]
      .filter((e) => {
        const r = e.getBoundingClientRect();
        if (!r.width || r.right <= innerWidth + 1) return false;
        for (let p = e.parentElement; p && p.tagName !== 'MAIN'; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth) return false;
        return true;
      })
      .map((e) => e.outerHTML.slice(0, 120)),
  );

test.describe('Schloss oben rechts auf der Titelzeile (Regel 11)', () => {
  for (const [name, viewport] of [['Computer', { width: 1440, height: 900 }], ['Handy', { width: 390, height: 844 }]] as const)
    test(name, async ({ page }) => {
      await page.setViewportSize(viewport);
      for (const path of ['contacts?module=contacts', 'credentials?module=server', 'mail?module=meeting', 'inventory?module=inventory']) {
        await boot(page, path);
        const lock = await page.getByTestId('dashboard-lock').boundingBox();
        const title = await page.getByRole('heading', { level: 1 }).boundingBox();
        expect(Math.abs(lock!.y + lock!.height / 2 - title!.y - title!.height / 2), path).toBeLessThan(8);
        expect(viewport.width - lock!.x - lock!.width, path).toBeLessThan(40);
      }
    });
});

test('Alle Titel beginnen an derselben Stelle', async ({ page }) => {
  const x = [];
  for (const path of ['contacts?module=contacts', 'inventory-scan?module=inventory', 'trash?module=start', 'assistant?module=assistant']) {
    await boot(page, path);
    x.push(Math.round((await page.getByRole('heading', { level: 1 }).boundingBox())!.x));
  }
  expect(new Set(x).size, x.join()).toBe(1);
});

test('„Abbrechen“ meldet verworfene Änderungen auch bei Aufgaben', async ({ page }) => {
  await boot(page, 'tasks?module=projects');
  await waitList(page);
  await page.getByTestId('row').first().click();
  await page.getByTestId('task-title').fill('Geändert');
  await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(page.getByText('Änderungen verworfen')).toBeVisible();
});

test('Übergabe: Titel mit Datum im eingestellten Format, Meldung nennt „Geräte“', async ({ page }) => {
  await boot(page, 'inventory-handovers?module=inventory');
  await waitList(page);
  await page.getByTestId('row').first().click();
  await expect(page.getByTestId('editor-title')).toHaveText(/\d{2}\.\d{2}\.\d{4}/);
  await page.goto('/#/inventory-handovers/new?module=inventory');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Bitte prüfen: Geräte.')).toBeVisible();
});

test('Transaktion ohne Betrag wird nicht gespeichert', async ({ page }) => {
  await boot(page, 'payments/new?module=business');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Bitte prüfen: Betrag.')).toBeVisible();
  await expect(page).toHaveURL(/payments\/new/);
});

test('SiteScan: Verrechnung steht vor Dateien wie bei den anderen Scans', async ({ page }) => {
  await boot(page, 'sitescan/new?module=system');
  await expect(page.locator('[data-section="Dateien"]')).toBeVisible();
  const order = await page.locator('main [data-section]').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.section));
  expect(order.indexOf('Verrechnung')).toBeLessThan(order.indexOf('Dateien'));
});
