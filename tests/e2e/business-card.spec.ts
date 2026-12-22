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

test('Visitenkarte: vorausgefüllt und aus, bearbeiten, speichern, QR-Code und iPhone-Bild laden', async ({ page }) => {
  await boot(page, 'business-card?module=meeting');
  await expect(page.getByTestId('nav-business-card')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('card-enabled').getByRole('switch')).not.toBeChecked();
  await expect(page.getByTestId('card-company')).not.toHaveValue('');
  // nichts geändert: kein Entwurf; laden geht erst mit gespeicherter Adresse
  await expect(page.getByTestId('card-qr-download')).toBeDisabled();

  await page.getByTestId('card-photo-input').setInputFiles({ name: 'lina.png', mimeType: 'image/png', buffer: await portrait(page) });
  await page.getByTestId('card-firstName').fill('Lina');
  await page.getByTestId('card-lastName').fill('Muster');
  await page.getByTestId('card-jobTitle').fill('Beratung');
  await page.getByTestId('card-mobile').fill('+41 79 555 01 99');
  await page.getByTestId('card-slug').fill('Lina Muster');
  await expect(page.getByTestId('card-slug')).toHaveValue('lina-muster');
  const preview = page.frameLocator('[data-testid="card-preview"]');
  await expect(preview.getByRole('heading', { name: 'Lina Muster' })).toBeVisible();
  await expect(preview.getByText('+41 79 555 01 99')).toBeVisible();
  await page.getByTestId('card-eye-mobile').click();
  await expect(preview.getByText('+41 79 555 01 99')).toHaveCount(0);

  // Fehler steht am Feld
  await page.getByLabel('Link hinzufügen', { exact: true }).click();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByTestId('card-link').getByRole('alert')).toHaveText('Das ist keine gültige Adresse.');
  await page.getByTestId('card-link').getByRole('textbox').last().fill('linkedin.com/in/lina-muster');
  await page.getByTestId('card-enabled').getByText('Öffentlich, ohne Anmeldung').click();
  await page.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await expect(page.getByTestId('card-open')).toBeVisible();

  const url = await page.getByTestId('card-url').innerText();
  expect(url).toMatch(/\/lina-muster$/);
  const [qr] = await Promise.all([page.waitForEvent('download'), page.getByTestId('card-qr-download').click()]);
  expect(qr.suggestedFilename()).toBe('Visitenkarte Lina Muster QR-Code.png');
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

  // neue Adresse: Hinweis, und bis zum Speichern kein QR-Code zum Laden
  await page.getByTestId('card-renew').click();
  await expect(page.getByTestId('card-moved')).toBeVisible();
  await expect(page.getByTestId('card-qr-download')).toBeDisabled();
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(page.getByTestId('card-slug')).toHaveValue('lina-muster');

  if (!BACKEND) return;
  // öffentliche Seite ohne Anmeldung auf dem Handy
  const guest = await page.context().browser()!.newContext({ viewport: { width: 390, height: 844 } });
  const g = await guest.newPage();
  const origin = new URL(page.url()).origin;
  expect((await g.goto(`${origin}/api/v1/card/lina-muster`))!.status()).toBe(200);
  await expect(g.getByRole('heading', { name: 'Lina Muster' })).toBeVisible();
  await expect(g.getByText('+41 79 555 01 99')).toHaveCount(0);
  expect(await g.getByRole('img', { name: 'Foto von Lina Muster' }).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(480);
  const href = await g.getByRole('link', { name: 'Kontakt speichern' }).evaluate((a: HTMLAnchorElement) => a.href);
  const vcf = await guest.request.get(href);
  expect(vcf.headers()['content-type']).toContain('text/vcard');
  expect(await vcf.text()).toContain('FN:Lina Muster');
  await guest.close();
});

test('Karten im Team: nur Administration sieht und schaltet aus', async ({ page }) => {
  mockOnly();
  await boot(page, 'business-card?module=meeting');
  const team = page.getByTestId('card-team');
  await team.getByLabel(/ausschalten$/).click();
  await page.getByRole('dialog').getByRole('button').last().click();
  await expect(team).toHaveCount(0);
});

test('Ohne Administrationsrecht: eigene Karte ja, Karten im Team nein', async ({ page }) => {
  mockOnly();
  await boot(page, 'business-card?module=meeting', { role: 'member' });
  await expect(page.getByTestId('card-enabled')).toBeVisible();
  await expect(page.getByTestId('card-team')).toHaveCount(0);
});

test('Auf dem Handy öffnet „QR-Code laden“ das Teilen-Menü für die Fotos', async ({ browser, baseURL }) => {
  mockOnly();
  const ctx = await browser.newContext({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'de-CH' });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    navigator.canShare = () => true;
    navigator.share = async (d) => void ((window as unknown as { shared: string[] }).shared = (d!.files ?? []).map((f) => `${f.type} ${f.name}`));
  });
  await boot(page, 'business-card?module=meeting');
  await page.getByRole('button', { name: 'Speichern' }).click();
  await page.getByTestId('card-phone-image').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { shared?: string[] }).shared)).toEqual([expect.stringMatching(/^image\/png Visitenkarte .* iPhone\.png$/)]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await ctx.close();
});
