import { expect, test } from '@playwright/test';
import { boot, mockOnly, selectOption, waitList } from './helpers';

/** GUI-Welle 7: Oberflächen für Integrationen mit Testdaten (G32 Server/Instanzen, G04 Video, Display). */
const STAGING = '00000000-0007-4000-8000-000000000005';

test('G32 Server-Editor: Monitoring nur lesend, Instanzen, Zugangsdaten, Tickets, SSH-Schlüssel zuordnen', async ({ page }) => {
  await boot(page, `servers/${STAGING}?module=server`);
  const ed = page.getByTestId('server-editor');
  await expect(ed).toBeVisible();
  const mon = ed.getByTestId('server-monitoring');
  await expect(mon.getByTestId('mon-ram')).toHaveText('94 %');
  await expect(mon.getByTestId('mon-disk')).toHaveText('92 %');
  await expect(mon.getByTestId('mon-cpu')).toHaveText(/^\d+ %$/);
  await expect(mon.getByTestId('mon-reported')).not.toHaveText('Noch keine Meldung');
  await expect(mon).toContainText('Quelle: Beszel');
  await expect(ed.getByText('Simuliert · Beszel-Anbindung folgt')).toBeVisible();
  await expect(ed.getByLabel(/RAM-Auslastung/)).toHaveCount(0);
  await expect(ed.getByTestId('server-instances')).toContainText('Website Staging');
  await expect(ed.getByTestId('server-tickets')).toContainText('Zertifikat läuft ab');
  await expect(ed.getByTestId('linked-credentials')).toBeVisible();
  // SSH-Schlüssel: nur zugeordnete anzeigen, „Schlüssel zuordnen“ statt Häkchenliste
  const keys = ed.getByTestId('server-sshkeys');
  await expect(keys.getByTestId('sshkey-assigned')).toHaveCount(1);
  await expect(keys.getByRole('checkbox')).toHaveCount(0);
  await keys.getByRole('button', { name: 'Testschlüssel entfernen' }).click();
  await expect(keys).toContainText('Noch keine Schlüssel zugeordnet.');
  await selectOption(page, 'sshkey-assign', 'Testschlüssel (ssh-ed25519)');
  await expect(keys.getByTestId('sshkey-assigned')).toHaveCount(1);
  await keys.getByRole('button', { name: 'Testschlüssel entfernen' }).click();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('server-sshkeys')).toContainText('Noch keine Schlüssel zugeordnet.');
});

