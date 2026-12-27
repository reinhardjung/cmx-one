import { expect, test } from '@playwright/test';
import { BACKEND, ME_NAME, boot, selectOption, waitList } from './helpers';

const ALEX = '00000000-0003-4000-8000-000000000001';
const BERGWERK = '00000000-0003-4000-8000-000000000066';

test('J1 Anmeldung/Abmeldung: nach Abmeldung kein Zugriff', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await expect(page.getByTestId('page-contacts')).toBeVisible();
  await page.getByTestId('logout').click();
  await expect(page.getByTestId('sign-in')).toBeVisible();
  await page.goto('/#/contacts?module=start');
  await expect(page.getByTestId('sign-in')).toBeVisible();
  // Frontend Edition: klar gekennzeichnete simulierte Anmeldung; Backend: Anmeldung über den Server (Phase 5: Pocket ID)
  await expect(page.getByText('Simulierte Anmeldung – nur Entwicklung/Test')).toHaveCount(BACKEND ? 0 : 1);
  await page.getByTestId('sign-in-button').click();
  await expect(page.getByTestId('page-contacts')).toBeVisible();
});

test('J2 Kontakt und Beleg: Aussteller und Rechnungsadresse im PDF', async ({ page }) => {
  await boot(page, 'receipts/new?module=business');
  await page.getByTestId('field-subject').fill('Jahresabrechnung');
  await selectOption(page, 'field-receipt-contact', 'Bergwerk Studio');
  // R07: Rechnungsadresse (nicht Hauptsitz) wird verwendet
  await expect(page.getByTestId('field-postal')).toHaveValue('Bergwerk Studio AG\nPostgasse 7\nCH-8049 Zürich');
  await page.getByTestId('add-position').click();
  await page.getByRole('menuitem', { name: 'Artikel', exact: true }).click();
  await page.getByTestId('add-position').click();
  await page.getByRole('menuitem', { name: 'Server', exact: true }).click();
  // R06: Nummer zuerst; Serverposition ohne Titelfeld
  await expect(page.getByTestId('position-article')).toContainText('1 Artikel');
  await expect(page.getByTestId('position-server')).toContainText('2 Server');
  await expect(page.getByTestId('position-server').getByTestId('position-title')).toHaveCount(0);
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('editor-title')).toHaveText('Jahresabrechnung');
  // Echtes PDF im neuen Tab (Browser-PDF-Viewer). Headless Chromium hat keinen Viewer → window.open abfangen und das erzeugte PDF lesen
  await page.evaluate(() => {
    const w = window as unknown as { __opened: string[]; open: (u?: string | URL) => Window | null };
    w.__opened = [];
    w.open = (u) => (w.__opened.push(String(u)), {} as Window);
  });
  await page.getByTestId('receipt-pdf').click();
  const pdf = await page.evaluate(async () => {
    const url = (window as unknown as { __opened: string[] }).__opened[0]!;
    const res = await fetch(url);
    return `${res.headers.get('content-type')}\n${await res.text()}`;
  });
  expect(pdf.startsWith('application/pdf\n')).toBe(true);
  expect(pdf).toContain('%PDF-1.4');
  expect(pdf).toContain('(Eigener Betrieb GmbH)');
  expect(pdf).toContain('(CH-8049 Z\\374rich)'); // „ü“ als WinAnsi-Oktalzeichen
  expect(pdf).not.toContain('Schweiz');
});

test('J3 Geräteausgabe mit Übergabeprotokoll und Rückgabe', async ({ page }) => {
  await boot(page, 'inventory-handovers?module=inventory');
  await page.getByTestId('page-add').click();
  const dlg = page.getByTestId('handover-editor');
  await page.getByTestId('handover-device').getByRole('combobox').click();
  await page.getByRole('option', { name: /^DV-\d{2}-0001 Arbeitsplatz Toni$/ }).click();
  await dlg.getByLabel('Tatsächlicher Termin').fill('2026-11-26');
  await dlg.getByRole('radio', { name: 'Rückgabe' }).check({ force: true });
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('handover-pdf')).toContainText('Übergabeprotokoll');
  await expect(page.getByTestId('handover-pdf')).toContainText('INV-00001');
  await page.getByTestId('handover-pdf').getByRole('button', { name: 'Schliessen' }).first().click();
  await page.goto('/#/inventory?module=inventory');
  await waitList(page);
  await expect(page.getByRole('row', { name: /INV-00001/ })).toContainText('Lager');
});

