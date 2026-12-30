import { expect, test } from '@playwright/test';
import { BACKEND, boot, mockOnly, selectOption } from './helpers';

/** SiteScan (Regel 160): Kontakt und Webadresse, Scan, Punkte bestätigen; das PDF entsteht nur mit dem echten Server */
const CONTACT = 'Bergwerk Studio';

test('SiteScan: anlegen, scannen, Punkte bestätigen, in der Liste sehen', async ({ page }) => {
  mockOnly();
  await boot(page, 'sitescan?module=system');
  await expect(page.getByText('Noch keine SiteScans.')).toBeVisible();
  await page.goto('/#/sitescan/new?module=system');
  await expect(page.getByTestId('sitescan-state')).toHaveText('Neu');
  // ohne Kontakt und Adresse startet nichts, der Grund steht am Feld
  await page.getByTestId('sitescan-start').click();
  await expect(page.getByText('Bitte eine Webadresse angeben, z. B. muster.ch.')).toBeVisible();
  await expect(page).toHaveURL(/sitescan\/new/);

  await selectOption(page, 'field-contact', CONTACT);
  // „Verrechnung“ steht rechts (Regel 169)
  const billing = page.getByTestId('sitescan-article');
  await billing.getByRole('combobox').click();
  await page.getByRole('option').filter({ hasText: ' · ' }).first().click();
  const article = (await billing.getByTestId('creatable-value').innerText()).split('\n')[0]!.trim();
  const address = page.getByRole('textbox', { name: /Webadresse/ });
  await address.fill('https://Bergwerk.example/');
  await page.getByTestId('sitescan-start').click();
  await expect(page.getByTestId('sitescan-state')).toHaveText('Bestätigen');
  await expect(page).toHaveURL(/sitescan\/[0-9a-f-]{36}/);
  await expect(address).toHaveValue('bergwerk.example');
  await expect(address).toHaveAttribute('readonly', '');
  await expect(page.getByTestId('sitescan-values')).toContainText('Google Analytics');
  await expect(page.getByTestId('sitescan-values-desktop')).toContainText('Barrierefreiheit');
  await expect(page.getByTestId('sitescan-metrics')).toContainText('Largest Contentful Paint');
  await expect(page.getByTestId('sitescan-pagespeed')).toHaveAttribute('href', /^https:\/\/pagespeed\.web\.dev\/analysis\?url=https%3A%2F%2F/);

  // Vorschläge stehen da, ein Punkt ist offen: erst mit Antwort geht es weiter
  await expect(page.getByTestId('sitescan-quote-what')).toHaveText('«Frisches Brot aus Musterdorf»');
  await expect(page.getByTestId('sitescan-score')).toHaveText('3 von 8');
  const confirm = page.getByTestId('sitescan-confirm');
  await expect(confirm).toBeDisabled();
  await expect(page.getByTestId('sitescan-missing')).toHaveText('Ein Punkt ist noch offen.');
  await page.getByTestId('sitescan-offer').getByText('Ja').click();
  await page.getByTestId('sitescan-price').getByText('Ja').click();
  await expect(page.getByTestId('sitescan-score')).toHaveText('5 von 8');
  // die Vorschläge für Verbesserungen folgen den Antworten, bis jemand sie anpasst
  const first = page.getByRole('textbox', { name: 'Verbesserung 1' });
  await expect(first).toHaveValue(/Etwas Nützliches verschenken/);
  await first.fill('Eine Backanleitung verschenken');
  await confirm.click();
  await expect(page.getByTestId('sitescan-state')).toHaveText('Abgeschlossen');
  await expect(first).toHaveValue('Eine Backanleitung verschenken');
  await expect(confirm).toBeDisabled();
  await expect(page.getByTestId('sitescan-log')).toContainText('5 von 8 Punkten');
  await expect(page.getByTestId('sitescan-start')).toHaveCount(0);

  if (process.env.SHOT) await page.screenshot({ path: '/tmp/shot/sitescan-seite.png' });

  await page.goto('/#/sitescan?module=system');
  const row = page.getByRole('row', { name: /bergwerk\.example/ });
  await expect(row).toContainText('5 von 8');
  await expect(row).toContainText(article);
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/shot/sitescan-liste.png' });
  await row.getByRole('link', { name: CONTACT }).click();
  await expect(page).toHaveURL(/contacts\//);
});

test('SiteScan: passt auf das Handy', async ({ page }) => {
  mockOnly();
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, 'sitescan/new?module=system');
  await selectOption(page, 'field-contact', CONTACT);
  await page.getByRole('textbox', { name: /Webadresse/ }).fill('bergwerk.example');
  await page.getByTestId('sitescan-start').click();
  await expect(page.getByTestId('sitescan-values')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test('SiteScan: nicht ohne Administrationsrecht', async ({ page }) => {
  mockOnly();
  await boot(page, 'sitescan?module=system', { role: 'member' });
  await expect(page.getByText('diesen Bereich')).toBeVisible();
  await expect(page.getByTestId('page-sitescan')).toHaveCount(0);
});

test('SiteScan: ohne den eigenen Dienst sagt der Server, was fehlt, und der Datensatz bleibt', async ({ page }) => {
  test.skip(!BACKEND, 'braucht den Server');
  await boot(page, 'sitescan/new?module=system');
  await selectOption(page, 'field-contact', CONTACT);
  const address = page.getByRole('textbox', { name: /Webadresse/ });
  await address.fill('https://Bergwerk.example/');
  await page.getByTestId('sitescan-start').click();
  await expect(page.getByText('SiteScan ist auf diesem Server noch nicht eingerichtet.')).toBeVisible();
  await expect(page).toHaveURL(/sitescan\/[0-9a-f-]{36}/);
  await expect(address).toHaveValue('bergwerk.example');
  await page.goto('/#/sitescan?module=system');
  await expect(page.getByRole('row', { name: /bergwerk\.example/ })).toContainText('Neu');
});
