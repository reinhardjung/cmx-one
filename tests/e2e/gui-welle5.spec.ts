import { expect, test } from '@playwright/test';
import { BACKEND, boot, FIXED_NOW, waitList, openSelect } from './helpers';

/** GUI-Welle 5: Ticketverlauf (G28), Dateien mit Ordnerbaum und Vorschau (G22), Papierkorb mit 90-Tage-Frist (G33). */

test('G28: gemeinsamer Verlauf – Eröffnung, Antworten und Statuswechsel mit Filter', async ({ page }) => {
  await boot(page, 'tickets?module=tickets');
  await waitList(page);
  await page.getByRole('link', { name: 'Zertifikat läuft ab' }).click();
  const tl = page.getByTestId('timeline');
  await expect(page.getByRole('heading', { name: 'Verlauf' })).toBeVisible();
  await expect(tl.getByTestId('timeline-status').first()).toContainText('Ticket eröffnet');
  await page.getByTestId('comment-text').fill('Zertifikat bei der CA bestellt');
  await page.getByTestId('comment-add').click();
  await page.getByTestId('comment-text').fill('Wir erneuern das Zertifikat heute.');
  await page.getByTestId('comment-add').click();
  await expect(tl.getByTestId('comment')).toHaveCount(2);
  // Statuswechsel erscheint mit Person im selben Verlauf
  await page.getByRole('button', { name: /Status Status/ }).first().click();
  await page.getByRole('option', { name: 'Wartet', exact: true }).click();
  await page.getByTestId('editor-save').click();
  await expect(tl.getByTestId('timeline-status').last()).toContainText('Status: Wartet');
  await expect(tl.getByTestId('timeline-status').last()).toHaveText(/^Status: Wartet· \S.+\d{2}:\d{2}$/);
  // Filter
  const filter = page.getByTestId('timeline-filter');
  await expect(filter.getByRole('radio')).toHaveText(['Alles', 'Antworten', 'Statuswechsel']);
  await filter.getByRole('radio', { name: 'Antworten' }).click();
  await expect(tl.getByTestId('comment')).toHaveCount(2);
  await expect(tl.getByTestId('comment').first()).toContainText('Öffentliche Antwort');
  await expect(tl.getByTestId('timeline-status')).toHaveCount(0);
  await filter.getByRole('radio', { name: 'Statuswechsel' }).click();
  await expect(tl.getByTestId('comment')).toHaveCount(0);
  await expect(tl.getByTestId('timeline-status').last()).toContainText('Status: Wartet');
  await filter.getByRole('radio', { name: 'Alles' }).click();
  await expect(tl.getByTestId('comment')).toHaveCount(2);
  // Zeiten-Karte ohne eigene Statusliste
  await expect(page.getByTestId('ticket-timing')).toBeVisible();
  await expect(page.getByTestId('ticket-history')).toHaveCount(0);
});

