import { expect, test } from '@playwright/test';
import { BACKEND, boot } from './helpers';

/** Phase 6 (G25): Termine mit dem eigenen Stalwart-Kalender abgleichen (Mock: simuliert; Backend: lokaler CalDAV-Ersatz, nie externe Dienste). */
const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');

test('Kalender-Abgleich: Einrichtung unter Einstellungen → Kalender, Abgleich und Konfliktentscheid im Termin', async ({ page }) => {
  const dav = BACKEND ? await (await import('../server/fake-carddav')).startFakeCalDav() : null;
  try {
    await boot(page, 'calendar?module=projects');
    await page.getByTestId('open-settings').click();
    await expect(page.getByTestId('settings-dialog').getByRole('tab', { name: 'Kalender' })).toBeVisible();
    const item = page.getByTestId('cal-sync-item');
    await expect(item).toContainText('Nicht eingerichtet');
    await item.getByTestId('cal-sync-setup').click();
    const sd = page.getByTestId('cal-sync-dialog');
    // nur https (Ausnahme: lokaler Testdienst im Backend-Lauf)
    await sd.getByTestId('cal-sync-url').fill('http://mail.example.invalid/dav/cal/anna/default/');
    await sd.getByLabel('Benutzername').fill('anna@example.invalid');
    await sd.getByTestId('cal-sync-password').fill('app-passwort');
    if (!BACKEND) {
      await sd.getByTestId('cal-sync-save').click();
      await expect(sd).toContainText('Nur verschlüsselte Verbindungen (https://) sind erlaubt.');
    }
    await sd.getByTestId('cal-sync-url').fill(dav?.url ?? 'https://mail.example.invalid/dav/cal/anna/default/');
    await sd.getByTestId('cal-sync-save').click();
    await expect(sd).toHaveCount(0);
    await expect(item).toContainText('Noch nicht abgeglichen');
    await item.getByTestId('cal-sync-test').click();
    await expect(page.getByText('Verbindung in Ordnung').first()).toBeVisible();
    // Backend: neuer Eintrag im Kalender (in drei Tagen, 09:00–10:00 Zürcher Zeit im Winter)
    const day = ymd(new Date(Date.now() + 3 * 86_400_000));
    dav?.put('zahnarzt.ics', `BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//Stalwart//DE\nBEGIN:VEVENT\nUID:stalwart-e2e-1\nDTSTART;TZID=Europe/Zurich:${day}T090000\nDTEND;TZID=Europe/Zurich:${day}T100000\nSUMMARY:Zahnarzt\nEND:VEVENT\nEND:VCALENDAR\n`);
    await item.getByTestId('cal-sync-run').click();
    await expect(page.getByText('Abgleich ausgeführt').first()).toBeVisible();
    await expect(item).toContainText(BACKEND ? '1 übernommen' : 'Simulation');
    await expect(page.locator('[data-slot="toast"]')).toHaveCount(0, { timeout: 20_000 }); // Meldungen verdecken sonst „Schliessen“ (22.12.2026)
    await page.getByRole('button', { name: 'Schliessen' }).last().click();
    if (!dav) return;

    // Backend: Termin aus dem Kalender, beidseitig geändert → Konflikt im Termin, Entscheid „Kalender-Stand übernehmen“
    const list = await (await page.request.get('/api/v1/appointments?page=1&pageSize=5&search=Zahnarzt')).json();
    const id = list.items[0].id as string;
    await page.goto(`/#/appointments/${id}?module=projects`);
    await expect(page.getByTestId('appt-sync-state')).toContainText('Abgeglichen');
    await page.getByTestId('appt-title').fill('Zahnarzt (CMX)');
    await page.getByTestId('editor-save').click();
    await expect(page.getByText('Gespeichert').first()).toBeVisible();
    await expect(page.getByTestId('appt-sync-state')).toContainText('Wird übertragen');
    dav.put('zahnarzt.ics', dav.cards.get('zahnarzt.ics')!.card.replace('SUMMARY:Zahnarzt', 'SUMMARY:Zahnarzt (Kalender)'));
    await page.getByTestId('open-settings').click();
    await item.getByTestId('cal-sync-run').click();
    await expect(item).toContainText('1 Konflikt');
    await expect(page.locator('[data-slot="toast"]')).toHaveCount(0, { timeout: 20_000 }); // Meldungen verdecken sonst „Schliessen“ (22.12.2026)
    await page.getByRole('button', { name: 'Schliessen' }).last().click();
    await page.reload();
    const conflict = page.getByTestId('appt-sync-conflict');
    await expect(conflict.getByTestId('appt-sync-local')).toContainText('Zahnarzt (CMX)');
    await expect(conflict.getByTestId('appt-sync-remote')).toContainText('Zahnarzt (Kalender)');
    await expect(page.getByTestId('appt-sync-state')).toContainText('Konflikt');
    await conflict.getByTestId('appt-sync-take-remote').click();
    await expect(conflict).toHaveCount(0);
    await expect(page.getByTestId('appt-title')).toHaveValue('Zahnarzt (Kalender)');
    await expect(page.getByTestId('appt-sync-state')).toContainText('Abgeglichen');
  } finally {
    await dav?.close();
  }
});