test('J4 Nachschlagewert: Anlegen beim Speichern, Abbrechen hinterlässt nichts', async ({ page }) => {
  await boot(page, `contacts/${ALEX}?module=start`);
  const field = page.getByTestId('field-categories');
  await field.getByRole('combobox').fill('Premium');
  await page.getByRole('option', { name: /„Premium“ hinzufügen/ }).click();
  await expect(field).toContainText('(neu)');
  // Abbrechen → verworfen, kein Eintrag in den Nachschlagetabellen
  await page.getByRole('button', { name: 'Abbrechen' }).click();
  await page.getByTestId('open-lookups').click();
  await expect(page.getByTestId('lookup-values').getByRole('textbox', { name: /^premium bearbeiten$/i })).toHaveCount(0);
  await page.keyboard.press('Escape');
  // Erneut und speichern → genau einmal vorhanden
  await field.getByRole('combobox').fill('premium ');
  await page.getByRole('option', { name: /hinzufügen/ }).click();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.getByTestId('open-lookups').click();
  await expect(page.getByTestId('lookup-values').getByRole('textbox', { name: 'premium bearbeiten', exact: true })).toHaveCount(1);
  // Duplikat über die Verwaltung (Original: Feld im Spaltenkopf): sofort markiert, Anlegen nicht möglich
  await page.getByTestId('lookup-new').fill('PREMIUM');
  await expect(page.getByTestId('lookup-duplicate')).toContainText('existiert bereits');
  await expect(page.getByTestId('lookup-save-new')).toHaveCount(0);
  await page.getByTestId('lookup-new').press('Enter');
  await expect(page.getByTestId('lookup-values').getByRole('textbox', { name: /^premium bearbeiten$/i })).toHaveCount(1);
});

test('J5 Datei: Drag-and-drop lädt sofort hoch und verknüpft; Fehler wird angezeigt', async ({ page }) => {
  await boot(page, `contacts/${ALEX}?module=start`);
  const drop = page.locator('[data-section="Dateien"]').getByTestId('file-drop');
  const dt = await page.evaluateHandle(() => {
    const d = new DataTransfer();
    d.items.add(new File(['%PDF-1.4 test'], 'Vertrag.pdf', { type: 'application/pdf' }));
    d.items.add(new File(['MZ'], 'virus.exe', { type: 'application/octet-stream' }));
    return d;
  });
  await drop.dispatchEvent('drop', { dataTransfer: dt });
  await expect(page.locator('[data-section="Dateien"] [data-testid="upload-item"][data-state="done"]')).toContainText('Vertrag.pdf');
  await expect(page.locator('[data-section="Dateien"] [data-testid="upload-item"][data-state="error"]')).toContainText('nicht erlaubt');
  await expect(page.getByTestId('record-files')).toContainText('Vertrag.pdf');
  await page.getByTestId('editor-save').click();
  await page.reload();
  await expect(page.getByTestId('record-files')).toContainText('Vertrag.pdf');
});

test('J6 Videokonferenz: Rückkehr und nicht verrechenbare Tätigkeit', async ({ page }) => {
  await boot(page, `contacts/${ALEX}?module=start`);
  // Video-Symbol öffnet den Meeting-Dialog (Standard: jetzt), Einladungen abwählen und starten
  await page.getByTestId('start-video').click();
  const dlg = page.getByTestId('meeting-invite-dialog');
  for (const box of await dlg.getByRole('checkbox', { checked: true }).all()) await box.uncheck({ force: true });
  await dlg.getByTestId('meeting-invite-submit').click();
  await expect(page.getByTestId('page-meeting-call')).toBeVisible();
  await expect(page.getByTestId('breadcrumb-current')).toHaveText('Meeting');
  await page.clock.runFor(5 * 60_000);
  await page.getByTestId('end-call').click();
  await expect(page.getByTestId('contact-editor')).toBeVisible();
  const card = page.getByTestId('activity-card').first();
  await expect(card).toContainText('Meeting');
  await expect(card.getByTestId('activity-info')).toHaveText('Meeting: Meeting mit Alex Sommer');
  await expect(card.getByTestId('activity-billable')).not.toHaveAttribute('data-selected', 'true');
});

