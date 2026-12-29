import { expect, test } from '@playwright/test';
import { BACKEND, boot, mockOnly } from './helpers';

/** Regel 162: Klick auf eine PatchMon-Kachel zeigt die Server, die sie zählt, mit „Neu starten“ und „Updates installieren und neu starten“. */
test('Kachel öffnet die gefilterte Liste; Filter sichtbar, in der Adresse und entfernbar', async ({ page }) => {
  mockOnly();
  await boot(page, 'monitoring/patchmon?module=monitoring');
  await page.getByTestId('monitor-facts').getByRole('button', { name: /Neustart nötig/ }).first().click();
  await expect(page).toHaveURL(/tile=reboot/);
  await expect(page.getByTestId('tile-filter')).toContainText('Neustart nötig');
  await expect(page.getByTestId('patch-host')).toHaveCount(1);
  await expect(page.getByTestId('patch-host')).toContainText('web-02');
  // keine Knöpfe ohne Server, dafür der Grund
  await expect(page.getByTestId('patch-host-reason')).toBeVisible();
  await expect(page.getByTestId('patch-host-reboot')).toHaveCount(0);
  await page.getByTestId('tile-filter-clear').click();
  await expect(page).not.toHaveURL(/tile=/);
  await page.getByTestId('monitor-facts').getByRole('button', { name: /Updates gesamt/ }).first().click();
  await expect(page.getByTestId('patch-host')).toHaveCount(2);
});

const row = (name: string, patch: Record<string, unknown>) => ({
  health: patch.security ? 'warning' : 'ok',
  cells: { name, os: 'Ubuntu 24.04', updates: patch.updates, security: patch.security, since: '—', reboot: patch.reboot ? 'Ja' : 'Nein', seen: '29.12.2026, 06:00' },
  patch: { overdue: false, stale: false, server: null, reason: null, run: null, ...patch },
});

for (const phone of [false, true])
  test(`Knöpfe mit Rückfrage, Stand am Server${phone ? ' (iPhone)' : ''}`, async ({ page }) => {
    test.skip(!BACKEND, 'nur gegen das Backend (Antworten werden ersetzt, es gibt keinen echten Server)');
    if (phone) await page.setViewportSize({ width: 390, height: 844 });
    let run: Record<string, unknown> | null = null;
    const sent: unknown[] = [];
    await page.route(/\/api\/v1\/monitor\/sources\/patchmon$/, async (r) => {
      const res = await r.fetch();
      const json = await res.json();
      const facts = [
        { label: 'Hosts', value: '3', tile: 'hosts' },
        { label: 'Sicherheitsupdates', value: '6', health: 'warning', tile: 'security' },
        { label: 'Updates gesamt', value: '21', tile: 'updates' },
        { label: 'Neustart nötig', value: '1', health: 'warning', tile: 'reboot' },
      ];
      const rows = [
        row('web-01', { updates: 14, security: 4, reboot: true, server: { id: 's1', name: 'web-01', hostname: 'web-01.example.ch', own: false }, run }),
        row('cmx', { updates: 5, security: 2, reboot: false, server: { id: 's2', name: 'CMX One', hostname: 'one.example.ch', own: true } }),
        row('nas-alt', { updates: 2, security: 0, reboot: false, reason: 'Kein Server in CMX One hat den Namen oder Hostnamen «nas-alt».' }),
      ];
      await r.fulfill({ response: res, status: 200, json: { ...json, tile: { ...json.tile, health: 'warning', headline: '3 / 3 Hosts melden sich', note: null }, facts, tables: [{ title: 'Hosts', columns: [{ key: 'name', label: 'Host' }], rows, empty: '' }] } });
    });
    await page.route(/\/api\/v1\/servers\/s1\/host-actions$/, (r) => {
      sent.push(r.request().postDataJSON());
      run = { action: 'updates_reboot', label: 'Updates installieren und neu starten', state: 'running', requestedAt: '2026-11-26T09:00:00.000Z', finishedAt: null };
      return r.fulfill({ json: { id: '1', actorName: 'Toni Fischer', output: '', ...run } });
    });
    await boot(page, 'monitoring/patchmon?module=monitoring');
    await page.getByTestId('monitor-facts').getByRole('button', { name: /Updates gesamt/ }).first().click();
    const hosts = page.getByTestId('patch-host');
    await expect(hosts).toHaveCount(3);
    await expect(hosts.nth(2)).toContainText('Kein Server in CMX One');
    await expect(hosts.nth(2).getByTestId('patch-host-updates')).toHaveCount(0);
    for (const id of ['patch-host-reboot', 'patch-host-updates']) await expect(hosts.nth(0).getByTestId(id)).toBeInViewport({ ratio: 1 });
    const shot = async (n: string) => {
      if (!process.env.CMX_SHOT) return;
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${process.env.CMX_SHOT}/${phone ? 'iphone' : 'desktop'}-${n}.png` });
    };
    await shot('liste');
    await hosts.nth(1).getByTestId('patch-host-reboot').click();
    await expect(page.getByTestId('patch-confirm')).toContainText('one.example.ch');
    await expect(page.getByTestId('patch-confirm')).toContainText('CMX One');
    await page.getByRole('button', { name: 'Abbrechen' }).click();
    expect(sent).toEqual([]);
    await hosts.nth(0).getByTestId('patch-host-updates').click();
    const dlg = page.getByTestId('patch-confirm');
    await expect(dlg).toContainText('web-01.example.ch');
    await expect(dlg).toContainText('wird nicht neu gestartet');
    await shot('rueckfrage');
    await page.getByTestId('patch-confirm-run').click();
    await expect(hosts.nth(0).getByTestId('patch-host-run')).toContainText('Updates und Neustart');
    expect(sent).toEqual([{ action: 'updates_reboot' }]);
    await expect(hosts.nth(0).getByTestId('patch-host-reboot')).toBeDisabled();
  });
