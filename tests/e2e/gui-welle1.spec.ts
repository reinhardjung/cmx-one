import { expect, test } from '@playwright/test';
import { chooseIn, BACKEND, ME_NAME, boot, selectOption, waitList, openSelect, pickView } from './helpers';

/** Welle 1 der GUI-Änderungen (docs/GUI-AENDERUNGEN.md): G02, G07, G12, G23, G27. */

const BERGWERK = '00000000-0003-4000-8000-000000000066';

test('G12 Spalten: „Alle anzeigen“ und „Standard“', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  const dlg = page.getByTestId('column-config');
  // Backend auf langsamen CI-Rechnern: der erste Klick kann vor dem Aufbau der Werkzeugleiste kommen – bis zu 30 s erneut versuchen (17.12.2026)
  await expect(async () => {
    if (!(await dlg.isVisible())) await page.getByTestId('tb-columns').click();
    await expect(dlg).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  // Standard (17.12.2026): Kontaktbild, Video, Name, Organisation, Telefon, E-Mail, Kategorien; 10 weitere (Bestand seit 27.12.2026) über die Auswahl
  await expect(dlg).toContainText('7 von 17 Spalten sichtbar');
  await dlg.getByTestId('column-config-all').click();
  await expect(dlg).toContainText('17 von 17 Spalten sichtbar');
  await expect(dlg.getByTestId('column-config-all')).toBeDisabled();
  await dlg.getByTestId('column-config-default').click();
  await expect(dlg).toContainText('7 von 17 Spalten sichtbar');
  await dlg.getByTestId('column-config-all').click();
  await page.getByTestId('column-config-save').click();
  await expect(page.getByRole('columnheader', { name: /Geburtstag/ })).toBeVisible();
});

test('G02 Datumsfeld: Schweizer Eingabe, Anzeige nach Einstellung, ungültig wird gemeldet', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  const field = page.getByLabel('Kunde seit', { exact: true });
  await field.fill('3.4.25');
  await field.press('Tab');
  await expect(field).toHaveValue('03.04.2025');
  await field.fill('11/02/2026');
  await field.press('Tab');
  await expect(page.getByText(/Ungültiges Datum – Format TT\.MM\.JJJJ/)).toBeVisible();
  await field.fill('heute');
  await field.press('Tab');
  await expect(field).toHaveValue('26.11.2026');
});

test('G02 Datumsfeld: Kalenderauswahl übernimmt das Datum', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  const field = page.getByLabel('Kunde seit', { exact: true });
  await field.fill('01.11.2026');
  await field.press('Tab');
  await field.locator('xpath=..').getByRole('button', { name: 'Kalender öffnen' }).click();
  await page.getByRole('dialog', { name: 'Datum wählen' }).getByRole('button', { name: /15\. November 2026/ }).click();
  await expect(field).toHaveValue('15.11.2026');
});

test('G02 Datumsfeld: Kalender per Tastatur erreichbar', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  const field = page.getByLabel('Kunde seit', { exact: true });
  await field.focus();
  await page.keyboard.press('Tab');
  await expect(field.locator('xpath=..').getByRole('button', { name: 'Kalender öffnen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Datum wählen' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Datum wählen' })).toHaveCount(0);
});

test('G07 Telefon: Listen als Karten ohne Umschalter', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, 'contacts?module=start');
  await waitList(page);
  await expect(page.getByTestId('grid')).toBeVisible();
  await expect(page.getByTestId('tb-view-list')).toHaveCount(0);
  await expect(page.getByRole('table')).toBeHidden();
});

test('G23 Projekte: Zeitleiste, Aufgaben mit „Nur meine“, überfällig markiert, 100 % nicht rot', async ({ page }) => {
  await boot(page, 'projects?module=projects');
  await waitList(page);
  // Kanban und Zeitleiste sind Ansichten der Liste, keine Menüpunkte mehr (Designentscheid 30.11.2026)
  await expect(page.getByRole('navigation', { name: 'Projekte Navigation' }).getByRole('link', { name: 'Zeitleiste' })).toHaveCount(0);
  await expect(page.getByTestId('tb-view')).toBeVisible();
  // „Archiv aufräumen“ fällig am 13.11.2026, geplant → überfällig; „Büro-Umzug“ abgeschlossen → nicht überfällig
  await expect(page.getByRole('row', { name: /Archiv aufräumen/ }).getByTestId('due-overdue')).toBeVisible();
  await expect(page.getByRole('row', { name: /Büro-Umzug/ }).getByTestId('due-overdue')).toHaveCount(0);
  // Fortschritt ist im Original keine Standardspalte → in der Kachelansicht prüfen
  await pickView(page, 'Kacheln');
  const done = page.getByRole('meter', { name: 'Fortschritt Büro-Umzug' });
  await expect(done.locator('span').last()).not.toHaveCSS('color', 'rgb(220, 38, 38)');
  await pickView(page, 'Liste');
  await page.goto('/#/tasks?module=projects');
  await expect(page.getByRole('heading', { name: 'Aufgaben', exact: true })).toBeVisible();
  await page.getByTestId('filter-only-mine').click();
  await waitList(page);
  await expect(page.getByTestId('row').first()).toContainText(ME_NAME);
});

test('G27 Tickets: ein Modul, altes Support-Lesezeichen, Hilfe öffnet neues Ticket', async ({ page }) => {
  await boot(page, 'support?module=support');
  await expect(page.getByTestId('page-support')).toBeVisible();
  const rail = page.getByRole('navigation', { name: 'Module' });
  await expect(rail.getByRole('link', { name: 'Support' })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Tickets Navigation' }).getByRole('link', { name: 'Dashboard' })).toBeVisible();
  await page.getByTestId('open-support-ticket').click();
  await expect(page.getByTestId('ticket-editor')).toBeVisible();
});

/* Nachträge zu Welle 1 (27.11.2026): G35 Papierkorb im Kopf der Aktionsspalte, Mehrfachbearbeitung entfernt, G34 Exportumfang */

test('G35 Markierte über den Papierkorb im Spaltenkopf löschen, Mehrfachbearbeitung entfernt', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  await expect(page.getByTestId('tb-bulk')).toHaveCount(0);
  await expect(page.getByTestId('delete-selected')).toHaveCount(0);
  await expect(page.getByTestId('selected-count')).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Nico Meier auswählen' }).check({ force: true });
  await page.getByRole('checkbox', { name: 'Sam Winter auswählen' }).check({ force: true });
  await expect(page.getByTestId('selected-count')).toContainText('2');
  await page.getByTestId('delete-selected').click();
  await expect(page.getByRole('dialog')).toContainText('2 Einträge werden in den Papierkorb verschoben');
  await page.getByRole('button', { name: 'In Papierkorb' }).click();
  await expect(page.getByText('2 Einträge in den Papierkorb verschoben')).toBeVisible();
  await expect(page.getByRole('row', { name: /Nico Meier/ })).toHaveCount(0);
  await expect(page.getByTestId('page-summary')).toHaveText('1–10 von 10 Einträgen');
  await expect(page.getByTestId('delete-selected')).toHaveCount(0);
});

test('Aktionsspalte ist in allen Listen gleich breit', async ({ page }) => {
  const widths: number[] = [];
  for (const hash of ['contacts?module=start', 'articles?module=start', 'receipts?module=start', 'inventory?module=inventory', 'tickets?module=tickets', 'servers?module=server']) {
    await boot(page, hash);
    await waitList(page);
    await expect(page.getByTestId('row').first()).toBeVisible();
    const box = await page.locator('thead th.cmx-sticky-actions').first().boundingBox();
    widths.push(Math.round(box!.width));
  }
  expect(new Set(widths).size, `Breiten: ${widths.join(', ')}`).toBe(1);
});

test('G34 Export: markierte, sonst gefilterte, sonst alle', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  const exportBtn = page.getByTestId('tb-export');
  await expect(exportBtn).toHaveAccessibleName('Exportieren (ZIP): alle');
  await page.getByTestId('filter-name').fill('Berg');
  await waitList(page);
  // gefilterte Liste abwarten: sonst ersetzt sie die Zeilen erst während des Klicks auf „Kim Berger“ (wackelig, 18.12.2026)
  await expect(page.getByTestId('row').filter({ hasNotText: 'Berg' })).toHaveCount(0);
  await expect(exportBtn).toHaveAccessibleName('Exportieren (ZIP): gefilterte');
  let dl = page.waitForEvent('download');
  await exportBtn.click();
  await dl;
  await expect(page.getByText(/Export erstellt: \d+ Einträge? \(gefilterte\)/)).toBeVisible();
  await page.getByRole('checkbox', { name: 'Kim Berger auswählen' }).check({ force: true });
  await expect(exportBtn).toHaveAccessibleName('Exportieren (ZIP): 1 markierte');
  dl = page.waitForEvent('download');
  await exportBtn.click();
  await dl;
  await expect(page.getByText('Export erstellt: 1 Eintrag (markierte)')).toBeVisible();
});

