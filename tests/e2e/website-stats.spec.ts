import { expect, test } from '@playwright/test';
import { BACKEND, boot, selectOption } from './helpers';

/** Kachel „Besucher“ (Regel 153): erst bei einer von CMX gehosteten Website, Zahlen je Zeitraum und Link nach Umami */
test('Instanz: Besucher mit Zeitraum und Link nach Umami', async ({ page }) => {
  test.skip(BACKEND, 'Hosting braucht Termix');
  test.slow();
  await boot(page, 'instances/new?module=server');
  await page.getByTestId('field-name').fill('Blog Kunde');
  await selectOption(page, 'field-application', 'WordPress');
  await selectOption(page, 'field-server', 'Bergwerk Apps');
  await page.getByTestId('field-domain').fill('blog.kunde.example.ch');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/#\/instances\/[0-9a-f-]+/);
  const hosting = page.getByTestId('instance-hosting');
  await expect(hosting.getByTestId('instance-provision')).toBeVisible();
  // noch nicht auf dem Server: keine Kachel
  const card = page.getByTestId('website-stats');
  await expect(card).toHaveCount(0);
  await hosting.getByTestId('instance-provision').click();
  // danach ohne Neuladen da: gezählt wird von selbst, kein Schalter, kein Text zum Datenschutz
  await expect(card).toBeVisible({ timeout: 40_000 });
  await expect(card.getByRole('switch')).toHaveCount(0);
  await expect(card).not.toContainText('Datenschutz');
  const visitors = card.getByTestId('website-stats-visitors');
  await expect(visitors).toHaveText(/^1.284$/);
  await expect(card.getByTestId('website-stats-pageviews')).toHaveText(/^3.967$/);
  await expect(card.getByTestId('website-stats-pages')).toContainText('/angebot');
  await expect(card.getByTestId('website-stats-sources')).toContainText('google.com');
  await expect(card.getByTestId('website-stats-sources').getByRole('img', { name: /Herkunft der Besucher: google\.com 534/ })).toBeVisible();
  await expect(card.getByTestId('website-stats-bars').locator('svg path')).toHaveCount(30);
  await expect(card.getByTestId('website-stats-links')).toContainText('instagram.com/blumio');
  await expect(card.getByTestId('website-stats-events')).toContainText('Formular abgeschickt');
  // Zeitraum wählen
  await card.getByTestId('website-stats-period').getByRole('combobox').first().click();
  await expect(page.getByRole('option')).toHaveText(['Heute', 'Letzte 7 Tage', 'Letzte 14 Tage', 'Letzte 30 Tage', 'Letzte 3 Monate']);
  await page.getByRole('option', { name: 'Letzte 7 Tage' }).click();
  await expect(visitors).toHaveText('321');
  await expect(card.getByTestId('website-stats-bars').locator('svg path')).toHaveCount(7);
  await selectOption(page, 'website-stats-period', 'Heute');
  await expect(visitors).toHaveText('51');
  await expect(card.getByTestId('website-stats-bars')).toContainText('Besucher je Stunde');
  // direkt nach Umami
  await page.evaluate(() => {
    window.open = (u) => ((document.title = `offen ${String(u)}`), null);
  });
  await page.getByTestId('website-stats-umami').click();
  await expect(page).toHaveTitle('offen https://stats.example.invalid/');
  // am Server: alle Websites zusammen, Klick auf eine Website öffnet sie
  const instance = new RegExp(new URL(page.url()).hash.split('?')[0]!);
  await page.evaluate(() => (location.hash = '#/servers?module=server'));
  await page.getByRole('row', { name: /Bergwerk Apps/ }).first().click();
  const sum = page.getByTestId('visitors-overview');
  await expect(sum.getByTestId('website-stats-visitors')).toHaveText(/^1.284$/);
  await expect(sum.getByTestId('website-stats-bars').locator('svg path')).toHaveCount(30);
  await sum.getByRole('button', { name: /Blog Kunde/ }).click();
  await expect(page).toHaveURL(instance);
  // am Kunden der Website ebenso
  await page.getByTestId('field-contact').getByRole('combobox').first().click();
  const customer = page.getByRole('option').nth(1);
  const name = (await customer.innerText()).split('\n')[0]!;
  await customer.click();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.evaluate(() => (location.hash = '#/contacts?module=contacts'));
  await page.getByRole('row', { name }).first().click();
  await expect(page).toHaveURL(/#\/contacts\//);
  await expect(sum.getByTestId('visitors-sites')).toContainText('Blog Kunde');
  // Monitor → Umami: alle Websites zusammen, von dort zur Website und nach Umami
  await page.evaluate(() => (location.hash = '#/monitoring?module=monitoring'));
  await page.getByTestId('monitor-tile-umami').click();
  await expect(page).toHaveURL(/#\/monitoring\/umami/);
  await expect(page.getByTestId('visitors-total')).toContainText(/1.284/);
  await expect(page.getByTestId('visitors-bars').locator('svg.tabular-nums path')).toHaveCount(30);
  await expect(page.getByTestId('visitors-share').getByRole('img', { name: /Blog Kunde 1284/ })).toBeVisible();
  await selectOption(page, 'website-stats-period', 'Letzte 7 Tage');
  await expect(page.getByTestId('visitors-total')).toContainText('321');
  const list = page.getByTestId('visitors-list');
  await list.getByRole('button', { name: 'Blog Kunde in Umami öffnen' }).last().click();
  await expect(page).toHaveTitle('offen https://stats.example.invalid/');
  // eine Website auswählen: alle Einzelheiten auf derselben Seite, der Zeitraum bleibt
  await selectOption(page, 'visitors-pick', 'Blog Kunde');
  await expect(page).toHaveURL(/#\/monitoring\/umami.*site=/);
  const one = page.getByTestId('visitors-site');
  await expect(one.getByTestId('visitors-total')).toContainText('321');
  await expect(one.getByTestId('visitors-bars').locator('svg.tabular-nums path')).toHaveCount(7);
  await expect(one.getByTestId('visitors-origin')).toContainText('google.com');
  await expect(one.getByTestId('visitors-pages')).toContainText('/angebot');
  await expect(one.getByTestId('visitors-links')).toContainText('instagram.com/blumio');
  await expect(one.getByTestId('visitors-events')).toContainText('Formular abgeschickt');
  await expect(one.getByTestId('visitors-site-umami')).toHaveAttribute('href', 'https://stats.example.invalid/');
  // zurück zu allen, aus der Liste wieder hinein, von dort zur Instanz
  await page.goBack();
  await list.getByRole('link', { name: 'Blog Kunde' }).click();
  await one.getByRole('link', { name: 'Blog Kunde öffnen' }).click();
  await expect(page).toHaveURL(instance);
});
