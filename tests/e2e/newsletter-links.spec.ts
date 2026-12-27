import { expect, test, type Page } from '@playwright/test';
import { BACKEND, boot, mockOnly } from './helpers';

/** Newsletter: Kacheln und Zeilen öffnen genau ihre Seite in Listmonk (Regeln 60 und 132). */
const NEWS = 'https://news.example.ch';
const draft = { id: 5, name: 'Test campaign', status: 'draft', sent: 0, views: 0, clicks: 0, at: null };
const sent = { id: 4, name: 'Dezember-News', status: 'finished', sent: 10, views: 5, clicks: 1, at: '2026-12-02T08:00:00Z' };

async function open(page: Page, campaigns: unknown[]) {
  // der Testserver hat kein Listmonk: Antwort und Listmonk selbst sind nachgestellt
  test.skip(!BACKEND, 'die Vorschau ohne Server hat keine Adresse von Listmonk');
  await page.context().route(`${NEWS}/**`, (r) => r.fulfill({ contentType: 'text/html', body: 'Listmonk' }));
  await page.route('**/api/v1/newsletter/overview', (r) =>
    r.fulfill({ json: { configured: true, simulated: false, url: NEWS, subscribers: 2, unsubscribed: 2, blocklisted: 0, campaigns, lists: [{ id: 2, name: 'Opt-in list', optin: 'double', type: 'public', subscriberCount: 1 }] } }),
  );
  await boot(page, 'newsletter?module=meeting');
}
/** führt die Aktion aus und liefert die Adresse des neuen Tabs */
async function target(page: Page, act: () => Promise<void>) {
  const [tab] = await Promise.all([page.waitForEvent('popup'), act()]);
  await tab.waitForURL(`${NEWS}/**`);
  const url = tab.url().replace(NEWS, '');
  await tab.close();
  return url;
}

test('Newsletter: Kacheln, Kartentitel und Zeilen öffnen ihre Seite in Listmonk', async ({ page }) => {
  await open(page, [draft, sent]);
  const kpis = page.getByTestId('newsletter-kpis');
  const lists = page.getByTestId('newsletter-lists');
  const campaigns = page.getByTestId('newsletter-campaigns');
  for (const [el, url] of [
    [kpis.getByRole('button', { name: 'Abonnenten öffnen' }), '/admin/subscribers'],
    [kpis.getByRole('button', { name: 'Listen öffnen' }), '/admin/lists'],
    [kpis.getByRole('button', { name: 'Letzte Kampagne öffnen' }), '/admin/campaigns/4'],
    [kpis.getByRole('button', { name: 'Abgemeldet öffnen' }), '/admin/subscribers'],
    [lists.getByRole('button', { name: 'Listen' }), '/admin/lists'],
    [lists.getByRole('link', { name: /Opt-in list/ }), '/admin/subscribers/lists/2'],
    [campaigns.getByRole('button', { name: 'Letzte Kampagnen' }), '/admin/campaigns'],
    [campaigns.getByRole('link', { name: /Test campaign/ }), '/admin/campaigns/5'],
  ] as const) {
    expect(await target(page, () => el.click())).toBe(url);
    // Tastatur
    await el.focus();
    expect(await target(page, () => page.keyboard.press('Enter'))).toBe(url);
  }
});

test('Newsletter: ohne versendete Kampagne führt die Kachel zur Übersicht; × blendet nur aus', async ({ page }) => {
  await open(page, [draft]);
  const kpis = page.getByTestId('newsletter-kpis');
  expect(await target(page, () => kpis.getByRole('button', { name: 'Letzte Kampagne öffnen' }).click())).toBe('/admin/campaigns');
  let tabs = 0;
  page.on('popup', () => tabs++);
  await kpis.getByRole('button', { name: 'Kachel Listen ausblenden' }).click();
  await expect(kpis.getByRole('button', { name: 'Listen öffnen' })).toHaveCount(0);
  await expect(kpis.getByRole('button', { name: 'Abonnenten öffnen' })).toBeVisible();
  expect(tabs).toBe(0);
});

test('Newsletter: ohne Adresse von Listmonk gibt es keine Links', async ({ page }) => {
  mockOnly();
  await boot(page, 'newsletter?module=meeting');
  await expect(page.getByTestId('newsletter-lists')).toContainText('RZ Berlin');
  await expect(page.getByTestId('newsletter-kpis').getByRole('button', { name: /öffnen$/ })).toHaveCount(0);
  await expect(page.getByTestId('newsletter-lists').getByRole('link')).toHaveCount(0);
});