test('G36 „+“ im Bearbeitungsformular: neuer Datensatz, Rückfrage bei ungespeicherten Änderungen', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  await expect(page.getByTestId('editor-title')).toHaveText('Bergwerk Studio');
  await page.getByLabel('KundenNr.', { exact: true }).fill('K-9999');
  await page.getByTestId('editor-add').click();
  await expect(page.getByRole('dialog')).toContainText('Ungespeicherte Änderungen verwerfen?');
  await page.getByRole('button', { name: 'Abbrechen' }).last().click();
  await expect(page.getByTestId('editor-title')).toHaveText('Bergwerk Studio');
  await page.getByTestId('editor-add').click();
  await page.getByRole('button', { name: 'Verwerfen und neu anlegen' }).click();
  await expect(page).toHaveURL(/#\/contacts\/new/);
  // „+“ bleibt auch im neuen Formular: leert es wieder (mit Rückfrage bei Eingaben)
  const name = page.getByLabel('Anzeigename', { exact: false }).first();
  await name.fill('Entwurf');
  await page.getByTestId('editor-add').click();
  await page.getByRole('button', { name: 'Verwerfen und neu anlegen' }).click();
  await expect(name).toHaveValue('');
  await expect(page).toHaveURL(/#\/contacts\/new/);
});

test('G36 „+“ im Snippet-Editor (eigene Seite, Regel 111): neuer Eintrag, Rückfrage bei ungespeicherten Änderungen', async ({ page }) => {
  await boot(page, 'snippets?module=server');
  await waitList(page);
  await page.getByRole('link', { name: 'Speicherplatz prüfen' }).click();
  await expect(page).toHaveURL(/#\/snippets\/[0-9a-f-]{36}/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const name = page.getByTestId('snippet-name');
  await expect(name).toHaveValue('Speicherplatz prüfen');
  await name.fill('Geändert');
  await page.getByTestId('editor-add').click();
  await page.getByRole('button', { name: 'Verwerfen und neu anlegen' }).click();
  await expect(page.getByTestId('editor-title')).toHaveText('Neues Snippet');
  await expect(name).toHaveValue('');
  // ohne Änderungen keine Rückfrage
  await page.getByTestId('editor-add').click();
  await expect(page.getByText('Ungespeicherte Änderungen verwerfen?')).toHaveCount(0);
  // rechts Zuständig und Kontakt; Kontakt bleibt gespeichert
  await name.fill('Kundenbefehl');
  await page.getByTestId('snippet-content').fill('uptime');
  await expect(page.getByTestId('field-responsible')).toBeVisible();
  await page.getByTestId('field-contact').getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Toni Fischer', exact: true }).click();
  await page.getByTestId('editor-save').click();
  await expect(page).not.toHaveURL(/snippets\/new/);
  await page.reload();
  await expect(name).toHaveValue('Kundenbefehl');
  await expect(page.getByTestId('field-contact').getByTestId('label-contact')).toHaveAttribute('href', /#\/contacts\/[0-9a-f-]{36}\?/);
  await page.getByTestId('editor-back').click();
  await expect(page.getByTestId('row').filter({ hasText: 'Kundenbefehl' })).toHaveCount(1);
});

test('G39 Banken in den Einstellungen; Standardbank wird in neuen Belegen vorbelegt', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  await page.getByTestId('open-settings').click();
  await page.getByRole('tab', { name: 'Banken' }).click();
  const list = page.getByTestId('bank-accounts');
  await expect(list.getByRole('row', { name: /QR-Konto/ })).toContainText('QR-IBAN');
  await expect(list.getByRole('row', { name: /Geschäftskonto/ })).toContainText('Standard');
  // eigene Seite wie Kontakte (Regel 176), Einstellungen gehen zu; zurück stehen sie wieder beim Reiter „Banken“
  await list.getByRole('link', { name: 'QR-Konto' }).click();
  const editor = page.getByTestId('account-editor');
  await expect(editor).toContainText('Gültige QR-IBAN');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(editor.getByTestId('field-responsible')).toBeVisible();
  await expect(editor.getByTestId('notes-card')).toHaveCount(1);
  await page.getByTestId('account-default').click();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.getByTestId('editor-back').click();
  await expect(list.getByRole('row', { name: /QR-Konto/ })).toContainText('Standard');
  await expect(list.getByRole('row', { name: /Geschäftskonto/ })).not.toContainText('Standard');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Einstellungen' })).toBeHidden();
  await page.goto('/#/receipts/new?module=business');
  // G15: Bank im Feld, vollständige IBAN darunter
  await expect(page.getByTestId('field-bank')).toContainText('QR-Konto · Standard');
  await expect(page.getByTestId('bank-iban')).toHaveText('CH44 3199 9123 0008 8901 2 · QR-IBAN');
  // Vorbelegung gilt nicht als ungespeicherte Änderung: „Abbrechen“ führt direkt zur Liste (sonst: „Änderungen verworfen“)
  await page.getByRole('button', { name: 'Abbrechen', exact: true }).click();
  await expect(page).toHaveURL(/#\/receipts\?/);
});

test('G37/G38 Datensicherung: ZIP exportieren, ändern, ZIP im Seitenbereich importieren mit Rückfrage, überschreiben', async ({ page }) => {
  await boot(page, 'articles?module=start');
  await waitList(page);
  // Export (alle) als ZIP
  const dl = page.waitForEvent('download');
  await page.getByTestId('tb-export').click();
  const zipPath = await (await dl).path();
  expect((await (await dl).suggestedFilename())).toMatch(/^cmx-articles-\d{4}-\d{2}-\d{2}\.zip$/);
  // Einen Artikel ändern
  await page.getByRole('link', { name: 'Wartung' }).click();
  await page.getByRole('textbox', { name: 'Titel', exact: true }).fill('Wartung GEÄNDERT');
  await page.getByTestId('editor-save').click();
  // der Titel folgt schon der Eingabe; erst nach dem Speichern zur Liste, sonst fragt CMX One nach ungespeicherten Änderungen
  await expect(page.getByText('Gespeichert', { exact: true })).toBeVisible();
  await page.goto('/#/articles?module=start');
  await waitList(page);
  // Import-Bereich erscheint in der Seite, kein Dialog
  await expect(page.getByTestId('import-panel')).toHaveCount(0);
  await page.getByTestId('tb-import').click();
  await expect(page.getByTestId('import-panel')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByTestId('import-panel').locator('input[type=file]').setInputFiles(zipPath!);
  const preview = page.getByTestId('import-preview');
  await expect(preview).toContainText('3 Datensätze');
  await expect(preview).toContainText('3 bereits vorhanden');
  await page.getByText('Mit der Sicherung überschreiben').click();
  await page.getByTestId('import-run').click();
  await expect(page.getByText('Import abgeschlossen')).toBeVisible();
  await expect(page.getByTestId('import-panel')).toHaveCount(0); // nach dem Import wieder ausgeblendet
  await expect(page.getByRole('row', { name: /Wartung/ })).not.toContainText('GEÄNDERT');
});

test('Speichern läuft noch und jemand wählt „Speichern und verlassen“: ein Datensatz, kein falscher Konflikt', async ({ page }) => {
  await boot(page, 'articles/new?module=start', { latency: 1200 });
  await page.getByRole('textbox', { name: 'Titel', exact: true }).fill('Nur einmal');
  // mit echtem Backend verzögert der Test die Antwort selbst
  await page.route('**/api/v1/articles', async (route) => {
    if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  await page.getByTestId('editor-save').click();
  await page.goto('/#/articles?module=start');
  await page.getByTestId('leave-save').click();
  await expect(page).toHaveURL(/#\/articles\?/);
  await expect(page.getByRole('link', { name: 'Nur einmal', exact: true })).toHaveCount(1, { timeout: 20_000 });
  await expect(page.getByText('Speichern fehlgeschlagen')).toHaveCount(0);
});

test('G22 Dateien: Knopf „Hochladen“ statt Ablagefläche (G38 abgelöst)', async ({ page }) => {
  await boot(page, 'files?module=files');
  await waitList(page);
  await expect(page.getByText('Dateien hier ablegen – sie werden sofort hochgeladen')).toHaveCount(0);
  await expect(page.getByTestId('tb-import')).toHaveCount(0);
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('files-upload').click();
  await (await chooser).setFiles({ name: 'Liste.txt', mimeType: 'text/plain', buffer: Buffer.from('Eins') });
  await expect(page.locator('[data-testid="upload-item"][data-state="done"]')).toContainText('Liste.txt');
});

test('Entscheid 02.12.: Dateien – „Hochladen“ wählt Dateien, Ablegen überall in der Liste, Hinweis erst beim Darüberziehen', async ({ page }) => {
  await boot(page, 'files?module=files');
  await waitList(page);
  const hint = page.getByText('Dateien hier ablegen – sie werden sofort hochgeladen');
  await expect(hint).toHaveCount(0);
  // seit 15.12.2026 Knopf „Hochladen“ im Seitenkopf statt „+“
  await expect(page.getByTestId('files-upload')).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('files-upload').click();
  await (await chooser).setFiles({ name: 'Notiz.txt', mimeType: 'text/plain', buffer: Buffer.from('Hallo') });
  await expect(page.locator('[data-testid="upload-item"][data-state="done"]')).toContainText('Notiz.txt');
  await expect(page.getByTestId('row').filter({ hasText: 'Notiz.txt' })).toBeVisible();
  // Ziehen über die Liste zeigt den Hinweis, Verlassen blendet ihn wieder aus, Ablegen lädt hoch
  const area = page.getByTestId('file-drop-area');
  const dt = await page.evaluateHandle(() => {
    const d = new DataTransfer();
    d.items.add(new File(['%PDF-1.4 test'], 'Offerte.pdf', { type: 'application/pdf' }));
    return d;
  });
  await page.getByTestId('row').first().dispatchEvent('dragenter', { dataTransfer: dt });
  await expect(hint).toBeVisible();
  await page.getByTestId('row').first().dispatchEvent('dragleave', { dataTransfer: dt });
  await expect(hint).toHaveCount(0);
  await page.getByTestId('row').first().dispatchEvent('dragenter', { dataTransfer: dt });
  await area.dispatchEvent('drop', { dataTransfer: dt });
  await expect(hint).toHaveCount(0);
  await expect(page.locator('[data-testid="upload-item"][data-state="done"]').filter({ hasText: 'Offerte.pdf' })).toBeVisible();
  await expect(page.getByTestId('row').filter({ hasText: 'Offerte.pdf' })).toBeVisible();
  // Änderungsverlauf je Datei im Detail
  await page.getByTestId('row').filter({ hasText: 'Offerte.pdf' }).getByRole('link', { name: 'Offerte.pdf' }).click();
  const hist = page.getByTestId('file-panel').getByTestId('file-history');
  await expect(hist.getByRole('listitem')).not.toHaveCount(0);
  await expect(hist).not.toContainText('Notiz.txt');
});

test('G03 QR-Standard: Vorschlag automatisch, bei CH-IBAN in EUR Swiss QR oder EPC wählbar', async ({ page }) => {
  await boot(page, 'receipts?module=business');
  await waitList(page);
  await page.getByTestId('row').filter({ hasText: 'Hosting Übersicht' }).getByRole('link').first().click(); // G16: Nummer ist der Zeilenlink
  const field = page.getByTestId('field-qr-standard');
  await expect(field).toContainText('Automatisch – Swiss QR-Rechnung');
  await expect(page.getByTestId('qr-standard-hint')).toContainText('CH-IBAN in CHF');
  // CHF: EPC nicht angeboten
  await field.getByRole('combobox').click();
  await expect(page.getByRole('option')).toHaveText(['Automatisch – Swiss QR-Rechnung', 'Swiss QR-Rechnung', 'Ohne QR-Code (Bankverbindung)']);
  await page.keyboard.press('Escape');
  // EUR auf SEPA-fähiger CH-IBAN: beide Standards wählbar
  // Altversion: Währung aus der Beleg-Länderauswahl
  await selectOption(page, 'field-currency', 'EUR – Euro');
  await expect(page.getByTestId('qr-standard-hint')).toContainText('EPC-QR ebenfalls möglich');
  await field.getByRole('combobox').click();
  await page.getByRole('option', { name: 'EPC-QR (SEPA/GiroCode)' }).click();
  await expect(field).toContainText('EPC-QR (SEPA/GiroCode)');
  // zurück auf CHF: Wahl wird als nicht möglich gemeldet, nicht stillschweigend ersetzt
  await selectOption(page, 'field-currency', 'CHF – Schweizer Franken');
  await expect(field).toContainText('(nicht möglich)');
  await expect(page.getByRole('alert').filter({ hasText: 'für diese Bankverbindung nicht möglich' })).toContainText('nur in EUR');
});

test('G40 Druckvorlage in den Einstellungen wirkt auf das Beleg-PDF (Fusstext, Fenster rechts, Datumsblock)', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  await page.getByTestId('open-settings').click();
  await page.getByRole('tab', { name: 'Belege' }).click();
  const box = page.getByTestId('receipt-print-settings');
  await expect(box.getByTestId('print-footer-invoice')).toHaveText('**Vielen Dank für den Auftrag und das Vertrauen in meine Dienstleistungen**');
  await box.getByTestId('print-footer-invoice').fill('**Merci vielmal**');
  await box.getByTestId('print-profile-invoice').getByRole('combobox').click();
  await page.getByRole('option', { name: 'DL, Fenster rechts' }).click();
  await box.getByTestId('print-save').click();
  await expect(page.getByText('Druckvorlage gespeichert')).toBeVisible();
  await page.getByRole('button', { name: 'Schliessen' }).last().click();
  await expect(page.getByRole('dialog', { name: 'Einstellungen' })).toBeHidden();
  await page.goto('/#/receipts?module=business');
  await waitList(page);
  await page.getByTestId('row').filter({ hasText: 'Hosting Übersicht' }).getByRole('link').first().click(); // G16: Nummer ist der Zeilenlink
  await page.evaluate(() => {
    const w = window as unknown as { __opened: string[]; open: (u?: string | URL) => Window | null };
    w.__opened = [];
    w.open = (u) => (w.__opened.push(String(u)), {} as Window);
  });
  await page.getByTestId('receipt-pdf').click();
  const pdf = await page.evaluate(async () => (await fetch((window as unknown as { __opened: string[] }).__opened[0]!)).text());
  expect(pdf).toContain('(Merci vielmal)');
  expect(pdf).toContain('(Leistungszeitraum)');
  expect(pdf).toContain('(Eigener Betrieb GmbH \\225 Werkstrasse 5 \\225 CH-8049 Z\\374rich)');
  // Fenster rechts: Empfänger rechts der Seitenmitte, Datumsblock links
  const x = (t: string) => Number(new RegExp(`([\\d.]+) [\\d.]+ Td \\(${t}\\)`).exec(pdf)![1]);
  expect(x('Bergwerk Studio AG')).toBeGreaterThan(290);
  expect(x('Datum')).toBeLessThan(100);
});

test('G40 Kontaktbild des Firmenkontakts (Kamera-Symbol) erscheint als Logo im Briefkopf des Beleg-PDFs', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  await page.getByRole('link', { name: /Eigener Betrieb/ }).first().click();
  // kein separates „Logo hochladen“ mehr; Status steht neben der MWST-Nr.
  await expect(page.getByText('Logo hochladen')).toHaveCount(0);
  await expect(page.getByTestId('contact-photo-upload')).toHaveCSS('cursor', 'pointer');
  const vat = (await page.getByTestId('field-vatNumber').boundingBox())!;
  const st = (await page.getByTestId('contact-status').boundingBox())!;
  expect(st.x).toBeGreaterThan(vat.x + vat.width - 1);
  expect(Math.abs(st.y + st.height - (vat.y + vat.height))).toBeLessThan(12);
  // 2 × 1 Pixel PNG (blau)
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGNgYPgPRgwMDAA/9gP9hIhG8wAAAABJRU5ErkJggg==', 'base64');
  await page.getByTestId('contact-photo-input').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByTestId('contact-photo-preview')).toBeVisible();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.goto('/#/receipts?module=business');
  await waitList(page);
  await page.getByTestId('row').filter({ hasText: 'Hosting Übersicht' }).getByRole('link').first().click(); // G16: Nummer ist der Zeilenlink
  await page.evaluate(() => {
    const w = window as unknown as { __opened: string[]; open: (u?: string | URL) => Window | null };
    w.__opened = [];
    w.open = (u) => (w.__opened.push(String(u)), {} as Window);
  });
  // Logo wird beim Öffnen des Belegs vorbereitet; danach PDF erzeugen
  await expect(async () => {
    await page.getByTestId('receipt-pdf').click();
    const pdf = await page.evaluate(async () => {
      const o = (window as unknown as { __opened: string[] }).__opened;
      return (await fetch(o[o.length - 1]!)).text();
    });
    expect(pdf).toContain('/Filter [/ASCIIHexDecode /DCTDecode]');
    expect(pdf).toMatch(/\/Im1 Do/);
  }).toPass({ timeout: 30_000 }); // Logo-Vorbereitung + PDF-Erzeugung kann unter Volllast länger dauern
});

test('Design 30.11.: Aufgaben – Statusfilter im Spaltenkopf (Original), Kanban und Zeitleiste als Ansicht, Editor als eigene Seite', async ({ page }) => {
  await boot(page, 'tasks?module=projects');
  await waitList(page);
  // keine Kennzahlen/Filterzeile mehr über der Liste
  await expect(page.getByText('Erfasste Arbeitszeit')).toHaveCount(0);
  await page.getByTestId('filter-status').selectOption('In Arbeit');
  await waitList(page);
  await expect(page.getByTestId('row')).toHaveCount(1);
  await page.getByTestId('filter-status').selectOption('');
  await waitList(page);
  // Kanban: Ziehen per Tastatur (Alt+Pfeil) ändert den Status
  await pickView(page, 'Kanban');
  const open = page.getByTestId('kanban-col-open');
  await expect(open.getByTestId('kanban-card')).toHaveCount(2);
  const card = open.getByTestId('kanban-card').filter({ hasText: 'Inhalte migrieren' });
  await card.focus();
  await page.keyboard.press('Alt+ArrowRight');
  await expect(page.getByTestId('kanban-col-in_progress').getByTestId('kanban-card').filter({ hasText: 'Inhalte migrieren' })).toBeVisible();
  // Zeitleiste: Projekte mit ihren Aufgaben, Überfälliges markiert
  await pickView(page, 'Zeitleiste');
  await expect(page.getByTestId('timeline')).toBeVisible();
  await expect(page.getByTestId('timeline-overdue').first()).toBeVisible();
  await page.getByTestId('timeline-scale-month').click();
  await expect(page.getByTestId('timeline')).toContainText('Nov');
  // Klick öffnet die Aufgabe als eigene Seite mit „+“
  await pickView(page, 'Liste');
  await waitList(page);
  await page.getByRole('link', { name: 'Rollen abstimmen' }).click();
  await expect(page).toHaveURL(/#\/tasks\/[0-9a-f-]+/);
  await expect(page.getByTestId('task-editor')).toBeVisible();
  await expect(page.getByTestId('editor-add')).toBeVisible();
  // alte Lesezeichen führen in die passende Ansicht
  await page.goto('/#/kanban?module=projects');
  await expect(page.getByTestId('kanban')).toBeVisible();
  await expect(page).toHaveURL(/#\/tasks/);
});

test('Design 30.11.: Projekte mit Kanban (Status per Ziehen) und Zeitleiste', async ({ page }) => {
  await boot(page, 'projects?module=projects');
  await waitList(page);
  // Original 1.17.39: Statusfilter im Spaltenkopf statt Reiter (Projektstatus wird über die Bezeichnung gefiltert)
  await expect(page.getByRole('tab', { name: /Abgeschlossen/ })).toHaveCount(0);
  await page.getByTestId('filter-status').selectOption('In Arbeit');
  await waitList(page);
  await expect(page.getByTestId('row')).toHaveCount(2);
  await page.getByTestId('filter-status').selectOption('');
  await waitList(page);
  await expect(page.getByTestId('row')).toHaveCount(4);
  // Gruppe über der Tabelle, Titel mit Gruppe als Unterzeile
  await expect(page.getByTestId('row').filter({ hasText: 'Kundenportal' })).toContainText('Kundenprojekte');
  await selectOption(page, 'project-group-filter', 'Intern');
  await waitList(page);
  await expect(page.getByTestId('row')).toHaveCount(1);
  await selectOption(page, 'project-group-filter', 'Alle Gruppen');
  await waitList(page);
  await pickView(page, 'Kanban');
  await expect(page.getByTestId('kanban-col-done').getByTestId('kanban-card')).toContainText('Büro-Umzug');
  // Verschieben per Tastatur (Alt+Pfeil; Spalten: Geplant, In Arbeit, Abgeschlossen, Pausiert). HTML5-Ziehen lässt
  // sich in der CI-Umgebung nicht zuverlässig auslösen (15.12.2026, zwei Versuche); dieselbe Statusänderung.
  const card = (col: string) => page.getByTestId(`kanban-col-${col}`).getByTestId('kanban-card').filter({ hasText: 'Archiv aufräumen' });
  for (const [from, to] of [['planned', 'in_progress'], ['in_progress', 'done'], ['done', 'on_hold']] as const) {
    await card(from).focus();
    await page.keyboard.press('Alt+ArrowRight');
    await expect(card(to)).toBeVisible();
  }
  await expect(page.getByTestId('kanban-col-on_hold').getByTestId('kanban-card').filter({ hasText: 'Archiv aufräumen' })).toBeVisible();
  await pickView(page, 'Zeitleiste');
  await expect(page.getByTestId('gantt-row')).toHaveCount(4);
  await expect(page.getByTestId('timeline-child').first()).toBeVisible();
});

test('Original 1.17.39: Projekt-Maske mit Priorität, geschätzter Arbeitszeit, Beteiligten und Pocket-ID-Gruppen', async ({ page }) => {
  await boot(page, 'projects/00000000-0006-4000-8000-000000000003?module=projects');
  await expect(page.getByTestId('project-editor')).toBeVisible();
  await expect(page.getByTestId('field-name')).toHaveValue('Kundenportal');
  await expect(page.getByTestId('field-priority')).toContainText('Hoch');
  await expect(page.getByTestId('field-estimate')).toHaveValue('2400');
  // Beteiligte seit 15.12.2026 als Chips unter „Zuständig“ (Pocket-ID-Gruppen nicht mehr in der Maske)
  const box = page.getByTestId('project-participants');
  await expect(box.getByTestId('participant-chip').filter({ hasText: 'Alex Sommer' })).toBeVisible();
  await selectOption(page, 'field-priority', 'Dringend');
  await page.getByTestId('field-estimate').fill('600');
  await box.getByRole('button', { name: 'Alex Sommer entfernen' }).click();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('field-priority')).toContainText('Dringend');
  await expect(page.getByTestId('field-estimate')).toHaveValue('600');
  await expect(page.getByTestId('project-participants').getByTestId('participant-chip')).toHaveCount(0);
  // Liste: Priorität als Spalte mit Auswahlfilter
  await page.goto('/#/projects?module=projects');
  await waitList(page);
  await page.getByTestId('filter-priority').selectOption('Dringend');
  await waitList(page);
  await expect(page.getByTestId('row')).toHaveCount(1);
  await expect(page.getByTestId('row').first()).toContainText('Kundenportal');
});

test('Original 1.17.39: übrige Felder – Ticket-Fälligkeit, Aufgaben-Schätzung, Server-Provider/Tags, Instanz-URL, Transaktion mit Verwendungszweck', async ({ page }) => {
  await boot(page, 'tickets?module=tickets');
  await waitList(page);
  await expect(page.getByRole('columnheader', { name: /^Fälligkeit/ })).toBeVisible();
  await expect(page.getByTestId('row').filter({ hasText: 'Zertifikat läuft ab' })).toContainText('15.12.2026');
  await page.goto('/#/tasks/00000000-000d-4000-8000-000000000001?module=projects');
  await expect(page.getByTestId('field-estimate')).toHaveValue('240');
  await expect(page.getByTestId('project-participants')).toBeVisible();
  await page.goto('/#/servers?module=server');
  await waitList(page);
  for (const h of ['Provider', 'Tags']) await expect(page.getByRole('columnheader', { name: new RegExp(`^${h}`) })).toBeVisible();
  await page.getByTestId('filter-tags').fill('staging');
  await waitList(page);
  await expect(page.getByTestId('row')).toHaveCount(1);
  await expect(page.getByTestId('row').first()).toContainText('Staging');
  await page.getByTestId('row').first().getByRole('link', { name: 'Staging' }).click();
  await expect(page.getByTestId('field-provider')).toContainText('Hetzner');
  await page.getByTestId('field-tags').fill('staging, test');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.goto('/#/instances?module=server');
  await waitList(page);
  for (const h of ['Instanztyp', 'URL']) await expect(page.getByRole('columnheader', { name: new RegExp(`^${h}`) })).toBeVisible();
  await expect(page.getByTestId('row').filter({ hasText: 'Atelier Website' })).toContainText('https://projekt-1.example.invalid');
  await page.goto('/#/payments?module=business&tab=transactions');
  await waitList(page);
  await page.getByTestId('page-add').click();
  const dlg = page.getByTestId('transaction-editor');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await dlg.getByLabel('Betrag').fill('80');
  await dlg.getByLabel('Gegenpartei').fill('Zweck Muster');
  await dlg.getByTestId('field-purpose').fill('Wartung Dezember');
  await page.getByTestId('editor-save').click();
  await expect(page).not.toHaveURL(/payments\/new/);
  await page.getByTestId('editor-back').click();
  await expect(page.getByRole('row', { name: /Zweck Muster/ })).toContainText('Wartung Dezember');
});

test('Original: Nachschlagetabellen je Bereich – Reiter quer, Feld im Spaltenkopf filtert und legt an (Enter), Esc leert', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  await page.getByTestId('open-lookups').click();
  const dlg = page.getByTestId('lookup-dialog');
  await expect(dlg.getByRole('heading', { name: 'Nachschlagetabellen · Kontakte' })).toBeVisible();
  await selectOption(page, 'lookup-group', 'Artikel');
  await expect(dlg.getByRole('heading', { name: 'Nachschlagetabellen · Artikel' })).toBeVisible();
  await dlg.getByTestId('lookup-type-article.unit').click();
  await expect(dlg.getByTestId('lookup-type-article.unit')).toHaveAttribute('aria-selected', 'true');
  await dlg.getByTestId('lookup-new').fill('zzz');
  await expect(dlg.getByTestId('lookup-empty')).toHaveText('Keine Nachschlagewerte gefunden.');
  await expect(dlg.getByTestId('lookup-save-new')).toBeVisible();
  await dlg.getByTestId('lookup-new').press('Escape');
  await expect(dlg.getByTestId('lookup-new')).toHaveValue('');
  await expect(dlg).toBeVisible();
  await dlg.getByTestId('lookup-new').fill('Palette');
  await dlg.getByTestId('lookup-new').press('Enter');
  await expect(dlg.getByRole('textbox', { name: 'Palette bearbeiten' })).toBeVisible();
  await expect(dlg.getByTestId('lookup-new')).toHaveValue('');
  // Bearbeiten direkt in der Zeile: Enter speichert, Esc verwirft
  const box = dlg.getByRole('textbox', { name: 'Palette bearbeiten' });
  await box.fill('Paletten');
  await box.press('Escape');
  await expect(box).toHaveValue('Palette');
  await box.fill('Paletten');
  await box.press('Enter');
  await expect(dlg.getByRole('textbox', { name: 'Paletten bearbeiten' })).toBeVisible();
  // Entfernen mit Rückfrage
  await dlg.getByRole('button', { name: 'Paletten entfernen' }).click();
  await page.getByTestId('lookup-confirm-ok').click();
  await expect(dlg.getByRole('textbox', { name: 'Paletten bearbeiten' })).toHaveCount(0);
});

test('G45 Kontakt-Editor ohne Leerraum: Tätigkeiten direkt unter Kommunikation/Adressen, Seitenspalte daneben', async ({ page }) => {
  await page.setViewportSize({ width: 1680, height: 1000 });
  for (const hash of ['contacts/new?module=start', `contacts/${BERGWERK}?module=start`]) {
    await boot(page, hash);
    const main = page.getByTestId('contact-main');
    const side = page.getByTestId('contact-side');
    await expect(main).toBeVisible();
    const box = async (name: string) => (await page.locator(`[data-section="${name}"]`).boundingBox())!;
    const komm = await box('Kommunikation');
    const addr = await box('Adressen');
    const act = await box('Tätigkeiten');
    const s = (await side.boundingBox())!;
    // seit 1.0.12 steht bei bestehenden Kontakten der „E-Mail-Verlauf“ (DESIGN-DECISIONS Nr. 36) über den Tätigkeiten:
    // gemessen wird die erste Karte der Hauptspalte
    const first = (await main.locator('[data-section]').first().boundingBox())!;
    // Abstand zwischen Unterkante Kommunikation/Adressen und der Hauptspalte = Rasterabstand (16 px), nicht die Höhe der Seitenspalte
    expect(first.y - Math.max(komm.y + komm.height, addr.y + addr.height)).toBeLessThanOrEqual(24);
    expect(act.y).toBeGreaterThanOrEqual(first.y);
    expect(s.x).toBeGreaterThan(act.x + act.width - 1);
    expect(act.y).toBeLessThan(s.y + s.height);
  }
});

test('Altversion: Messenger/soziales Netzwerk mit Dienst, Kommunikationsart, Status Kontakt-Verbot', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  await expect(page.getByTestId('editor-title')).toHaveText('Bergwerk Studio');
  await page.locator('[data-section="Kommunikation"]').getByRole('button', { name: 'Ansprechpartner hinzufügen' }).first().click();
  const card = page.getByTestId('person-card').first();
  await card.getByTestId('add-messenger').click();
  const row = card.getByTestId('channel-row').last();
  await openSelect(row.getByTestId('channel-label'));
  await page.getByRole('option', { name: 'Signal' }).click();
  await row.getByTestId('channel-messenger').fill('+41 79 123 45 67');
  await card.getByTestId('add-social').click();
  const social = card.getByTestId('channel-row').last();
  await openSelect(social.getByTestId('channel-label'));
  await page.getByRole('option', { name: 'LinkedIn' }).click();
  await social.getByTestId('channel-social').fill('https://www.linkedin.com/company/bergwerk');
  await page.getByTestId('contact-status').click();
  await page.getByRole('option', { name: /Kontakt-Verbot/ }).click();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(card.getByTestId('channel-messenger')).toHaveValue('+41 79 123 45 67');
  await expect(card.getByTestId('channel-row').filter({ has: page.getByTestId('channel-social') }).getByTestId('channel-label')).toContainText('LinkedIn');
  await expect(page.getByTestId('contact-status')).toContainText('Kontakt-Verbot');
});

test('Altversion: Kontaktbild hochladen und vCard exportieren', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  await expect(page.getByTestId('editor-title')).toHaveText('Bergwerk Studio');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.getByTestId('contact-photo-input').setInputFiles({ name: 'bild.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByTestId('contact-photo-preview')).toBeVisible();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-vcard').click()]);
  expect(download.suggestedFilename()).toBe('Bergwerk Studio.vcf');
  const text = await (await download.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
  expect(text.startsWith('BEGIN:VCARD\r\nVERSION:4.0')).toBe(true);
  expect(text).toContain('KIND:org');
  expect(text).toContain('PHOTO:data:image/png;base64,');
});

test('Regel 144 Kontaktbild: Kamera lädt hoch (auch neuer Kontakt), Klick aufs Bild wählt aus Dateien und kopiert', async ({ page }) => {
  await boot(page, 'contacts/new?module=business');
  const png = (c: string) => Buffer.from(c, 'base64');
  const red = png('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==');
  const blue = png('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAEElEQVR4nGNgYPgPRgwMDAA/9gP9hIhG8wAAAABJRU5ErkJggg==');
  const width = () => page.getByTestId('contact-photo-preview').evaluate((i: HTMLImageElement) => i.naturalWidth);
  const camera = async (name: string, buffer: Buffer) => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('contact-photo-upload').click()]);
    await chooser.setFiles({ name, mimeType: 'image/png', buffer });
  };
  await camera('rot-144.png', red);
  await expect.poll(width).toBe(1);
  // auch mit vorhandenem Bild lädt die Kamera hoch
  await camera('blau-144.png', blue);
  await expect.poll(width).toBe(2);

  // Klick aufs Bild (hier per Tastatur): Auswahl aus Dateien, Suche, Enter in der Suche speichert nichts
  await page.getByTestId('contact-photo-pick').focus();
  await page.keyboard.press('Enter');
  const dlg = page.getByTestId('image-picker');
  await expect(dlg.getByTestId('image-picker-item').filter({ hasText: 'blau-144.png' })).toBeVisible();
  await dlg.getByTestId('image-picker-search').fill('rot-144');
  await expect(dlg.getByTestId('image-picker-item')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(dlg).toBeVisible();
  await dlg.getByTestId('image-picker-item').click();
  await expect(dlg).toHaveCount(0);
  await expect.poll(width).toBe(1);

  // Abbrechen ändert nichts
  await page.getByTestId('contact-photo-pick').click();
  await dlg.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(dlg).toHaveCount(0);
  expect(await width()).toBe(1);

  // eigene Kopie: die gewählte Datei steht jetzt zweimal in Dateien
  await page.getByTestId('contact-photo-pick').click();
  await dlg.getByTestId('image-picker-search').fill('rot-144');
  await expect(dlg.getByTestId('image-picker-item')).toHaveCount(2);
  await page.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);

  await page.getByLabel('Kontaktbild entfernen').click();
  await expect(page.getByTestId('contact-photo-preview')).toHaveCount(0);
});

test('Altversion: Kontakte aus CSV (Feldzuordnung, Semikolon) und vCard (mit Bild) importieren', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  await page.getByTestId('tb-import').click();
  const panel = page.getByTestId('contact-import');
  await expect(panel).toBeVisible();
  const csv = 'Vorname;Nachname;E-Mail;Natel;Kategorie;Unbekannt\r\nLena;Importa;lena@import.example;+41 79 000 11 22;Kunde;x\r\nTim;Tabelle;tim@import.example;;Neue Kategorie;y\r\n';
  await panel.locator('input[type=file]').setInputFiles({ name: 'kontakte.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await expect(panel).toContainText('2 Kontakte erkannt');
  const mapping = page.getByTestId('import-mapping');
  await expect(page.getByTestId('import-map-0')).toContainText('Vorname');
  await expect(page.getByTestId('import-map-3')).toContainText('Mobil');
  await expect(page.getByTestId('import-map-5')).toContainText('Nicht importieren');
  await expect(mapping).toContainText('lena@import.example');
  await page.getByTestId('contact-import-run').click();
  await expect(page.getByText('2 Kontakte importiert')).toBeVisible();
  await page.getByTestId('filter-name').fill('Importa');
  await expect(page.getByRole('row', { name: /Lena Importa/ })).toContainText('lena@import.example');

  await page.getByTestId('tb-import').click();
  const vcf = ['BEGIN:VCARD', 'VERSION:3.0', 'N:Karte;Vera;;Frau;', 'FN:Vera Karte', 'EMAIL;TYPE=WORK:vera@vcard.example', 'IMPP;X-SERVICE-TYPE=Signal:sgnl:+41790001122',
    'PHOTO;ENCODING=b;TYPE=PNG:iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'END:VCARD', ''].join('\r\n');
  await page.getByTestId('contact-import').locator('input[type=file]').setInputFiles({ name: 'vera.vcf', mimeType: 'text/vcard', buffer: Buffer.from(vcf) });
  await expect(page.getByTestId('contact-import-preview')).toContainText('Vera Karte');
  await expect(page.getByTestId('contact-import-preview')).toContainText('mit Bild');
  await page.getByTestId('contact-import-run').click();
  await expect(page.getByText('1 Kontakte importiert')).toBeVisible();
  await page.getByTestId('filter-name').fill('Vera Karte');
  await page.getByRole('link', { name: 'Vera Karte' }).click();
  await expect(page.getByTestId('contact-photo-preview')).toBeVisible();
  await expect(page.getByTestId('channel-messenger')).toHaveValue('+41790001122');
});

test('Altversion: Kanton/Bundesland als Auswahl je Land', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  await expect(page.getByTestId('editor-title')).toHaveText('Bergwerk Studio');
  const card = page.getByTestId('address-card').first();
  await card.getByTestId('addr-region').click();
  await expect(page.getByRole('option', { name: 'Appenzell Innerrhoden' })).toBeVisible();
  await page.getByRole('option', { name: 'Zürich' }).click();
  await expect(card.getByTestId('addr-region')).toContainText('Zürich');
});

test('Adressart über den Kartentitel wählen (feste Werte, kein Feld „Art“)', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  await expect(page.getByTestId('editor-title')).toHaveText('Bergwerk Studio');
  const card = page.getByTestId('address-card').first();
  await expect(card.getByLabel('Art', { exact: true })).toHaveCount(0);
  await card.getByTestId('addr-kind').click();
  for (const k of ['Geschäftlich', 'Rechnung', 'Lieferung', 'Privat', 'Andere']) await expect(page.getByRole('menuitem', { name: k })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Lieferung' }).click();
  await expect(card.getByTestId('addr-kind')).toContainText('Lieferung');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.goto('/#/contacts?module=start');
  await page.goto(`/#/contacts/${BERGWERK}?module=start`);
  await expect(page.getByTestId('address-card').first().getByTestId('addr-kind')).toContainText('Lieferung');
});

test('Regel 141: „Kurzinfo“ an jeder Adresse und jedem Ansprechpartner, über die Suche auffindbar', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  const persons = page.getByTestId('person-card');
  const addresses = page.getByTestId('address-card');
  await expect(addresses).toHaveCount(2);
  await expect(addresses.getByLabel('Kurzinfo')).toHaveCount(2);
  await expect(addresses.getByText('Bezeichnung', { exact: true })).toHaveCount(0);
  await page.getByLabel('Ansprechpartner hinzufügen').click();
  await expect(persons).toHaveCount(1);
  await expect(persons.getByLabel('Kurzinfo')).toHaveCount(1);
  await persons.first().getByLabel('Kurzinfo').fill('Nur vormittags erreichbar');
  await addresses.first().getByLabel('Kurzinfo').fill('Rampe Nord');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(persons.first().getByLabel('Kurzinfo')).toHaveValue('Nur vormittags erreichbar');
  await expect(addresses.first().getByLabel('Kurzinfo')).toHaveValue('Rampe Nord');
  await page.getByTestId('global-search').fill('vormittags');
  await expect(page.getByRole('option').filter({ hasText: 'Bergwerk Studio' }).first()).toBeVisible();
});