test('J6b Meeting aus der Liste gestartet: Beenden führt zur Liste zurück', async ({ page }) => {
  await boot(page, 'meetings?module=meeting');
  await waitList(page);
  await page.getByTestId('page-add-menu').click();
  await page.getByRole('menuitem', { name: 'Jetzt starten' }).click();
  await expect(page.getByTestId('page-meeting-call')).toBeVisible();
  await page.getByTestId('end-call').click();
  await expect(page).toHaveURL(/#\/meetings\?module=meeting$/);
  await waitList(page);
});

test('Regel 141: Kopfkarte einer Organisation in zwei Zeilen, „Unsere Firma“ zuerst, nichts abgeschnitten; Handy ohne seitliches Schieben', async ({ page }) => {
  await page.setViewportSize({ width: 1650, height: 1000 });
  await boot(page, `contacts/${BERGWERK}?module=start`);
  const head = page.getByLabel('Stammdaten');
  const y = async (l: import('@playwright/test').Locator) => (await l.boundingBox())!;
  await head.getByTestId('field-vatNumber').fill('CHE-123.456.789 MWST');
  await head.getByLabel('KundenNr.').fill('KD-261227-071327');
  // beide Zeilen enden rechts bündig
  const right = async (id: string) => { const b = await y(head.getByTestId(id)); return b.x + b.width; };
  expect(Math.abs((await right('contact-status')) - (await right('field-legalForm')))).toBeLessThan(2);
  const flag = await y(head.getByTestId('flag-isOwnCompany'));
  const vat = await y(head.getByTestId('field-vatNumber'));
  for (const id of ['field-customer-since', 'contact-status']) expect(Math.abs((await y(head.getByTestId(id))).y - vat.y)).toBeLessThan(40);
  expect(flag.x + flag.width).toBeLessThan((await y(head.getByLabel('Firmengründung').first())).x);
  expect(Math.abs(flag.y + flag.height / 2 - (vat.y + vat.height / 2))).toBeLessThan(20);
  const cut = await head.locator('input:not([type=url])').evaluateAll((els) => els.filter((e) => (e as HTMLInputElement).value && e.scrollWidth > e.clientWidth + 1).map((e) => (e as HTMLInputElement).value));
  expect(cut).toEqual([]);
  // längster Status in einer Zeile und ganz lesbar
  await selectOption(page, 'contact-status', 'Kontakt-Verbot');
  const status = await head.getByTestId('contact-status').getByText('Kontakt-Verbot').first().evaluate((e) => ({ cut: e.scrollWidth > e.clientWidth + 1, height: e.getBoundingClientRect().height }));
  expect(status).toEqual({ cut: false, height: expect.any(Number) });
  expect(status.height).toBeLessThan(30);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  // der Inhaltsbereich versteckt, was übersteht: dort darf nichts abgeschnitten sein
  await expect.poll(() => page.locator('main').evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
});

test('R14: neuer Datensatz hat angemeldeten Benutzer als Verantwortlichen', async ({ page }) => {
  await boot(page, 'contacts/new?module=start');
  await expect(page.getByTestId('field-responsible')).toContainText(ME_NAME);
});

test('R05: Kennzeichen getrennt, MWST neben Organisationskennzeichen', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  await expect(page.getByTestId('flag-isOwnCompany')).toBeVisible();
  await expect(page.getByTestId('flag-isMe')).toHaveCount(0);
  const flag = await page.getByTestId('flag-isOwnCompany').boundingBox();
  const vat = await page.getByTestId('field-vatNumber').boundingBox();
  expect(vat!.x).toBeGreaterThan(flag!.x + flag!.width - 1);
  await page.goto(`/#/contacts/${ALEX}?module=start`);
  await expect(page.getByTestId('flag-isMe')).toBeVisible();
  await expect(page.getByTestId('flag-isOwnCompany')).toHaveCount(0);
});

test('Regel 141: Kopfkarte einer Person – „Das bin ich“ zuerst in der zweiten Zeile, keine HR-ID; Wechsel der Kontaktart passt die Zeile an', async ({ page }) => {
  await boot(page, `contacts/${ALEX}?module=start`);
  const head = page.getByLabel('Stammdaten');
  const me = head.getByTestId('flag-isMe');
  await expect(me).toBeVisible();
  await expect(head.getByLabel('HR-ID')).toHaveCount(0);
  const [m, o, n] = [(await me.boundingBox())!, (await head.getByTestId('field-organization').boundingBox())!, (await head.getByTestId('field-customer-since').boundingBox())!];
  expect(m.x + m.width).toBeLessThan(o.x);
  expect(o.x).toBeLessThan(n.x);
  // auf Höhe der Eingabefelder: innerhalb der Zeile, unterhalb der Beschriftung
  expect(m.y).toBeGreaterThan(o.y + 15);
  expect(m.y + m.height).toBeLessThanOrEqual(o.y + o.height + 2);
  await selectOption(page, 'field-kind', 'Organisation');
  await expect(head.getByLabel('HR-ID')).toBeVisible();
  await expect(me).toHaveCount(0);
  await selectOption(page, 'field-kind', 'Person');
  await expect(me).toBeVisible();
  await expect(head.getByLabel('HR-ID')).toHaveCount(0);
});