test('G22: Ordnerbaum – anlegen, Unterordner, umbenennen, per Menü und per Ziehen verschieben; Dateien auf Ordner ziehen', async ({ page }) => {
  await boot(page, 'files-projects?module=files');
  await waitList(page);
  const tree = page.getByTestId('folder-tree');
  const node = (name: string) => tree.locator(`[data-testid="folder-node"][data-folder="${name}"]`);
  // anlegen
  for (const name of ['Kunden', 'Archiv']) {
    await tree.getByTestId('folder-new').click();
    await tree.getByTestId('folder-name').fill(name);
    await tree.getByTestId('folder-name').press('Enter');
    await expect(node(name)).toBeVisible();
  }
  // Unterordner über das Menü
  await node('Kunden').getByTestId('folder-menu').first().click();
  await page.getByRole('menuitem', { name: 'Neuer Unterordner' }).click();
  await tree.getByTestId('folder-name').fill('Bergwerk');
  await tree.getByTestId('folder-save').click();
  await expect(node('Bergwerk')).toBeVisible();
  // umbenennen
  await node('Bergwerk').getByTestId('folder-menu').click();
  await page.getByRole('menuitem', { name: 'Umbenennen' }).click();
  await tree.getByTestId('folder-name').fill('Bergwerk Studio');
  await tree.getByTestId('folder-name').press('Enter');
  await expect(node('Bergwerk Studio')).toBeVisible();
  // per Menü (Tastatur) verschieben: Bergwerk Studio → Archiv
  await node('Bergwerk Studio').getByTestId('folder-menu').click();
  await page.getByRole('menuitem', { name: 'Verschieben nach …' }).click();
  const dlg = page.getByTestId('folder-move-dialog');
  await openSelect(dlg.getByTestId('folder-move-parent'));
  // eigener Ordner ist kein Ziel
  await expect(page.getByRole('option', { name: 'Kunden / Bergwerk Studio' })).toHaveCount(0);
  await page.getByRole('option', { name: 'Archiv', exact: true }).click();
  await dlg.getByTestId('folder-move-run').click();
  await expect(page.getByText('Ordner „Bergwerk Studio“ verschoben').first()).toBeVisible();
  await expect(node('Archiv').locator('[data-folder="Bergwerk Studio"]')).toBeVisible();
  // per Ziehen: Archiv → Kunden
  await node('Archiv').locator('[draggable="true"]').first().dragTo(node('Kunden').getByTestId('folder-item'));
  await expect(page.getByText('Ordner „Archiv“ verschoben').first()).toBeVisible();
  await expect(node('Kunden').locator('[data-folder="Archiv"]')).toBeVisible();
  // Datei aus der Liste auf einen Ordner ziehen
  const row = page.getByTestId('row').filter({ hasText: 'Checkliste.pdf' });
  await row.locator('[draggable="true"]').dragTo(tree.getByTestId('folder-item').filter({ hasText: /^Kunden$/ }));
  await expect(page.getByText('1 Datei nach „Kunden“ verschoben').first()).toBeVisible();
  await tree.getByTestId('folder-item').filter({ hasText: /^Kunden$/ }).click();
  await expect(page.getByTestId('folder-bar')).toContainText('Kunden');
  await expect(page.getByTestId('row')).toHaveCount(1);
  await expect(page.getByTestId('row')).toContainText('Checkliste.pdf');
});

test('G22: Bilder als Kacheln (umschaltbar), Knopf „Hochladen“, Vorschau-Seitenleiste für Bild und Text mit Details und Tags', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await boot(page, 'images?module=files');
  await expect(page.getByTestId('grid')).toBeVisible();
  await expect(page.getByTestId('card').first()).toBeVisible();
  await page.getByTestId('tb-view-list').click();
  await expect(page.getByTestId('grid')).toHaveCount(0);
  await page.getByTestId('tb-view-grid').click();
  // Klick auf eine Kachel öffnet rechts die Vorschau
  await page.getByTestId('card').filter({ hasText: 'Bergsee.svg' }).getByRole('button').last().click();
  const panel = page.getByTestId('file-panel');
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId('file-preview')).toHaveAttribute('data-kind', 'image');
  await expect(panel.getByRole('img', { name: 'Vorschau Bergsee.svg' })).toBeVisible();
  await expect(panel).toContainText('Foto');
  // Liste bleibt daneben sichtbar (breiter Bildschirm)
  const listBox = (await page.getByTestId('grid').boundingBox())!;
  const panelBox = (await panel.boundingBox())!;
  expect(panelBox.x).toBeGreaterThanOrEqual(listBox.x + listBox.width - 1);
  await panel.getByTestId('file-panel-close').click();
  await expect(panel).toHaveCount(0);

  // Text hochladen und als Text (nie als HTML) ansehen
  await page.goto('/#/files?module=files');
  await waitList(page);
  await expect(page.getByTestId('folder-tree')).toBeVisible();
  // eine Seite, eine Ansicht: die oben gewählte Kachelansicht gilt auch hier – für Zeilen zurück auf die Liste
  await page.getByTestId('tb-view-list').click();
  await expect(page.getByTestId('grid')).toHaveCount(0);
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('files-upload').click();
  await (await chooser).setFiles({ name: 'Notiz.html', mimeType: 'text/html', buffer: Buffer.from('<b>Fett</b><script>window.__x=1</script> Termin Freitag') });
  await expect(page.locator('[data-testid="upload-item"][data-state="done"]')).toContainText('Notiz.html');
  await page.getByTestId('row').filter({ hasText: 'Notiz.html' }).getByRole('link', { name: 'Notiz.html' }).click();
  await expect(panel.getByTestId('file-preview')).toHaveAttribute('data-kind', 'text');
  await expect(panel.getByTestId('file-preview')).toContainText('<b>Fett</b>');
  expect(await page.evaluate(() => (window as unknown as { __x?: number }).__x)).toBeUndefined();
  // Tags und Details in der Seitenleiste speichern
  await panel.getByLabel('Dateiname').fill('Notiz Freitag.html');
  await panel.getByTestId('file-save').click();
  await expect(page.getByText('Datei gespeichert').last()).toBeVisible();
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('row').filter({ hasText: 'Notiz Freitag.html' })).toBeVisible();
});

