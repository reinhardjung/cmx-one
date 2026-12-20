import { expect, test } from '@playwright/test';
import { BACKEND, boot, selectOption, waitList } from './helpers';

/**
 * Websites (Entscheid 14.12.2026, DESIGN-DECISIONS Nr. 25): Websites sind Instanzen vom Typ „Astro“ – kein eigener Menüpunkt.
 * Neue Website = Instanz mit Typ „Astro“ (immer statisch, 20.12.2026); beim Speichern entsteht das Repo. Repo, Auslieferungen und Einstellungen im Instanz-Editor.
 */
test('Websites: Übersicht, neue Website, Auslieferung nach Freigabe, Einstellungen', async ({ page }) => {
  test.slow();
  // alte Adresse #/websites landet in der Instanzenliste
  await boot(page, 'websites?module=shop');
  await waitList(page);
  await expect(page.getByTestId('websites-home')).toHaveCount(0);
  if (!BACKEND) await expect(page.getByText('Bergwerk Shop', { exact: true }).first()).toBeVisible();
  // neue Website: Instanz anlegen, Typ „Astro“ – keine Auswahl der Art mehr
  await page.goto('/#/instances/new?module=shop');
  await selectOption(page, 'field-application', 'Astro');
  await expect(page.getByText('Die Website wird statisch gebaut')).toBeVisible();
  await expect(page.getByTestId('website-new-type')).toHaveCount(0);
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
  await expect(page.getByTestId('website-repo')).toContainText('cmx-websites/test.example.ch');
  await expect(page.getByTestId('website-edit-content')).toBeVisible();
  // Einstellungen: nur Domains (Variablen und Geheimnisse gestrichen, 20.12.2026)
  const set = page.getByTestId('website-settings');
  await expect(set.getByTestId('website-secret-add')).toHaveCount(0);
  await set.getByTestId('website-domain-add').click();
  await set.getByTestId('website-domain').last().fill('www.test.example.ch');
  await set.getByTestId('website-settings-save').click();
  await expect(page.getByText('Einstellungen gespeichert').last()).toBeVisible();
  // Formulare (Regel 91): rechts nach „Domains“, Adresse, Absender-Postfach, Empfänger, Testmail
  const forms = page.getByTestId('website-forms');
  await expect(forms.getByTestId('website-forms-endpoint')).toContainText('/f/');
  await expect(page.getByTestId('website-forms-test')).toBeDisabled();
  await forms.getByTestId('website-forms-recipient').first().fill('info@test.example.ch');
  await forms.getByTestId('website-forms-save').click();
  await expect(page.getByText('Formulare gespeichert').last()).toBeVisible();
  await expect(forms.getByRole('textbox', { name: 'Absender', exact: true })).toHaveValue('web-test-example-ch@example.invalid');
  await page.getByTestId('website-forms-test').click();
  await expect(page.getByText('Testmail gesendet').last()).toBeVisible();
  await selectOption(page, 'website-forms-mode', 'Eigener SMTP-Server');
  await expect(forms.getByTestId('website-forms-host')).toBeVisible();
  await expect(forms.getByTestId('website-forms-password')).toHaveAttribute('type', 'password');
  // bestehende Website: Auslieferung braucht den CMX-Zugang, dann Freigabe
  await page.goto('/#/instances?module=shop');
  await waitList(page);
  await page.getByText('Bergwerk Shop', { exact: true }).first().click();
  await page.getByTestId('website-build-deploy').first().click();
  await expect(page.getByText('Zuerst am Server den CMX-Zugang prüfen.').last()).toBeVisible();
});
