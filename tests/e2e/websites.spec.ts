import { expect, test } from '@playwright/test';
import { BACKEND, boot, selectOption } from './helpers';

/** Modul „Websites“ (07.12.2026): Shop → Websites, neue Website, Instanz-Editor mit Repo, Auslieferung, Einstellungen */
test('Websites: Übersicht, neue Website, Auslieferung nach Freigabe, Einstellungen', async ({ page }) => {
  test.slow();
  await boot(page, 'dashboard?module=start');
  await page.getByTestId('rail-shop').click();
  await expect(page.getByTestId('websites-home')).toBeVisible();
  if (!BACKEND) {
    await expect(page.getByTestId('website')).toHaveCount(6);
    await expect(page.getByTestId('websites-kpi-sites')).toContainText('6');
  }
  // neue Website
  await page.getByRole('button', { name: 'Neue Website' }).first().click();
  const dlg = page.getByTestId('website-new');
  await dlg.getByTestId('website-new-name').fill('Testseite Zürich');
  await dlg.getByTestId('website-new-domain').fill('kein domain');
  await dlg.getByTestId('website-new-create').click();
  await expect(dlg).toContainText('Vollständige Domain');
  await dlg.getByTestId('website-new-domain').fill('test.example.ch');
  await selectOption(page, 'website-new-server', 'Bergwerk Apps');
  await dlg.getByTestId('website-new-create').click();
  await expect(page).toHaveURL(/#\/instances\/[0-9a-f-]+/);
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
  await page.goto('/#/websites?module=shop');
  await page.getByTestId('website').filter({ hasText: 'Bergwerk Shop' }).getByTestId('website-open').click();
  await page.getByTestId('website-build-deploy').first().click();
  await expect(page.getByText('Zuerst am Server den CMX-Zugang prüfen.').last()).toBeVisible();
});