test('G32 Instanz-Editor mit Erreichbarkeit; Ticket nennt den Server; SSH-Schlüssel ohne Doppelung, Hinweis unter dem Titel', async ({ page }) => {
  await boot(page, 'instances?module=server');
  await waitList(page);
  await page.getByTestId('row').filter({ hasText: 'Website Staging' }).getByRole('link').first().click();
  const reach = page.getByTestId('instance-reachability');
  await expect(reach.getByTestId('reach-state')).toHaveText('Nicht erreichbar');
  await expect(reach).toContainText('Quelle: Uptimes');
  await expect(page.getByTestId('linked-credentials')).toBeVisible();
  // Ticket: Feld „Server“
  await page.goto('/#/tickets?module=tickets');
  await waitList(page);
  await page.getByRole('link', { name: 'Zertifikat läuft ab' }).click();
  await expect(page.getByTestId('field-server')).toContainText('Staging');
  // SSH-Schlüssel-Seite: Titel und keine doppelte Schlüsselliste
  await page.goto('/#/keys?module=server');
  await expect(page.getByRole('heading', { level: 1, name: 'SSH-Keys' })).toBeVisible();
  await expect(page.getByText('Meine Public SSH Keys')).toHaveCount(0);
  // Schlüssel-Fenster (22.12.2026): Kopieren-Symbol im Feld, mit Maus nur beim Darüberfahren oder mit Tastaturfokus; Abstände gleich
  await page.getByRole('row', { name: /Testschlüssel/ }).getByTestId('row-menu').click();
  await page.getByRole('menuitem', { name: 'Schlüssel anzeigen' }).click();
  const dlg = page.getByRole('dialog');
  const copy = dlg.locator('button[aria-label="Kopieren"]');
  const field = dlg.getByTestId('sshkey-public').locator('..');
  const holder = copy.locator('xpath=ancestor::span[1]');
  await page.mouse.move(5, 5);
  await expect(holder).toHaveCSS('opacity', '0');
  await field.hover();
  await expect(holder).toHaveCSS('opacity', '1');
  await page.mouse.move(5, 5);
  await expect(holder).toHaveCSS('opacity', '0');
  for (let i = 0; i < 3 && !(await copy.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(copy).toBeFocused();
  await expect(holder).toHaveCSS('opacity', '1');
  const [d, f] = [(await dlg.boundingBox())!, (await field.boundingBox())!];
  const left = f.x - d.x;
  expect(Math.abs(d.x + d.width - f.x - f.width - left)).toBeLessThanOrEqual(1);
  expect(Math.abs(d.y + d.height - f.y - f.height - left)).toBeLessThanOrEqual(1);
  await page.keyboard.press('Escape');
  // Zugangsdaten: Hinweis unter dem Titel wie überall
  await page.goto('/#/credentials?module=server');
  await expect(page.getByTestId('credentials-info')).toHaveCount(0);
  await expect(page.getByText(/Jeder Passwortabruf wird protokolliert/)).toBeVisible();
});

test('G04 Video (eine Seite unter System): Kennzahlen, Live-Standbilder mit Kameraangaben, Aufnahmen mit Filter', async ({ page }) => {
  await boot(page, 'video?module=system');
  await expect(page.getByTestId('video-kpis')).toContainText('Kameras');
  await expect(page.getByText('Testdaten · Frigate nicht angebunden')).toBeVisible();
  const tiles = page.getByTestId('video-tile');
  await expect(tiles).toHaveCount(4);
  const still = tiles.first().getByTestId('video-still');
  await expect(still).toHaveAttribute('data-loads', '1');
  await expect(still).toHaveAttribute('data-loads', '2', { timeout: 8000 });
  await expect(tiles.filter({ hasText: 'Garten' })).toContainText('Offline');
  // kein Videostrom durch CMX
  await expect(page.locator('video')).toHaveCount(0);
  const rows = page.getByTestId('camera-row');
  await expect(rows).toHaveCount(4);
  await expect(rows.filter({ hasText: 'Lager' }).getByTestId('camera-detect')).toHaveText('aus');
  await expect(rows.filter({ hasText: 'Eingang' })).toContainText('Person');
  await expect(page.getByTestId('video-event')).toHaveCount(8);
  await selectOption(page, 'video-filter-camera', 'Eingang');
  await expect(page.getByTestId('video-event')).toHaveCount(3);
  await selectOption(page, 'video-filter-label', 'Fahrzeug');
  await expect(page.getByTestId('video-event')).toHaveCount(1);
  await expect(page.getByTestId('video-event')).toContainText('In Frigate abspielen');
  // alte Adressen und Bereich „Video“ führen auf dieselbe Seite unter System
  await page.goto('/#/nvr-recordings?module=video');
  await expect(page.getByTestId('page-video')).toBeVisible();
});

test('G04/G08 für Mitglieder gesperrt', async ({ page }) => {
  await boot(page, 'nvr-live?module=video', { role: 'member' });
  await expect(page.getByTestId('state-forbidden')).toBeVisible();
  await page.goto('/#/displays?module=display');
  await expect(page.getByTestId('state-forbidden')).toBeVisible();
});

test('Display: Bildschirm mit Code anmelden, Tickets nach Gruppe, neu laden und abmelden (20.12.2026)', async ({ page }) => {
  mockOnly(); // Code 123456 gibt es nur im Mock; die Anmeldung mit echtem Gerät deckt tests/server/display-devices.test.ts ab
  await boot(page, 'displays?module=display');
  await waitList(page);
  await expect(page.getByTestId('row').filter({ hasText: 'Empfang' })).toContainText('Online');
  await expect(page.getByTestId('row').filter({ hasText: 'Serverraum' })).toContainText('Offline');
  // Übersicht (23.12.2026): Zustand statt „Bestand“ und „Zuletzt geändert“
  await expect(page.getByTestId('displays-state')).toHaveText('1 / 1');
  await expect(page.getByTestId('overview-down').getByRole('listitem')).toHaveText([/^Serverraum\s*seit /]);
  await expect(page.getByTestId('overview-count')).toHaveCount(0);
  await expect(page.getByTestId('overview-recent')).toHaveCount(0);
  await page.getByTestId('page-add').click();
  await expect(page.getByTestId('display-editor')).toContainText('/display');
  await page.getByTestId('display-code').fill('999999');
  await page.getByTestId('display-name').fill('Support-Ecke');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Code unbekannt oder abgelaufen.')).toBeVisible();
  await page.getByTestId('display-code').fill('123 456');
  await selectOption(page, 'display-screen-select', 'Tickets');
  await page.getByTestId('display-ticket-groups').getByText('Support').click();
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Bildschirm angemeldet').first()).toBeVisible();
  await expect(page).toHaveURL(/#\/displays\/[0-9a-f-]{36}/);
  // rechte Spalte (22.12.2026): Zuständig, Kontakt, Status; beides freiwillig
  const ed = page.getByTestId('display-editor');
  await expect(ed.getByRole('heading', { level: 2 })).toHaveText(['Bildschirm', 'Tickets', 'Interne Notizen', 'Zuständig', 'Kontakt', 'Status']);
  await expect(ed.getByTestId('field-contact').getByTestId('label-contact')).toHaveAttribute('href', /#\/contacts\?/);
  await selectOption(page, 'field-contact', 'Atelier Nord');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(ed.getByTestId('field-contact').getByTestId('label-contact')).toHaveAttribute('href', /#\/contacts\/[0-9a-f-]{36}\?/);
  await page.getByTestId('display-reload').click();
  await expect(page.getByText('spätestens nach 2 Minuten').first()).toBeVisible();
  await page.getByTestId('display-trash').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByText('Bildschirm abgemeldet').first()).toBeVisible();
  await waitList(page);
  await expect(page.getByTestId('row').filter({ hasText: 'Support-Ecke' })).toHaveCount(0);
});

test('G01 Backup: Dateien einer Sicherung durchsuchen und einzeln herunterladen (nur Administration)', async ({ page }) => {
  mockOnly(); // Testserver ohne Sicherungsdienst; der Ablauf mit echtem Kopia ist im Servertest abgedeckt
  await boot(page, 'backup?module=system');
  await page.getByTestId('backup-open-settings').click();
  const box = page.getByTestId('settings-dialog').getByTestId('backup-settings');
  await box.getByTestId('backup-endpoint').fill('https://s3.example.ch');
  await box.getByTestId('backup-bucket').fill('cmx-backup');
  await box.getByTestId('backup-access-key').fill('AKIATEST');
  await box.getByTestId('backup-secret').fill('geheimer-s3-schluessel');
  await box.getByTestId('backup-password').fill('repo-passwort-123');
  await box.getByTestId('backup-password2').fill('repo-passwort-123');
  await box.getByTestId('backup-settings-save').click();
  await expect(page.getByText('Sicherungseinstellungen gespeichert').last()).toBeVisible();
  await box.getByTestId('backup-connect').click();
  // Dialog ausdrücklich schliessen (nach „Verbinden“ liegt der Fokus nicht mehr im Dialog, Escape erreicht ihn nicht)
  await page.getByTestId('settings-dialog').getByRole('button', { name: 'Dialog schliessen' }).click();
  await expect(page.getByTestId('settings-dialog')).toHaveCount(0);
  await expect(page.getByTestId('backup-job').first()).toContainText('Erfolgreich');
  await page.getByTestId('backup-run').click();
  const table = page.getByRole('table', { name: 'Sicherungen' });
  await expect(table).toContainText('Dateiablage');
  // seit 1.0.10: „Wiederherstellen“ öffnet die Auswahl Einzelne Dateien / Ganzer Stand
  await table.getByRole('row').filter({ hasText: 'Dateiablage' }).getByTestId('backup-restore').click();
  await page.getByTestId('backup-restore-dialog').getByTestId('backup-restore-files').click();
  const dlg = page.getByTestId('backup-browser');
  const entries = dlg.getByTestId('backup-entry');
  await expect(entries).toHaveCount(2);
  await dlg.getByRole('button', { name: 'objects' }).click();
  await dlg.getByRole('button', { name: '3f' }).click();
  await expect(dlg.getByTestId('backup-path')).toContainText('objects/3f');
  const download = page.waitForEvent('download');
  await entries.filter({ hasText: '3fa9c1e2.bin' }).getByTestId('backup-download').click();
  const d = await download;
  expect(d.suggestedFilename()).toBe('3fa9c1e2.bin');
  await expect(page.getByText('Datei heruntergeladen').last()).toBeVisible();
  // zurück zur Wurzel über den Pfad
  await dlg.getByTestId('backup-path').getByRole('button', { name: 'Dateiablage' }).click();
  await expect(entries).toHaveCount(2);
});

test('Newsletter (Listmonk, Testdaten): Seite in Office mit Listen und Kampagnen, nur Administration', async ({ page }) => {
  mockOnly(); // Testserver ohne Listmonk; Listen und Kampagnen kommen hier aus den Testdaten
  await boot(page, 'newsletter?module=meeting');
  await expect(page.getByTestId('newsletter-kpis')).toContainText('Abonnenten');
  await expect(page.getByTestId('newsletter-lists')).toContainText('RZ Berlin');
  await expect(page.getByTestId('newsletter-campaigns')).toContainText('Versendet');
  // kein Knopf „Listmonk öffnen“ oben rechts (Reiny 21.12.2026, Regel 60)
  await expect(page.getByText('Listmonk öffnen')).toHaveCount(0);
});
// eigener Test: boot() übernimmt Rollen nur beim ersten Aufruf einer Browser-Sitzung
test('Newsletter für Mitglieder gesperrt', async ({ page }) => {
  await boot(page, 'newsletter?module=business', { role: 'member' });
  await expect(page.getByTestId('state-forbidden')).toBeVisible();
});

test('Artikel (16.12.2026): Kategorien je Art, Abrechnung statt Typen, Marke nur bei Produkten', async ({ page }) => {
  await boot(page, 'articles/new?module=business');
  await expect(page.getByTestId('article-editor')).toBeVisible();
  await expect(page.getByText('Typen', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Marke', { exact: true })).toBeVisible();
  // gezielt suchen (lange Listen zeigen nicht alle Einträge auf einmal)
  const cats = page.getByTestId('field-article-categories').getByRole('combobox');
  const offered = async (label: string) => {
    await cats.fill(label);
    const n = await page.getByRole('option', { name: label, exact: true }).count();
    await cats.fill('');
    await page.keyboard.press('Escape');
    return n;
  };
  await expect.poll(() => offered('Hardware')).toBe(1);
  expect(await offered('Beratung')).toBe(0);
  await page.getByRole('radio', { name: 'Dienstleistung' }).check({ force: true });
  await expect(page.getByText('Marke', { exact: true })).toHaveCount(0);
  await expect.poll(() => offered('Beratung')).toBe(1);
  expect(await offered('Hardware')).toBe(0);
  await expect(page.getByTestId('field-article-billing-unit')).toHaveCount(0);
  await selectOption(page, 'field-article-billing', 'Abo');
  await expect(page.getByTestId('field-article-billing-unit')).toContainText('Monat');
  await selectOption(page, 'field-article-billing', 'Nach Aufwand');
  await expect(page.getByTestId('field-article-billing-unit')).toContainText('Stunde');
});

test('Websites im Speicher: Stand wählen, einzelne Dateien ansehen, Website zurücksetzen (Regel 186)', async ({ page }) => {
  mockOnly(); // der Ablauf mit echtem Kopia steht in tests/server/site-store.test.ts
  await boot(page, 'backup?module=system');
  const rows = page.getByTestId('backup-site');
  await expect(rows.first()).toBeVisible();
  const name = (await rows.first().locator('td').first().innerText()).trim();
  await rows.first().getByTestId('backup-site-restore').click();
  const dlg = page.getByTestId('backup-site-dialog');
  await expect(dlg.getByText(`Wiederherstellen · ${name}`)).toBeVisible();
  await dlg.getByTestId('backup-site-files').click();
  await expect(page.getByText('wp-content').or(page.getByText('current')).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await rows.first().getByTestId('backup-site-restore').click();
  await dlg.getByTestId('backup-site-start').click();
  await expect(page.getByText('Zurücksetzen gestartet')).toBeVisible();
  await expect(dlg).toBeHidden();
});
