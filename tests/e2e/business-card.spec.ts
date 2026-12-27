import { expect, test, type Download, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { qrMatrix } from '../../packages/contracts/src/pdf/qr';
import { BACKEND, boot, mockOnly } from './helpers';

/** Digitale Visitenkarte (Regel 116) */
const bytes = async (d: Download) => readFile(await d.path());
/** erfundenes Porträt als PNG */
const portrait = async (page: Page) =>
  Buffer.from(
    (await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 600;
      c.height = 800;
      const g = c.getContext('2d')!;
      g.fillStyle = '#7aa7d9';
      g.fillRect(0, 0, 600, 800);
      g.fillStyle = '#3b2a20';
      g.beginPath();
      g.arc(300, 330, 170, 0, 7);
      g.fill();
      return c.toDataURL('image/png').split(',')[1]!;
    })) as string,
    'base64',
  );
/** Liest die Module aus dem fertigen Bild und zählt Abweichungen vom Soll (Mitte ist verdeckt) */
const readQr = (page: Page, png: Buffer, n: number) =>
  page.evaluate(
    async ([b64, size]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const px = img.width / (size + 8);
      return { width: img.width, height: img.height, on: Array.from({ length: size }, (_, r) => Array.from({ length: size }, (_, k) => g.getImageData(Math.floor((k + 4.5) * px), Math.floor((r + 4.5) * px), 1, 1).data[0]! < 128)) };
    },
    [png.toString('base64'), n] as const,
  );

/** Klick auf das eigene Bild unten links öffnet den eigenen Kontakt */
const openOwn = async (page: Page) => {
  await page.getByTestId('user-avatar').click();
  await expect(page.getByTestId('field-lastName')).toBeVisible();
};
const tile = (page: Page) => page.getByTestId('business-card');
const enable = (page: Page) => page.getByTestId('card-enabled').getByText('Öffentlich, ohne Anmeldung').click();

