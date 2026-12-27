import { expect, test } from '@playwright/test';
import { boot, selectOption, waitList } from './helpers';

const NOTEBOOK = '00000000-000f-4000-8000-000000000001'; // INV-00001
const backend = !!process.env.CMX_E2E_BACKEND;

/** Kundenseite und QR-Aufkleber (Regel 148) */
test('Artikel: Kundenseite einschalten, Link freigeben, Aufkleber drucken', async ({ page, browser }) => {
  await boot(page, 'articles?module=business');
  await waitList(page);
  await page.getByRole('row', { name: /A-110/ }).getByRole('link').first().click();
  await expect(page.getByTestId('article-editor')).toBeVisible();
  const card = page.getByTestId('article-page-card');
  await expect(card.getByRole('checkbox')).not.toBeChecked();
  await expect(page.getByTestId('article-page-link')).toHaveText(/\/artikel\/A-110$/);
  await card.getByText('Für Kunden eingeschaltet').click();

  await page.getByTestId('link-add').click();
  await page.getByTestId('link-url').fill('javascript:alert(1)');
  await page.getByTestId('link-save').click();
  await expect(page.getByText('Adresse mit https:// eingeben.')).toBeVisible();
  await page.getByTestId('link-url').fill('hersteller.example/hilfe');
  await page.getByTestId('link-title').fill('Hilfe des Herstellers');
  await page.keyboard.press('Enter');
  const link = page.getByTestId('record-link');
  await expect(link.getByRole('link')).toHaveAttribute('href', 'https://hersteller.example/hilfe');
  await expect(link.getByRole('checkbox')).not.toBeChecked(); // neue Links sieht der Kunde zuerst nicht
  await link.getByTestId('link-public').click();
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByText('Ungespeichert')).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('article-page-card').getByRole('checkbox')).toBeChecked();
  await expect(page.getByTestId('record-link').getByRole('checkbox')).toBeChecked();

  // Kundenansicht im neuen Tab; ohne Anmeldung sieht man dasselbe, angemeldet führt der Code nach CMX
  const [tab] = await Promise.all([page.waitForEvent('popup'), page.getByTestId('article-customer-view').click()]);
  await expect(tab).toHaveURL(/\/artikel\/A-110\?ansicht=kunde$/);
  if (backend) {
    await expect(tab.getByRole('heading', { name: 'Managed Hosting' })).toBeVisible();
    await tab.goto('/artikel/A-110');
    await expect(tab.getByTestId('article-editor')).toBeVisible();
    const guest = await (await browser.newContext({ baseURL: 'http://localhost:5174' })).newPage();
    await guest.goto('/artikel/A-110');
    await expect(guest.getByRole('link', { name: /Hilfe des Herstellers/ })).toBeVisible();
    await guest.getByRole('link', { name: 'Hilfe anfordern' }).click();
    await guest.getByLabel('Dein Name').fill('Berta Beispiel');
    await guest.getByLabel('E-Mail').fill('berta@kunde.example');
    await guest.getByLabel('Worum geht es?').fill('Bitte melden.');
    await guest.waitForTimeout(3100); // Mindestzeit gegen Spam
    await guest.getByRole('button', { name: 'Absenden' }).click();
    await expect(guest.getByRole('heading', { name: 'Danke, deine Anfrage ist angekommen' })).toBeVisible();
    await guest.context().close();
    await page.goto('/#/tickets?module=tickets');
    await expect(page.getByText('Hilfe zu Managed Hosting (A-110)').first()).toBeVisible();
    await page.goBack();
  }
  await tab.close();

  await page.getByTestId('article-print-sticker').click();
  const dlg = page.getByTestId('article-stickers');
  const label = dlg.getByTestId('article-sticker');
  await expect(label).toContainText('Managed Hosting');
  await expect(label).toContainText('Anleitung und Hilfe');
  await expect(label.locator('svg')).toHaveAttribute('aria-label', /\/artikel\/A-110$/);
  await expect(page.getByTestId('article-stickers-note')).toHaveCount(0); // Seite ist eingeschaltet
  await selectOption(page, 'article-stickers-format', 'Brother 100 × 62 mm');
  await expect(label).toContainText('Code scannen für Anleitung und Hilfe');
  await dlg.getByTestId('article-stickers-text').fill('Fragen? Code scannen');
  await dlg.getByTestId('article-stickers-count').fill('3');
  const pages = page.getByTestId('sticker-pages').locator('section');
  await expect(pages).toHaveCount(3);
  await expect(pages.nth(2)).toContainText('Fragen? Code scannen');
  await selectOption(page, 'article-stickers-format', 'A4-Bogen, 12 Stück');
  await expect(pages).toHaveCount(1);
  await dlg.getByTestId('article-stickers-count').fill('0');
  await expect(dlg.getByTestId('article-stickers-print')).toBeDisabled();
});

test('Artikelliste: Aufkleber für mehrere Artikel auf einmal', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await waitList(page);
  for (const n of [/A-110/, /A-100/]) await page.getByRole('row', { name: n }).getByRole('checkbox').first().click({ force: true });
  await page.getByTestId('articles-print-stickers').click();
  await expect(page.getByTestId('article-stickers')).toContainText('Vorschau des ersten von 2');
  await expect(page.getByTestId('article-stickers-note')).toContainText('Bei 2 Artikeln ist die Kundenseite noch ausgeschaltet');
  await expect(page.getByTestId('sticker-pages').locator('section')).toHaveCount(2);
});

test('Inventar: Gerät mit Artikel erhält das Etikett für den Kunden', async ({ page }) => {
  await boot(page, `inventory/${NOTEBOOK}?module=inventory`);
  await expect(page.getByTestId('inventory-editor')).toBeVisible();
  await selectOption(page, 'inv-article', 'A-110 · Managed Hosting');
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByText('Ungespeichert')).toHaveCount(0);
  await page.getByTestId('inv-label-print').click();
  const label = page.getByTestId('inventory-label');
  for (const x of ['Anleitung und Hilfe', 'INV-00001', 'SN SN-T14-0001']) await expect(label).toContainText(x);
  if (backend) await expect(label.locator('svg')).toHaveAttribute('aria-label', /\/geraet\/INV-00001-[0-9a-f]{12}$/);
});