test('Regel 141: Karte des Ansprechpartners heisst wie die Person, ohne Name „Ansprechpartner 1“', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  const cards = page.getByTestId('person-card');
  await page.getByLabel('Ansprechpartner hinzufügen').click();
  await expect(cards.nth(0)).toContainText('Ansprechpartner 1');
  await cards.nth(0).getByLabel('Nachname').fill('Jung');
  await expect(cards.nth(0).getByText('Jung', { exact: true })).toBeVisible();
  await cards.nth(0).getByLabel('Vorname').fill('Reinhard');
  await expect(cards.nth(0).getByText('Reinhard Jung', { exact: true })).toBeVisible();
  await expect(cards.nth(0)).not.toContainText('Ansprechpartner');
  await expect(cards.nth(0).getByText('Standard', { exact: true })).toBeVisible();
  // langer Name wird gekürzt, „als Standard“ und Papierkorb bleiben in der Karte
  await page.getByLabel('Ansprechpartner hinzufügen').click();
  await expect(cards.nth(1)).toContainText('Ansprechpartner 2');
  await cards.nth(1).getByLabel('Vorname').fill('Maximiliane Alexandra Theodora');
  await cards.nth(1).getByLabel('Nachname').fill('von Hohenstein-Wittelsbacher');
  const title = cards.nth(1).getByText('Maximiliane Alexandra Theodora von Hohenstein-Wittelsbacher', { exact: true });
  expect(await title.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  const card = (await cards.nth(1).boundingBox())!;
  const bin = (await cards.nth(1).getByRole('button', { name: 'Entfernen' }).last().boundingBox())!;
  expect(bin.x + bin.width).toBeLessThanOrEqual(card.x + card.width);
  await expect(cards.nth(1).getByRole('button', { name: 'als Standard' })).toBeVisible();
});

test('Regel 141: Die Adressart bestimmt die Rechnungsadresse; „+“ neben einer Adresse fügt direkt darunter ein', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  const cards = page.getByTestId('address-card');
  await expect(cards).toHaveCount(2);
  // statt „Standard“ und „Rechnungsadresse“ nur noch „Auch Lieferadresse“, kein Abzeichen mehr
  await expect(cards.getByRole('checkbox')).toHaveCount(2);
  await expect(cards.getByText('Rechnungsadresse', { exact: true })).toHaveCount(0);
  await expect(cards.getByText('Standard', { exact: true })).toHaveCount(0);
  // neue Adresse direkt unter der ersten, Reihenfolge bleibt gespeichert
  await cards.nth(0).getByTestId('add-address-below').click();
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(1).getByTestId('addr-kind')).toContainText('Geschäftlich');
  await cards.nth(1).getByTestId('addr-street').fill('Neugasse');
  await cards.nth(1).getByTestId('addr-zip').fill('8005');
  await cards.nth(1).getByTestId('addr-city').fill('Zürich');
  await cards.nth(1).getByTestId('addr-kind').click();
  await page.getByRole('menuitem', { name: 'Rechnung' }).click();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(1).getByTestId('addr-street')).toHaveValue('Neugasse');
  await expect(cards.nth(2).getByTestId('addr-street')).toHaveValue('Postgasse');
  // „Auch Lieferadresse“: bei einer Adresse gesetzt = bei den anderen ausgegraut, dort abwählbar
  const box = (i: number) => cards.nth(i).getByRole('checkbox', { name: 'Auch Lieferadresse' });
  await cards.nth(2).getByTestId('addr-delivery').click();
  await expect(box(2)).toBeChecked();
  await expect(box(2)).toBeEnabled();
  await expect(box(0)).toBeDisabled();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(box(2)).toBeChecked();
  // eine Adresse der Art „Lieferung“ geht vor: Häkchen fällt weg, überall ausgegraut, bei ihr selbst gibt es keines
  await cards.nth(0).getByTestId('addr-kind').click();
  await page.getByRole('menuitem', { name: 'Lieferung' }).click();
  await expect(cards.getByRole('checkbox')).toHaveCount(2);
  await expect(box(1)).toBeDisabled();
  await expect(box(2)).toBeDisabled();
  await expect(box(2)).not.toBeChecked();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  const ramp = await cards.nth(0).getByTestId('addr-street').inputValue();
  // zwei Adressen der Art „Rechnung“: Der Beleg nimmt die oberste
  await page.goto('/#/receipts/new?module=business');
  await selectOption(page, 'field-receipt-contact', 'Bergwerk Studio');
  const postal = page.getByTestId('field-postal');
  await expect(postal).toHaveValue('Bergwerk Studio AG\nNeugasse\nCH-8005 Zürich');
  // Lieferschein: Lieferadresse, zurück zur Rechnung wieder die Rechnungsadresse
  const kind = (name: string) => page.getByTestId('receipt-head').getByText(name, { exact: true }).click();
  await kind('Lieferschein');
  await expect(postal).toHaveValue(new RegExp(`\n${ramp} `));
  await expect(page.getByText('Lieferadresse', { exact: true })).toBeVisible();
  await kind('Rechnung');
  await expect(postal).toHaveValue('Bergwerk Studio AG\nNeugasse\nCH-8005 Zürich');
  // von Hand geändert: bleibt beim gleichen Typ stehen, beim Wechsel wird sie mit Hinweis ersetzt
  await postal.fill('Bergwerk Studio AG\nzuhanden Buchhaltung');
  await kind('Offerte');
  await expect(postal).toHaveValue('Bergwerk Studio AG\nzuhanden Buchhaltung');
  await kind('Lieferschein');
  await expect(postal).toHaveValue(new RegExp(`\n${ramp} `));
  await expect(page.getByText('Postanschrift ersetzt')).toBeVisible();
});

test('Nachschlagetabellen öffnen beim zuletzt benutzten Nachschlagefeld; „Neuer Wert“ nicht abgeschnitten', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1000 });
  await boot(page, `contacts/${BERGWERK}?module=start`);
  await expect(page.getByTestId('editor-title')).toHaveText('Bergwerk Studio');
  await page.getByTestId('field-legalForm').click();
  await expect(page.getByRole('option', { name: 'GmbH' })).toBeVisible();
  await page.getByTestId('open-lookups').click();
  const dlg = page.getByTestId('lookup-dialog');
  await expect(dlg.getByTestId('lookup-type-contact.legalForm')).toHaveAttribute('aria-current', 'true');
  await expect(dlg.getByRole('heading', { name: 'Nachschlagetabellen · Kontakte' })).toBeVisible();
  // Der Dialoginhalt scrollt und schneidet ab: das Eingabefeld muss ganz darin liegen
  const clip = await dlg.getByTestId('lookup-new').evaluate((el) => {
    let p = el.parentElement;
    while (p && getComputedStyle(p).overflowX === 'visible') p = p.parentElement;
    return { right: p!.getBoundingClientRect().right, btn: el.getBoundingClientRect().right };
  });
  expect(clip.btn).toBeLessThanOrEqual(clip.right);
  await dlg.getByRole('button', { name: 'Schliessen' }).last().click();
  // Anderes Eingabefeld fokussiert → Standardtabelle
  await page.getByTestId('addr-street').first().click();
  await page.getByTestId('open-lookups').click();
  // ohne Nachschlagefeld: erste Tabelle des Bereichs (alphabetisch)
  await expect(dlg.getByTestId('lookup-type-contact.salutation')).toHaveAttribute('aria-current', 'true');
});

test('Altversion: Dubletten prüfen und zusammenführen (Feldwahl A/B, B im Papierkorb)', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  await expect(page.getByTestId('editor-title')).toHaveText('Bergwerk Studio');
  await page.getByRole('button', { name: 'Duplizieren', exact: true }).first().click();
  await expect(page.getByText('Duplikat angelegt')).toBeVisible();
  await page.getByLabel('KundenNr.', { exact: true }).fill('K-DUP');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  // Kein Dubletten-Knopf über der Liste (DESIGN-DECISIONS Nr. 15): Zusammenführen im Kontakt (Duplikat = A, Original = B)
  await page.getByTestId('open-merge').click();
  const merge = page.getByTestId('merge-dialog');
  await merge.getByTestId('merge-pick-b').getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Bergwerk Studio', exact: true }).click();
  await expect(merge.getByTestId('merge-table')).toContainText('K-DUP');
  await merge.getByTestId('merge-customerNumber-b').click();
  await merge.getByTestId('merge-customerNumber-a').click();
  await merge.getByTestId('merge-run').click();
  await expect(page.getByText('Kontakte zusammengeführt')).toBeVisible();
  await expect(merge).toHaveCount(0);
  await expect(page.getByLabel('KundenNr.', { exact: true })).toHaveValue('K-DUP');
});

test('Altversion: Kontakt-Dashboard (Termine, Belege, Infrastruktur) über der Liste, ein-/ausblendbar', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  const dash = page.getByTestId('contact-dashboard');
  await expect(dash).toBeVisible();
  await expect(dash.getByTestId('dash-receipts')).not.toContainText('werden geladen');
  await expect(dash.getByTestId('dash-receipts').getByRole('listitem').first()).toBeVisible();
  await expect(dash.getByTestId('dash-infra')).toContainText(/Server|Instanz|Keine zugeordnete/);
  await expect(dash.getByTestId('dash-events')).not.toContainText('werden geladen');
  // Kacheln einzeln über das Symbol links vom Modulnamen ein-/ausblenden (kein Schalter über der Tabelle)
  await expect(page.getByTestId('tb-dashboard')).toHaveCount(0);
  await expect(page.getByTestId('dashboard-menu')).toHaveCSS('cursor', 'pointer');
  // Original: Symbol öffnet „Dashboard konfigurieren“ für diesen Bereich (Baum Modul → Kacheln), jede Änderung sofort gespeichert
  await page.getByTestId('dashboard-menu').click();
  const panel = page.getByTestId('dashboard-menu-panel');
  await expect(panel.getByRole('heading', { name: 'Dashboard konfigurieren' })).toBeVisible();
  await panel.getByText('Infrastruktur', { exact: true }).click();
  await expect(dash.getByTestId('dash-infra')).toHaveCount(0);
  await expect(dash.getByTestId('dash-events')).toBeVisible();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('checkbox', { name: 'Infrastruktur' })).not.toBeChecked();
  await expect(panel.getByRole('checkbox', { name: 'Belege' })).toBeChecked();
  // teilweise ausgeblendet → „Alle einblenden“; danach „Alle ausblenden“
  await expect(panel.getByTestId('tiles-toggle-all')).toHaveText('Alle einblenden');
  await panel.getByTestId('tiles-toggle-all').click();
  await expect(panel.getByRole('checkbox', { name: 'Infrastruktur' })).toBeChecked();
  await expect(panel.getByTestId('tiles-toggle-all')).toHaveText('Alle ausblenden');
  await panel.getByTestId('tiles-toggle-all').click();
  await expect(page.getByTestId('contact-dashboard')).toHaveCount(0);
  for (const t of ['Kontakttermine', 'Belege', 'Infrastruktur']) await expect(panel.getByRole('checkbox', { name: t })).not.toBeChecked();
  // sofort sichtbar, gespeichert wird der Reihe nach: vor dem Neuladen abwarten, sonst bricht es das Speichern ab
  await expect(panel.locator('[aria-busy="true"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // gilt für das Benutzerkonto, bleibt nach dem Neuladen
  await page.reload();
  await waitList(page);
  await expect(page.getByTestId('contact-dashboard')).toHaveCount(0);
  await page.getByTestId('dashboard-menu').click();
  // eine Kachel einblenden blendet auch den übergeordneten Bereich ein
  await panel.getByText('Belege', { exact: true }).click();
  await expect(page.getByTestId('contact-dashboard').getByTestId('dash-receipts')).toBeVisible();
  await expect(page.getByTestId('contact-dashboard').getByTestId('dash-events')).toHaveCount(0);
  await panel.getByTestId('dashboard-menu-default').click();
  for (const id of ['dash-events', 'dash-receipts', 'dash-infra']) await expect(page.getByTestId('contact-dashboard').getByTestId(id)).toBeVisible();
  await page.keyboard.press('Escape');
  // × an der Kachel blendet sie aus
  await page.getByTestId('contact-dashboard').getByRole('button', { name: 'Kachel Infrastruktur ausblenden' }).click();
  await expect(page.getByTestId('contact-dashboard').getByTestId('dash-infra')).toHaveCount(0);
});

test('Altversion: Spaltenfilter mit UND/ODER verknüpfen', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  await page.getByTestId('filter-name').fill('Bergwerk');
  await page.getByTestId('filter-email').fill('atelier');
  await expect(page.getByTestId('tb-filter-mode')).toHaveText('Alle Bedingungen (UND)');
  await expect(page.getByRole('row', { name: /Bergwerk Studio/ })).toHaveCount(0);
  await page.getByTestId('tb-filter-mode').click();
  await expect(page.getByTestId('tb-filter-mode')).toHaveText('Mindestens eine Bedingung (ODER)');
  await expect(page.getByRole('row', { name: /Bergwerk Studio/ })).toHaveCount(1);
  await expect(page.getByRole('row', { name: /Alex Sommer/ })).toHaveCount(1);
});

test('Tätigkeit: Dienstleistung aus den Artikeln wählen (17.12.2026), Reihenfolge verschieben', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  await expect(page.getByTestId('editor-title')).toHaveText('Bergwerk Studio');
  const acts = page.locator('[data-section="Tätigkeiten"]');
  await acts.getByRole('button', { name: 'Tätigkeit hinzufügen' }).first().click();
  await page.getByTestId('activity-info').first().fill('Zweite');
  await acts.getByRole('button', { name: 'Tätigkeit hinzufügen' }).first().click();
  await page.getByTestId('activity-info').first().fill('Erste');
  const first = page.getByTestId('activity-card').first();
  await expect(first.getByText('Zugeordneter Artikel')).toHaveCount(0);
  await first.getByTestId('activity-service').getByRole('combobox').click();
  await page.getByRole('option', { name: /Wartung/ }).first().click();
  await expect(first.getByTestId('activity-service')).toContainText('Wartung');
  await first.getByTestId('activity-down').click();
  await expect(page.getByTestId('activity-info').first()).toHaveText('Zweite');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('activity-info').nth(1)).toHaveText('Erste');
  await expect(page.getByTestId('activity-card').nth(1).getByTestId('activity-service')).toContainText('Wartung');
});

test('Altversion: Beleg-Nachschlagetabellen – Zahlungsbedingungen als Vorlage, Vorschläge für Zahlungsart und MWST', async ({ page }) => {
  await boot(page, 'receipts/00000000-0005-4000-8000-000000000002?module=business');
  await expect(page.getByTestId('editor-title')).toHaveText('Hosting Übersicht');
  await openSelect(page.getByTestId('payment-terms-template'));
  await page.getByRole('option', { name: /50 % bei Auftragsannahme/ }).click();
  await expect(page.getByTestId('field-paymentTerms')).toHaveText('50 % bei Auftragsannahme, 50 % bei Auftragsabgabe');
  // Zahlungsart als durchsuchbare Auswahl aus der Nachschlagetabelle (14.12.2026)
  await openSelect(page.getByTestId('field-paymentMethod'));
  await expect(page.getByRole('option')).toHaveCount(4);
  await page.getByRole('option', { name: 'Kreditkarte', exact: true }).click();
  await expect(page.getByTestId('field-paymentMethod')).toContainText('Kreditkarte');
  // Original: MWST-Satz zentral in „Gesamtsumme“ (Werte aus der Nachschlagetabelle)
  await openSelect(page.getByTestId('field-vat-rate'));
  await expect(page.getByRole('option', { name: '8.1 %', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('Original: Leistungszeitraum als Monat mit Schnellwahl, angezeigt als „Oktober 2026“', async ({ page }) => {
  await boot(page, 'receipts/00000000-0005-4000-8000-000000000002?module=business');
  await expect(page.getByTestId('editor-title')).toHaveText('Hosting Übersicht');
  await page.getByTestId('field-service-period').fill('10.2026');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('field-service-period')).toHaveValue('Oktober 2026');
  // mehrere Monate (Quartal) von Hand, bleibt nach dem Neuladen vollständig stehen
  await page.getByTestId('field-service-period').fill('Okt - Dez 2026');
  await page.getByTestId('field-service-period').blur();
  await expect(page.getByTestId('field-service-period')).toHaveValue('Oktober bis Dezember 2026');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('field-service-period')).toHaveValue('Oktober bis Dezember 2026');
  const field = page.getByTestId('field-service-period');
  const [previous, next] = [page.getByRole('button', { name: 'letzter', exact: true }), page.getByRole('button', { name: 'nächster Monat' })];
  await next.click();
  await expect(field).toHaveValue('Januar 2027');
  await previous.click();
  await previous.press('Enter');
  await expect(field).toHaveValue('November 2026');
  await field.fill('');
  await previous.click(); // leer: vom heutigen Monat (November 2026) aus
  await expect(field).toHaveValue('Oktober 2026');
  await page.getByText('Leistungszeitraum', { exact: true }).click();
  await expect(field).toHaveValue('November 2026');
});

test('Altversion: Mahnung als PDF erscheint erst bei überfälliger offener Rechnung', async ({ page }) => {
  await boot(page, 'receipts/00000000-0005-4000-8000-000000000002?module=business');
  await expect(page.getByTestId('editor-title')).toHaveText('Hosting Übersicht');
  await expect(page.getByTestId('receipt-dunning-pdf')).toHaveCount(0);
  await page.getByTestId('field-due').fill('01.11.2026');
  await page.getByTestId('field-due').blur();
  await expect(page.getByTestId('receipt-dunning-pdf')).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { __opened: string[]; open: (u?: string | URL) => Window | null };
    w.__opened = [];
    w.open = (u) => (w.__opened.push(String(u)), {} as Window);
  });
  await page.getByTestId('receipt-dunning-pdf').click();
  const head = await page.evaluate(async () => {
    const o = (window as unknown as { __opened: string[] }).__opened;
    return (await fetch(o[o.length - 1]!)).text().then((t) => t.slice(0, 8));
  });
  expect(head.startsWith('%PDF-')).toBe(true);
});

test('Altversion: Zahlung auf Belege verteilen, offener Rest, Beleg zeigt zugeordnete Zahlung', async ({ page }) => {
  await boot(page, 'payments?module=business&tab=transactions');
  await waitList(page);
  await page.getByTestId('page-add').click();
  const dlg = page.getByTestId('transaction-editor');
  await dlg.getByLabel('Betrag', { exact: true }).fill('1000');
  await dlg.getByLabel('Gegenpartei').fill('Sammelzahler');
  await dlg.getByTestId('alloc-add').click();
  await page.getByRole('option', { name: /ENT-02/ }).click();
  await expect(dlg.getByTestId('alloc-row')).toHaveCount(1);
  await expect(dlg.getByTestId('alloc-row').getByLabel('Anteil')).toHaveValue(/765/);
  await expect(dlg.getByTestId('alloc-summary')).toContainText('234.65');
  await page.getByTestId('editor-save').click();
  await expect(page).not.toHaveURL(/payments\/new/);
  await page.getByTestId('editor-back').click();
  const row = page.getByRole('row', { name: /Sammelzahler/ });
  await expect(row).toContainText('Teilzuordnung');
  await expect(row).toContainText('234.65');
  // Original 1.17.39: Zuordnungsstatus als Auswahlfilter im Spaltenkopf statt Reiter
  await page.getByTestId('filter-state').selectOption('Teilzuordnung');
  await waitList(page);
  await expect(page.getByRole('row', { name: /Sammelzahler/ })).toHaveCount(1);
  await page.goto('/#/receipts/00000000-0005-4000-8000-000000000002?module=business');
  await expect(page.getByTestId('editor-title')).toHaveText('Hosting Übersicht');
  await expect(page.getByTestId('assigned-payments')).toContainText('Sammelzahler');
});

test('Altversion: Rechnung als bezahlt erfassen, Transaktionen nach Zustand, Rückbuchung', async ({ page }) => {
  await boot(page, 'receipts/00000000-0005-4000-8000-000000000002?module=business');
  await expect(page.getByTestId('editor-title')).toHaveText('Hosting Übersicht');
  await page.getByTestId('mark-paid').click();
  await expect(page.getByTestId('mark-paid')).toHaveCount(0);
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  // Transaktionen: Gutschrift erfassen, dann Rückbuchung dazu
  await page.goto('/#/payments?module=business&tab=transactions');
  await waitList(page);
  await page.getByTestId('page-add').click();
  const dlg = page.getByTestId('transaction-editor');
  await dlg.getByLabel('Betrag').fill('100');
  await dlg.getByLabel('Gegenpartei').fill('Kunde Muster');
  await page.getByTestId('editor-save').click();
  await expect(page).not.toHaveURL(/payments\/new/);
  await page.getByTestId('editor-back').click();
  await expect(page.getByRole('row', { name: /Kunde Muster/ })).toContainText('Ungeklärt');
  await page.getByTestId('page-add').click();
  await dlg.getByLabel('Betrag').fill('-100');
  await dlg.getByLabel('Gegenpartei').fill('Rückbuchung Muster');
  await dlg.getByTestId('field-reversalOf').click();
  await page.getByRole('option', { name: /Kunde Muster/ }).click();
  await page.getByTestId('editor-save').click();
  await expect(page).not.toHaveURL(/payments\/new/);
  await page.getByTestId('editor-back').click();
  await page.getByTestId('filter-state').selectOption('Rückbuchung');
  await waitList(page);
  await expect(page.getByRole('row', { name: /Rückbuchung Muster/ })).toContainText('Rückbuchung');
  await expect(page.getByRole('row', { name: /Kunde Muster/ })).toHaveCount(0);
  await page.getByTestId('filter-state').selectOption('Ungeklärt');
  await waitList(page);
  await expect(page.getByRole('row', { name: /Kunde Muster/ })).toHaveCount(1);
});

test('Altversion: CAMT-Datei prüfen (Importvorschau) und Import bestätigen', async ({ page }) => {
  const { camt053 } = await import('../../packages/fixtures/src/camt');
  const xml = camt053('CH9300762011623852957', [
    { amount: 765.35, credit: true, date: '2026-11-20', ref: 'Rechnung ENT-02 Hosting', party: 'Bergwerk Studio', acctSvcrRef: 'E2E-1' },
    { amount: 12, credit: true, date: '2026-11-21', ref: 'Unklar', party: 'Jemand', acctSvcrRef: 'E2E-2' },
  ]);
  await boot(page, 'payments?module=business');
  await page.getByRole('button', { name: 'Importhistorie / CAMT importieren' }).click();
  const dlg = page.getByTestId('camt-dialog');
  await dlg.locator('input[type=file]').setInputFiles({ name: 'auszug.xml', mimeType: 'application/xml', buffer: Buffer.from(xml) });
  const pv = page.getByTestId('camt-preview');
  await expect(pv).toContainText('2 neu');
  await expect(pv).toContainText('1 Rechnungen erkannt');
  await expect(pv).toContainText('Rechnung ENT-02');
  await expect(pv).toContainText('Neu, ungeklärt');
  await page.getByTestId('camt-confirm').click();
  await expect(page.getByText('CAMT importiert')).toBeVisible();
});

test('Altversion: Artikelbild, Grössen/Farben aus Nachschlagetabelle, Artikel-Dashboard', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await waitList(page);
  const dash = page.getByTestId('article-dashboard');
  await expect(dash.getByTestId('dash-top-articles')).not.toContainText('werden geladen');
  await expect(dash.getByTestId('dash-top-customers')).not.toContainText('werden geladen');
  await page.getByRole('link', { name: 'Wartung' }).click();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.getByTestId('article-image-input').setInputFiles({ name: 'artikel.png', mimeType: 'image/png', buffer: png });
  await expect(page.getByTestId('article-image-preview')).toBeVisible();
  await selectOption(page, 'variant-size', '512GB');
  await selectOption(page, 'variant-color', 'silber');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  // innerhalb der App weg und zurück (der Mock hält Dateiinhalte nur im Speicher)
  await page.goto('/#/articles?module=business');
  await waitList(page);
  await page.getByRole('link', { name: 'Wartung' }).click();
  await expect(page.getByTestId('article-image-preview')).toBeVisible();
});

