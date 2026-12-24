import { expect, test } from '@playwright/test';
import { boot, mockOnly, selectOption } from './helpers';

/**
 * Website mit Claude generieren (Reiny 23.12.2026): Einstellungen mit Zustimmung zu den AGB, Beschreibung an der Instanz,
 * erster fehlender Punkt neben dem Knopf, Dialog, Live-Schritte, Ergebnis auf der Temp-Domain. Anthropic wird nie angesprochen.
 */
const KEY = 'sk-ant-test-nicht-echt-0123456789';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('Website mit Claude: Beschreibung, Voraussetzungen, Einstellungen, Lauf und zweite Version', async ({ page }) => {
  mockOnly();
  test.slow();
  // Temp-Domain braucht die Domain des Servers im Servernamen
  await boot(page, 'servers/00000000-0007-4000-8000-000000000002?module=server');
  await page.getByTestId('field-name').fill('hosting.example.ch · Hosting');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').last()).toBeVisible();
  await page.goto('/#/instances/new?module=server');
  await selectOption(page, 'field-application', 'Astro');
  await page.getByTestId('field-name').fill('Bäckerei Sonnenhof');
  await page.getByTestId('field-domain').fill('sonnenhof.example.ch');
  await selectOption(page, 'field-server', 'hosting.example.ch · Hosting');
  await page.getByTestId('editor-save').click();
  const card = page.getByTestId('site-brief');
  const open = card.getByTestId('generation-open');
  const blocker = card.getByTestId('generation-blocker');
  // 1. noch nicht auf dem Server
  await expect(blocker).toContainText('noch nicht angelegt');
  await expect(open).toBeDisabled();
  await page.getByTestId('instance-provision').click();
  // 2. Beschreibung fehlt (Karte merkt das Ende des Anlegens selbst)
  await expect(blocker).toContainText('Zuerst eine Beschreibung', { timeout: 30_000 });
  // Beschreibung wird mit der Instanz gespeichert
  await card.getByRole('textbox', { name: 'Beschreibung', exact: true }).fill('Holzofenbäckerei im Dorf, Website für Stammkunden und Ausflügler.');
  await card.getByTestId('brief-image-input').setInputFiles({ name: 'laden.png', mimeType: 'image/png', buffer: PNG });
  await card.getByLabel('Bildbeschreibung zu laden.png').fill('Verkaufsraum mit Brotregal');
  await expect(blocker).toHaveText('Zuerst speichern.');
  await page.getByTestId('field-name').fill('Bäckerei Sonnenhof AG');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').last()).toBeVisible();
  // 3. Claude nicht eingerichtet: Verweis öffnet die Einstellungen an der richtigen Stelle
  await expect(blocker).toContainText('Claude ist noch nicht eingerichtet');
  await blocker.getByRole('button').click();
  const set = page.getByTestId('claude-settings');
  await set.getByTestId('claude-enabled').click();
  await set.getByTestId('claude-api-key').fill(KEY);
  await set.getByTestId('claude-save').click();
  await expect(set).toContainText('Zum Einschalten den AGB zustimmen.');
  await set.getByText('Wortlaut anzeigen').click();
  await expect(set.getByTestId('claude-terms')).toContainText('Massgebend ist die Abrechnung von Anthropic.');
  await set.getByTestId('claude-terms-accept').click();
  await set.getByTestId('claude-save').click();
  await expect(set.getByTestId('claude-terms')).toContainText('Testbenutzer');
  await expect(set.getByTestId('claude-api-key')).toHaveValue('');
  await expect(page.locator('body')).not.toContainText('sk-ant-test');
  await set.getByTestId('claude-check').click();
  await expect(page.getByText('Claude Opus 5.6 ist verfügbar').last()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(set).toHaveCount(0);
  // Dialog: Modell, Kosten, wohin, Übertragung; erste Version ohne Änderungswunsch
  await expect(blocker).toHaveCount(0);
  await open.click();
  const dlg = page.getByTestId('generate-dialog');
  await expect(dlg).toContainText('Claude Opus 5.6');
  await expect(dlg).toContainText('Live ändert sich nichts');
  await expect(dlg).toContainText('gehen an Anthropic');
  await expect(dlg.getByTestId('generation-change')).toHaveCount(0);
  await dlg.getByTestId('generation-start').click();
  // Live-Schritte, dann Ergebnis
  const run = card.getByTestId('generation');
  await expect(run.getByTestId('hosting-step-gen_design')).toContainText('Claude gestaltet');
  await expect(run).toHaveAttribute('data-state', 'succeeded', { timeout: 40_000 });
  await expect(run.getByTestId('generation-done')).toContainText('Version 1 liegt auf sonnenhof-example-ch.');
  await expect(run.getByTestId('generation-placeholders')).toContainText('Telefonnummer');
  await expect(run).toContainText('1.37');
  // zweite Version mit Änderungswunsch, abgebrochen
  await open.click();
  await dlg.getByRole('textbox', { name: 'Was soll anders werden?' }).fill('Mehr Bilder auf der Startseite');
  await dlg.getByTestId('generation-start').click();
  await card.getByTestId('generation-cancel').click();
  await expect(run).toHaveAttribute('data-state', 'cancelled');
  await expect(run.getByTestId('generation-error')).toContainText('unverändert');
  await card.getByText('Frühere Versionen').click();
  await expect(card.getByTestId('generation-history')).toContainText('Version 1');
  await page.reload();
  await expect(card.getByRole('textbox', { name: 'Beschreibung', exact: true })).toContainText('Holzofenbäckerei');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
});
