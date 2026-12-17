import { expect, test } from '@playwright/test';
import { BACKEND, boot, selectOption, waitList } from './helpers';

/**
 * Websites (Entscheid 14.12.2026, DESIGN-DECISIONS Nr. 25): Websites sind Instanzen vom Typ „Astro“ – kein eigener Menüpunkt.
 * Neue Website = Instanz mit Typ „Astro“ und Art; beim Speichern entsteht das Repo. Repo, Auslieferungen und Einstellungen im Instanz-Editor.
 */
test('Websites: Übersicht, neue Website, Auslieferung nach Freigabe, Einstellungen', async ({ page }) => {
  test.slow();
  // alte Adresse #/websites landet in der Instanzenliste
  await boot(page, 'websites?module=shop');
  await waitList(page);
  await expect(page.getByTestId('websites-home')).toHaveCount(0);
  if (!BACKEND) await expect(page.getByText('Bergwerk Shop', { exact: true }).first()).toBeVisible();
  // neue Website: Instanz anlegen, Typ „Astro“, Art wählen
  await page.goto('/#/instances/new?module=shop');
  await selectOption(page, 'field-application', 'Astro');
  await expect(page.getByTestId('website-new-type')).toBeVisible();
  // ohne Name: nichts gespeichert, konkrete Gründe statt „Bitte Eingaben prüfen“ (17.12.2026)
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Name angeben').last()).toBeVisible();
  await expect(page).toHaveURL(/#\/instances\/new/);
  // mit Name, aber ungültiger Domain: Instanz wird trotzdem gespeichert, Website später nachholen
  await page.getByTestId('field-name').fill('Testseite Zürich');
  await page.getByTestId('field-domain').fill('kein domain');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Instanz gespeichert, Website noch nicht angelegt').last()).toBeVisible();
  await expect(page).toHaveURL(/#\/instances\/[0-9a-f-]+/);
  await expect(page.getByTestId('website-missing')).toBeVisible();
  await page.getByTestId('field-domain').fill('test.example.ch');
  await selectOption(page, 'field-server', 'Bergwerk Apps');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').last()).toBeVisible();
  // Karte „Website anlegen“ holt die Website nach
  await page.getByTestId('website-missing-create').click();
  await expect(page.getByTestId('website-repo')).toBeVisible();
  if (BACKEND) {
    // Testserver ohne Forgejo: Website besteht, Repo-Fehler sichtbar
    await expect(page.getByTestId('website-repo')).toContainText('Forgejo ist nicht angebunden');
    return;
  }
  await expect(page.getByTestId('website-repo')).toContainText('cmx-websites/testseite-zuerich');
  await expect(page.getByTestId('website-edit-content')).toBeVisible();
  // Einstellungen: Geheimnis wird nie angezeigt
  const set = page.getByTestId('website-settings');
  await set.getByTestId('website-secret-add').click();
  await set.getByPlaceholder('NAME').last().fill('PAYREXX_SECRET');
  await set.getByTestId('website-secret-value').last().fill('ganz-geheim');
  await set.getByTestId('website-settings-save').click();
  await expect(page.getByText('Einstellungen gespeichert').last()).toBeVisible();
  await expect(set.getByTestId('website-secret-value').last()).toHaveValue('');
  // bestehende Website: Auslieferung braucht den CMX-Zugang, dann Freigabe
  await page.goto('/#/instances?module=shop');
  await waitList(page);
  await page.getByText('Bergwerk Shop', { exact: true }).first().click();
  await page.getByTestId('website-build-deploy').first().click();
  await expect(page.getByText('Zuerst am Server den CMX-Zugang prüfen.').last()).toBeVisible();
});