test('Altversion: Aufgabe mit Zeitbuchungen, Abhängigkeit, Meilenstein und Unteraufgabe', async ({ page }) => {
  await boot(page, 'tasks?module=projects');
  await waitList(page);
  await page.getByRole('link', { name: 'Inhalte migrieren' }).click();
  await expect(page.getByTestId('task-title')).toHaveValue('Inhalte migrieren');
  // G26: Zeiteinträge auf eigener Seite, danach zurück zur Aufgabe (Seed: 1 h 30 min)
  const zeit = page.locator('[data-section="Zeiterfassung"]');
  await expect(page.getByTestId('time-total')).toHaveText('Total 1 h 30 min');
  for (const d of ['1:30', '45']) {
    await zeit.getByRole('button', { name: 'Arbeitszeit erfassen' }).first().click();
    await page.getByTestId('time-duration').fill(d);
    await expect(page.getByTestId('time-target')).toContainText('Inhalte migrieren');
    await page.getByTestId('editor-save').click();
    await expect(page).not.toHaveURL(/time\/new/);
    await page.getByTestId('editor-back').click();
    await expect(page.getByTestId('task-title')).toHaveValue('Inhalte migrieren');
  }
  await expect(page.getByTestId('time-total')).toHaveText('Total 3 h 45 min');
  await page.getByTestId('task-add-dependency').click();
  await page.getByRole('option', { name: 'Rollen abstimmen' }).click();
  await expect(page.getByTestId('task-dependencies')).toContainText('Rollen abstimmen');
  await page.getByTestId('task-milestone').click();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  // Unteraufgabe über „+“ anlegen
  await page.locator('[data-section="Unteraufgaben"]').getByRole('button', { name: 'Unteraufgabe hinzufügen' }).first().click();
  // erst warten, bis das neue Formular fertig geladen ist – sonst setzt es den getippten Titel wieder zurück
  await expect(page.getByRole('heading', { name: 'Neue Aufgabe', level: 1 })).toBeVisible();
  await expect(page.getByTestId('task-parent')).toContainText('Inhalte migrieren');
  await page.getByTestId('task-title').fill('Bilder übertragen');
  await expect(page.getByTestId('task-title')).toHaveValue('Bilder übertragen');
  await page.getByTestId('editor-save').click();
  // nicht auf „Gespeichert“ warten: die Meldung der Aufgabe von vorhin kann noch stehen, „Zurück“ käme dann vor dem Speichern
  await expect(page).not.toHaveURL(/tasks\/new/);
  await page.getByRole('button', { name: 'Zurück zur Liste' }).first().click();
  await expect(page.getByTestId('task-title')).toHaveValue('Inhalte migrieren');
  await expect(page.getByTestId('task-children')).toContainText('Bilder übertragen');
});

test('Altversion: Antworten im Ticketverlauf – erfassen, bearbeiten, löschen', async ({ page }) => {
  await boot(page, 'tickets?module=tickets');
  await waitList(page);
  await page.getByRole('link', { name: 'Zertifikat läuft ab' }).click();
  await page.getByTestId('comment-text').fill('Zertifikat wird erneuert');
  await page.getByTestId('comment-add').click();
  await expect(page.getByTestId('comment')).toHaveCount(1);
  await page.getByTestId('comment-text').fill('Wir kümmern uns darum.');
  await page.getByTestId('comment-add').click();
  await expect(page.getByTestId('comment').nth(1)).toContainText('Öffentliche Antwort');
  await page.getByTestId('comment').first().getByRole('button', { name: 'Antwort bearbeiten' }).click();
  await page.getByRole('textbox', { name: 'Antwort bearbeiten' }).fill('Zertifikat erneuert');
  await page.getByRole('button', { name: 'Korrektur speichern' }).click();
  await expect(page.getByTestId('comment').first()).toContainText('bearbeitet');
  await page.getByTestId('comment').nth(1).getByRole('button', { name: 'Eintrag löschen' }).click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: 'Löschen', exact: true }).click();
  await expect(page.getByTestId('comment')).toHaveCount(1);
});

test('Altversion: Nachschlagewerte deaktivieren, verschieben, „verwendet in“, verwendete nicht löschbar', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await page.getByTestId('open-lookups').click();
  const dlg = page.getByTestId('lookup-dialog');
  await dlg.getByTestId('lookup-type-contact.category').click();
  const rows = dlg.getByTestId('lookup-row');
  const kunde = rows.filter({ has: page.getByRole('textbox', { name: 'Kunde bearbeiten' }) });
  await expect(kunde.getByTestId('lookup-usage')).toContainText('verwendet in');
  await expect(kunde.locator('button[aria-label*="wird verwendet"]')).toBeDisabled();
  await kunde.getByTestId('lookup-active').locator('label').first().click();
  await expect(kunde).toContainText('inaktiv');
  const first = await rows.first().getByTestId('lookup-label').inputValue();
  await rows.nth(1).getByRole('button', { name: /nach oben/ }).click();
  await expect(rows.first().getByTestId('lookup-label')).not.toHaveValue(first);
});

test('Altversion: Kontaktstufen mit Beschreibung – gepflegt im Dialog, sichtbar im Kontakt', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await page.getByTestId('open-lookups').click();
  const dlg = page.getByTestId('lookup-dialog');
  await dlg.getByTestId('lookup-type-contact.level').click();
  const row = dlg.getByTestId('lookup-row').filter({ has: page.getByRole('textbox', { name: 'A bearbeiten', exact: true }) });
  await expect(row.getByTestId('lookup-description')).toHaveText(/Sehr guter Kunde/);
  await row.getByTestId('lookup-description').fill('Top-Kunden mit monatlichem Kontakt');
  await row.getByTestId('lookup-save').click();
  await expect(page.getByText('Nachschlagewert gespeichert').first()).toBeVisible();
  await expect(row.getByTestId('lookup-description')).toHaveText('Top-Kunden mit monatlichem Kontakt');
  // Esc im Feld verwirft nur die Eingabe (Original); Dialog über „Schliessen“
  await dlg.getByRole('button', { name: 'Schliessen' }).last().click();
  // Seed: Atelier Nord hat Stufe A (Zeile über ihr Auswahlkästchen eindeutig)
  await page.getByTestId('row').filter({ has: page.getByRole('checkbox', { name: 'Atelier Nord auswählen' }) }).click();
  await expect(page.getByTestId('editor-title')).toBeVisible();
  await expect(page.getByTestId('level-description')).toHaveText('Top-Kunden mit monatlichem Kontakt');
});

test('Altversion: Länder je Fachbereich – Land hinzufügen, Währung folgt, entfernen', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await page.getByTestId('open-lookups').click();
  const dlg = page.getByTestId('lookup-dialog');
  await selectOption(page, 'lookup-group', 'Belege');
  await dlg.getByTestId('lookup-countries-receipts').click();
  const sel = dlg.getByTestId('country-selection');
  await expect(sel.getByRole('heading', { name: 'Länder – Belege' })).toBeVisible();
  await expect(sel.getByTestId('country-currencies')).toContainText('CHF – Schweizer Franken');
  await expect(sel.getByTestId('country-currencies')).not.toContainText('JPY');
  await sel.getByTestId('country-search').fill('Japan');
  await sel.getByTestId('country-hits').getByRole('button', { name: /Japan/ }).click();
  await expect(sel.getByTestId('country-row').filter({ hasText: 'Japan' })).toBeVisible();
  await expect(sel.getByTestId('country-currencies')).toContainText('JPY');
  // andere Fachbereiche bleiben unverändert
  await selectOption(page, 'lookup-group', 'Kontakte');
  await dlg.getByTestId('lookup-countries-contacts').click();
  await expect(dlg.getByTestId('country-row').filter({ hasText: 'Japan' })).toHaveCount(0);
  await selectOption(page, 'lookup-group', 'Belege');
  await dlg.getByTestId('lookup-countries-receipts').click();
  await dlg.locator('button[aria-label="Japan aus der Auswahl entfernen"]').click();
  await expect(dlg.getByTestId('country-row').filter({ hasText: 'Japan' })).toHaveCount(0);
  await expect(dlg.getByTestId('country-currencies')).not.toContainText('JPY');
});

test('Altversion: Ansprechpartner als verknüpfte Kontakte – verknüpfen, Hauptkontakt, lösen, neue Person', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await page.getByTestId('row').filter({ has: page.getByRole('checkbox', { name: 'Atelier Nord auswählen' }) }).click();
  const card = page.getByTestId('org-people');
  await expect(card.getByTestId('org-person')).toHaveCount(1);
  await expect(card.getByTestId('org-person').first()).toContainText('Alex Sommer');
  await expect(card.getByTestId('org-person').first()).toContainText('Hauptkontakt');
  await selectOption(page, 'org-person-link', 'Kim Berger');
  await expect(card.getByTestId('org-person')).toHaveCount(2);
  await card.locator('button[aria-label="Kim Berger nach oben"]').click();
  await expect(card.getByTestId('org-person').first()).toContainText('Kim Berger');
  await expect(card.getByTestId('org-person').first()).toContainText('Hauptkontakt');
  await card.locator('button[aria-label^="Kim Berger lösen"]').click();
  await expect(card.getByTestId('org-person')).toHaveCount(1);
  await page.getByTestId('org-person-new').click();
  await expect(page.getByTestId('editor-title')).toHaveText('Neuer Kontakt');
  await expect(page.getByTestId('field-organization')).toContainText('Atelier Nord');
});

test('Altversion: Artikelpreise (SK = EK + Aufwand, DB, Marge) und „Beleg erstellen“ aus dem Artikel', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await waitList(page);
  await page.getByTestId('row').first().click();
  await expect(page.getByTestId('editor-title')).toBeVisible();
  const title = (await page.getByTestId('editor-title').textContent())?.trim() ?? '';
  const card = page.getByTestId('variant-card').first();
  await card.getByTestId('variant-vk').fill('');
  await card.getByTestId('variant-ek').fill('100');
  await card.getByTestId('variant-effort').fill('20');
  await card.getByTestId('variant-effort').blur();
  await expect(card.getByTestId('variant-sk')).toHaveValue('120.00');
  await card.getByTestId('variant-vk').fill('150');
  await card.getByTestId('variant-vk').blur();
  await expect(card.getByTestId('variant-db')).toHaveValue('30.00');
  await expect(card.getByTestId('variant-margin')).toHaveValue('20.0 %');
  await page.getByTestId('editor-save').click();
  // erst nach dem Speichern weiter, sonst fragt der Editor nach ungespeicherten Änderungen (Release-Lauf 1.0.81, 30.12.2026)
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await expect(page.getByTestId('editor-title')).toHaveText(title);
  await page.locator('button[aria-label="Beleg erstellen"]').click();
  await expect(page.getByTestId('field-subject')).toHaveValue(title);
  await expect(page.getByTestId('position-article')).toHaveCount(1);
});

test('Altversion: Beleg-Dashboard – zuletzt bearbeitet, offene Rechnung vom Dashboard als bezahlt erfassen', async ({ page }) => {
  await boot(page, 'receipts?module=business');
  await waitList(page);
  // Seed-Rechnung ENT-02 auf Zahlungsstatus „Offen“ setzen
  await page.getByTestId('row').filter({ hasText: 'ENT-02' }).first().click();
  await selectOption(page, 'field-payment-status', 'Offen');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.goto('/#/receipts?module=business');
  await waitList(page);
  const dash = page.getByTestId('receipt-dashboard');
  await expect(dash.getByTestId('dash-recent-receipts').getByRole('listitem')).not.toHaveCount(0);
  const unpaid = dash.getByTestId('unpaid-receipt');
  await expect(unpaid.first()).toBeVisible();
  const before = await unpaid.count();
  await unpaid.first().getByTestId('dash-mark-paid').click();
  await page.getByRole('button', { name: 'Als bezahlt erfassen' }).click();
  await expect(unpaid).toHaveCount(before - 1);
  // ausblendbar wie die übrigen Modul-Dashboards
  await page.getByTestId('dashboard-menu').click();
  await page.getByTestId('dashboard-menu-panel').getByText('Offene Rechnungen', { exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(dash.getByTestId('dash-unpaid-receipts')).toHaveCount(0);
  await expect(dash.getByTestId('dash-recent-receipts')).toBeVisible();
});

test('Regel 166: neuer Artikel startet mit einer Variante in derselben Karte; die letzte bleibt', async ({ page }) => {
  await boot(page, 'articles/new?module=business');
  await expect(page.getByTestId('variant-card')).toHaveCount(1);
  await expect(page.getByLabel('Variante entfernen')).toHaveCount(0);
  await page.getByRole('button', { name: 'Variante hinzufügen', exact: true }).first().click();
  await expect(page.getByTestId('variant-card')).toHaveCount(2);
  await expect(page.getByTestId('variant-card').first()).toContainText('Standard');
  // Standardvariante entfernen: die verbleibende lässt sich nicht löschen
  await page.getByTestId('variant-card').first().getByLabel('Variante entfernen', { exact: true }).last().click();
  await expect(page.getByTestId('variant-card')).toHaveCount(1);
  await expect(page.getByLabel('Variante entfernen')).toHaveCount(0);
});

test('Altversion: Einstellungen · Artikel – Standardwährung aus der Länderauswahl für neue Artikel', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await page.getByTestId('open-settings').click();
  const dlg = page.getByTestId('settings-dialog');
  await dlg.getByRole('tab', { name: 'Artikel' }).click();
  await selectOption(page, 'default-currency-articles', 'EUR – Euro');
  await expect(page.getByText('Standardwährung EUR gespeichert')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/#/articles/new?module=business');
  await expect(page.getByText('EUR – Euro').first()).toBeVisible();
});

test('Land der Installation (Regel 140): Währung, Zahlenformat und Vorgabe neuer Belege folgen dem Land', async ({ page }) => {
  await boot(page, 'receipts?module=business');
  await waitList(page);
  await expect(page.locator('td.cmx-amount').filter({ hasText: /\.\d\d$/ }).first()).toBeVisible();
  await page.goto('/#/contacts?module=start');
  await page.getByTestId('open-settings').click();
  const dlg = page.getByTestId('settings-dialog');
  await dlg.getByRole('tab', { name: 'Allgemein' }).click();
  await expect(dlg.getByTestId('home-country-details')).toContainText('CHF · Schweizer Franken');
  await selectOption(page, 'home-country', 'DE – Deutschland');
  await expect(dlg.getByTestId('home-country-details')).toHaveText('EUR (€) · Euro · 1.234,50 · Europe/Berlin');
  await dlg.getByTestId('settings-save').click();
  await expect(page.getByText('Einstellungen gespeichert')).toBeVisible();
  await page.goto('/#/receipts?module=business');
  // bestehende Belege: gleiche Währung, Beträge mit Komma
  await expect(page.locator('td.cmx-amount').filter({ hasText: /,\d\d$/ }).first()).toBeVisible();
  await expect(page.locator('td.cmx-amount').filter({ hasText: /\.\d\d$/ })).toHaveCount(0);
  await expect(page.getByTestId('row').filter({ hasText: 'CHF' }).first()).toBeVisible();
  await page.goto('/#/receipts/new?module=business');
  await expect(page.getByText('EUR – Euro').first()).toBeVisible();
});

test('Altversion: Ticket mit Durchlaufzeit, Wartezeit und Statusverlauf', async ({ page }) => {
  await boot(page, 'tickets?module=tickets');
  await waitList(page);
  await page.getByTestId('row').first().click();
  await expect(page.getByTestId('ticket-timing')).toContainText('Durchlaufzeit');
  await expect(page.getByTestId('ticket-timing')).toContainText('Wartezeit');
  await expect(page.getByTestId('ticket-timing')).toContainText('Arbeitszeit');
  // G28: Statuswechsel stehen im gemeinsamen Verlauf
  const status = page.getByTestId('timeline').getByTestId('timeline-status');
  await expect(status.first()).toBeVisible();
  const before = await status.count();
  await selectOption(page, 'field-status', 'Wartet');
  await page.getByTestId('editor-save').click();
  await expect(status).toHaveCount(before + 1);
  await expect(status.last()).toContainText('Status: Wartet');
});

test('Altversion: Zusatzfelder Ganzzahl und geschützter Wert', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await page.getByTestId('open-settings').click();
  const dlg = page.getByTestId('settings-dialog');
  await dlg.getByRole('tab', { name: 'Zusatzfelder Kontakte' }).click();
  await dlg.getByTestId('cf-label').fill('Tresorcode');
  await selectOption(page, 'cf-type', 'Geschützter Wert');
  await dlg.getByTestId('cf-add').click();
  await expect(dlg.getByTestId('custom-fields')).toContainText('Geschützter Wert');
  await dlg.getByRole('button', { name: 'Schliessen', exact: true }).last().click();
  await waitList(page);
  // Name öffnen (Klick auf Telefon/E-Mail ruft an bzw. schreibt eine Mail, 17.12.2026)
  await page.getByTestId('row').first().getByRole('link').first().click();
  const secret = page.getByTestId('cf-secret');
  await expect(secret.locator('input')).toHaveAttribute('type', 'password');
  await secret.locator('input').fill('4711');
  await secret.getByRole('button', { name: 'Kennwort anzeigen' }).click();
  await expect(secret.locator('input')).toHaveAttribute('type', 'text');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
});

test('Altversion: Portal-Übersichtskarten – Lieblink hinzufügen, Kachelgrösse wählen, ausblenden', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  const cards = page.getByTestId('overview-cards');
  await expect(cards.getByTestId('tile-recentContacts').getByRole('listitem')).toHaveCount(6);
  await chooseIn(page, cards.getByTestId('tile-recentContacts').getByTestId('tile-size'), 'klein');
  await expect(cards.getByTestId('tile-recentContacts').getByRole('listitem')).toHaveCount(3);
  await expect(cards.getByTestId('tile-recentContacts')).toHaveAttribute('data-size', 'small');
  const fav = cards.getByTestId('tile-favoriteLinks');
  await fav.getByTestId('favorite-add').click();
  await fav.getByTestId('favorite-title').fill('Wiki');
  await fav.getByTestId('favorite-url').fill('https://wiki.example.invalid');
  await fav.getByTestId('favorite-save').click();
  await expect(fav.getByTestId('favorite-link')).toHaveCount(1);
  await expect(fav.getByRole('link', { name: 'Wiki' })).toHaveAttribute('href', 'https://wiki.example.invalid');
  await expect(cards.getByTestId('tile-unpaidInvoices')).toBeVisible();
  await cards.getByRole('button', { name: 'Kachel Jahrestage ausblenden' }).click();
  await expect(cards.getByTestId('tile-anniversaries')).toHaveCount(0);
  // per × ausgeblendete Kachel über das Symbol links vom Titel wieder einblenden (Auswahl bleibt offen)
  await page.getByTestId('dashboard-menu').click();
  const panel = page.getByTestId('dashboard-menu-panel');
  await expect(panel.getByRole('checkbox', { name: 'Jahrestage' })).not.toBeChecked();
  await panel.getByText('Jahrestage', { exact: true }).click();
  await expect(cards.getByTestId('tile-anniversaries')).toBeVisible();
  await panel.getByText('Serverstatus', { exact: true }).click();
  await expect(page.getByTestId('tile-serverStatus')).toHaveCount(0);
  await expect(panel).toBeVisible();
  await panel.getByTestId('dashboard-menu-default').click();
  await expect(page.getByTestId('tile-serverStatus')).toBeVisible();
  await page.keyboard.press('Escape');
  // Originalkarten (Serverstatus, Projekte im Blick) und Portalkarten mit × oben rechts
  for (const t of ['Serverstatus', 'Projekte im Blick', 'Aktuelle Kontakte']) await expect(page.getByRole('button', { name: `Kachel ${t} ausblenden` })).toBeVisible();
  // Grösse bestimmt die Breite: klein < mittel < gross (= ganze Breite)
  await page.setViewportSize({ width: 1600, height: 1000 });
  const tile = cards.getByTestId('tile-recentContacts');
  const full = (await cards.boundingBox())!.width;
  const width = async (sz: string) => {
    await chooseIn(page, tile.getByTestId('tile-size'), { small: 'klein', medium: 'mittel', large: 'gross' }[sz]!);
    await expect(tile).toHaveAttribute('data-size', sz);
    return (await tile.boundingBox())!.width;
  };
  const small = await width('small');
  const medium = await width('medium');
  const large = await width('large');
  expect(small).toBeLessThan(medium);
  expect(medium).toBeLessThan(large);
  expect(Math.abs(large - full)).toBeLessThan(2);
  expect(Math.abs(small - full / 4)).toBeLessThan(20);
  expect(Math.abs(medium - full / 3)).toBeLessThan(20);
});

