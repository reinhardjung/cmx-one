import { expect, test, type BrowserContext } from '@playwright/test';
import { BACKEND, backendSql, boot } from './helpers';

// Online-Shop (Reiny 20.12.2026): Versand je Artikel, nur bei nicht-digitalen Produkten; Freischaltung in den Einstellungen
test('Artikel: Versandart und Versandkosten nur für nicht-digitale Produkte', async ({ page }) => {
  await boot(page, 'articles/new?module=business');
  await expect(page.getByTestId('field-article-shipping-cost')).toBeVisible();
  await page.getByText('Digital (kein Versand)').click();
  await expect(page.getByTestId('field-article-shipping-cost')).toHaveCount(0);
  await page.getByText('Digital (kein Versand)').click();
  await expect(page.getByTestId('field-article-shipping-cost')).toBeVisible();
});

test('Einstellungen · Online-Shop: Freischalten braucht einen Absender', async ({ page }) => {
  await boot(page, 'dashboard?module=shop');
  await page.getByTestId('open-settings').click();
  const dlg = page.getByTestId('settings-dialog');
  await dlg.getByRole('tab', { name: 'Online-Shop' }).click();
  const panel = dlg.getByTestId('shop-settings');
  await expect(panel.getByTestId('shop-settings-state')).toContainText('Nicht freigeschaltet');
  await panel.getByText('Online-Shop freigeschaltet').click();
  await panel.getByTestId('shop-settings-save').click();
  await expect(panel.getByText('Bitte wählen.')).toBeVisible();
  await expect(panel.getByTestId('shop-settings-state')).toContainText('Nicht freigeschaltet');
});

test('Einstellungen · Belege: Payrexx-Zugang mit API-Schlüssel (nur schreibend)', async ({ page }) => {
  await boot(page, 'receipts?module=business');
  await page.getByTestId('open-settings').click();
  const dlg = page.getByTestId('settings-dialog');
  await dlg.getByRole('tab', { name: 'Belege' }).click();
  const box = dlg.getByTestId('payrexx-settings');
  await expect(box.getByTestId('payrexx-state')).toHaveText('Kein API-Schlüssel');
  await expect(box.getByTestId('payrexx-check')).toBeDisabled();
  await box.getByTestId('payrexx-secret').fill('api-geheim');
  await box.getByTestId('payrexx-save').click();
  await expect(box.getByTestId('payrexx-state')).toHaveText('Schlüssel gespeichert, Instanz fehlt');
  await expect(box.getByTestId('payrexx-secret')).toHaveValue('');
  await expect(box.getByTestId('payrexx-webhook')).toHaveValue(/\/api\/v1\/payrexx\/webhook$/);
});

/** Shop eingeschaltet und eine Firma angemeldet */
async function shopLogin(context: BrowserContext) {
  const token = 'a'.repeat(43);
  await backendSql("UPDATE shop_settings SET enabled = true, sender_user_id = (SELECT id FROM app_user WHERE role = 'admin' AND active ORDER BY created_at LIMIT 1)");
  await backendSql(`INSERT INTO shop_customer (id, email, company, first_name, last_name, street, zip, city, country, contact_id, verified_at)
    SELECT '00000000-0191-4000-8000-000000000021', 'einkauf@example.invalid', 'Muster AG', 'Petra', 'Muster', 'Weg 1', '8000', 'Zürich', 'CH', id, now() FROM contact WHERE kind = 'person' AND NOT is_own_company AND deleted_at IS NULL ORDER BY created_at LIMIT 1`);
  await backendSql("INSERT INTO shop_session (hash, customer_id, expires_at) VALUES (sha256(convert_to($1, 'UTF8')), '00000000-0191-4000-8000-000000000021', now() + interval '1 day')", [token]);
  await context.addCookies([{ name: 'cmx_shop', value: token, domain: 'localhost', path: '/api/v1/shop' }]);
}

