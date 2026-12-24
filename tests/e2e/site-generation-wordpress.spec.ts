import { expect, test } from '@playwright/test';
import { boot, mockOnly, selectOption } from './helpers';

/** Website mit Claude generieren für WordPress (Reiny 23.12.2026): gleiche Bedienung wie bei Astro, dazu Schutz und Rücknahme der Seiten. */
test('WordPress mit Claude: gleiche Karte, geänderte Seiten ersetzen, vorherige Fassung mit Inhalten', async ({ page }) => {
  mockOnly();
  // simulierte Läufe gehen in echten Sekunden voran; die Uhr der Seite vorspulen statt warten
  await page.clock.install();
  const rush = async (done: () => Promise<boolean>) => {
    for (let n = 0; n < 60 && !(await done()); n++) await page.clock.runFor(1500);
  };
  await boot(page, 'servers/00000000-0007-4000-8000-000000000002?module=server');
  await page.getByTestId('field-name').fill('hosting.example.ch · Hosting');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').last()).toBeVisible();
  await page.goto('/#/instances/new?module=server');
  await selectOption(page, 'field-application', 'WordPress');
  await page.getByTestId('field-name').fill('Gasthof Adler');
  await page.getByTestId('field-domain').fill('adler.example.ch');
  await selectOption(page, 'field-server', 'hosting.example.ch · Hosting');
  await page.getByTestId('editor-save').click();
  const card = page.getByTestId('site-brief');
  const open = card.getByTestId('generation-open');
  const blocker = card.getByTestId('generation-blocker');
  await expect(blocker).toContainText('noch nicht angelegt');
  await page.getByTestId('instance-provision').click();
  await rush(async () => ((await blocker.textContent()) ?? '').includes('Beschreibung'));
  await expect(blocker).toContainText('Zuerst eine Beschreibung');
  await card.getByRole('textbox', { name: 'Beschreibung', exact: true }).fill('Gasthof mit Zimmern und regionaler Küche.');
  await page.getByTestId('field-name').fill('Gasthof Adler AG');
  await page.getByTestId('editor-save').click();
  await expect(blocker).toContainText('Claude ist noch nicht eingerichtet');
  await blocker.getByRole('button').click();
  const set = page.getByTestId('claude-settings');
  await set.getByTestId('claude-enabled').click();
  await set.getByTestId('claude-api-key').fill('sk-ant-test-nicht-echt-0123456789');
  await set.getByTestId('claude-terms-accept').click();
  await set.getByTestId('claude-save').click();
  await expect(set.getByTestId('claude-terms')).toContainText('Testbenutzer');
  await set.getByTestId('claude-check').press('Escape');
  await expect(set).toHaveCount(0);
  // erste Version: von Hand angelegte Seiten bleiben ebenfalls
  await open.click();
  const dlg = page.getByTestId('generate-dialog');
  const overwrite = dlg.getByRole('checkbox', { name: 'Auch Seiten ersetzen, die in WP-Admin geändert wurden' });
  await expect(dlg).toContainText('Live ändert sich nichts');
  await expect(overwrite).not.toBeChecked();
  await dlg.getByTestId('generation-start').click();
  const run = card.getByTestId('generation');
  const finished = async () => (await run.getAttribute('data-state')) === 'succeeded';
  await rush(finished);
  await expect(run).toHaveAttribute('data-state', 'succeeded');
  await expect(run.getByTestId('generation-done')).toContainText('Version 1 liegt auf adler-example-ch.');
  if (process.env.SHOT) await card.screenshot({ path: `${process.env.SHOT}-karte.png` });
  // zweite Version: Ersetzen nur auf ausdrückliche Wahl
  await open.click();
  await expect(overwrite).not.toBeChecked();
  if (process.env.SHOT) await dlg.screenshot({ path: `${process.env.SHOT}-dialog.png` });
  await dlg.getByTestId('generation-overwrite').click();
  await expect(overwrite).toBeChecked();
  await dlg.getByTestId('generation-start').click();
  await expect(run).toHaveAttribute('data-state', 'running');
  await rush(finished);
  await expect(run.getByTestId('generation-done')).toContainText('Version 2');
  // vorherige Fassung: Seiteninhalte nur auf Wunsch
  await page.getByRole('button', { name: 'Rollback' }).click();
  const back = page.getByTestId('instance-rollback-dialog');
  await expect(back.getByRole('checkbox')).not.toBeChecked();
  if (process.env.SHOT) await back.screenshot({ path: `${process.env.SHOT}-zurueck.png` });
  await back.getByTestId('instance-rollback-pages').click();
  await back.getByTestId('instance-rollback-run').click();
  await expect(back).toHaveCount(0);
});