test('Altversion: Dateien in Ordnern – anlegen, öffnen, markierte Datei verschieben; Papierkorb leeren', async ({ page }) => {
  await boot(page, 'files?module=files');
  await waitList(page);
  const tree = page.getByTestId('folder-tree');
  await tree.getByTestId('folder-new').click();
  await tree.getByTestId('folder-name').fill('Verträge');
  await tree.getByTestId('folder-save').click();
  await expect(tree.getByTestId('folder-item').filter({ hasText: 'Verträge' })).toBeVisible();
  const first = page.getByTestId('row').first();
  const name = (await first.getByRole('checkbox').getAttribute('aria-label'))!.replace(/ auswählen$/, '');
  await first.getByRole('checkbox').check({ force: true });
  await selectOption(page, 'folder-move-target', 'Verträge');
  await tree.getByTestId('folder-item').filter({ hasText: 'Verträge' }).click();
  await expect(page.getByTestId('row')).toHaveCount(1);
  await expect(page.getByTestId('row').first()).toContainText(name);
  await page.getByTestId('file-area-all').click();
  await expect(page.getByTestId('row').first()).toBeVisible();
  // Papierkorb leeren
  await page.goto('/#/trash?module=files');
  await page.getByTestId('page-trash').waitFor();
  if (await page.getByTestId('trash-empty').count()) {
    await page.getByTestId('trash-empty').click();
    await page.getByRole('button', { name: 'Endgültig löschen' }).last().click();
    await expect(page.getByText('Der Papierkorb ist leer')).toBeVisible();
  }
});

test('Altversion: Fremdbeleg mit Originalbeleg (PDF) – Herkunft folgt dem Geschäftsbereich', async ({ page }) => {
  await boot(page, 'receipts?module=business');
  await waitList(page);
  await page.getByTestId('row').filter({ hasText: 'ENT-02' }).first().click();
  await expect(page.getByTestId('editor-title')).toBeVisible();
  // Original: Einkauf = Fremdbeleg → Karte „Originalbeleg“ erscheint
  await page.getByRole('radio', { name: 'Einkauf' }).check({ force: true });
  await page.getByTestId('original-input').setInputFiles({ name: 'lieferant.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 Testbeleg') });
  await expect(page.getByTestId('original-file')).toContainText('lieferant.pdf');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.getByRole('radio', { name: 'Verkauf' }).check({ force: true });
  await expect(page.getByTestId('original-file')).toHaveCount(0);
});

test('Altversion: Inventar – Unterkategorien je Kategorie, Tag-Vorschläge', async ({ page }) => {
  await boot(page, 'inventory/new?module=inventory');
  await expect(page.getByTestId('inventory-editor')).toBeVisible();
  const pick = async (testId: string, label: string) => {
    await page.getByTestId(testId).getByRole('combobox').click();
    // Liste wird gegen den Server beim Öffnen neu geladen: auf den Eintrag warten, dann per Tastatur wählen
    // (ein Klick traf im Backend-Lauf wiederholt einen gerade ersetzten Eintrag)
    await page.getByTestId(testId).getByRole('combobox').fill(label);
    await expect(page.getByRole('option', { name: label, exact: true })).toBeVisible();
    await page.keyboard.press('Enter');
  };
  await pick('inv-categoryId', 'Server');
  await page.getByTestId('inv-subcategoryId').getByRole('combobox').click();
  await expect(page.getByRole('option', { name: 'Rack', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: 'Arbeitsplatz', exact: true })).toHaveCount(0);
  await page.getByRole('option', { name: 'Rack', exact: true }).click();
  // Kategoriewechsel setzt eine unpassende Unterkategorie zurück
  await pick('inv-categoryId', 'Notebook');
  await expect(page.getByTestId('inv-subcategoryId')).not.toContainText('Rack');
  await page.getByTestId('inv-tags').getByRole('combobox').click();
  await expect(page.getByRole('option')).toHaveText(['Produktion', 'Test', 'Kritisch']);
});

test('Preise immer exklusiv MWST: „Zuzüglich MWST“ je Satz, kein Schalter „inkl. MWST“ (14.12.2026)', async ({ page }) => {
  await boot(page, 'receipts?module=business');
  await waitList(page);
  await page.getByTestId('row').filter({ hasText: 'ENT-02' }).first().click();
  const totals = page.getByTestId('receipt-totals');
  await expect(totals).toContainText('Zuzüglich MWST 8.1 %');
  await expect(page.getByTestId('field-vat-included')).toHaveCount(0);
});

test('Kontakte: „Bestand“ ist im Standard ausgeblendet, archivierte Kontakte bleiben trotzdem draussen', async ({ page }) => {
  await boot(page, 'contacts?module=business');
  await waitList(page);
  await expect(page.getByTestId('row').first()).toBeVisible();
  await expect(page.getByTestId('filter-__stock')).toHaveCount(0);
  const before = await page.getByTestId('row').count();
  const first = page.getByTestId('row').first();
  const name = (await first.locator('.cmx-primary-cell').innerText()).trim();
  await first.locator('button[aria-label^="Aktionen für"]').click();
  await page.getByRole('menuitem', { name: 'Archivieren' }).click();
  await expect(page.locator('.cmx-primary-cell', { hasText: name })).toHaveCount(0);
  await expect(page.getByTestId('row')).toHaveCount(before - 1);
  // über die Spaltenauswahl weiterhin einblendbar
  await page.getByTestId('tb-columns').click();
  await page.getByTestId('column-config-all').click();
  await page.getByTestId('column-config-save').click();
  await page.getByTestId('filter-__stock').selectOption('archived');
  await expect(page.locator('.cmx-primary-cell', { hasText: name })).toHaveCount(1);
});

test('Original: Bestand „Aktive / Archivierte / Alle“ – archivierte Einträge abgeschwächt', async ({ page }) => {
  await boot(page, 'tasks?module=projects');
  await waitList(page);
  await expect(page.getByTestId('row').first()).toBeVisible();
  const before = await page.getByTestId('row').count();
  const first = page.getByTestId('row').first();
  await first.locator('button[aria-label^="Aktionen für"]').click();
  await page.getByRole('menuitem', { name: 'Archivieren' }).click();
  await expect(page.getByTestId('row')).toHaveCount(before - 1);
  // Bestand ist ein Spaltenfilter „Bestand“ in der Tabelle (Aktiv / Archiviert / Alle), keine Auswahl über der Liste
  const stock = page.getByTestId('filter-__stock');
  await stock.selectOption('all');
  await expect(page.getByTestId('row')).toHaveCount(before);
  await expect(page.locator('[data-testid="row"][data-muted="true"]')).toHaveCount(1);
  await stock.selectOption('archived');
  await expect(page.getByTestId('row')).toHaveCount(1);
  await stock.selectOption('');
  await expect(page.getByTestId('row')).toHaveCount(before - 1);
});

test('Altversion: vorhandene Datei aus CMX Files mit einem Projekt verknüpfen', async ({ page }) => {
  await boot(page, 'projects?module=projects');
  await waitList(page);
  await page.getByTestId('row').first().click();
  await expect(page.getByTestId('editor-title')).toBeVisible();
  const before = await page.getByTestId('record-files').getByRole('listitem').count();
  // „Datei auswählen“ fragt: neue hochladen oder vorhandene verknüpfen (15.12.2026)
  await page.getByTestId('file-choose').first().click();
  await page.getByRole('menuitem', { name: 'Vorhandene verknüpfen' }).click();
  await expect(page.getByTestId('link-file-hit').first()).toBeVisible();
  const name = (await page.getByTestId('link-file-hit').first().locator('span').first().textContent())!.trim();
  await page.getByTestId('link-file-hit').first().click();
  await expect(page.getByTestId('record-files').getByRole('listitem')).toHaveCount(before + 1);
  await expect(page.getByTestId('record-files')).toContainText(name);
});

test('Altversion: Artikelbeschreibung als formatierter Text (Fett, Liste, Link; Einfügen bereinigt)', async ({ page }) => {
  await boot(page, 'articles?module=business');
  await waitList(page);
  await page.getByTestId('row').first().click();
  await expect(page.getByTestId('editor-title')).toBeVisible();
  const ed = page.getByTestId('article-description');
  const tools = ed.locator('xpath=..');
  // bisheriger Klartext erscheint als Absatz
  await expect(ed.locator('p').first()).toBeVisible();
  await ed.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await page.keyboard.type('Wichtig');
  await page.keyboard.press('ControlOrMeta+a');
  await tools.getByTestId('rt-bold').click();
  await expect(ed.locator('b, strong')).toHaveText('Wichtig');
  // Cursor ans Ende (Auswahl aufheben)
  await ed.evaluate((el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    const s = getSelection()!;
    s.removeAllRanges();
    s.addRange(r);
  });
  await page.keyboard.press('Enter');
  await tools.getByTestId('rt-ul').click();
  await page.keyboard.type('Punkt eins');
  await expect(ed.locator('ul li')).toHaveText('Punkt eins');
  // Link über das Formular (nur http/https)
  await page.keyboard.press('Enter');
  await tools.getByTestId('rt-link').click();
  await tools.getByTestId('rt-link-url').fill('javascript:alert(1)');
  await expect(tools.getByTestId('rt-link-apply')).toBeDisabled();
  await tools.getByTestId('rt-link-url').fill('https://cmx.example/doku');
  await tools.getByTestId('rt-link-apply').click();
  await expect(ed.locator('a[href="https://cmx.example/doku"]')).toHaveCount(1);
  // Einfügen von HTML mit Skript wird bereinigt
  await ed.evaluate((el) => {
    el.focus();
    const dt = new DataTransfer();
    dt.setData('text/html', '<p>Eingefügt<img src=x onerror="window.__xss=1"><script>window.__xss=2</script></p>');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await expect(ed).toContainText('Eingefügt');
  await expect(ed.locator('img, script')).toHaveCount(0);
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  const url = page.url();
  // G13: Notizen ist in der Artikelliste nur noch optional – die Beschreibung erscheint nach dem Einblenden als Text
  await page.goto('/#/articles?module=business');
  await waitList(page);
  await page.getByTestId('tb-columns').click();
  await page.getByTestId('column-config').getByTestId('colcfg-notes').getByText('Notizen').click();
  await page.getByTestId('column-config-save').click();
  await expect(page.getByTestId('row').first()).toContainText('Wichtig');
  await page.goto(url);
  await expect(page.getByTestId('article-description').locator('strong').first()).toHaveText('Wichtig');
  await expect(page.getByTestId('article-description').locator('ul li').first()).toHaveText('Punkt eins');
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
});

test('Nachschlagetabellen: Reiter je Bereich alphabetisch (inkl. Länder)', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await page.getByTestId('open-lookups').click();
  const dlg = page.getByTestId('lookup-dialog');
  const nav = dlg.getByTestId('lookup-type');
  await expect(nav).toContainText('Gesellschaftsformen');
  for (const g of ['Kontakte', 'Artikel', 'Belege']) {
    await selectOption(page, 'lookup-group', g);
    const names = (await nav.getByRole('tab').allTextContents()).map((t) => t.replace(/\d+$/, '').trim());
    expect(names.length, g).toBeGreaterThan(2);
    expect(names, g).toEqual([...names].sort((a, b) => a.localeCompare(b, 'de-CH')));
    expect(names, g).toContain('Länder');
  }
});

test('Altversion: eigener Aufgabenstatus mit Grundbedeutung – Reiter, Kanban-Spalte, Auswahl im Editor', async ({ page }) => {
  await boot(page, 'tasks?module=projects');
  await waitList(page);
  await page.getByTestId('open-lookups').click();
  const dlg = page.getByTestId('lookup-dialog');
  await dlg.getByTestId('lookup-type-project.taskStatus').click();
  await expect(dlg.getByTestId('lookup-category')).toHaveCount(3);
  await dlg.getByTestId('lookup-new').fill('Review');
  await selectOption(page, 'lookup-new-category', 'Bedeutung: In Arbeit');
  await dlg.getByTestId('lookup-new').press('Enter');
  await expect(page.getByText('„Review“ angelegt')).toBeVisible();
  await expect(dlg.getByTestId('lookup-category')).toHaveCount(4);
  // verwendete Status: Grundbedeutung gesperrt
  await expect(dlg.getByTestId('lookup-category').first().getByRole('combobox')).toBeDisabled();
  await dlg.getByRole('button', { name: 'Schliessen' }).last().click();
  await expect(page.getByTestId('filter-status').locator('option', { hasText: 'Review' })).toHaveCount(1);
  // Aufgabe auf „Review“ setzen
  await page.getByTestId('row').filter({ hasText: 'Inhalte migrieren' }).click();
  await selectOption(page, 'field-status', 'Review');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.goto('/#/tasks?module=projects');
  await waitList(page);
  await page.getByTestId('filter-status').selectOption('Review');
  await waitList(page);
  await expect(page.getByTestId('row')).toHaveCount(1);
  await expect(page.getByTestId('row').first()).toContainText('Review');
  await page.getByTestId('filter-status').selectOption('');
  await waitList(page);
  await pickView(page, 'Kanban');
  const col = page.getByTestId('kanban').getByRole('listitem').filter({ hasText: 'Review' }).first();
  await expect(col.getByTestId('kanban-card').filter({ hasText: 'Inhalte migrieren' })).toBeVisible();
});

test('Altversion: Freigaben je Projekt an Gruppe vergeben, Gruppenmitglieder pflegen', async ({ page }) => {
  await boot(page, 'projects/00000000-0006-4000-8000-000000000001?module=projects');
  await expect(page.getByTestId('project-editor')).toBeVisible();
  const card = page.getByTestId('grants-card');
  await expect(card.getByTestId('grants-open')).toBeVisible();
  await selectOption(page, 'grant-add', 'Gruppe Kundenprojekte');
  await expect(card.getByTestId('grant-row')).toHaveCount(1);
  await selectOption(page, 'grant-level', 'Kommentieren');
  await card.getByTestId('grants-save').click();
  await expect(page.getByText('Freigaben gespeichert')).toBeVisible();
  await expect(card.getByTestId('grants-save')).toHaveCount(0);
  // Gruppenmitglieder in den Nachschlagetabellen
  await page.getByTestId('open-lookups').click();
  const dlg = page.getByTestId('lookup-dialog');
  await dlg.getByTestId('lookup-type-project.group').click();
  await dlg.getByTestId('lookup-members').first().click();
  const members = dlg.getByTestId('group-members');
  await members.getByText(ME_NAME).click();
  await expect(members.getByRole('checkbox', { name: ME_NAME })).toBeChecked();
  await dlg.getByRole('button', { name: 'Schliessen' }).last().click();
  await page.reload();
  await expect(page.getByTestId('grants-card').getByTestId('grant-row')).toHaveCount(1);
});

test('Altversion: Beleg-PDF mit eigenem Zertifikat signiert (Einstellungen → Belege → Digitale Signatur)', async ({ page }) => {
  await boot(page, 'receipts/00000000-0005-4000-8000-000000000002?module=business');
  await expect(page.getByTestId('editor-title')).toHaveText('Hosting Übersicht');
  await page.getByTestId('open-settings').click();
  await page.getByRole('tab', { name: 'Belege' }).click();
  const box = page.getByTestId('signing-settings');
  await expect(box.getByTestId('signing-none')).toBeVisible();
  await box.getByTestId('signing-renew').click();
  await expect(box.getByTestId('signing-certificate')).toContainText('CN=Eigener Betrieb');
  await expect(box.getByTestId('signing-renew')).toHaveText('Zertifikat erneuern');
  await expect(box.getByTestId('signing-download')).toBeVisible();
  await page.getByRole('button', { name: 'Schliessen' }).last().click();
  await page.reload();
  await expect(page.getByTestId('editor-title')).toHaveText('Hosting Übersicht');
  // Fenster wird beim Klick geöffnet, die signierte PDF danach hineingeladen
  await page.evaluate(() => {
    const w = window as unknown as { __opened: string[]; open: () => unknown };
    w.__opened = [];
    w.open = () => ({ closed: false, location: { set href(u: string) { w.__opened.push(u); } } });
  });
  await page.getByTestId('receipt-pdf').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened.length)).toBe(1);
  const pdf = await page.evaluate(async () => (await (await fetch((window as unknown as { __opened: string[] }).__opened[0]!)).text()));
  expect(pdf).toContain('%PDF-1.4');
  expect(pdf).toContain('/SubFilter /adbe.pkcs7.detached');
  expect(pdf).toMatch(/\/ByteRange \[0 \d+ \d+ \d+\s*\]/);
  // gemeinsamer Backend-Stand: Signatur für andere Tests wieder ausschalten
  await page.getByTestId('open-settings').click();
  await page.getByRole('tab', { name: 'Belege' }).click();
  await page.getByTestId('signing-enabled').getByText('Beleg-PDFs signieren').click();
  await expect(page.getByText('Signatur ausgeschaltet')).toBeVisible();
});

test('Altversion 3.5: Beleg per E-Mail versenden (SMTP-Einstellungen, bestätigter Auftrag, Historie, Versandplan)', async ({ page }) => {
  await boot(page, 'receipts/00000000-0005-4000-8000-000000000002?module=business');
  await expect(page.getByTestId('editor-title')).toHaveText('Hosting Übersicht');
  // Ohne Postfach: Der Hinweis im Versandplan führt direkt zur richtigen Stelle, Angefangenes bleibt (Reiny 27.12.2026)
  await page.getByTestId('delivery-rule-edit').click();
  const plan = page.getByTestId('rule-dialog');
  await plan.getByTestId('rule-to').fill('angefangen@example.invalid');
  await plan.getByTestId('open-mail-settings').click();
  // Einstellungen → Belege → Persönlicher E-Mail-Versand (Passwort wird nie angezeigt)
  const box = page.getByTestId('mail-settings');
  await expect(box.getByRole('heading')).toBeInViewport();
  await box.getByLabel('SMTP-Server').fill('mail.example.invalid');
  await box.getByLabel('Absender-E-Mail').fill('buchhaltung@example.invalid');
  await box.getByLabel('SMTP-Benutzername').fill('buchhaltung');
  await box.getByTestId('smtp-password').fill('Smtp-Geheim-1');
  await box.getByTestId('smtp-save').click();
  await expect(page.getByText('Versandeinstellungen gespeichert')).toBeVisible();
  await expect(box.getByTestId('smtp-password')).toHaveValue('');
  await expect(box.getByTestId('smtp-password')).toHaveAttribute('placeholder', /Gespeichert/);
  await page.getByRole('button', { name: 'Schliessen' }).last().click();
  await expect(plan.getByTestId('rule-to')).toHaveValue('angefangen@example.invalid');
  await expect(plan.getByTestId('send-not-configured')).toHaveCount(0);
  await plan.getByRole('button', { name: 'Abbrechen' }).click();

  // Versand: genau ein Empfänger, ausdrückliche Bestätigung, zusätzlicher Anhang
  await page.getByTestId('receipt-send-menu').click();
  await page.getByTestId('receipt-send-edit').click();
  const dlg = page.getByTestId('send-dialog');
  await expect(dlg.getByTestId('send-not-configured')).toHaveCount(0);
  await dlg.getByTestId('send-to').fill('kunde@example.invalid');
  await expect(dlg.getByTestId('send-submit')).toBeDisabled();
  await dlg.getByTestId('send-attach-input').setInputFiles({ name: 'AGB.txt', mimeType: 'text/plain', buffer: Buffer.from('AGB') });
  await expect(dlg.getByTestId('send-attachment')).toHaveText(/AGB\.txt/);
  await dlg.getByText('Ja, alles geprüft: Beleg jetzt an kunde@example.invalid senden.').click();
  await dlg.getByTestId('send-submit').click();
  await expect(dlg.getByTestId('send-result')).toHaveText(/An SMTP übergeben|Eingeplant/);
  const item = dlg.getByTestId('delivery-item').first();
  await expect(item).toContainText('kunde@example.invalid');
  await expect(item).toContainText('AGB.txt');
  await expect(item).toContainText('.pdf');
  await dlg.getByRole('button', { name: 'Schliessen' }).last().click();

  // Versandplan: dieses PDF wiederholt versenden, danach stoppen
  await page.getByTestId('delivery-rule-edit').click();
  const rd = page.getByTestId('rule-dialog');
  await rd.getByTestId('rule-to').fill('kunde@example.invalid');
  // Rechnung: Vorgabe „Jedes Mal neue Rechnung“ (22.12.2026); hier das gleiche PDF erneut
  await rd.getByLabel('Was wird versendet').click();
  await page.getByRole('option', { name: 'Gleiches PDF erneut (keine neue Rechnung)' }).click();
  await rd.getByText('Ja, dieses PDF immer wieder automatisch an kunde@example.invalid senden.').click();
  await rd.getByTestId('rule-save').click();
  await expect(page.getByTestId('delivery-rule-summary')).toContainText('Monatlich · 09:00');
  await expect(page.getByTestId('delivery-rule-summary')).toContainText('kunde@example.invalid');
  await expect(page.getByTestId('delivery-rule')).toContainText('Nächster Termin');
  await page.getByTestId('delivery-rule-stop').click();
  await expect(page.getByTestId('delivery-rule')).toContainText('Kein wiederkehrender Versand aktiviert.');

  // Wiederkehrende Rechnung (Reiny 22.12.2026): jedes Mal neue Rechnung, halbjährlich; Vorlage in der Liste markiert
  await page.getByTestId('delivery-rule-edit').click();
  await expect(rd).toContainText('Wiederkehrende Rechnung');
  await rd.getByTestId('rule-to').fill('kunde@example.invalid');
  await rd.getByLabel('Versandrhythmus').click();
  await expect(page.getByRole('option', { name: /Alle 5 Minuten \(Test\), endet nach 12/ })).toBeVisible();
  await page.getByRole('option', { name: 'Halbjährlich' }).click();
  // Häkchen nennt die Adresse aus „Empfänger“, ohne Adresse „den Empfänger“ (Reiny 27.12.2026)
  await rd.getByTestId('rule-to').fill('');
  await expect(rd.getByTestId('rule-confirm')).toContainText('Ja, diese Rechnungen automatisch an den Empfänger senden.');
  await rd.getByTestId('rule-to').fill('kunde@example.invalid');
  await rd.getByText('Ja, diese Rechnungen automatisch an kunde@example.invalid senden.').click();
  await rd.getByTestId('rule-save').click();
  await expect(page.getByTestId('delivery-rule-summary')).toContainText('Halbjährlich · 09:00');
  await expect(page.getByTestId('delivery-rule')).toContainText('Jedes Mal neue Rechnung (neue Nummer): Dieser Beleg ist die Vorlage.');
  await page.evaluate(() => (location.hash = '#/receipts?module=business'));
  await expect(page.getByRole('row', { name: /wiederkehrend/ })).toHaveCount(1);
});