// Regel 191 (1.1.2027, Reiny): zwei Bereiche, ein Warenkorb, geliefert wird erst nach der Zahlung, Abo als Vertrag
test('Schaufenster: Produkt und Abo zusammen bestellen, nach der Zahlung liefern', async ({ page, context }) => {
  test.skip(!BACKEND, 'Das Schaufenster braucht das Backend');
  await boot(page, 'receipts?module=business');
  await expect(page.getByTestId('new-record').or(page.getByRole('heading', { name: 'Belege' })).first()).toBeVisible();
  await backendSql("UPDATE article_variant SET online_shop = false");
  await backendSql(`INSERT INTO article (id, title, number, kind, billing, billing_unit, currency, vat_percent, digital, active) VALUES
    ('00000000-0191-4000-8000-000000000001', 'Firewall', 'SH-1', 'product', 'once', NULL, 'CHF', 8.1, false, true),
    ('00000000-0191-4000-8000-000000000002', 'Wartung Firewall', 'SH-2', 'service', 'subscription', 'month', 'CHF', 8.1, false, true)`);
  await backendSql(`INSERT INTO article_variant (id, article_id, position, is_default, name, number, sales_price, status, online_shop) VALUES
    ('00000000-0191-4000-8000-000000000011', '00000000-0191-4000-8000-000000000001', 0, true, '', 'SH-1', 500, 'available', true),
    ('00000000-0191-4000-8000-000000000012', '00000000-0191-4000-8000-000000000002', 0, true, '', 'SH-2', 40, 'available', true)`);
  await shopLogin(context);

  await page.goto('/shop');
  await expect(page.getByTestId('shop-card')).toHaveCount(1);
  await expect(page.getByText('Digital')).toHaveCount(0);
  await page.getByRole('button', { name: 'In den Warenkorb' }).click();
  await page.getByTestId('shop-kind-service').click();
  await expect(page.getByTestId('shop-card')).toHaveCount(1);
  await expect(page.getByTestId('shop-card')).toContainText('pro Monat');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/1-bereiche.png` });
  // Handy: nichts ragt hinaus, Text klebt nicht am Rand
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect((await page.locator('.hero h1').boundingBox())!.x).toBeGreaterThanOrEqual(16);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/8-handy.png` });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId('shop-card').click();
  await expect(page.getByText('Kündbar auf Ende Monat')).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/2-abo.png` });
  await page.getByTestId('shop-add').click();
  await page.getByTestId('shop-cart').click();
  await expect(page.getByTestId('shop-total')).toContainText('583.75');
  await page.getByTestId('shop-checkout').click();
  await expect(page.getByTestId('shop-order')).toBeEnabled();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/3-kasse.png`, fullPage: true });
  await page.getByTestId('shop-order').click();
  await expect(page.getByText('Wir liefern, sobald sie bezahlt ist')).toBeVisible();

  await backendSql("UPDATE receipt SET payment_status = 'paid', paid_on = receipt_date WHERE id = (SELECT receipt_id FROM shop_order)");
  await page.reload();
  await expect(page.getByText('Bezahlt – vielen Dank!')).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/4-danke.png`, fullPage: true });

  await page.goto('/#/receipts?module=business');
  await expect(page.getByText('bezahlt, jetzt liefern')).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/5-liste.png` });
  await page.getByText('Bestellung Online-Shop').first().click();
  const card = page.getByTestId('shop-order-card');
  await expect(card).toContainText('Abo, Vertrag VT-');
  await card.scrollIntoViewIfNeeded();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/6-beleg.png` });
  await page.getByTestId('shop-deliver').click();
  await expect(card).toContainText('Geliefert am');
  await card.getByRole('link', { name: 'Wartung Firewall' }).click();
  await expect(page.getByTestId('agreement-amount')).toHaveValue(/40\.00/);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/7-vertrag.png` });
});

