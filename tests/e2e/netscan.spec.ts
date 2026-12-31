import { expect, test } from '@playwright/test';
import { BACKEND, boot, mockOnly, selectOption } from './helpers';

/** NetScan (Regeln 124 und 150): Seite unter System direkt über WebScan, Netzscan mit Link */
const CONTACT = 'Bergwerk Studio';

test('NetScan: Netzscan anlegen, Link verschicken, Verlauf und neuer Link', async ({ page }) => {
  mockOnly();
  await boot(page, 'netscan?module=system');
  const nav = page.getByRole('navigation', { name: 'System Navigation' });
  await expect(nav.getByRole('link')).toHaveText(['Dashboard', 'Daten', 'Backup', 'Video', 'Updates', 'Pakete', 'VPN', 'NetScan', 'WebScan', 'SiteScan', 'MailScan', 'Netzplan']);
  await expect(page.getByText('Noch keine NetScans.')).toBeVisible();
  await page.goto('/#/netscan/new?module=system');
  // ohne Kontakt gibt es niemanden, an den der Link gehen kann
  await expect(page.getByTestId('netscan-email')).toBeDisabled();
  await expect(page.getByTestId('netscan-sms')).toBeDisabled();
  await expect(page.getByTestId('netscan-state')).toHaveText('Neu');
  await selectOption(page, 'field-contact', CONTACT);
  await expect(page.getByTestId('netscan-email')).toBeEnabled();

  // Auswahl der Adresse, Rückfrage mit der Adresse, dann speichern und verschicken
  await page.getByTestId('netscan-email').click();
  const item = page.getByRole('menuitem').first();
  const address = (await item.textContent())!;
  await item.click();
  const dialog = page.getByTestId('confirm-dialog');
  await expect(dialog).toContainText('@');
  await dialog.getByRole('button', { name: 'Senden' }).click();
  await expect(page.getByTestId('netscan-state')).toHaveText('Läuft');
  await expect(page).toHaveURL(/netscan\/[0-9a-f-]{36}/);
  await expect(page.getByTestId('netscan-log')).toContainText('Link per E-Mail an');
  expect(address).toContain('@');
  const link = page.getByTestId('netscan-link').getByRole('textbox').or(page.locator('input[data-testid=netscan-link]'));
  const first = await link.inputValue();
  expect(first).toMatch(/\/netscan\/[0-9a-f-]{36}$/);
  await expect(link).toHaveAttribute('readonly', '');

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await link.hover();
  await page.getByTestId('netscan-copy').click();
  await expect(page.getByTestId('netscan-log')).toContainText('Link kopiert');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(first);

  await page.getByTestId('netscan-new-link').click();
  await dialog.getByRole('button', { name: 'Neuer Link' }).click();
  await expect(page.getByTestId('netscan-state')).toHaveText('Neu');
  await expect(link).not.toHaveValue(first);

  // ohne Artikel keine automatische Rechnung
  await expect(page.getByTestId('netscan-auto-invoice').getByRole('checkbox').or(page.locator('input[data-testid=netscan-auto-invoice]')).first()).toBeDisabled();
  await page.goto('/#/netscan?module=system');
  await expect(page.getByRole('row', { name: new RegExp(CONTACT) })).toContainText('Neu');
});

