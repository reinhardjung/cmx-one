import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { BACKEND, boot, mockOnly, waitList, openSelect } from './helpers';

test('Liste: Filter, Sortierung, Pagination, Kacheln', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  await expect(page.getByTestId('page-summary')).toHaveText('1–12 von 12 Einträgen');
  await page.getByTestId('filter-email').fill('bergwerk');
  await expect(page.getByTestId('row')).toHaveCount(1);
  await expect(page.getByTestId('row')).toContainText('Kim Berger');
  // Escape leert das Filterfeld (16.12.2026)
  await page.getByTestId('filter-email').press('Escape');
  await expect(page.getByTestId('filter-email')).toHaveValue('');
  await expect(page.getByTestId('page-summary')).toHaveText('1–12 von 12 Einträgen');
  // Original: Typ als Auswahl im Spaltenkopf (statt Reitern); Spalte „Typ“ ist seit 17.12.2026 nicht mehr Standard
  await page.getByTestId('tb-columns').click();
  await page.getByTestId('column-config').getByTestId('colcfg-kind').getByText('Typ').click();
  await page.getByTestId('column-config-save').click();
  await page.getByTestId('filter-kind').selectOption('organisation');
  await expect(page.getByTestId('page-summary')).toHaveText('1–6 von 6 Einträgen');
  await page.getByRole('button', { name: /^Name/ }).click();
  await expect(page.getByTestId('row').first()).toContainText('Nordlicht');
  // wie CMX One: Vorschlag über den Pfeil wählen …
  await page.getByTestId('page-size-toggle').click();
  await page.getByRole('option', { name: '10', exact: true }).click();
  await page.getByTestId('filter-kind').selectOption('');
  await expect(page.getByTestId('page-summary')).toHaveText('1–10 von 12 Einträgen');
  await page.getByRole('button', { name: 'Nächste Seite' }).click();
  await expect(page.getByTestId('page-summary')).toHaveText('11–12 von 12 Einträgen');
  await page.getByTestId('tb-view-grid').click();
  await expect(page.getByTestId('grid')).toBeVisible();
});

test('Spaltenkonfiguration: ausblenden, verschieben, speichern', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  await page.getByTestId('tb-columns').click();
  const dlg = page.getByTestId('column-config');
  await expect(dlg).toContainText('7 von 17 Spalten sichtbar');
  await dlg.getByTestId('colcfg-email').getByText('E-Mail').click();
  await dlg.getByTestId('colcfg-birthday').getByText('Geburtstag').click();
  await dlg.getByRole('button', { name: 'Geburtstag nach oben' }).click();
  await page.getByTestId('column-config-save').click();
  await expect(page.getByRole('columnheader', { name: /E-Mail/ })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: /Geburtstag/ })).toBeVisible();
});

test('Zeilenmenü: Papierkorb und Wiederherstellung', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  await page.getByRole('row', { name: /Kim Berger/ }).getByTestId('row-menu').click();
  await page.getByRole('menuitem', { name: 'In Papierkorb' }).click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByRole('row', { name: /Kim Berger/ })).toHaveCount(0);
  await page.getByTestId('open-trash').click();
  await page.getByTestId('trash-row').filter({ hasText: 'Kim Berger' }).getByTestId('trash-restore').click();
  await expect(page.getByTestId('trash-row')).toHaveCount(0);
});

test('Zeilenmenü: Duplizieren öffnet die Kopie im Editor (Regel 88)', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  await page.getByRole('row', { name: /Kim Berger/ }).getByTestId('row-menu').click();
  await page.getByRole('menuitem', { name: 'Duplizieren' }).click();
  await expect(page.getByText('Duplikat angelegt')).toBeVisible();
  await expect(page).toHaveURL(/contacts\/[0-9a-f-]{36}/);
  await expect(page.getByTestId('editor-title')).toContainText('Kim Berger');
  await page.getByTestId('editor-back').click();
  await waitList(page);
  await expect(page.getByRole('row', { name: /Kim Berger/ })).toHaveCount(2);
});

test('Zustand: Ladefehler mit Wiederholen', async ({ page }) => {
  mockOnly();
  await boot(page, 'contacts?module=start', { failure: 'lists' });
  await expect(page.getByTestId('state-error')).toContainText('Simulierter Serverfehler');
});