test('Altversion 5.7: Ticket-E-Mail-Eingang (Eingang einrichten, Ticketnummer, öffentliche Antwort per E-Mail)', async ({ page }) => {
  await boot(page, 'tickets/00000000-000e-4000-8000-000000000002?module=tickets');
  await expect(page.getByTestId('editor-title')).toHaveText(/^T-\d{6} · /);
  // Einstellungen → Tickets → E-Mail-Eingang (nur Administration, Passwort wird nie angezeigt)
  await page.getByTestId('open-settings').click();
  await page.getByRole('tab', { name: 'Tickets' }).click();
  await expect(page.getByTestId('inbound-log')).toContainText('Keine zurückgestellten Nachrichten.');
  await page.getByTestId('inbox-add').click();
  const dlg = page.getByTestId('inbox-editor');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await dlg.getByTestId('inbox-label').fill('Support');
  await dlg.getByLabel('E-Mail-Adresse des Postfachs').fill('support@example.invalid');
  await dlg.getByLabel('Benutzername').fill('support@example.invalid');
  await dlg.getByTestId('inbox-password').fill('Imap-Geheim-1');
  await dlg.getByLabel('IMAP-Server').fill('imap.example.invalid');
  await dlg.getByLabel('SMTP-Server').fill('smtp.example.invalid');
  // ohne Zuständigkeit wird nicht gespeichert
  await dlg.getByTestId('editor-save').click();
  await expect(dlg.getByText('Mindestens eine Zuständigkeit angeben.')).toBeVisible();
  await dlg.getByTestId('field-responsible').getByRole('combobox').first().click();
  await page.getByRole('option').first().click(); // durchsuchbare Auswahl: ohne Leer-Eintrag
  await dlg.getByTestId('editor-save').click();
  await expect(page).not.toHaveURL(/ticket-inboxes\/new/);
  // zurück zum Ticket, die Einstellungen stehen wieder beim Reiter „Tickets“
  await page.getByTestId('editor-back').click();
  await expect(page).toHaveURL(/#\/tickets\//);
  const item = page.getByTestId('inbox-item');
  await expect(item).toContainText('support@example.invalid');
  await expect(item).toContainText('Eingangsbestätigung');
  await item.getByTestId('inbox-test').click();
  await expect(page.getByText(/Verbindung (in Ordnung|fehlgeschlagen)/).first()).toBeVisible();
  await expect(page.locator('[data-slot="toast"]')).toHaveCount(0, { timeout: 20_000 }); // Meldungen verdecken sonst „Schliessen“ (22.12.2026)
  await page.getByRole('button', { name: 'Schliessen' }).last().click();

  // Kontakt mit E-Mail wählen → öffentliche Antwort kann per E-Mail an ihn gehen (neue Konversation)
  await page.getByTestId('field-contact').getByRole('combobox').first().click();
  await page.getByRole('option', { name: 'Toni Fischer', exact: true }).click();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  // Internes steht in der Kachel „Interne Notizen“, nie im Verlauf
  const notes = page.getByTestId('notes-card');
  await page.getByLabel('Interne Notiz hinzufügen').click();
  await notes.getByLabel('Notiztext').fill('Nur intern: Ersatzteil bestellt');
  await page.getByTestId('editor-save').click();
  await expect(notes).toContainText('Notiz ·');
  await page.getByTestId('comment-text').fill('Wir haben das Ersatzteil bestellt und melden uns.');
  await expect(page.getByTestId('comment-mail-to')).toContainText('toni@intern.example.invalid');
  await page.getByTestId('comment-add').click();
  const pub = page.getByTestId('comment').filter({ hasText: 'Ersatzteil bestellt und melden' });
  await expect(pub.getByTestId('comment-mail-state')).toHaveText(/Per E-Mail versandt|Wartet auf Versand|Übergabe|fehlgeschlagen/);
  await expect(page.getByTestId('comment').filter({ hasText: 'Nur intern' })).toHaveCount(0);
  await expect(page.getByTestId('ticket-mail-card')).toContainText('toni@intern.example.invalid');
});

test('Altversion 8.3: Wetter neben der Uhr, Neue E-Mails, Systemstatus', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  const weather = page.getByTestId('header-weather');
  await expect(weather).toHaveAttribute('aria-label', /Zürich/);
  if (BACKEND) {
    // Tests erreichen keinen Wetterdienst: ehrliche Anzeige ohne Werte
    await expect(weather).toContainText('—°C');
  } else {
    await expect(weather).toContainText(/\d°C/);
    await weather.click();
    const fc = page.getByTestId('weather-forecast');
    const rows = fc.getByTestId('weather-hours').locator('tbody tr');
    await expect(rows).toHaveCount(24);
    await expect(rows.first()).toContainText('Do., 10:00');
    await expect(rows.first()).toHaveAttribute('aria-current', 'time');
    await fc.getByTestId('weather-day-tomorrow').click();
    await expect(rows.first()).toContainText('Fr., 10:00');
    await expect(fc).toContainText('Wetterdaten: Open-Meteo');
    await fc.getByRole('button', { name: 'Wettervorhersage schliessen' }).click();
  }

  // Kachel „Neue E-Mails“: ohne Postfach → direkt zu Einstellungen → Postfach
  const tile = page.getByTestId('tile-unreadMail');
  await expect(tile).toContainText('Noch kein Postfach verbunden.');
  await tile.getByTestId('unread-setup').click();
  const box = page.getByTestId('mailbox-settings');
  await expect(box).toBeVisible();
  await box.getByTestId('mailbox-host').fill('imap.example.invalid');
  await box.getByTestId('mailbox-user').fill('ich@example.invalid');
  await box.getByTestId('mailbox-password').fill('Postfach-Geheim-1');
  await box.getByTestId('mailbox-webmail').fill('https://mail.example.invalid');
  await box.getByTestId('mailbox-save').click();
  await expect(page.getByText('Postfach gespeichert').first()).toBeVisible();
  await expect(box.getByTestId('mailbox-password')).toHaveAttribute('placeholder', /Gespeichert/);

  // Wetterort (Administration) unter Allgemein
  await page.getByTestId('settings-dialog').getByRole('tab', { name: 'Allgemein' }).click();
  const ws = page.getByTestId('weather-settings');
  await expect(ws.getByTestId('weather-place')).toContainText('Zürich, Schweiz');
  await ws.getByTestId('weather-search').fill('Bern');
  await ws.getByTestId('weather-search-go').click();
  if (BACKEND) await expect(page.getByText('Ortssuche fehlgeschlagen').first()).toBeVisible();
  else {
    await ws.getByTestId('weather-results').getByRole('button', { name: /Bern/ }).click();
    await expect(ws.getByTestId('weather-place')).toContainText('Bern, Schweiz');
    await expect(weather).toHaveAttribute('aria-label', /Bern/);
  }
  await page.getByRole('button', { name: 'Schliessen' }).last().click();

  if (BACKEND) await expect(tile).toContainText('Postfach nicht erreichbar', { timeout: 20_000 });
  else {
    await expect(tile.getByTestId('unread-item')).toHaveCount(3);
    await expect(tile.getByTestId('unread-count')).toHaveText('3 ungelesene E-Mails');
    await expect(tile.getByTestId('unread-item').first()).toContainText('Offerte Netzwerkerneuerung');
    await expect(tile.getByTestId('unread-webmail')).toHaveAttribute('href', 'https://mail.example.invalid');
  }

  // Systemstatus in der Fusszeile (Administration)
  await page.getByTestId('system-status').click();
  const st = page.getByTestId('system-status-dialog');
  await expect(st.getByTestId('system-check-database')).toContainText('Datenbank');
  await expect(st.getByTestId('system-check-storage')).toContainText('Dateiablage');
  await expect(st).toContainText('Gesamt:');
});

test('Altversion 1.4/1.5: Strassensuche aus dem Adressverzeichnis, Kartenvorschau mit Route', async ({ page }) => {
  await boot(page, `contacts/${BERGWERK}?module=start`);
  await expect(page.getByTestId('editor-title')).toHaveText('Bergwerk Studio');
  const card = page.getByTestId('address-card').first();
  const map = card.getByTestId('addr-map');
  const street = card.getByTestId('addr-street');
  if (BACKEND) {
    // Tests laden kein amtliches Verzeichnis: ehrlicher Hinweis, freie Eingabe bleibt möglich
    await map.scrollIntoViewIfNeeded();
    await expect(map).toContainText('Adressverzeichnis noch nicht geladen');
    await street.fill('Seestrasse');
    await expect(street).toHaveValue('Seestrasse');
    await expect(card.getByTestId('addr-suggestions')).toHaveCount(0);
  } else {
    // Gespeicherte Adresse ohne Kartenpunkt: Punkt aus dem Verzeichnis (erst wenn sichtbar), Karte mit Markierung, Klick öffnet die Route
    await map.scrollIntoViewIfNeeded();
    await expect(map).toHaveAttribute('data-state', 'ready');
    await expect(map.getByTestId('addr-map-marker')).toBeVisible();
    await expect(map.getByTestId('addr-map-route')).toHaveAttribute('href', /^https:\/\/www\.openstreetmap\.org\/directions\?.*route=%3B47\.4/);
    await expect(map.getByTestId('addr-map-route')).toHaveAttribute('target', '_blank');
    await expect(map).toContainText('Simulierte Karte');

    // Strassensuche: Vorschläge ab drei Zeichen, Auswahl mit Tastatur füllt alle Felder samt Kanton und Kartenpunkt
    await street.fill('seestr 1');
    const list = card.getByTestId('addr-suggestions');
    await expect(list.getByTestId('addr-suggestion').first()).toContainText('Seestrasse 1, 8002 Zürich');
    await street.press('ArrowDown');
    await expect(list.getByTestId('addr-suggestion').nth(1)).toHaveAttribute('aria-selected', 'true');
    await street.press('Escape');
    await expect(list).toHaveCount(0);
    await street.fill('seestr 12');
    await expect(list.getByTestId('addr-suggestion').first()).toContainText('Seestrasse 12, 8002 Zürich');
    await street.press('Enter');
    await expect(list).toHaveCount(0);
    await expect(street).toHaveValue('Seestrasse');
    await expect(card.getByTestId('addr-no')).toHaveValue('12');
    await expect(card.getByTestId('addr-zip')).toHaveValue('8002');
    await expect(card.getByTestId('addr-city')).toHaveValue('Zürich');
    await expect(card.getByTestId('addr-region')).toContainText('Zürich');
    await expect(map.getByTestId('addr-map-route')).toHaveAttribute('href', /route=%3B47\.3608/);
    await page.getByTestId('editor-save').click();
    await expect(page.getByText('Gespeichert').first()).toBeVisible();

    // Änderung verwirft den Kartenpunkt; unbekannte Nummer → Hinweis, bekannte → Punkt aus dem Verzeichnis
    await card.getByTestId('addr-no').fill('999');
    await expect(map).toContainText('Adresse nicht im Adressverzeichnis gefunden');
    await card.getByTestId('addr-no').fill('12');
    await expect(map).toHaveAttribute('data-state', 'ready');
  }

  // Administration: Routenplaner wählen, Verzeichnis-Stand, Kartenvorschau ausschalten
  await page.getByTestId('open-settings').click();
  const ms = page.getByTestId('map-settings');
  await expect(ms.getByTestId('address-directory')).toContainText('Amtliches Gebäudeadressverzeichnis der Schweiz');
  await expect(ms.getByTestId('address-directory-info')).toContainText(BACKEND ? 'Noch keine Adressen geladen' : 'Adressen · Stand der Daten');
  await ms.getByTestId('map-route-provider').click();
  await page.getByRole('option', { name: 'Google Maps' }).click();
  await expect(page.getByText('Karteneinstellungen gespeichert').first()).toBeVisible();
  if (!BACKEND) await expect(map.getByTestId('addr-map-route')).toHaveAttribute('href', /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=47\.36/);
  if (!BACKEND) {
    // Weitere Länder (17.12.2026): Standard nur Schweiz; Land hinzufügen und wieder entfernen (Backend würde echte Daten laden)
    const lands = ms.getByTestId('address-countries');
    await expect(lands).toContainText('Nur Schweiz');
    await lands.getByTestId('address-country-search').fill('deutsch');
    await lands.getByTestId('address-country-hits').getByRole('button', { name: /Deutschland/ }).click();
    await expect(lands.getByTestId('address-country-row')).toHaveCount(1);
    await expect(lands.getByTestId('address-country-row')).toContainText('Deutschland');
    await expect(lands.getByTestId('address-country-row')).toContainText('Bereit');
    await lands.getByLabel('Deutschland entfernen (Adressen werden gelöscht)').click();
    await expect(lands.getByTestId('address-country-row')).toHaveCount(0);
    await expect(lands).toContainText('Nur Schweiz');
  }
  await ms.getByText('Kartenvorschau bei Adressen').click();
  await expect(ms.getByRole('switch', { name: 'Kartenvorschau bei Adressen' })).not.toBeChecked();
  await expect(page.getByText('Karteneinstellungen gespeichert').first()).toBeVisible();
  await page.getByRole('button', { name: 'Schliessen' }).last().click();
  await expect(map).toHaveCount(0);

  if (!BACKEND) {
    // Kein Treffer: Hinweis, eigene Eingabe bleibt
    await street.fill('Nirgendwoweg');
    await expect(card.getByText('Keine passende Adresse gefunden.', { exact: false })).toBeVisible();
    await expect(street).toHaveValue('Nirgendwoweg');
    await expect(card.getByTestId('addr-suggestions')).toHaveCount(0);
  }
});

test('Original statt Entscheid 02.12.: Instanz mit „Kunde / Organisation“ im Formular; Uhr je Zeile wählbar; Einstellungen in halber Breite', async ({ page }) => {
  await boot(page, 'instances/new?module=server');
  // Original 1.17.39 (apps/server Editor.tsx): Kunde / Organisation steht im Hauptformular, nicht als eigene Karte rechts
  const main = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Instanz', exact: true }) });
  await expect(main.getByTestId('field-contact')).toBeVisible();
  await expect(main.getByText('Kunde / Organisation')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Kontakt', exact: true })).toHaveCount(0);
  // Uhrzeit und Datum getrennt einstellbar; Standard oben nur die Uhrzeit (schmale Modulspalte)
  await expect(page.getByTestId('clock-time')).toHaveText(/^\d{2}:\d{2}$/);
  await expect(page.getByTestId('clock-date')).toContainText('Do ');
  await page.getByTestId('clock-time').click();
  await page.getByTestId('clock-time-options').getByText('Sekunden').click();
  // Sekunden klein hochgestellt (Variante B)
  await expect(page.getByTestId('clock-seconds')).toHaveText(/^\d{2}$/);
  await page.keyboard.press('Escape');
  await page.getByTestId('clock-date').click();
  await page.getByTestId('clock-date-options').getByText('Kalenderwoche').click();
  await expect(page.getByTestId('clock-date')).not.toContainText('KW');
  // Bausteine: Monat als Zahl, Jahr vierstellig, Trennzeichen „-“, Wochentag ausgeschrieben
  await page.getByTestId('clock-date-month').getByRole('radio').nth(1).click();
  await page.getByTestId('clock-date-year').getByRole('radio').nth(2).click();
  await page.getByTestId('clock-date-sep').getByRole('radio', { name: '-' }).click();
  await page.getByTestId('clock-date-weekday').getByRole('radio').nth(2).click();
  await expect(page.getByTestId('clock-date')).toHaveText(/^Donnerstag \d{2}-\d{2}-\d{4}$/);
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.getByTestId('clock-seconds')).toHaveText(/^\d{2}$/);
  await expect(page.getByTestId('clock-date')).toHaveText(/^Donnerstag \d{2}-\d{2}-\d{4}$/);
  // Einstellungen in halber Breite (DESIGN-DECISIONS Nr. 17: Dialog size="half", max. 880 px)
  await page.getByTestId('open-settings').click();
  // Breite erst nach der Öffnen-Animation messen (sonst kurz zu breit gemessen)
  await expect.poll(async () => (await page.getByTestId('settings-dialog').boundingBox())!.width).toBeLessThanOrEqual(920); // halbe Breite (max. 880 px) plus Rahmen
  expect((await page.getByTestId('settings-dialog').boundingBox())!.width).toBeGreaterThan(500);
});

test('Entscheid 02.12.: Kopf im Editor wie in der Liste – Symbol, Titel und „+“ an derselben Stelle', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  const listTitle = (await page.getByRole('heading', { level: 1 }).first().boundingBox())!;
  const listAdd = (await page.getByTestId('page-add').boundingBox())!;
  await page.getByTestId('page-add').click();
  await expect(page.getByTestId('editor-title')).toBeVisible();
  const edTitle = (await page.getByTestId('editor-title').boundingBox())!;
  const edBack = (await page.getByTestId('editor-back').boundingBox())!;
  expect(Math.abs(edTitle.x - listTitle.x)).toBeLessThan(2);
  expect(Math.abs(edTitle.y - listTitle.y)).toBeLessThan(2);
  expect(Math.abs(edTitle.height - listTitle.height)).toBeLessThan(2);
  expect(edBack.x + edBack.width).toBeLessThanOrEqual(edTitle.x);
  const edAdd = (await page.getByTestId('editor-add').boundingBox())!;
  expect(Math.abs(edAdd.y - listAdd.y)).toBeLessThan(2);
});

test('Integration 1.12: Adressbücher Global/Team/Privat, Abgleich mit Stalwart und Konfliktentscheid', async ({ page }) => {
  const ALEX = '00000000-0003-4000-8000-000000000001';
  const dav = BACKEND ? await (await import('../server/fake-carddav')).startFakeCardDav() : null;
  try {
    await boot(page, `contacts/${ALEX}?module=start`);
    // Kontakt: Adressbuch-Kachel rechts, über den Kontaktbeziehungen
    const side = page.getByTestId('contact-side');
    await expect(side.getByTestId('field-address-book')).toContainText('Firmenadressbuch (Global)');
    await expect(side).toContainText('Für alle mit Kontaktrecht sichtbar.');
    const sideText = await side.innerText();
    expect(sideText.indexOf('Adressbuch')).toBeLessThan(sideText.indexOf('Kontaktbeziehungen'));

    // Einstellungen → Adressbücher: privates und globales Buch anlegen
    await page.getByTestId('open-settings').click();
    await page.getByRole('tab', { name: 'Adressbücher' }).click();
    await expect(page.getByTestId('book-item').first()).toContainText('Firmenadressbuch');
    for (const [name, kind] of [['Meine Kontakte', 'Privat'], ['Stalwart', 'Global']]) {
      await page.getByTestId('book-add').click();
      const dlg = page.getByTestId('book-editor');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await dlg.getByTestId('book-name').fill(name);
      await selectOption(page, 'book-kind', kind);
      await dlg.getByTestId('editor-save').click();
      await expect(page).not.toHaveURL(/address-books\/new/);
      await page.getByTestId('editor-back').click();
      await expect(page.getByTestId('book-item').filter({ hasText: new RegExp(`^${name}`) })).toContainText(kind);
    }
    // Abgleich einrichten (Mock: simuliert; Backend: lokaler CardDAV-Ersatz, nie externe Dienste)
    const stalwart = page.getByTestId('book-item').filter({ hasText: /^StalwartGlobal/ });
    await stalwart.getByTestId('book-sync').click();
    const sd = page.getByTestId('book-sync-form');
    await sd.getByTestId('book-sync-url').fill(dav?.url ?? 'https://mail.example.invalid/dav/card/anna/default/');
    await sd.getByLabel('Benutzername').fill('anna@example.invalid');
    await sd.getByTestId('book-sync-password').fill('app-passwort');
    await page.getByTestId('editor-save').click();
    await expect(page.getByTestId('book-sync-remove')).toBeVisible();
    await page.getByTestId('editor-back').click();
    await expect(stalwart).toContainText('Stalwart: Noch nicht abgeglichen');
    await stalwart.getByTestId('book-test').click();
    await expect(page.getByText('Verbindung in Ordnung').first()).toBeVisible();
    await page.getByRole('button', { name: 'Schliessen' }).last().click();

    // Kontakt in das Buch „Stalwart“ verschieben
    await selectOption(page, 'field-address-book', 'Stalwart (Global)');
    await page.getByTestId('editor-save').click();
    await expect(page.getByText('Gespeichert').first()).toBeVisible();
    if (BACKEND) await expect(side.getByTestId('contact-sync-state')).toContainText('Wird übertragen');

    await expect(side.getByTestId('field-address-book')).toContainText('Stalwart (Global)');

    // Kontaktliste: keine Adressbuch-Auswahl über der Liste (DESIGN-DECISIONS Nr. 15); Kontakt bleibt in der Liste
    await page.getByTestId('editor-back').click();
    await waitList(page);
    await expect(page.getByTestId('address-book-filter')).toHaveCount(0);
    await expect(page.getByRole('row', { name: /Alex Sommer/ })).toBeVisible();

    await page.getByTestId('open-settings').click();
    await page.getByRole('tab', { name: 'Adressbücher' }).click();
    await stalwart.getByTestId('book-run').click();
    await expect(page.getByText('Abgleich ausgeführt').first()).toBeVisible();
    await expect(stalwart).toContainText(BACKEND ? '1 übertragen' : 'Simulation');
    await expect(page.locator('[data-slot="toast"]')).toHaveCount(0, { timeout: 20_000 }); // Meldungen verdecken sonst „Schliessen“ (18.12.2026)
    await page.getByRole('button', { name: 'Schliessen' }).last().click();
    if (!dav) return;

    // Backend: beidseitig unterschiedlich geändert → Konflikt im Kontakt, Entscheid „Stalwart-Stand übernehmen“
    const href = `${ALEX}.vcf`;
    expect(dav.cards.get(href)!.card).toContain('FN:Alex Sommer');
    await page.getByRole('row', { name: /Alex Sommer/ }).getByRole('link', { name: /Alex Sommer/ }).first().click();
    await page.getByTestId('field-lastName').fill('Sommer-CMX');
    await page.getByTestId('editor-save').click();
    await expect(page.getByText('Gespeichert').first()).toBeVisible();
    dav.put(href, dav.cards.get(href)!.card.replace(/^FN:.*$/m, 'FN:Alex Sommer-Stalwart').replace(/^N:.*$/m, 'N:Sommer-Stalwart;Alex;;;'));
    await page.getByTestId('open-settings').click();
    await page.getByRole('tab', { name: 'Adressbücher' }).click();
    await stalwart.getByTestId('book-run').click();
    await expect(stalwart).toContainText('1 Konflikt');
    await expect(page.locator('[data-slot="toast"]')).toHaveCount(0, { timeout: 20_000 }); // Meldungen verdecken sonst „Schliessen“ (18.12.2026)
    await page.getByRole('button', { name: 'Schliessen' }).last().click();
    await page.reload();
    const conflict = page.getByTestId('sync-conflict');
    await expect(conflict.getByTestId('sync-conflict-local')).toContainText('Alex Sommer-CMX');
    await expect(conflict.getByTestId('sync-conflict-remote')).toContainText('Alex Sommer-Stalwart');
    await expect(side.getByTestId('contact-sync-state')).toContainText('Konflikt');
    await conflict.getByTestId('sync-take-remote').click();
    await expect(conflict).toHaveCount(0);
    await expect(page.getByTestId('editor-title')).toHaveText('Alex Sommer-Stalwart');
    await expect(side.getByTestId('contact-sync-state')).toContainText('Abgeglichen');
  } finally {
    await dav?.close();
  }
});