test('Visitenkarte am eigenen Kontakt: einschalten, Sichtbares wählen, Adresse ändern, QR-Code und iPhone-Bild laden', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  await openOwn(page);
  await expect(page.getByTestId('contact-side').getByRole('heading', { level: 2 }).filter({ hasText: /^(Dateien|Visitenkarte)/ }).last()).toHaveText('Visitenkarte');
  await expect(page.getByTestId('card-enabled').getByRole('switch')).not.toBeChecked();
  // noch nie gespeichert: weder Link noch QR-Code
  await expect(page.getByTestId('card-url')).toHaveCount(0);
  await expect(page.getByTestId('card-qr-download')).toHaveCount(0);

  // Angaben stehen nur im Kontakt; nach dem Speichern zeigt sie die Karte
  await page.getByTestId('contact-photo-input').setInputFiles({ name: 'toni.png', mimeType: 'image/png', buffer: await portrait(page) });
  await expect(page.getByTestId('contact-photo-preview')).toBeVisible();
  await page.getByTestId('field-lastName').fill('Fischer-Muster');
  await page.getByRole('button', { name: 'Speichern' }).click();
  const preview = page.frameLocator('[data-testid="card-preview"]');
  await expect(preview.getByRole('heading', { name: 'Toni Fischer-Muster' })).toBeVisible();
  await expect(preview.getByRole('img', { name: 'Foto von Toni Fischer-Muster' })).toBeVisible();

  await enable(page);
  await expect(page.getByTestId('card-open')).toBeVisible();
  await tile(page).getByRole('tab', { name: 'Sichtbar' }).click();
  const company = page.getByTestId('card-items').getByRole('checkbox', { name: /^Firma/ });
  await expect(company).toBeChecked();
  await page.getByTestId('card-items').getByText('Firma', { exact: false }).first().click();
  await expect(company).not.toBeChecked();
  await tile(page).getByRole('tab', { name: 'Karte' }).click();
  await expect(preview.locator('.firm')).toHaveCount(0);

  // neue zweite Adresse erst nach Rückfrage; Enter speichert hier nicht den Kontakt
  await tile(page).getByRole('tab', { name: 'QR-Code' }).click();
  const first = await page.getByTestId('card-url').innerText();
  await page.getByTestId('card-slug').fill('Toni Muster');
  await expect(page.getByTestId('card-slug')).toHaveValue('toni-muster');
  await page.getByTestId('card-slug').press('Enter');
  await expect(page.getByTestId('card-url')).toHaveText(first);
  await page.getByRole('button', { name: 'Adresse ändern' }).click();
  await expect(page.getByTestId('card-renew')).toBeVisible();
  await expect(page.getByTestId('card-slug')).toHaveValue('toni-muster');
  // der Link mit dem Anzeigenamen bleibt
  await expect(page.getByTestId('card-url')).toHaveText(first);
  expect(first).toMatch(/\/user\/[a-z0-9-]+$/);

  const url = await page.getByTestId('card-url').innerText();
  const [qr] = await Promise.all([page.waitForEvent('download'), page.getByTestId('card-qr-download').click()]);
  expect(qr.suggestedFilename()).toBe('Visitenkarte Toni Fischer-Muster QR-Code.png');
  const want = qrMatrix(url, 'H');
  const got = await readQr(page, await bytes(qr), want.length);
  expect(got.width).toBeGreaterThan(1000);
  expect(got.height).toBe(got.width);
  const wrong = want.flatMap((row, r) => row.map((on, c) => ({ r, c, bad: on !== got.on[r]![c] }))).filter((x) => x.bad);
  const mid = (want.length - 1) / 2;
  // nur das Bild in der Mitte verdeckt Module, und weit weniger als die Fehlerkorrektur H (30 %) verträgt
  expect(wrong.every((x) => Math.hypot(x.r - mid, x.c - mid) <= want.length * 0.13)).toBe(true);
  expect(wrong.length).toBeGreaterThan(0);
  expect(wrong.length / want.length ** 2).toBeLessThan(0.05);

  const [phone] = await Promise.all([page.waitForEvent('download'), page.getByTestId('card-phone-image').click()]);
  const b = await bytes(phone);
  expect([b.readUInt32BE(16), b.readUInt32BE(20)]).toEqual([1290, 2796]);

  if (!BACKEND) return;
  // öffentliche Seite ohne Anmeldung auf dem Handy
  const guest = await page.context().browser()!.newContext({ viewport: { width: 390, height: 844 } });
  const g = await guest.newPage();
  const origin = new URL(page.url()).origin;
  expect((await g.goto(`${origin}/api/v1/card/toni-muster`))!.status()).toBe(200);
  await expect(g.getByRole('heading', { name: 'Toni Fischer-Muster' })).toBeVisible();
  await expect(g.locator('.firm')).toHaveCount(0);
  expect(await g.getByRole('img', { name: 'Foto von Toni Fischer-Muster' }).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(480);
  const href = await g.getByRole('link', { name: 'Kontakt speichern' }).evaluate((a: HTMLAnchorElement) => a.href);
  const vcf = await guest.request.get(href);
  expect(vcf.headers()['content-type']).toContain('text/vcard');
  expect(await vcf.text()).toContain('FN:Toni Fischer-Muster');
  await guest.close();
});

test('Nur beim Kontakt eines Benutzers: Kunden und Organisationen haben keine Visitenkarte', async ({ page }) => {
  mockOnly();
  await boot(page, 'contacts/00000000-0003-4000-8000-000000000006?module=start');
  await expect(tile(page)).toBeVisible();
  for (const n of ['1', '2', '3']) {
    await page.goto(`/#/contacts/00000000-0003-4000-8000-00000000000${n}?module=start`);
    await expect(page.getByTestId('contact-side')).toBeVisible();
    await expect(page.getByTestId('field-displayName')).not.toHaveValue(/Fischer/);
    await expect(tile(page)).toHaveCount(0);
  }
});

