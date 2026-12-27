import { expect, test, type Locator, type Page } from '@playwright/test';
import { boot, mockOnly, selectOption } from './helpers';

/** Regel 102, Ausweitung 27.12.2026 (Reiny): alle mehrzeiligen Textfelder sind der einfache Editor, auf jedem Hintergrund */

/** Werkzeugleiste eines Felds */
const barOf = (field: Locator) => field.locator('xpath=preceding-sibling::*[@role="toolbar"]');
const typeBold = async (page: Page, field: Locator, plain: string, bold: string) => {
  await field.click();
  await page.keyboard.type(plain);
  await barOf(field).getByTestId('rt-bold').click();
  await page.keyboard.type(bold);
};

test('Nachschlagetabellen: Vorlage formatiert erfassen, die Formatierung kommt im Beleg an', async ({ page }) => {
  await boot(page, 'receipts/new?module=business');
  await page.getByTestId('open-lookups').click();
  const dlg = page.getByTestId('lookup-dialog');
  await dlg.getByTestId('lookup-type-receipt.text').click();
  await dlg.getByTestId('lookup-new').fill('Lieferhinweis');
  const neu = dlg.getByTestId('lookup-new-description');
  await typeBold(page, neu, 'Lieferung ', 'nur vormittags');
  // Enter = neue Zeile, Shift+Enter speichert (Regel 13)
  await page.keyboard.press('Shift+Enter');
  await expect(page.getByText('„Lieferhinweis“ angelegt').first()).toBeVisible();
  await expect(neu).toHaveText('');
  const row = dlg.getByTestId('lookup-row').filter({ has: page.getByRole('textbox', { name: 'Lieferhinweis bearbeiten', exact: true }) });
  const d = row.getByTestId('lookup-description');
  await expect(d.locator('strong')).toHaveText('nur vormittags');
  // Esc verwirft die Änderung, das Fenster bleibt offen
  await d.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('weg');
  await page.keyboard.press('Escape');
  await expect(d).toHaveText('Lieferung nur vormittags');
  await dlg.getByRole('button', { name: 'Schliessen' }).last().click();

  await page.getByTestId('add-position').click();
  await page.getByRole('menuitem', { name: 'Text', exact: true }).click();
  await selectOption(page, 'position-text-select', 'Lieferhinweis');
  await expect(page.getByRole('textbox', { name: /Position \d+ zusätzliche Notiz/ }).last().locator('strong')).toHaveText('nur vormittags');
});

test('Hintergrund: Leiste durchsichtig, Schreibfeld überall gleich, hell und dunkel', async ({ page }) => {
  await boot(page, 'articles/new?module=business');
  await page.getByLabel('Variante hinzufügen').click();
  const look = (f: Locator) =>
    f.evaluate((el) => {
      const s = getComputedStyle(el);
      const bar = getComputedStyle(el.parentElement!.querySelector('[role="toolbar"]')!);
      return { bar: bar.backgroundColor, field: s.backgroundColor, color: s.color, border: s.borderTopColor };
    });
  const seen: string[] = [];
  for (const theme of ['hell', 'dunkel']) {
    if (theme === 'dunkel') await page.getByTestId('theme-toggle').click();
    const card = page.getByRole('textbox', { name: 'Beschreibung', exact: true }).first();
    const sub = page.getByRole('textbox', { name: 'Variantenbezeichnung' }).first();
    await sub.scrollIntoViewIfNeeded();
    await page.mouse.move(0, 0);
    // Farbwechsel ist animiert
    await expect.poll(async () => JSON.stringify(await look(sub)) === JSON.stringify(await look(card))).toBe(true);
    await page.waitForTimeout(300);
    const a = await look(sub);
    expect(a.bar).toBe('rgba(0, 0, 0, 0)');
    seen.push(a.field);
    // im Fenster
    await page.getByTestId('open-lookups').click();
    const dlg = page.getByTestId('lookup-dialog');
    await dlg.getByTestId('lookup-group').selectOption('receipts');
    await dlg.getByTestId('lookup-type-receipt.text').click();
    await page.mouse.move(0, 0);
    await expect.poll(() => look(dlg.getByTestId('lookup-new-description'))).toEqual(a);
    await dlg.getByRole('button', { name: 'Schliessen' }).last().click();
  }
  expect(seen[0]).not.toBe(seen[1]);
});

