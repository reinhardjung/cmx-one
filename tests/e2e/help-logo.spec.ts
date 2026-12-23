import { expect, test, type Page } from '@playwright/test';

/** Logo der Hauptdomain auf der Hilfeseite und eigene Adresse je Anleitung (Regel 120, Reiny 23.12.2026) */
const ID = '11111111-1111-4111-8111-111111111111';
const entry = { id: ID, title: 'E-Mail einrichten', categoryId: null, category: '', excerpt: 'So geht es.', updatedAt: '2026-12-23T10:00:00Z' };

async function open(page: Page, logo: string | null, path = '/help') {
  await page.route('**/api/v1/help/**', (r) => {
    const p = new URL(r.request().url()).pathname.replace('/api/v1/help', '');
    if (p === '/logo') return logo ? r.fulfill({ contentType: 'image/svg+xml', body: logo }) : r.fulfill({ status: 204 });
    if (p === '/info') return r.fulfill({ json: { title: 'Muster AG', contactEmail: null, categories: [] } });
    return r.fulfill({ json: p === '/entries' ? [entry] : { ...entry, html: '<p>Schritt eins</p>', files: [] } });
  });
  await page.goto(path);
}
const svg = (w: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="40" viewBox="0 0 ${w} 40"><rect width="${w}" height="40" fill="#e5533a"/></svg>`;

test('Hilfeseite: Logo oben links, Anleitung mit eigener Adresse, alte Links gelten weiter', async ({ page }) => {
  await open(page, svg(40));
  await expect(page.getByTestId('help-logo')).toBeVisible();
  await expect(page.locator('.brand')).toHaveText('Muster AG');
  await page.getByTestId('help-item').click();
  await expect(page).toHaveURL(`/help/${ID}`);
  await expect(page.getByTestId('help-article')).toContainText('Schritt eins');
  await page.reload();
  await expect(page.getByTestId('help-article')).toContainText('Schritt eins');
  await page.locator('.brand').click();
  await expect(page.getByTestId('help-list')).toBeVisible();
  await page.goto(`/help#/${ID}`);
  await expect(page).toHaveURL(`/help/${ID}`);
  await expect(page.getByTestId('help-article')).toBeVisible();
});

test('Hilfeseite: breiter Schriftzug ohne Name daneben, ohne Logo wie bisher', async ({ page }) => {
  await open(page, svg(200));
  await expect(page.getByRole('link', { name: 'Muster AG' })).toBeVisible();
  await expect(page.locator('.brand span')).toHaveCount(0);
  await page.unrouteAll();
  await open(page, null);
  await expect(page.getByTestId('help-logo')).toHaveCount(0);
  await expect(page.locator('.brand')).toHaveText('Muster AG');
});