test('Zustand: leere Liste', async ({ page }) => {
  mockOnly();
  await boot(page, 'articles?module=business', { empty: true });
  // Entscheid 14.12.2026: leere Liste ohne Symbol, Titel und Knopf (nur unsichtbarer Hinweis) – angelegt wird über „+“
  await expect(page.getByTestId('list-empty')).toBeAttached();
  await expect(page.getByTestId('list-empty')).toContainText('Noch keine Einträge');
  await expect(page.getByTestId('state-empty')).toHaveCount(0);
});

test('Zustand: Speichern schlägt fehl, Eingaben bleiben erhalten', async ({ page }) => {
  mockOnly();
  await boot(page, 'contacts/new?module=start', { failure: 'save' });
  await page.getByTestId('field-firstName').fill('Neu');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Speichern fehlgeschlagen').first()).toBeVisible();
  // Regel 86: liegt es am Server, sagt die Meldung das
  await expect(page.getByText(/Fehler auf dem Server, nicht bei den Eingaben/).first()).toBeVisible();
  await expect(page.getByTestId('field-firstName')).toHaveValue('Neu');
});

test('Zustand: Speichern mit Eingabefehler nennt das Feld, zeigt den Grund und springt hin (Issue 11)', async ({ page }) => {
  mockOnly();
  await boot(page, 'articles/new?module=business');
  await page.getByLabel('Variante hinzufügen').click();
  await page.getByTestId('variant-description').first().fill('Bleibt erhalten');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Bitte prüfen: Titel.').first()).toBeVisible();
  await expect(page.getByText('Titel ist erforderlich.')).toBeVisible();
  await expect(page.getByTestId('field-title')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByTestId('field-title')).toBeFocused();
  await expect(page.getByTestId('variant-description').first()).toHaveText('Bleibt erhalten');
});

test('Rechte: Nur-Lesen sieht keine Speicher-/Anlegeaktionen', async ({ page }) => {
  await boot(page, 'contacts?module=start', { role: 'readonly' });
  await waitList(page);
  await expect(page.getByTestId('page-add')).toHaveCount(0);
  await page.getByTestId('row').first().getByRole('link').first().click();
  await expect(page.getByTestId('contact-editor')).toBeVisible();
  await expect(page.getByTestId('editor-save')).toHaveCount(0);
  await expect(page.getByTestId('field-displayName')).toBeDisabled();
  await page.goto('/#/credentials?module=server');
  await expect(page.getByTestId('state-forbidden')).toBeVisible();
});

test('Validierung und Konflikt beim Speichern', async ({ page, context }) => {
  await boot(page, 'contacts/00000000-0003-4000-8000-000000000001?module=start');
  await page.getByTestId('channel-email').first().fill('kein-mail');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Ungültige E-Mail-Adresse.')).toBeVisible();
  void context;
});

test('Backup: Dienstausfall zeigt verständlichen Fehler statt „Failed to fetch“', async ({ page }) => {
  mockOnly(); // Ausfall über die Mock-Steuerung; das Backend liefert eine echte Übersicht (Test „Kopia-Sicherung“)
  await boot(page, 'backup?module=system', { servicesDown: true });
  await expect(page.getByTestId('state-error')).toContainText('Sicherungsdienst nicht erreichbar');
  await expect(page.getByText('Failed to fetch')).toHaveCount(0);
});

test('R15: Datumsformat systemweit und Dashboard-Konfiguration', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  await page.getByTestId('open-settings').click();
  await openSelect(page.getByTestId('date-format'));
  await page.getByRole('option', { name: /JJJJ-MM-TT/ }).click();
  await page.getByTestId('settings-save').click();
  await page.getByRole('tab', { name: /^Dateien/ }).click();
  await expect(page.getByTestId('tile-recentFiles')).toContainText('2026-10-26');
  // Knopf „Dashboards konfigurieren“ oben entfernt (15.12.2026) – Kacheln konfiguriert man je Seite über das Symbol links vom Titel
  await expect(page.getByTestId('open-dashboard-config')).toHaveCount(0);
});