// Regel 190/191: nach der Zahlung öffnet sich die Terminwahl auf der Danke-Seite; Menge 2 = zwei Termine
test('Schaufenster: Beratung mit Termin, Terminwahl nach der Zahlung auf der Danke-Seite', async ({ page, context }) => {
  test.skip(!BACKEND, 'Das Schaufenster braucht das Backend');
  await boot(page, 'receipts?module=business');
  await expect(page.getByTestId('new-record').or(page.getByRole('heading', { name: 'Belege' })).first()).toBeVisible();
  await backendSql('UPDATE article_variant SET online_shop = false');
  await backendSql('INSERT INTO booking_settings (user_id, enabled, lead_hours) SELECT id, true, 0 FROM app_user WHERE active ORDER BY created_at, id LIMIT 2');
  const staff = await backendSql('SELECT u.id::text, u.display_name AS name FROM booking_settings s JOIN app_user u ON u.id = s.user_id ORDER BY u.created_at, u.id');
  await backendSql('INSERT INTO booking_surcharge (user_id, percent) VALUES ($1, 50)', [staff[1]!.id]);
  await backendSql("INSERT INTO booking_hours (user_id, day, start_time, end_time) SELECT user_id, d, '08:00', '18:00' FROM booking_settings, generate_series(1, 7) d");
  await backendSql(`INSERT INTO article (id, title, number, kind, billing, currency, vat_percent, digital, active, booking_minutes, booking_meet, responsible_user_id)
    VALUES ('00000000-0191-4000-8000-000000000003', 'Beratung', 'SH-3', 'service', 'once', 'CHF', 8.1, false, true, 60, true, $1)`, [staff[0]!.id]);
  for (const [n, u] of staff.entries()) await backendSql("INSERT INTO article_booking_user (article_id, user_id, position) VALUES ('00000000-0191-4000-8000-000000000003', $1, $2)", [u.id, n]);
  await backendSql(`INSERT INTO article_variant (id, article_id, position, is_default, name, number, sales_price, status, online_shop) VALUES
    ('00000000-0191-4000-8000-000000000013', '00000000-0191-4000-8000-000000000003', 0, true, 'Kurz', 'SH-3', 150, 'available', true),
    ('00000000-0191-4000-8000-000000000014', '00000000-0191-4000-8000-000000000003', 1, false, 'Gross', 'SH-4', 400, 'available', true)`);
  // die grosse Variante bietet nur die Person mit Zuschlag an: keine Wahl, ihr Preis gilt
  await backendSql("INSERT INTO article_variant_booking_user (id, variant_id, user_id, position) VALUES (gen_random_uuid(), '00000000-0191-4000-8000-000000000014', $1, 0)", [staff[1]!.id]);
  await shopLogin(context);

  await page.goto('/shop');
  // zwei Personen, eine mit 50 % Zuschlag: in der Übersicht „ab“, Wahl auf der Artikelseite
  await expect(page.getByTestId('shop-card')).toContainText(/ab CHF\s150\.00/);
  await page.getByTestId('shop-card').click();
  await expect(page.getByTestId('shop-price')).toContainText('150.00');
  await page.getByRole('radio', { name: /Gross/ }).click();
  await expect(page.getByTestId('shop-price')).toContainText('600.00');
  await expect(page.getByRole('radiogroup', { name: 'Mit wem?' })).toHaveCount(0);
  await page.getByRole('radio', { name: /Kurz/ }).click();
  await page.getByRole('radio', { name: String(staff[1]!.name) }).click();
  await expect(page.getByTestId('shop-price')).toContainText('225.00');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/11-person.png` });
  await page.getByTestId('shop-add').click();
  await page.getByTestId('shop-add').click();
  await page.getByTestId('shop-cart').click();
  await expect(page.getByText('Den Termin wählen Sie nach der Bezahlung').first()).toBeVisible();
  await expect(page.getByText(`mit ${staff[1]!.name}`).first()).toBeVisible();
  // 2 × 225 = 450, MWST 36.45
  await expect(page.getByTestId('shop-total')).toContainText('486.45');
  await page.getByTestId('shop-checkout').click();
  await expect(page.getByTestId('shop-order')).toBeEnabled();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/12-kasse-person.png`, fullPage: true });
  await page.getByTestId('shop-order').click();
  await expect(page.getByRole('heading', { name: /Dank/ })).toBeVisible();
  await expect(page.getByTestId('shop-booking')).toHaveCount(0);

  await backendSql("UPDATE receipt SET payment_status = 'paid', paid_on = receipt_date WHERE id = (SELECT receipt_id FROM shop_order)");
  await page.reload();
  const box = page.getByTestId('shop-booking');
  await expect(box).toHaveCount(1);
  const frame = box.locator('iframe').contentFrame();
  await expect(frame.getByText('Beratung').first()).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/9-termin.png`, fullPage: true });
  for (const n of [1, 2]) {
    await frame.locator('.times a').first().click();
    await frame.getByRole('button', { name: 'Termin buchen' }).click();
    await expect.poll(() => backendSql('SELECT count(*)::int AS n FROM booking_slot')).toEqual([{ n }]);
  }
  await expect(frame.locator('.times a')).toHaveCount(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/10-gebucht.png`, fullPage: true });
});
