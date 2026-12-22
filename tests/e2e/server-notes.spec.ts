import { expect, test } from '@playwright/test';
import { boot } from './helpers';

/** Notizen am Server (17.12.2026): Kachel wie bei Kontakten; jede Notiz lässt sich als Ticket erstellen. */
const STAGING = '00000000-0007-4000-8000-000000000005';

test('Server-Editor: Notizen-Kachel wie Kontakte, Notiz speichern und als Ticket erstellen', async ({ page }) => {
  await boot(page, `servers/${STAGING}?module=server`);
  const ed = page.getByTestId('server-editor');
  await expect(ed).toBeVisible();
  await expect(ed.getByText('Keine Notizen.')).toBeVisible();
  await ed.getByLabel('Notiz hinzufügen').click();
  const card = ed.getByTestId('notes-card');
  await card.getByLabel('Notiztext').fill('Doctor: 1 Punkt offen\n✗ CrowdSec läuft nicht');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
  await expect(page.getByTestId('notes-card').getByLabel('Notiztext')).toHaveText('Doctor: 1 Punkt offen\n✗ CrowdSec läuft nicht', { useInnerText: true });
  // Als Ticket erstellen: neues Ticket mit Betreff, Text und verknüpftem Server
  await page.getByTestId('notes-card').getByTestId('note-to-ticket').click();
  await expect(page).toHaveURL(/#\/tickets\/new/);
  await expect(page.getByTestId('field-subject').or(page.getByLabel('Betreff').first())).toHaveValue('Doctor: 1 Punkt offen');
  await expect(page.getByText(/Aus der Notiz vom .* zu Server/).or(page.locator('textarea, [contenteditable]').filter({ hasText: 'CrowdSec läuft nicht' })).first()).toBeVisible();
});

test('Kontakt-Notiz: Symbol „Als Ticket erstellen“ steht neben dem Papierkorb', async ({ page }) => {
  await boot(page, 'contacts/new?module=contacts');
  await page.getByLabel('Notiz hinzufügen').click();
  const btn = page.getByTestId('note-to-ticket').first();
  await expect(btn).toBeDisabled();
  await page.getByLabel('Notiztext').first().fill('Rückruf vereinbaren');
  await expect(btn).toBeEnabled();
});