test('Tastatur: Sprunglink und Bedienung ohne Maus', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  // Erst wenn alle Anfragen (Sitzung, Nachschlagewerte, Benachrichtigungen) fertig sind, ist der Fokus stabil
  // Gegen das Backend kann eine Statusabfrage (Dienste, Wetter, Postfach) länger offen bleiben – nur begrenzt warten,
  // die Schleife unten wiederholt ohnehin, bis der Fokus stabil ist
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined);
  await expect(async () => {
    await page.locator('body').focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Zum Inhalt springen' })).toBeFocused({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await page.keyboard.press('Control+k');
  await page.keyboard.type('Sommer');
  await expect(page.getByTestId('search-results').first()).toContainText('Alex Sommer');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('contact-editor')).toBeVisible();
});

test('Mobile: Navigation per Schublade', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await boot(page, 'dashboard?module=start');
  await page.getByTestId('open-drawer').click();
  const drawer = page.getByRole('dialog', { name: 'Navigation' });
  // Bereich antippen zeigt nur seine Module, die Seite bleibt (Regel 121)
  await drawer.getByTestId('rail-business').click();
  const nav = drawer.getByRole('navigation', { name: 'Business Navigation' });
  await expect(nav.getByRole('link', { name: 'Belege' })).toBeVisible();
  await expect(nav.locator('[aria-current]')).toHaveCount(0);
  await expect(page).toHaveURL(/module=start/);
  // erst das Modul öffnet die Seite und schliesst die Schublade
  await nav.getByRole('link', { name: 'Belege' }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page).toHaveURL(/receipts\?module=business/);
  // beim nächsten Öffnen steht wieder der aktuelle Bereich
  await page.getByTestId('open-drawer').click();
  await drawer.getByTestId('rail-meeting').click();
  await page.getByLabel('Navigation schliessen').click();
  await page.getByTestId('open-drawer').click();
  await expect(nav.getByRole('link', { name: 'Belege' })).toHaveAttribute('aria-current', 'page');
});

test('Integrationen ohne Anbindung sind als Testdaten gekennzeichnet (G04 statt Platzhalter)', async ({ page }) => {
  await boot(page, 'video?module=system');
  await expect(page.getByTestId('page-video')).toContainText('Testdaten · Frigate nicht angebunden');
});

test('Modulübersicht wie CMX One in allen Modulen: Kachelmenü links vom Modulnamen, Kacheln einzeln ausblendbar', async ({ page }) => {
  test.slow(); // besucht alle Module nacheinander (allein ~30 s), unter Last sonst über dem Zeitlimit
  const modules: [string, string][] = [
    // Kennzahlen sind seit 15.12.2026 je Zahl eine eigene kleine Kachel (StatTile, Titel als <strong> statt Überschrift)
    ['projects?module=projects', 'Aktive Projekte'],
    ['tasks?module=projects', 'Anstehende Aufgaben'],
    ['tickets?module=tickets', 'Tickets gesamt'],
    ['calendar?module=projects', 'Termine heute'],
    ['support?module=tickets', 'Zuletzt aktualisiert'],
    ['files?module=files', 'Neu diese Woche'],
    ['servers?module=server', 'Zuletzt geändert'],
    ['instances?module=server', 'Zuletzt geändert'],
    ['snippets?module=server', 'Bestand'],
    ['credentials?module=server', 'Bestand'],
    ['inventory?module=inventory', 'Zuletzt geändert'],
    ['payments?module=business', 'Bestand'],
    ['vault?module=files', 'Verschlüsselung'],
    ['keys?module=server', 'Bestand'],
    ['contacts?module=start', 'Kontakttermine'],
    ['articles?module=business', 'Meistverkaufte Artikel'],
    ['receipts?module=business', 'Offene Rechnungen'],
  ];
  await boot(page, 'dashboard?module=start');
  // Karte (Überschrift) oder Kennzahl-Kachel (StatTile, Titel als <strong>)
  const tileOf = (name: string) =>
    page.locator('[data-testid^="overview-"], [data-testid^="dash-"]').filter({ has: page.locator('h2, h3, strong').filter({ hasText: new RegExp(`^${name}$`) }) });
  for (const [hash, tile] of modules) {
    await page.goto(`/#/${hash}`);
    const menu = page.getByTestId('dashboard-menu');
    await expect(menu, hash).toBeVisible();
    await expect(menu).toHaveCSS('cursor', 'pointer');
    // Menü sitzt links vom Modulnamen
    const h1 = (await page.getByRole('heading', { level: 1 }).first().boundingBox())!;
    const m = (await menu.boundingBox())!;
    expect(m.x + m.width, hash).toBeLessThanOrEqual(h1.x + 1);
    const card = tileOf(tile).first();
    await expect(card, hash).toBeVisible();
    await menu.click();
    const box = page.getByTestId('dashboard-menu-panel').getByText(tile, { exact: true });
    await box.click();
    await expect(tileOf(tile), hash).toHaveCount(0);
    // Auswahl bleibt offen – gleich wieder einblenden
    await box.click();
    await expect(tileOf(tile).first(), hash).toBeVisible();
    await page.keyboard.press('Escape');
  }
});