test('NetScan: Ergebnis von Hand hochladen, Bericht, Netze und Anleitung für den Kunden', async ({ page }) => {
  test.skip(!BACKEND, 'braucht den Server');
  test.setTimeout(120_000);
  await boot(page, 'netscan/new?module=system');
  await selectOption(page, 'field-contact', CONTACT);
  await page.getByRole('button', { name: 'Speichern' }).first().click();
  const link = page.getByTestId('netscan-link').getByRole('textbox').or(page.locator('input[data-testid=netscan-link]'));
  await expect(link).toHaveValue(/\/netscan\/[0-9a-f-]{36}$/);

  const guide = await page.context().newPage();
  await guide.goto(new URL(await link.inputValue()).pathname);
  // zuerst die Unterschrift, ohne Vorgabe zur Dauer
  await expect(guide.getByRole('heading', { name: 'Netzwerk-Scan erlauben' })).toBeVisible();
  await expect(guide.locator('body')).not.toContainText('Terminal');
  await guide.locator('#b').click();
  await expect(guide.locator('#f')).toHaveText('Bitte deinen Namen eingeben.');
  await guide.getByLabel('Vorname und Name').fill('Mia Muster');
  await guide.locator('#b').click();
  await expect(guide.locator('#f')).toHaveText('Bitte im Feld unterschreiben.');
  const draw = async () => {
    await guide.locator('#u').scrollIntoViewIfNeeded();
    const box = (await guide.locator('#u').boundingBox())!;
    await guide.mouse.move(box.x + 60, box.y + 90);
    await guide.mouse.down();
    for (let i = 1; i <= 24; i++) await guide.mouse.move(box.x + 60 + i * 14, box.y + 90 + Math.sin(i) * 45);
    await guide.mouse.up();
  };
  await draw();
  await guide.getByRole('button', { name: 'Löschen' }).click();
  await expect(guide.locator('#p')).toHaveAttribute('d', '');
  await draw();
  await guide.locator('#b').click();
  await expect(guide.locator('#f')).toHaveText('Bitte wählen, wie lange das gilt.');
  await guide.getByLabel(/nur für diesen einen Scan/).check();
  await expect(guide.locator('#f')).toBeEmpty();
  if (process.env.SHOT) {
    await guide.screenshot({ path: '/tmp/consent1.png', fullPage: true });
    await guide.setViewportSize({ width: 390, height: 844 });
    await guide.screenshot({ path: '/tmp/consent2.png', fullPage: true });
  }
  await guide.locator('#b').click();
  await expect(guide.getByRole('heading', { name: 'Netzwerk-Scan starten' })).toBeVisible();
  await expect(guide.locator('#z')).toContainText('/start)"');
  await expect(guide.locator('body')).not.toContainText(CONTACT);
  await guide.locator('#z').hover();
  await guide.locator('#k').click();
  await expect(guide.locator('#k')).toHaveAttribute('aria-label', 'Kopiert');
  await guide.close();

  await page.reload();
  await expect(page.getByTestId('scan-consent')).toContainText('Einverständnis von Mia Muster');
  await expect(page.getByTestId('scan-consent')).toContainText('nur für diesen Scan');
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/ns-editor.png' });
  await page.getByTestId('netscan-file').setInputFiles({ name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from('x') });
  await expect(page.getByText(/weder eine ZIP-Datei/)).toBeVisible();
  await page.getByTestId('netscan-file').setInputFiles('tests/fixtures/netscan-inventur.json');
  await expect(page.getByTestId('netscan-log')).toContainText('Ergebnis von Hand hochgeladen');
  // ohne Chromium auf dem Server (CI) entsteht kein PDF: dann Fehlerhaft mit Ticket
  await expect(page.getByTestId('netscan-state')).toHaveText(/Abgeschlossen|Fehlerhaft/, { timeout: 60_000 });
  if ((await page.getByTestId('netscan-state').textContent()) === 'Fehlerhaft') {
    await expect(page.getByTestId('netscan-ticket')).toBeVisible();
    return;
  }
  const download = page.waitForEvent('download');
  await page.getByTestId('netscan-files').getByRole('button').click();
  expect((await download).suggestedFilename()).toBe(`Netzwerkdokumentation ${CONTACT} 2026-12-18.pdf`);
  await page.goto('/#/netscan?module=system');
  await expect(page.getByTestId('netscan-network')).toContainText(CONTACT);
  await page.getByTestId('netscan-network-toggle').click();
  await expect(page.getByTestId('netscan-scan')).toContainText('20 Geräte, 13 Hinweise');
});

test('NetScan: «Verrechnung» unter «Kontakt», Artikel mit Nummer und Name; Liste filtert und verlinkt Kontakt und Artikel', async ({ page }) => {
  await boot(page, 'netscan/new?module=system');
  const save = async (contact: string, article: string) => {
    await selectOption(page, 'field-contact', contact);
    await page.getByTestId('netscan-article').getByRole('combobox').click();
    await page.getByRole('option', { name: article }).first().click();
    await expect(page.getByTestId('netscan-article').getByTestId('creatable-value')).toContainText(article);
    await page.getByTestId('editor-save').click();
    await expect(page).toHaveURL(/netscan\/[0-9a-f-]{36}/);
  };
  await save(CONTACT, 'Support-Stunde');
  await expect(page.locator('[data-section]').filter({ hasText: /^(Zuständig|Kontakt|Verrechnung|Dateien)/ }).locator('h2')).toHaveText(['Zuständig', 'Kontakt', 'Verrechnung', 'Dateien']);
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/shot/netscan-editor.png' });
  await page.goto('/#/netscan/new?module=system');
  await save('Atelier Nord', 'Hosting');
  await page.goto('/#/netscan?module=system');
  await expect(page.getByTestId('row')).toHaveCount(2);
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/shot/netscan-liste.png' });

  const article = page.getByTestId('filter-article');
  await article.click();
  await page.getByRole('option', { name: /Support-Stunde/ }).click();
  await expect(page.getByTestId('row')).toHaveCount(1);
  await expect(page.getByTestId('row')).toContainText(CONTACT);
  await article.fill('');
  await page.getByTestId('filter-customer').fill('Atelier');
  await expect(page.getByTestId('row')).toHaveCount(1);
  await expect(page.getByTestId('link-article')).toHaveAttribute('href', /#\/articles\/[0-9a-f-]{36}\?.*variant=/);

  // CMD-/Ctrl-Klick: neuer Tab, die Liste bleibt stehen
  const opened = page.context().waitForEvent('page');
  await page.getByTestId('link-customer').click({ modifiers: ['ControlOrMeta'] });
  await expect(await opened).toHaveURL(/contacts\//);
  await (await opened).close();
  await expect(page).toHaveURL(/#\/netscan\?/);
  await page.getByTestId('link-article').click();
  await expect(page).toHaveURL(/articles\//);
  await page.goBack();
  await page.getByTestId('link-customer').first().click();
  await expect(page).toHaveURL(/contacts\//);
  await page.goBack();
  await page.getByTestId('row').first().getByTestId('netscan-chip').or(page.getByTestId('row').first().getByText('Neu', { exact: true })).first().click();
  await expect(page).toHaveURL(/netscan\/[0-9a-f-]{36}/);
});

test('NetScan: nicht ohne Administrationsrecht', async ({ page }) => {
  mockOnly();
  await boot(page, 'netscan?module=system', { role: 'member' });
  await expect(page.getByText('diesen Bereich')).toBeVisible();
  await expect(page.getByTestId('page-netscan')).toHaveCount(0);
});