test('Integration 1.13: Videokonferenz aus dem Kontakt planen, Gäste einladen, mit mehreren Kontakten durchführen', async ({ page }) => {
  const ALEX = '00000000-0003-4000-8000-000000000001';
  // Meeting für den Kontakt planen (Editor mit vorbelegtem Kontakt)
  await boot(page, `meetings/new?module=meeting&contact=${ALEX}`);
  const ed = page.getByTestId('meeting-editor');
  await expect(ed.getByTestId('meeting-title')).toHaveValue('Meeting mit Alex Sommer');
  await expect(ed.getByTestId('meeting-participant')).toHaveCount(1);
  await ed.getByLabel('Geplant am').fill('03.12.2026');
  await ed.getByRole('textbox', { name: 'Uhrzeit' }).fill('10:30');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await expect(page.getByTestId('editor-title')).toHaveText('Meeting mit Alex Sommer');
  await expect(page.getByTestId('meeting-invite-url')).toContainText('/join?room=cmx-');

  // Einladen: Vorschlag aus der Haupt-E-Mail des Kontakts
  await page.getByTestId('meeting-invite').click();
  const dlg = page.getByTestId('meeting-invite-dialog');
  await expect(dlg.getByTestId('meeting-invite-to')).toHaveValue('Alex Sommer <alex@atelier.example.invalid>');
  await dlg.getByTestId('meeting-invite-send').click();
  if (BACKEND) {
    // ohne persönlichen E-Mail-Versand wird nichts verschickt – ehrliche Meldung
    await expect(dlg.getByTestId('send-not-configured')).toBeVisible();
    await expect(page.getByText(/noch nicht, von welchem Postfach/).first()).toBeVisible();
    await dlg.getByRole('button', { name: 'Abbrechen' }).click();
  } else {
    await expect(page.getByText('Einladung versandt').first()).toBeVisible();
    await expect(page.getByTestId('meeting-invites')).toContainText('alex@atelier.example.invalid');
  }

  // Liste unter Meeting → Videokonferenzen
  await page.getByTestId('editor-back').click();
  await waitList(page);
  const row = page.getByRole('row', { name: /Meeting mit Alex Sommer/ });
  await expect(row).toContainText('Geplant');

  // Starten: Raum eingebettet (Mock simuliert), zweiten Kontakt hinzufügen, Notiz, beenden
  await row.click();
  await page.getByTestId('meeting-start').click();
  await expect(page.getByTestId('page-meeting-call')).toBeVisible();
  if (BACKEND) await expect(page.getByTestId('meeting-iframe')).toHaveAttribute('allow', /camera; microphone/);
  else await expect(page.getByTestId('meeting-room')).toContainText('Simulierter Raum');
  await openSelect(page.getByTestId('meeting-add-contact'));
  await page.getByRole('option', { name: 'Kim Berger', exact: true }).click();
  await expect(page.getByTestId('meeting-participant')).toHaveCount(2);
  await page.getByLabel('Interne Notiz hinzufügen').click();
  await page.getByTestId('notes-card').getByLabel('Notiztext').fill('Offerte bis Freitag senden');
  await page.getByTestId('end-call').click();
  await expect(page.getByText(/bei 2 Kontakten erfasst/).first()).toBeVisible();
  await expect(page.getByTestId('meeting-editor')).toBeVisible();
  await expect(page.getByTestId('editor-title')).toHaveText('Meeting mit Alex Sommer');
  await expect(page.getByTestId('meeting-start')).toHaveCount(0);

  // Tätigkeit mit Notiz bei beiden Kontakten
  for (const id of [ALEX, '00000000-0003-4000-8000-000000000002']) {
    await page.goto(`/#/contacts/${id}?module=start`);
    const card = page.getByTestId('activity-card').first();
    await expect(card.getByTestId('activity-info')).toHaveText('Meeting: Meeting mit Alex Sommer\nOfferte bis Freitag senden', { useInnerText: true });
  }
});

test('Integration 1.14: KI-Auswertung im Ticket, Kontakt und Server (Quellen getrennt von der Interpretation)', async ({ page }) => {
  const TICKET = '00000000-000e-4000-8000-000000000001';
  await boot(page, `tickets/${TICKET}?module=tickets`);
  const card = page.getByTestId('ai-card');
  await expect(card).toContainText('Selbst betriebenes Qwen');
  await card.getByTestId('ai-start').click();
  if (BACKEND) {
    // Ollama ist in der Testumgebung bewusst nicht erreichbar → sichtbarer Fehler statt erfundenem Ergebnis
    await expect(card.getByTestId('ai-failed')).toContainText('nicht erreichbar', { timeout: 20_000 });
    await expect(card.getByTestId('ai-result')).toHaveCount(0);
  } else {
    await expect(card.getByTestId('ai-result')).toBeVisible({ timeout: 10_000 });
    await expect(card.getByTestId('ai-summary')).toContainText('Simulierte Auswertung');
    await expect(card).toContainText('Prioritätsvorschlag');
    await expect(page.getByText('Simulierte KI')).toBeVisible();
  }
  // Quelleninformationen aufklappen
  await card.getByTestId('ai-sources-toggle').click();
  await expect(card.getByTestId('ai-sources')).toContainText('Ticket: T-000001 Zertifikat läuft ab');
  // beim erneuten Öffnen bleibt die letzte eigene Auswertung sichtbar
  await page.reload();
  await expect(page.getByTestId('ai-card').getByTestId('ai-start')).toHaveText(/Neu auswerten/);
  await expect(page.getByTestId('ai-card').getByTestId(BACKEND ? 'ai-failed' : 'ai-result')).toBeVisible();

  // auch im Kontakt und im Server vorhanden (gleiche Karte in allen Modulen)
  await boot(page, `contacts/00000000-0003-4000-8000-000000000001?module=start`);
  await expect(page.getByTestId('ai-card').getByTestId('ai-start')).toHaveText(/Kontakt zusammenfassen/);
  await boot(page, `servers/00000000-0007-4000-8000-000000000005?module=server`);
  await expect(page.getByTestId('ai-card').getByTestId('ai-start')).toHaveText(/KI-Diagnose/);
});

test('Integration 3.6: Payrexx in der Druckvorlage → „Online bezahlen“ mit QR-Code auf der offenen Rechnung', async ({ page }) => {
  test.slow(); // erzeugt zwei Beleg-PDFs (allein ~25 s), unter Last sonst über dem Zeitlimit
  await boot(page, 'dashboard?module=start');
  const openPrint = async () => {
    await page.getByTestId('open-settings').click();
    await page.getByRole('tab', { name: 'Belege' }).click();
    return page.getByTestId('receipt-print-settings');
  };
  let box = await openPrint();
  // ungültige Instanz: Hinweis wie Altversion, Speichern gesperrt
  await box.getByTestId('print-payrexx-instance').fill('http://firma.payrexx.com');
  await expect(box.getByTestId('print-payrexx')).toContainText('Payrexx benötigt den Instanznamen oder https://Instanz.payrexx.com.');
  await expect(box.getByTestId('print-save')).toBeDisabled();
  await box.getByTestId('print-payrexx-instance').fill('https://Meine-Firma.payrexx.com/');
  await box.getByTestId('print-payrexx-terminal').fill('4711');
  await box.getByTestId('print-save').click();
  await expect(page.getByText('Druckvorlage gespeichert')).toBeVisible();
  await expect(box.getByTestId('print-payrexx-instance')).toHaveValue('meine-firma');
  await page.getByRole('button', { name: 'Schliessen' }).last().click();

  const pdfOf = async (name: RegExp) => {
    await page.goto('/#/receipts?module=business');
    await waitList(page);
    await page.getByTestId('row').filter({ hasText: name }).getByRole('link').first().click(); // G16: Nummer ist der Zeilenlink
    await page.evaluate(() => {
      const w = window as unknown as { __opened: string[]; open: (u?: string | URL) => Window | null };
      w.__opened = [];
      w.open = (u) => (w.__opened.push(String(u)), {} as Window);
    });
    await page.getByTestId('receipt-pdf').click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened.length)).toBe(1);
    return page.evaluate(async () => (await fetch((window as unknown as { __opened: string[] }).__opened[0]!)).text());
  };
  // offene Rechnung: Knopf, Hinweis und Link auf das VPOS der Instanz mit dem offenen Betrag
  const invoice = await pdfOf(/Hosting Übersicht/);
  expect(invoice).toContain('(Online bezahlen)');
  expect(invoice).toContain('(Kreditkarte, TWINT etc.)');
  expect(invoice).toMatch(/\/URI \(https:\/\/meine-firma\.payrexx\.com\/de\/vpos\?tid=4711&amount=\d+\.\d{2}&currency=CHF&purpose=/);
  // Offerte: kein Bezahlknopf
  const quote = await pdfOf(/Website-Konzept/);
  expect(quote).not.toContain('Online bezahlen');

  // gemeinsamer Backend-Stand: Payrexx wieder ausschalten
  box = await (async () => {
    await page.goto('/#/dashboard?module=start');
    return openPrint();
  })();
  await box.getByTestId('print-payrexx-instance').fill('');
  await box.getByTestId('print-payrexx-terminal').fill('');
  await box.getByTestId('print-save').click();
  await expect(page.getByText('Druckvorlage gespeichert').last()).toBeVisible();
});

test('Integration 6.4: Office lokal bearbeiten – neue Version hochladen, Versionen wiederherstellen; Video-Player', async ({ page }) => {
  await boot(page, 'files-office?module=files');
  await waitList(page);
  const name = `Offerte ${Date.now()}.docx`;
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('files-upload').click();
  await (await chooser).setFiles({ name, mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('Fassung eins') });
  await expect(page.locator('[data-testid="upload-item"][data-state="done"]').filter({ hasText: name })).toBeVisible();
  await page.getByTestId('row').filter({ hasText: name }).getByRole('link', { name }).click();
  const dlg = page.getByTestId('file-panel');
  await expect(dlg.getByTestId('office-hint')).toContainText('lokal installierten Anwendung');
  await expect(dlg.getByTestId('file-revision')).toHaveText('1');
  await expect(dlg.getByTestId('file-revisions')).toHaveCount(0);
  // Herunterladen liefert den aktuellen Inhalt
  const dl = page.waitForEvent('download');
  await dlg.getByTestId('file-download').click();
  expect((await dl).suggestedFilename()).toBe(name);
  // Bearbeitete Datei als neue Version hochladen
  await expect(dlg.getByTestId('file-new-version')).toHaveText(/Bearbeitete Datei als neue Version hochladen/);
  await dlg.getByTestId('file-new-version-input').setInputFiles({ name: 'lokal.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from('Fassung zwei, bearbeitet') });
  await expect(page.getByText('Version 2 gespeichert').last()).toBeVisible();
  await expect(dlg.getByTestId('file-revision')).toHaveText('2');
  const revs = dlg.getByTestId('file-revisions');
  await expect(revs.getByTestId('file-revision-2')).toContainText('aktuell');
  await expect(revs.getByTestId('file-revision-1')).toContainText('Version 1');
  await expect(dlg.getByTestId('file-history')).toContainText('Neue Version 2 hochgeladen');
  // frühere Version wiederherstellen → neue Version 3, nichts geht verloren
  await revs.getByTestId('file-revision-restore-1').click();
  await expect(page.getByText('Version 1 wiederhergestellt').last()).toBeVisible();
  await expect(dlg.getByTestId('file-revision')).toHaveText('3');
  await expect(revs.getByTestId('file-revision-3')).toContainText('aktuell');
  await expect(revs.getByTestId('file-revision-2')).toBeVisible();
  // Metadaten speichern bleibt möglich (aktuelle Datensatzversion)
  await dlg.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Datei gespeichert').last()).toBeVisible();

  // Video-Player: abspielbares Video wird im Detail mit Steuerelementen angezeigt
  await boot(page, 'videos?module=files');
  await waitList(page);
  const vname = `Rundgang ${Date.now()}.webm`;
  const vchooser = page.waitForEvent('filechooser');
  await page.getByTestId('files-upload').click();
  await (await vchooser).setFiles({ name: vname, mimeType: 'video/webm', buffer: Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]) });
  await expect(page.locator('[data-testid="upload-item"][data-state="done"]').filter({ hasText: vname })).toBeVisible();
  // G22: Videos standardmässig als Kacheln
  await page.getByTestId('card').filter({ hasText: vname }).getByRole('button').last().click();
  const video = page.getByTestId('file-panel').getByTestId('video-player').locator('video');
  await expect(video).toHaveAttribute('controls', '');
  expect(await video.getAttribute('src')).toMatch(BACKEND ? /^\/api\/v1\/files\/[0-9a-f-]+\/content$/ : /^blob:/);
  await expect(page.getByTestId('file-panel').getByTestId('office-hint')).toHaveCount(0);
});

test('Integration 6.4: DMS – Dokumentangaben, Texterkennung (Status) und Volltextsuche im Inhalt', async ({ page }) => {
  await boot(page, 'files?module=files'); // DMS ist seit 15.12.2026 Teil von „Dateien“
  await waitList(page);
  const stamp = Date.now();
  const name = `Mietvertrag ${stamp}.html`;
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('files-upload').click();
  await (await chooser).setFiles({ name, mimeType: 'text/html', buffer: Buffer.from(`<html><body><h1>Mietvertrag</h1><p>Lagerhalle Kennwort ${stamp}Glasfaser</p><script>nie()</script></body></html>`) });
  await expect(page.locator('[data-testid="upload-item"][data-state="done"]').filter({ hasText: name })).toBeVisible();
  await page.getByTestId('row').filter({ hasText: name }).getByRole('link', { name }).click();
  const dlg = page.getByTestId('file-panel');
  // Verarbeitungsstatus wie Altversion; wechselt nach der Verarbeitung ohne Neuladen
  await expect(dlg.getByTestId('file-processing-status')).toHaveAttribute('data-status', 'not_needed', { timeout: 20_000 });
  await expect(dlg.getByTestId('file-processing-status')).toContainText('Vorhandener Text übernommen');
  await expect(dlg.getByTestId('file-processing-status')).toContainText('Zeichen durchsuchbar');
  // DMS-Angaben: Dokumenttyp (neu angelegt), Korrespondent, Dokumentdatum, Beschreibung
  const type = dlg.getByTestId('file-document-type');
  await type.getByRole('combobox').fill(`Verträge ${stamp}`);
  await page.getByRole('option', { name: new RegExp(`„Verträge ${stamp}“ hinzufügen`) }).click();
  await dlg.getByLabel('Korrespondent').fill('Immobilien Muster AG');
  await dlg.getByLabel('Dokumentdatum').fill('30.11.2026');
  await dlg.getByLabel('Beschreibung').fill('Lagerfläche Halle 3');
  await dlg.getByRole('button', { name: 'Speichern' }).click();
  await expect(page.getByText('Datei gespeichert').last()).toBeVisible();
  // erneut öffnen: Angaben gespeichert
  await page.getByTestId('row').filter({ hasText: name }).getByRole('link', { name }).click();
  await expect(dlg.getByLabel('Korrespondent')).toHaveValue('Immobilien Muster AG');
  await expect(dlg.getByLabel('Dokumentdatum')).toHaveValue('30.11.2026');
  await expect(type).toContainText(`Verträge ${stamp}`);
  await expect(dlg.getByTestId('file-reprocess')).toBeVisible();
  await dlg.getByRole('button', { name: 'Schliessen', exact: true }).click();
  // Volltextsuche: Text aus dem Inhalt (nicht im Namen) findet die Datei, Skripte werden nicht indexiert
  await page.getByTestId('global-search').fill(`${stamp}Glasfaser`);
  // Treffer über den Inhalt (der Textausschnitt im Treffer entfiel mit 1.0.5)
  await expect(page.getByRole('option').filter({ hasText: name })).toBeVisible();
  await page.getByTestId('global-search').fill('nie()');
  await expect(page.getByRole('option').filter({ hasText: name })).toHaveCount(0);
});

test('Integration 6.4: WebDAV-Zugang – Serveradresse, Anwendungspasswort einmal anzeigen, Verbindung prüfen, widerrufen; Office-Dateiadresse', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await boot(page, 'files-office?module=files');
  await waitList(page);
  await page.getByTestId('tb-webdav').click();
  const dlg = page.getByTestId('webdav-dialog');
  await expect(dlg.getByTestId('webdav-server')).toHaveText(/\/dav\/Office\/$/);
  await selectOption(page, 'webdav-area', 'Alle Ablagen');
  await expect(dlg.getByTestId('webdav-server')).toHaveText(/\/dav\/$/);
  await expect(dlg.getByTestId('webdav-username')).toContainText('@');
  if (!BACKEND) await expect(dlg.getByTestId('webdav-simulated')).toBeVisible();
  // Anwendungspasswort erstellen: einmal sichtbar
  const label = `Finder ${Date.now()}`;
  await dlg.getByTestId('app-password-label').fill(label);
  await dlg.getByTestId('app-password-create').click();
  await expect(dlg.getByTestId('webdav-password')).toHaveText(/^[a-z2-9]{5}(-[a-z2-9]{5}){4}$/);
  await expect(dlg.getByTestId('app-password-item').filter({ hasText: label })).toContainText('noch nicht verwendet');
  if (BACKEND) {
    // echte Anmeldung über WebDAV mit dem neuen Anwendungspasswort
    await dlg.getByTestId('webdav-check').click();
    await expect(dlg.getByTestId('webdav-check-result')).toHaveText('Verbindung erfolgreich. WebDAV ist erreichbar.');
  }
  // nach Schliessen nicht mehr sichtbar
  await dlg.getByRole('button', { name: 'Schliessen', exact: true }).click();
  await page.getByTestId('tb-webdav').click();
  await expect(dlg.getByTestId('webdav-password')).toHaveCount(0);
  // widerrufen
  await dlg.getByTestId('app-password-item').filter({ hasText: label }).getByTestId('app-password-revoke').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByText('Anwendungspasswort widerrufen').last()).toBeVisible();
  await expect(dlg.getByTestId('app-password-item').filter({ hasText: label })).toHaveCount(0);
  await dlg.getByRole('button', { name: 'Schliessen', exact: true }).click();
  // Office-Dokument: WebDAV-Dateiadresse zum lokalen Bearbeiten
  const name = `Plan ${Date.now()}.xlsx`;
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('files-upload').click();
  await (await chooser).setFiles({ name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from('x') });
  await expect(page.locator('[data-testid="upload-item"][data-state="done"]').filter({ hasText: name })).toBeVisible();
  await page.getByTestId('row').filter({ hasText: name }).getByRole('link', { name }).click();
  await page.getByTestId('office-webdav').locator('summary').click();
  await expect(page.getByTestId('office-webdav-url')).toHaveText(new RegExp(`/dav/Office/${encodeURIComponent(name).replace(/[.()]/g, '\\$&')}$`));
});

test('Integration 8.5: SMS – SMSly einrichten, Zugang prüfen, aus dem Kontakt senden, Tätigkeit und Postausgang', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  await page.getByTestId('open-settings').click();
  await page.getByRole('tab', { name: 'SMS' }).click();
  const box = page.getByTestId('sms-settings');
  await expect(page.getByTestId('sms-settings-state')).toHaveText('Nicht eingerichtet');
  await box.getByTestId('sms-sender').fill('ab');
  await box.getByTestId('sms-api-key').fill('demo-smsly-key-0123456789');
  await box.getByTestId('sms-settings-save').click();
  await expect(box).toContainText('3–11 Zeichen');
  await box.getByTestId('sms-sender').fill('CMXOne');
  await box.getByTestId('sms-settings-save').click();
  await expect(page.getByText('SMS-Einstellungen gespeichert').last()).toBeVisible();
  await expect(page.getByTestId('sms-settings-state')).toHaveText('Eingerichtet');
  await expect(box.getByTestId('sms-api-key')).toHaveAttribute('placeholder', /Gespeichert/);
  await box.getByTestId('sms-check').click();
  // Frontend Edition simuliert SMSly; gegen das Backend ist SMSly im Test bewusst unerreichbar
  await expect(page.getByText(BACKEND ? 'SMSly-Zugang nicht bestätigt' : 'SMSly-Zugang und Absender geprüft').last()).toBeVisible();
  await page.getByTestId('settings-dialog').getByRole('button', { name: 'Schliessen', exact: true }).click();
  await expect(page.getByTestId('settings-dialog')).toHaveCount(0);

  await page.goto(`/#/contacts/${BERGWERK}?module=start`); // ohne boot(): Einrichtung bleibt erhalten
  await page.getByTestId('send-sms').click();
  const dlg = page.getByTestId('sms-dialog');
  await dlg.getByTestId('sms-recipient').fill('079 123 45 67');
  await dlg.getByTestId('sms-message').fill('Grüsse aus dem Büro – Termin bestätigt.');
  await expect(dlg.getByTestId('sms-counter')).toContainText('1 SMS');
  await dlg.getByTestId('sms-send').click();
  await expect(dlg.getByTestId('sms-result')).toContainText(BACKEND ? 'Status unklar' : 'Vom Anbieter angenommen');
  await expect(dlg.getByTestId('sms-send')).toHaveCount(0);
  await dlg.getByRole('button', { name: 'Schliessen', exact: true }).click();
  // Tätigkeit „SMS“ beim Kontakt (nicht verrechenbar)
  const card = page.getByTestId('activity-card').first();
  await expect(card.getByTestId('activity-info')).toHaveText('SMS an +41791234567: Grüsse aus dem Büro – Termin bestätigt.');
  await expect(card.getByTestId('activity-billable')).not.toHaveAttribute('data-selected', 'true');
  // Postausgang
  await page.getByTestId('open-settings').click();
  await page.getByRole('tab', { name: 'SMS' }).click();
  await expect(page.getByTestId('sms-outbox-item').first()).toContainText('+41791234567');
  await expect(page.getByTestId('sms-outbox-item').first()).toContainText(BACKEND ? 'Status unklar' : 'Vom Anbieter angenommen');
});