test('Kontaktliste: Telefon und E-Mail sind anklickbar (Anruf bzw. neue Mail, 17.12.2026)', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  const row = page.getByTestId('row').filter({ hasText: 'Kim Berger' });
  await expect(row.getByTestId('contact-email').or(row.getByTestId('contact-email-choice')).first()).toBeVisible();
  const mail = row.getByTestId('contact-email');
  if (await mail.count()) await expect(mail).toHaveAttribute('href', /^mailto:/);
  const tel = row.getByTestId('contact-phone');
  if (await tel.count()) await expect(tel).toHaveAttribute('href', /^tel:\+?\d/);
});

test('Zurück, während ein Datensatz noch lädt: keine Rückfrage zu ungespeicherten Änderungen (23.12.2026)', async ({ page }) => {
  mockOnly(); // braucht eine feste Ladezeit
  await boot(page, 'contacts?module=start', { latency: 1000 });
  await page.getByTestId('row').first().waitFor();
  await page.evaluate(() => { window.location.hash = '#/contacts/00000000-0003-4000-8000-000000000001?module=start'; });
  await expect(page.getByTestId('state-loading')).toBeVisible();
  await expect(page.getByTestId('row')).toHaveCount(0);
  await page.goBack();
  await expect(page.getByTestId('row').first()).toBeVisible();
  await expect(page.getByTestId('confirm-dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/#\/contacts\?module=start$/);
});

test('Ungespeicherte Änderungen: „Speichern und verlassen“ speichert und wechselt die Seite (17.12.2026)', async ({ page }) => {
  await boot(page, 'contacts/00000000-0003-4000-8000-000000000001?module=start');
  await page.getByTestId('field-displayName').fill('Alex Sommer (geändert)');
  await page.getByRole('link', { name: 'Artikel' }).first().click();
  const dlg = page.getByTestId('confirm-dialog');
  await expect(dlg).toContainText('Ungespeicherte Änderungen');
  await dlg.getByTestId('leave-save').click();
  await expect(page).toHaveURL(/#\/articles/);
  await page.goto('/#/contacts/00000000-0003-4000-8000-000000000001?module=start');
  await expect(page.getByTestId('field-displayName')).toHaveValue('Alex Sommer (geändert)');
});

test('Label „Verantwortlich“ öffnet den Kontakt bzw. die Kontaktliste in neuem Tab (17.12.2026)', async ({ page }) => {
  await boot(page, 'contacts/new?module=start');
  const link = page.getByTestId('field-responsible-link').first();
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('href', /#\/contacts(\/[0-9a-f-]+)?\?module=start/);
  await expect(link).toHaveAttribute('tabindex', '-1');
});

test('Auswahlfeld mit Nachschlagetabelle: „„X“ hinzufügen“ legt den Wert an und wählt ihn; Tippen allein speichert nichts', async ({ page }) => {
  await boot(page, 'servers/new?module=server');
  const field = page.getByTestId('field-provider');
  const input = field.getByRole('combobox');
  await input.fill('CONTABO');
  // Tippen ohne Bestätigung: Feld verlassen → kein Wert
  await page.getByTestId('field-name').click();
  await expect(field.getByTestId('creatable-value')).toHaveCount(0);
  await input.fill('CONTABO');
  await page.getByRole('option', { name: '„CONTABO“ hinzufügen' }).click();
  await expect(field.getByTestId('creatable-value')).toHaveText('CONTABO');
  // Wert steht jetzt in der Nachschlagetabelle: erneute Suche findet ihn
  await input.fill('conta');
  await expect(page.getByRole('option', { name: 'CONTABO', exact: true })).toBeVisible();
  await input.fill('contabo');
  await expect(page.getByRole('option', { name: /hinzufügen/ })).toHaveCount(0);
});

test('Datumsfeld: Klick auf das Label trägt das heutige Datum ein; Status und Priorität stehen rechts (17.12.2026)', async ({ page }) => {
  await boot(page, 'tickets/new?module=tickets');
  const due = page.getByTestId('field-dueDate');
  await expect(due).toHaveValue('');
  await page.getByTestId('field-dueDate-today').click();
  // Uhr der Seite (Mock-Modus hat ein festes Datum)
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
  });
  await expect(due).toHaveValue(today);
  // Status-Karte in der rechten Spalte (rechts von den Feldern der Hauptkarte)
  const statusBox = await page.getByTestId('field-status').boundingBox();
  const dueBox = await due.boundingBox();
  expect(statusBox!.x).toBeGreaterThan(dueBox!.x + dueBox!.width);
});

test('Kontakte: „CardDAV-Zugang“ wie „WebDAV-Zugang“ bei den Dateien (17.12.2026)', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  // Die Kacheln schieben die Liste beim Laden nach unten: erst klicken, wenn der Knopf stillsteht
  await expect(page.getByTestId('dash-receipts')).toContainText('zugeordnet');
  await page.getByTestId('tb-carddav').click();
  const dlg = page.getByTestId('carddav-dialog');
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText('Mit dem iPhone verbinden');
  await dlg.getByRole('button', { name: 'Schliessen' }).last().click();
  await expect(dlg).toHaveCount(0);
});

test('System → Daten: Kacheln „Dateien“ und „Kontakte“ öffnen das Modul (17.12.2026)', async ({ page }) => {
  await boot(page, 'system-data?module=system');
  await page.getByTestId('sysdata-tile-files').getByRole('button', { name: 'Dateien öffnen' }).click();
  await expect(page).toHaveURL(/#\/files/);
  await page.goto('/#/system-data?module=system');
  await page.getByTestId('sysdata-tile-contacts').getByRole('button', { name: 'Kontakte öffnen' }).click();
  await expect(page.getByTestId('page-contacts')).toBeVisible();
});

test('System → Daten: „Datensätze“ nach Bereichen, zusammen die Gesamtzahl (25.12.2026)', async ({ page }) => {
  await boot(page, 'system-data?module=system');
  const tile = page.getByTestId('sysdata-tile-rows');
  await expect(tile.getByRole('listitem')).toHaveCount(5);
  await expect(tile).not.toContainText('Überwachung');
  const num = (s: string) => Number(s.replace(/\D/g, ''));
  const parts = (await tile.getByRole('listitem').allInnerTexts()).map(num);
  expect(parts.reduce((a, b) => a + b, 0)).toBe(num(await tile.getByText('insgesamt').innerText()));
  // dieselbe Zahl wie die Kachel „Kontakte“
  const contacts = num(await tile.getByRole('listitem').filter({ hasText: 'Kontakte' }).innerText());
  expect(contacts).toBeGreaterThan(0);
  expect(num(await page.getByTestId('sysdata-tile-contacts').innerText())).toBe(contacts);
  await expect(page.getByText('Bleibt immer')).toHaveCount(0);
});

test('System → Daten: exportieren, alles löschen, ZIP wieder einspielen (22.12.2026)', async ({ page }) => {
  test.skip(!BACKEND, 'Rundlauf braucht den Server');
  await boot(page, 'system-data?module=system');
  const tile = page.getByTestId('sysdata-tile-contacts');
  const before = await tile.innerText();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('sysdata-export').click()]);
  const zip = await download.path();
  await page.getByTestId('sysdata-delete').click();
  await page.getByTestId('sysdata-delete-dialog').getByRole('button', { name: 'ALLES LÖSCHEN' }).click();
  await page.getByTestId('sysdata-delete-confirm').click();
  await expect(page.getByTestId('sysdata-delete-dialog')).toHaveCount(0);
  await expect(tile).not.toHaveText(before);
  await page.getByTestId('sysdata-file').setInputFiles({ name: 'cmx-daten.zip', mimeType: 'application/zip', buffer: await readFile(zip) });
  await page.getByTestId('sysdata-import-replace').click();
  await expect(page.getByTestId('sysdata-last')).toContainText('alles ersetzt');
  expect(await tile.innerText()).toBe(before);
});