test('KI-Assistent: formatierte Nachricht, Shift+Enter sendet', async ({ page }) => {
  mockOnly();
  await boot(page, 'assistant?module=assistant');
  const input = page.getByTestId('assistant-input');
  await expect(page.getByTestId('assistant-send')).toBeDisabled();
  await typeBold(page, input, 'Welche Kontakte sind ', 'offen');
  await page.keyboard.press('Shift+Enter');
  await expect(page.getByTestId('assistant-msg-user').locator('strong')).toHaveText('offen');
  await expect(page.getByTestId('assistant-chat').first()).toContainText('Welche Kontakte sind offen');
  await expect(page.getByTestId('assistant-input')).toHaveText('');
});

test('Kachel «Eigener Text» zeigt die Formatierung', async ({ page }) => {
  await boot(page, 'display-tiles/new?module=display');
  await selectOption(page, 'tile-source', 'Uhr, Wetter, Text');
  await selectOption(page, 'tile-metric', 'Eigener Text');
  const text = page.getByTestId('tile-text');
  await typeBold(page, text, 'Heute ', 'geschlossen');
  await expect(page.locator('.tile-words strong').first()).toHaveText('geschlossen');
  await expect(page.locator('.tile-words').first()).toHaveText('Heute geschlossen');
});

test('Empfangsbildschirm zeigt die Zeile formatiert, reiner Text bleibt Text', async ({ page }) => {
  mockOnly();
  let line = '<p>Bitte <strong>klingeln</strong></p>';
  await page.addInitScript(() => localStorage.setItem('cmx.display.secret', 'x'.repeat(43)));
  await page.route('**/api/v1/display/view', (r) =>
    r.fulfill({ json: { state: 'ready', region: { country: 'CH', timeZone: 'Europe/Zurich' }, name: 'Empfang', company: 'Muster AG', screen: 'empfang', design: 'dark', options: { greeting: 'Willkommen', line, wifiSsid: '', wifiPassword: '', wifiShowPassword: false, ticketGroups: [] }, feeds: [], templates: [], weather: null, reloadToken: 'x', serverTime: new Date().toISOString() } }),
  );
  await page.goto('/display');
  await expect(page.locator('.welcome .line strong')).toHaveText('klingeln');
  line = '<b>1. Stock</b>';
  await page.reload();
  await expect(page.locator('.welcome .line')).toHaveText('<b>1. Stock</b>');
});

test('Online-Shop: Bemerkung mit dem Editor', async ({ page }) => {
  mockOnly();
  const customer = { id: '1', company: 'Muster AG', firstName: 'Anna', lastName: 'Muster', email: 'anna@example.test', street: 'Weg 1', zip: '8000', city: 'Zürich', country: 'CH' };
  const variantId = '00000000-0000-4000-8000-000000000001';
  let order: { note?: string } = {};
  await page.addInitScript((v) => localStorage.setItem('cmx.shop.cart', JSON.stringify([{ variantId: v, quantity: 1 }])), variantId);
  await page.route('**/api/v1/shop/**', (r) => {
    const u = r.request().url();
    if (u.endsWith('/info')) return r.fulfill({ json: { enabled: true, region: { country: 'CH', timeZone: 'Europe/Zurich' }, name: 'Muster Shop', hasLogo: false, currency: 'CHF', payments: ['invoice'], customer } });
    if (u.endsWith('/catalog')) return r.fulfill({ json: [] });
    if (u.endsWith('/quote')) return r.fulfill({ json: { currency: 'CHF', lines: [], shipping: [], net: 100, vat: 8.1, total: 108.1, unavailable: [] } });
    order = r.request().postDataJSON() as { note?: string };
    return r.fulfill({ status: 400, json: { message: 'Test' } });
  });
  await page.goto('/shop#/kasse');
  const note = page.getByTestId('shop-note');
  await typeBold(page, note, 'Bitte ', 'Empfang');
  await page.getByTestId('shop-order').click();
  await expect.poll(() => order.note).toBe('<p>Bitte <strong>Empfang</strong></p>');
});