test('Ohne eigenen Kontakt öffnet das eigene Bild einen neuen, vorausgefüllten', async ({ page }) => {
  mockOnly();
  await boot(page, 'contacts/00000000-0003-4000-8000-000000000006?module=start');
  await expect(tile(page)).toBeVisible();
  await page.getByTestId('contact-side').waitFor();
  await page.getByText('Das bin ich').click();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(tile(page)).toHaveCount(0);
  await openOwn(page);
  await expect(page).toHaveURL(/contacts\/new\?.*me=1/);
  await expect(page.getByRole('checkbox', { name: 'Das bin ich' })).toBeChecked();
  await expect(page.getByTestId('field-firstName')).toHaveValue('Testbenutzer');
});

test('Auf dem Handy öffnet „QR-Code laden“ das Teilen-Menü für die Fotos', async ({ browser, baseURL }) => {
  mockOnly();
  const ctx = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'de-CH' });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    navigator.canShare = () => true;
    navigator.share = async (d) => void ((window as unknown as { shared: string[] }).shared = (d!.files ?? []).map((f) => `${f.type} ${f.name}`));
  });
  await boot(page, 'contacts/00000000-0003-4000-8000-000000000006?module=start');
  await enable(page);
  await page.getByTestId('card-phone-image').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { shared?: string[] }).shared)).toEqual([expect.stringMatching(/^image\/png Visitenkarte .* iPhone\.png$/)]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await ctx.close();
});

test('Fenster „Visitenkarte“: Symbol oben am Kontakt, Karte, QR-Code, Link und Versand per E-Mail', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  await openOwn(page);
  await page.getByTestId('show-card').click();
  const box = page.getByTestId('business-card-dialog');
  await expect(box.getByTestId('card-preview')).toBeVisible();
  // aus: weder Link noch QR-Code noch Versand, aber derselbe Schalter wie in der Kachel
  await expect(box.getByTestId('card-off')).toBeVisible();
  await expect(box.getByTestId('card-link')).toHaveCount(0);
  await box.getByText('Öffentlich, ohne Anmeldung').click();
  await expect(box.getByTestId('card-qr')).toBeVisible();
  const link = box.getByTestId('card-link');
  await expect(link).toHaveAttribute('href', /\/user\/[a-z0-9-]+$/);
  await expect(link).toHaveAttribute('target', '_blank');

  // ohne Postfach: Hinweis mit Link zu den Einstellungen
  await expect(box.getByTestId('send-not-configured')).toContainText('Visitenkarten');
  await expect(box.getByTestId('card-mail-to')).toHaveCount(0);
  if (BACKEND) {
    const [tab] = await Promise.all([page.waitForEvent('popup'), link.click()]);
    await expect(tab.getByRole('link', { name: 'Kontakt speichern' })).toBeVisible();
    return; // Versand gegen den Server: tests/server/business-card.test.ts
  }
  await box.getByTestId('open-mail-settings').click();
  await page.getByTestId('smtp-host').fill('smtp.example.ch');
  await page.getByTestId('smtp-from').fill('ich@example.ch');
  await page.getByTestId('smtp-save').click();
  await expect(box.getByTestId('card-mail-to')).toBeAttached();
  await page.getByRole('button', { name: 'Schliessen', exact: true }).click();

  const field = box.getByTestId('card-mail-to').getByRole('combobox');
  await box.getByTestId('card-mail-send').click();
  await expect(box.getByRole('alert')).toContainText('gültige E-Mail-Adresse');
  // tippen, direkt senden
  await field.fill('gast@example.ch');
  await box.getByTestId('card-mail-send').click();
  await expect(page.getByText('An gast@example.ch')).toBeVisible();
  // Kontakt wählen: seine Adresse steht im Feld
  await field.click();
  const first = box.getByRole('option').first();
  const email = (await first.locator('span span').innerText()).trim();
  await first.click();
  await expect(box.getByTestId('creatable-value')).toHaveText(email);
  await box.getByTestId('card-mail-send').click();
  await expect(page.getByText(`An ${email}`)).toBeVisible();
});

test('Kunden haben oben kein Symbol für die Visitenkarte', async ({ page }) => {
  mockOnly();
  await boot(page, 'contacts/00000000-0003-4000-8000-000000000001?module=start');
  await expect(page.getByTestId('export-vcard')).toBeVisible();
  await expect(page.getByTestId('show-card')).toHaveCount(0);
});