test('G33: Papierkorb zeigt „Wird gelöscht am“ (90 Tage), filtert nach Art; „leeren“ nur für Admins', async ({ page }) => {
  await boot(page, 'contacts?module=start');
  await waitList(page);
  await page.getByRole('row', { name: /Kim Berger/ }).getByTestId('row-menu').click();
  await page.getByRole('menuitem', { name: 'In Papierkorb' }).click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByRole('row', { name: /Kim Berger/ })).toHaveCount(0);
  await page.goto('/#/files-business?module=files');
  await waitList(page);
  await page.getByRole('row', { name: /Angebotsentwurf/ }).getByTestId('row-menu').click();
  await page.getByRole('menuitem', { name: 'In Papierkorb' }).click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByRole('row', { name: /Angebotsentwurf/ })).toHaveCount(0);
  await page.goto('/#/trash?module=files');
  await expect(page.getByTestId('trash-retention')).toContainText('90 Tage');
  await expect(page.getByTestId('trash-row')).toHaveCount(2);
  // Mock: gelöscht am 26.11.2026 → endgültig am 24.02.2027; Backend löscht mit Serverzeit
  const purge = new Date((BACKEND ? Date.now() : FIXED_NOW.getTime()) + 90 * 86_400_000).toLocaleDateString('de-CH', { timeZone: 'Europe/Zurich', day: '2-digit', month: '2-digit', year: 'numeric' });
  await expect(page.getByTestId('trash-row').first().getByTestId('trash-purge-at')).toHaveText(purge);
  await openSelect(page.getByTestId('trash-kind'));
  await page.getByRole('option', { name: 'Datei (1)' }).click();
  await expect(page.getByTestId('trash-row')).toHaveCount(1);
  await expect(page.getByTestId('trash-row')).toContainText('Angebotsentwurf.pdf');
  await expect(page.getByTestId('trash-empty')).toBeVisible();
});

test('G33: Mitglieder sehen „Papierkorb leeren“ nicht', async ({ page }) => {
  await boot(page, 'contacts?module=start', { role: 'member' });
  await waitList(page);
  await page.getByRole('row', { name: /Kim Berger/ }).getByTestId('row-menu').click();
  await page.getByRole('menuitem', { name: 'In Papierkorb' }).click();
  await page.getByTestId('confirm-ok').click();
  // erst weitergehen, wenn der Kontakt gelöscht ist, sonst lädt der Papierkorb zu früh
  await expect(page.getByRole('row', { name: /Kim Berger/ })).toHaveCount(0);
  await page.goto('/#/trash?module=files');
  await expect(page.getByTestId('trash-row')).toHaveCount(1);
  await expect(page.getByTestId('trash-empty')).toHaveCount(0);
});

