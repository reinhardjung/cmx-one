import { expect, test } from '@playwright/test';
import { sid } from '@cmx/fixtures';
import { boot, mockOnly } from './helpers';

/**
 * Geräte-Überwachung pro Kunde (FleetDM, 20.12.2026), Frontend Edition mit Testgeräten: Karte „Geräte (Fleet)“ im Kontakt
 * (Seriennummer aus dem Inventar), Liste „Nicht zugeordnet“ unter Monitor → FleetDM mit Zuweisung, Entfernen am Kontakt.
 */
test.describe('Geräte pro Kunde (FleetDM)', () => {
  test.beforeEach(() => mockOnly());

  test('Kontakt zeigt seine Geräte; Gerät ohne Treffer im Monitor zuweisen und am Kontakt wieder entfernen', async ({ page }) => {
    // Toni Fischer hat das Inventar-Notebook SN-T14-0001 → Fleet-Gerät „Toni ThinkPad“
    await boot(page, `contacts/${sid(3, 6)}?module=start`);
    const card = page.getByTestId('contact-fleet');
    await expect(card.getByTestId('contact-fleet-host')).toHaveCount(1);
    await expect(card).toContainText('Toni ThinkPad');
    await expect(card).toContainText('4 Schwachstellen · 1 Richtlinie nicht erfüllt');
    await expect(card).toContainText('Online');
    // über die Seriennummer zugeordnet: nicht von Hand entfernbar
    await expect(card.getByTestId('contact-fleet-unassign')).toHaveCount(0);

    // Kontakt ohne Geräte: keine Karte
    await page.goto(`/#/contacts/${sid(3, 2)}?module=start`);
    await expect(page.getByRole('heading', { name: /Berger/ }).first()).toBeVisible();
    await expect(page.getByTestId('contact-fleet')).toHaveCount(0);

    await page.goto('/#/monitoring/fleet?module=monitoring');
    await expect(page.getByTestId('monitor-facts')).toContainText('Nicht zugeordnet');
    const table = page.getByTestId('monitor-table').filter({ hasText: 'Nicht zugeordnet' });
    await expect(table.locator('tbody tr')).toHaveCount(2);
    const row = table.locator('tbody tr').filter({ hasText: 'MacBook Empfang' });
    await row.getByTestId('monitor-assign').getByRole('combobox').click();
    await page.keyboard.type('Berger');
    await page.getByRole('option', { name: /Berger/ }).first().click();
    await expect(table.locator('tbody tr')).toHaveCount(1);
    await expect(table).not.toContainText('MacBook Empfang');

    await page.goto(`/#/contacts/${sid(3, 2)}?module=start`);
    const kim = page.getByTestId('contact-fleet');
    await expect(kim).toContainText('MacBook Empfang');
    await expect(kim).toContainText('Offline');
    await kim.getByTestId('contact-fleet-unassign').click();
    await expect(page.getByTestId('contact-fleet')).toHaveCount(0);
  });
});