test('Integration 8.5: Alarmierung – Empfänger, Alarm-Schlüssel einmal anzeigen, Systemalarm wird Ticket „[System]“', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  await page.getByTestId('open-settings').click();
  await page.getByRole('tab', { name: 'SMS und Alarmierung' }).click();
  const box = page.getByTestId('alarm-settings');
  await box.getByTestId('alarm-email').fill('alarm@example.invalid');
  await box.getByTestId('alarm-phone').fill('079 123 45 67');
  await box.getByTestId('alarm-save').click();
  await expect(page.getByText('Alarmempfänger gespeichert').last()).toBeVisible();
  await expect(box.getByTestId('alarm-phone')).toHaveValue('+41791234567');
  // Alarm-Schlüssel für eigene Prüfungen
  const keys = page.getByTestId('alarm-keys');
  await keys.getByTestId('alarm-key-label').fill('Eigene Prüfung');
  await selectOption(page, 'alarm-key-source', 'System (eigene Prüfungen)');
  await keys.getByTestId('alarm-key-create').click();
  await expect(keys.getByTestId('alarm-key-url')).toHaveText(/\/api\/v1\/monitoring\/system$/);
  const key = (await keys.getByTestId('alarm-key-value').textContent())!;
  expect(key).toMatch(/^cmxa_/);
  await expect(keys.getByTestId('alarm-key-item').filter({ hasText: 'Eigene Prüfung' })).toContainText('noch nie verwendet');
  if (BACKEND) {
    // echter Eingang: Systemalarm → Ticket „[System] …“, sichtbar unter „Letzte Vorfälle“
    const r = await page.request.post('/api/v1/monitoring/system', { headers: { Authorization: `Bearer ${key}` }, data: { schema: 1, event_id: 'e2e-1', incident_key: 'disk:root', summary: 'Speicher fast voll', message: '95 % belegt', state: 'firing', severity: 'warning' } });
    expect(r.status()).toBe(200);
    await page.getByTestId('settings-dialog').getByRole('button', { name: 'Schliessen', exact: true }).click();
    await page.getByTestId('open-settings').click();
    await page.getByRole('tab', { name: 'SMS und Alarmierung' }).click();
    const inc = page.getByTestId('alarm-incident').first();
    await expect(inc).toContainText('Speicher fast voll');
    await expect(inc).toContainText('Aktiv');
    await inc.getByRole('link').click();
    await expect(page.getByRole('heading', { name: /\[System\] Speicher fast voll/ })).toBeVisible();
    await expect(page.getByTestId('ticket-raw')).toHaveCount(0);
    // Regel 163: verständlicher Aufbau, Rohdaten eingeklappt am Schluss
    await page.getByTestId('settings-dialog').getByRole('button', { name: 'Dialog schliessen' }).click();
    await expect(page.getByTestId('settings-dialog')).toHaveCount(0);
    const p = await page.request.post('/api/v1/monitoring/system', { headers: { Authorization: `Bearer ${key}` }, data: { schema: 1, event_id: 'e2e-2', incident_key: 'plain', summary: 'Sicherheitslücke im Linux-Kern (web1)', what: 'Auf dem Server «web1» ist eine Sicherheitslücke bekannt.', todo: 'Es gibt noch kein Update dafür, du musst im Moment nichts tun.', details: ['linux-image: CVE-2026-1'], raw: '{"vulnerability":{"id":"CVE-2026-1"}}', state: 'firing', severity: 'warning' } });
    await page.goto(`/#/tickets/${(await p.json()).ticket_id}?module=tickets`);
    await expect(page.getByTestId('ticket-editor')).toContainText('Was tun: Es gibt noch kein Update dafür');
    const raw = page.getByTestId('ticket-raw');
    await expect(raw.locator('pre')).toBeHidden();
    await raw.getByText('Rohdaten').click();
    await expect(raw.locator('pre')).toHaveText('{"vulnerability":{"id":"CVE-2026-1"}}');
    return;
  }
  // widerrufen
  await keys.getByTestId('alarm-key-item').filter({ hasText: 'Eigene Prüfung' }).getByTestId('alarm-key-revoke').click();
  await page.getByTestId('confirm-ok').click();
  await expect(keys.getByTestId('alarm-key-item')).toHaveCount(0);
});

test('Integration 8.5: Fernwartung (RustDesk) – Verbindungsdaten, Schlüssel, Downloads; ohne Server „Nicht eingerichtet“', async ({ page }) => {
  await boot(page, 'support?module=tickets');
  await page.getByRole('link', { name: 'Fernwartung' }).first().click();
  const view = page.getByTestId('remote-support');
  await expect(view.getByRole('heading', { name: 'Fernwartung' })).toBeVisible();
  if (BACKEND) {
    // Testserver ohne CMX_RUSTDESK_HOST
    await expect(view.getByTestId('remote-support-off')).toContainText('CMX_RUSTDESK=1');
    return;
  }
  await expect(view.getByTestId('rustdesk-id-server')).toHaveText('remote.example.invalid');
  await expect(view.getByTestId('rustdesk-relay-server')).toHaveText('remote.example.invalid');
  await expect(view.getByTestId('rustdesk-key')).toHaveText(/^[A-Za-z0-9+/]{43}=$/);
  await expect(view.getByTestId('remote-support-status')).toContainText('nicht bestätigt');
  await expect(view.getByTestId('rustdesk-downloads').getByRole('link')).toHaveCount(4);
  await expect(view.getByRole('link', { name: /Windows/ })).toHaveAttribute('href', /github\.com\/rustdesk\/rustdesk\/releases\/download\/1\.5\.3\/rustdesk-1\.5\.3-x86_64\.exe$/);
});

test('Entscheid 04.12.: Benutzer unten links nur als Avatar, Name und Rolle als Tooltip', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  const card = page.getByTestId('user-card');
  await expect(card.getByTestId('user-avatar')).toBeVisible();
  await expect(card).not.toContainText(BACKEND ? 'Admin' : 'Testbenutzer');
  const avatar = card.getByRole('button', { name: / · Admin$/ });
  // echte Mausbewegung auf den Avatar
  const box = (await avatar.boundingBox())!;
  await page.mouse.move(10, 10);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
  await expect(page.getByRole('tooltip')).toContainText(/ · Admin$/);
  await page.mouse.move(800, 600, { steps: 5 });
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  // auch per Tastatur erreichbar
  await avatar.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('tooltip')).toBeVisible();
  await expect(card.getByTestId('logout')).toBeVisible();
});

test('Kopia-Sicherung: S3 und Repository-Passwort einrichten, verbinden, sichern; Geheimnisse nie angezeigt', async ({ page }) => {
  await boot(page, 'backup?module=system');
  // Einstellungen seit 15.12.2026 im Einstellungsdialog (Reiter „Sicherung“)
  await page.getByTestId('backup-open-settings').click();
  const box = page.getByTestId('settings-dialog').getByTestId('backup-settings');
  await box.getByTestId('backup-endpoint').fill('http://s3.example.ch');
  await box.getByTestId('backup-bucket').fill('cmx-backup');
  await box.getByTestId('backup-prefix').fill('one/');
  await box.getByTestId('backup-access-key').fill('AKIATEST');
  await box.getByTestId('backup-secret').fill('geheimer-s3-schluessel');
  await box.getByTestId('backup-password').fill('repo-passwort-123');
  await box.getByTestId('backup-password2').fill('repo-passwort-12');
  await expect(box).toContainText('Die Passwörter stimmen nicht überein.');
  await expect(box.getByTestId('backup-settings-save')).toBeDisabled();
  await box.getByTestId('backup-password2').fill('repo-passwort-123');
  await box.getByTestId('backup-settings-save').click();
  await expect(box).toContainText('nur https');
  await box.getByTestId('backup-endpoint').fill('https://s3.example.ch');
  await box.getByTestId('backup-settings-save').click();
  await expect(page.getByText('Sicherungseinstellungen gespeichert').last()).toBeVisible();
  await expect(box.getByTestId('backup-endpoint')).toHaveValue('s3.example.ch');
  await expect(box.getByTestId('backup-secret')).toHaveValue('');
  await expect(box.getByTestId('backup-secret')).toHaveAttribute('placeholder', /Gespeichert/);
  await box.getByTestId('backup-connect').click();
  await expect(page.getByText('Repository verbinden eingeplant').last()).toBeVisible();
  // Dialog ausdrücklich schliessen (nach „Verbinden“ liegt der Fokus nicht mehr im Dialog, Escape erreicht ihn nicht)
  await page.getByTestId('settings-dialog').getByRole('button', { name: 'Dialog schliessen' }).click();
  await expect(page.getByTestId('settings-dialog')).toHaveCount(0);
  await expect(page.getByTestId('page-backup')).not.toContainText('geheimer-s3-schluessel');
  await expect(page.getByTestId('backup-summary')).toContainText('s3://cmx-backup/one/');
  const job = page.getByTestId('backup-job').first();
  await expect(job).toContainText('Repository verbinden/erstellen');
  if (BACKEND) {
    // Testserver ohne Sicherungsdienst: Auftrag bleibt eingeplant, Hinweis auf CMX_KOPIA
    await expect(job).toContainText('Eingeplant');
    await expect(page.getByTestId('backup-summary')).toContainText('Sicherungsdienst nicht aktiv');
    await expect(page.getByTestId('backup-summary')).toContainText('CMX_KOPIA=1');
    return;
  }
  await expect(job).toContainText('Erfolgreich');
  await page.getByTestId('backup-run').click();
  await expect(page.getByTestId('backup-job').first()).toContainText('Sicherung');
  await expect(page.getByRole('table', { name: 'Sicherungen' })).toContainText('Datenbank');
  await page.getByTestId('backup-restore').first().click();
  await expect(page.getByTestId('backup-restore-command')).toContainText('cmx.sh kopia-restore');
});

test('Snippet-Liste: Inhalt nur mit den ersten 30 Zeichen, einzeilig; Filter und Editor mit ganzem Inhalt', async ({ page }) => {
  await boot(page, 'snippets/new?module=server');
  const content = '# Ein langes Skript für den Test\nset -e\necho "ganz am Ende"';
  await page.getByTestId('snippet-name').fill('Langes Skript');
  await page.getByTestId('snippet-content').fill(content);
  await page.getByTestId('editor-save').click();
  await expect(page).not.toHaveURL(/snippets\/new/);
  await page.goto('/#/snippets?module=server');
  const row = page.getByRole('row', { name: /Langes Skript/ });
  await expect(row.locator('code')).toHaveText('# Ein langes Skript für den Te…');
  expect((await row.boundingBox())!.height).toBeLessThan(80);
  await page.getByRole('textbox', { name: /Inhalt/ }).fill('ganz am Ende');
  await expect(page.locator('tbody code')).toHaveCount(1);
  await expect(row).toBeVisible();
  await row.getByRole('link', { name: 'Langes Skript' }).click();
  await expect(page.getByTestId('snippet-content')).toHaveValue(content);
});

test('7.1 Terminal: „Per SSH öffnen“ mit Snippets, Freigabe des angezeigten Inhalts, Ergebnis im Protokoll', async ({ page }) => {
  await boot(page, 'servers?module=server');
  await waitList(page);
  await page.getByText('Atelier Web', { exact: true }).first().click();
  const editor = page.getByTestId('server-editor');
  await expect(editor.getByLabel('SSH-Port')).toBeVisible();
  await expect(editor.getByLabel('SSH-Benutzer')).toBeVisible();
  await page.getByTestId('ssh-menu').click();
  if (BACKEND) {
    // Testserver ohne Termix: Hinweis auf die Einrichtung, keine Aktionen
    await expect(page.getByRole('menuitem', { name: /Termix ist nicht eingerichtet/ })).toBeVisible();
    return;
  }
  await expect(page.getByRole('menuitem', { name: 'In CMX One öffnen' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'In Termix öffnen' })).toBeVisible();
  // allgemeine und eigene Snippets, keine der Instanzen
  await expect(page.getByRole('menuitem', { name: 'Dienststatus · In CMX One ausführen' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Build-Ausgabe/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Speicherplatz prüfen · In CMX One ausführen' }).click();
  const dlg = page.getByTestId('snippet-approve');
  await expect(dlg.getByTestId('snippet-approve-content')).toHaveText('df -h');
  // SHA-256 von „df -h“
  await expect(dlg).toContainText('SHA-256: 798339512a506f29d1c0b37e9e8cbaec68357873a3b840c9b10379d6632cbae2');
  await dlg.getByTestId('snippet-approve-run').click();
  const session = page.getByTestId('terminal-session');
  await expect(session.getByTestId('terminal-execution-status')).toContainText('Erfolgreich beendet');
  await expect(session.getByTestId('terminal-execution-status')).toContainText('Exit-Code 0');
  await session.getByRole('button', { name: 'Schliessen' }).last().click();
  await expect(page.getByTestId('snippet-executions')).toContainText('Speicherplatz prüfen');
  await expect(page.getByTestId('snippet-executions')).toContainText('Erfolgreich beendet');
});

test('Server: mehrere Snippets in gewählter Reihenfolge ausführen, bei Fehler anhalten; keine Zuordnung mehr (Regel 128)', async ({ page }) => {
  test.skip(BACKEND, 'Testserver ohne Termix');
  for (const [name, content] of [['Schritt A', 'uptime'], ['Schritt B', 'false\nexit 3']] as const) {
    await boot(page, 'snippets/new?module=server');
    await page.getByTestId('snippet-name').fill(name);
    await page.getByTestId('snippet-content').fill(content);
    await page.getByTestId('snippet-scope').click();
    await page.getByRole('option', { name: 'Server' }).click();
    await expect(page.getByText('Zuordnung', { exact: true })).toHaveCount(0);
    await page.getByTestId('editor-save').click();
    await expect(page).not.toHaveURL(/snippets\/new/);
  }
  await page.goto('/#/snippets?module=server');
  await waitList(page);
  await expect(page.getByRole('columnheader', { name: 'Zuordnung' })).toHaveCount(0);
  await page.goto('/#/servers?module=server');
  await waitList(page);
  await page.getByText('Atelier Web', { exact: true }).first().click();
  const picker = page.getByTestId('snippet-picker');
  await expect(picker.getByRole('listitem')).toHaveCount(4);
  await expect(picker).not.toContainText('Build-Ausgabe');
  await expect(picker.getByTestId('snippet-picker-run')).toBeDisabled();
  // Reihenfolge der Auswahl, nicht der Liste
  for (const n of ['Speicherplatz prüfen', 'Schritt A', 'Schritt B', 'Dienststatus']) await picker.getByText(n, { exact: true }).click();
  await expect(picker.getByRole('listitem').filter({ hasText: 'Speicherplatz prüfen' }).getByTestId('snippet-position')).toHaveText('1');
  await expect(picker.getByRole('listitem').filter({ hasText: 'Dienststatus' }).getByTestId('snippet-position')).toHaveText('4');
  await picker.getByTestId('snippet-picker-run').click();
  const dlg = page.getByTestId('snippet-approve');
  await expect(dlg.getByTestId('snippet-approve-item')).toContainText(['1. Speicherplatz prüfen', '2. Schritt A', '3. Schritt B', '4. Dienststatus']);
  await dlg.getByTestId('snippet-approve-run').click();
  const steps = page.getByTestId('terminal-steps').getByRole('listitem');
  await expect(steps).toHaveText([/Speicherplatz prüfen\s*Beendet/, /Schritt A\s*Beendet/, /Schritt B\s*Fehlgeschlagen/, /Dienststatus\s*Nicht ausgeführt/]);
  await expect(page.getByTestId('terminal-execution-status')).toContainText('Exit-Code 3');
  // Ausgabe eines früheren Schritts ansehen
  await steps.nth(0).getByRole('button').click();
  await expect(page.getByTestId('terminal-execution-status')).toContainText('Speicherplatz prüfen');
  await page.getByTestId('terminal-session').getByRole('button', { name: 'Schliessen' }).last().click();
  await expect(page.getByTestId('snippet-executions').getByRole('listitem')).toContainText(['Schritt B', 'Schritt A', 'Speicherplatz prüfen']);
  await expect(page.getByTestId('snippet-executions')).not.toContainText('Dienststatus');
  await expect(picker.getByTestId('snippet-position')).toHaveCount(0);
});

test('7.2 Plattformdienste: Dienste übernehmen, alle prüfen, Supportzugang mit einmaligem Schlüssel, Nachweise', async ({ page }) => {
  // Entscheid 14.12.2026 (DESIGN-DECISIONS Nr. 21, 1.0.2): „Prüfabläufe“ und „Begrenzter Supportzugang“ sind von der
  // SSH-Schlüssel-Seite entfernt; Platform.tsx ist nirgends mehr eingebunden – kein Einstieg in der Oberfläche.
  test.skip(true, 'Plattformdienste ohne Einstieg in der Oberfläche (DESIGN-DECISIONS Nr. 21)');
  test.slow();
  await boot(page, 'keys?module=server');
  const box = page.getByTestId('platform');
  await box.getByTestId('platform-sync').click();
  await expect(box.getByTestId('platform-service').filter({ hasText: 'CMX One' })).toBeVisible();
  // einzelne Prüfung mit Vorschau
  await box.getByRole('button', { name: 'CMX One prüfen' }).first().click();
  const dlg = page.getByTestId('platform-check-dialog');
  await expect(dlg).toContainText('Es wird nichts verändert');
  await dlg.getByTestId('platform-check-run').click();
  await expect(box.getByTestId('platform-service').filter({ hasText: 'CMX One' })).toContainText('Erreichbar', { timeout: 20_000 });
  // Prüfablauf für alle Dienste
  await box.getByTestId('platform-run-prepare').click();
  await page.getByTestId('platform-run-start').click();
  await expect(box.getByTestId('platform-run').first()).toContainText('Ausstehend 0', { timeout: 20_000 });
  await expect(box.getByTestId('platform-action').first()).toBeVisible();
  // Supportzugang
  await box.getByTestId('support-prepare').click();
  const sd = page.getByTestId('support-dialog');
  await sd.getByTestId('support-manager').fill('partner-1');
  await sd.getByTestId('support-origin').fill('http://support.example.ch');
  await sd.getByTestId('support-subject').fill('Max Muster');
  await sd.getByTestId('support-submit').click();
  await expect(sd).toContainText('Nur https-Origin');
  await sd.getByTestId('support-origin').fill('https://support.example.ch');
  await sd.getByTestId('support-submit').click();
  const rc = page.getByTestId('support-receipt');
  await expect(rc.getByTestId('support-token')).toHaveText(/^[a-f0-9]{64}$/);
  await rc.getByRole('button', { name: 'Schliessen' }).last().click();
  const grant = box.getByTestId('support-grant').first();
  await expect(grant).toContainText('Aktiv');
  await expect(box).not.toContainText(/[a-f0-9]{64}/);
  await grant.getByRole('button', { name: 'Freigabe partner-1 widerrufen' }).click();
  await expect(box.getByTestId('support-grant').first()).toContainText('Widerrufen');
  await expect(page.getByRole('table', { name: 'Plattformnachweise' })).toContainText('CMX One');
});

test('7.3 CMX-Zugang: Host-Schlüssel bestätigen', async ({ page }) => {
  // Testserver ohne Termix: Karte erscheint nur mit eingerichtetem CMX-Zugang
  test.skip(BACKEND, 'CMX-Zugang braucht Termix');
  await boot(page, 'servers?module=server');
  await waitList(page);
  await page.getByText('Bergwerk Apps', { exact: true }).first().click();
  const card = page.getByTestId('cmx-access');
  await expect(card.getByTestId('cmx-access-command')).toContainText('authorized_keys');
  await card.getByTestId('cmx-access-verify').click();
  const confirm = page.getByTestId('cmx-access-confirm');
  await expect(confirm.getByTestId('cmx-access-fingerprint')).toContainText('SHA256:');
  // Regel 94: Prüfbefehl für den eigenen Computer mit Adresse des Servers, je mit Kopieren
  await expect(confirm.getByTestId('cmx-access-check-unix')).toContainText(/^ssh-keyscan -t ed25519 .+ 2>\/dev\/null \| ssh-keygen -lf -$/);
  await expect(confirm.getByTestId('cmx-access-check-windows')).toContainText('cmd /c "ssh-keyscan -t ed25519 ');
  await expect(confirm.getByTestId('cmx-access-check').getByRole('button', { name: 'Befehl kopieren' }).last()).toBeVisible();
  await confirm.getByTestId('cmx-access-confirm-run').click();
  await expect(page.getByText('CMX-Zugang geprüft').last()).toBeVisible();
  await expect(card).toContainText('Host-Schlüssel SHA256:');
  // geprüft: Befehl zum Eintragen ausgeblendet (17.12.2026)
  await expect(card.getByTestId('cmx-access-command')).toHaveCount(0);
});

test('7.4 Host-Sicherheit: Status, Host-Reparatur im Fenster, WAF/GeoBlocking-Richtlinie je Instanz', async ({ page }) => {
  test.slow();
  await boot(page, 'servers?module=server');
  await waitList(page);
  await page.getByText('Bergwerk Apps', { exact: true }).first().click();
  const card = page.getByTestId('host-security');
  await expect(card).toContainText('Noch kein Sicherheitsstatus');
  if (BACKEND) {
    // Testserver ohne Termix: Abruf verlangt den geprüften CMX-Zugang
    await page.getByTestId('host-sec-refresh').click();
    await expect(page.getByText('Zuerst am Server den CMX-Zugang prüfen.').last()).toBeVisible();
  } else {
    await page.getByTestId('cmx-access-verify').click();
    await page.getByTestId('cmx-access-confirm-run').click();
    await page.getByTestId('host-sec-refresh').click();
    await expect(card).toContainText('Wirksamkeit im produktiven Anfragepfad: nicht nachgewiesen');
    await expect(card.getByTestId('host-issues')).toContainText('3 Sicherheitsupdates ausstehend');
    await page.getByTestId('host-containers-refresh').click();
    await card.getByTestId('host-container-start').click();
    const ap = page.getByTestId('host-approve');
    await expect(ap.getByTestId('host-approve-steps')).toContainText('docker start');
    await expect(ap).toContainText('Ausführung nur im Fenster');
    await ap.getByTestId('host-approve-run').click();
    await card.getByText('Serveraufträge').click();
    await expect(card.getByTestId('server-job').first()).toContainText('Erfolgreich', { timeout: 15_000 });
  }
  // Instanz: Richtlinie speichern (Sollwert), anwenden nur mit Zugang
  await page.goto('/#/instances?module=server');
  await waitList(page);
  await page.getByText('Bergwerk Shop', { exact: true }).first().click();
  const sec = page.getByTestId('site-security');
  await selectOption(page, 'site-sec-geo', 'Nur diese Länder erlauben');
  // Länder mit der Suchauswahl anklicken (20.12.2026)
  await selectOption(page, 'site-sec-countries', 'Deutschland (DE)');
  await selectOption(page, 'site-sec-countries', 'Österreich (AT)');
  await expect(sec.getByTestId('site-sec-country')).toHaveCount(2);
  await sec.getByTestId('site-sec-save').click();
  await expect(sec).toContainText('Schweiz (CH)');
  await selectOption(page, 'site-sec-countries', 'Schweiz (CH)');
  await sec.getByTestId('site-sec-save').click();
  await expect(sec).toContainText('Gespeichert: Fassung 1');
  await sec.getByTestId('site-sec-apply').click();
  if (BACKEND) {
    await expect(page.getByText('Zuerst am Server den CMX-Zugang prüfen.').last()).toBeVisible();
    return;
  }
  await expect(page.getByTestId('host-approve').getByTestId('host-approve-steps')).toContainText('GeoBlocking: Nur diese Länder erlauben (DE, AT, CH)');
  await page.getByTestId('host-approve-run').click();
  await expect(sec).toContainText('Angewendet: Fassung 1');
});