test('Dateityp mit drei Zuständen (16.12.2026): nur, ausser, neutral – „nur Bilder“ und „ausser Bilder“ ergeben zusammen alle', async ({ page }) => {
  await boot(page, 'files?module=business');
  await waitList(page);
  const total = async () => Number(((await page.getByTestId('page-summary').textContent()) ?? '').match(/von (\d+)/)?.[1] ?? -1);
  await expect(page.getByTestId('row').first()).toBeVisible();
  const all = await total();
  const bild = page.getByTestId('file-kind-bild');
  await bild.click();
  await expect(bild).toHaveAttribute('data-state', 'on');
  await expect(page.getByTestId('file-kinds')).toHaveAttribute('title', 'Nur Bilder');
  await expect.poll(total).not.toBe(all);
  const only = await total();
  await bild.click();
  await expect(bild).toHaveAttribute('data-state', 'ex');
  await expect(page.getByTestId('file-kinds')).toHaveAttribute('title', 'Alles ausser Bilder');
  await expect.poll(total).toBe(all - only);
  await bild.click();
  await expect(bild).toHaveAttribute('data-state', 'off');
  await expect.poll(total).toBe(all);
});

test('Dateisuche (16.12.2026): Symbol „Auch im Inhalt suchen“ schaltet auf reine Namenssuche und bleibt gemerkt', async ({ page }) => {
  await boot(page, 'files?module=business');
  await waitList(page);
  const sw = page.getByTestId('files-search-content');
  await expect(sw).toHaveAttribute('aria-pressed', 'true');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('files-search')).toHaveAttribute('placeholder', 'Dateinamen durchsuchen');
  await page.reload();
  await expect(page.getByTestId('files-search-content')).toHaveAttribute('aria-pressed', 'false');
});

test('Globale Suche (16.12.2026): Treffer nach Modul gruppiert, „nur hier suchen“ grenzt ein, ✕ hebt es auf', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  await page.getByTestId('global-search').fill('Berg');
  const groups = page.getByTestId('search-group');
  await expect(groups.first()).toBeVisible();
  expect(await groups.count()).toBeGreaterThan(1);
  await page.getByTestId('search-only-contact').click();
  await expect(page.getByTestId('search-scope')).toContainText('nur Kontakte');
  await expect(groups).toHaveCount(0);
  await expect(page.getByRole('option').first()).toBeVisible();
  await page.getByTestId('search-scope-clear').click();
  await expect(page.getByTestId('search-scope')).toHaveCount(0);
  await expect(groups.first()).toBeVisible();
});

test('Issue 10 (20.12.2026): Dateien – Klick auf den zugeordneten Beleg in „Zugeordnet“ öffnet den Beleg direkt', async ({ page }) => {
  await boot(page, 'receipts?module=business');
  await waitList(page);
  await page.getByTestId('row').first().click();
  await expect(page.getByTestId('editor-title')).toBeVisible();
  const receiptUrl = page.url();
  await page.getByTestId('file-choose').first().click();
  await page.getByRole('menuitem', { name: 'Vorhandene verknüpfen' }).click();
  const hit = page.getByTestId('link-file-hit').first();
  const name = (await hit.locator('span').first().textContent())!.trim();
  await hit.click();
  await expect(page.getByTestId('record-files')).toContainText(name);
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.evaluate(() => (window.location.hash = '#/files?module=business'));
  await expect(page.getByTestId('editor-title')).toHaveCount(0);
  await waitList(page);
  const row = page.getByTestId('row').filter({ hasText: name }).first();
  await row.getByTestId('file-linked-open').click();
  const receiptPath = receiptUrl.split('#')[1]!.split('?')[0]!;
  await expect.poll(() => page.url().split('#')[1]!.split('?')[0]).toBe(receiptPath);
  await expect(page.getByTestId('editor-title')).toBeVisible();
});
