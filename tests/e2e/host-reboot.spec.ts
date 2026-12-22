import { expect, test } from '@playwright/test';
import { BACKEND, boot, waitList } from './helpers';

/**
 * Hosting-Server neu starten (Reiny 22.12.2026): derselbe Knopf wie am CMX-Server, aber nur dieser. Der Testserver hat
 * kein Termix, darum liefert der Test Status und Auftrag; der Ablauf selbst ist in tests/server/host-reboot.test.ts geprüft.
 */
test('Hosting-Server: Knopf „Server neu starten“ mit Rückfrage, keine anderen Reparaturen', async ({ page }) => {
  test.skip(!BACKEND, 'nur gegen das Backend (Antworten werden ersetzt)');
  const runs: unknown[] = [];
  await page.route(/\/api\/v1\/servers\/[^/]+\/security$/, async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, json: { ...(await res.json()), own: false, checkedAt: '2026-11-26T08:55:00.000Z', caddy: 'active', coraza: 'installed', geoip: 'installed', cmxLayout: 'writable', crowdsec: 'inactive', crowdsecBouncers: 1, wazuh: 'active', wazuhConnection: 'connected', wazuhFim: 'enabled', firewall: 'active', sshPasswordAuth: 'no', sshRootLogin: 'no', securityUpdates: 0, rebootRequired: true, sudo: true } });
  });
  await page.route(/\/api\/v1\/servers\/[^/]+\/host-actions$/, async (r) => {
    const run = { id: '1', action: 'reboot', label: 'Server neu starten', state: 'running', requestedAt: '2026-11-26T09:00:00.000Z', finishedAt: null, actorName: 'Toni Fischer', output: '' };
    if (r.request().method() === 'POST') {
      expect(r.request().postDataJSON()).toEqual({ action: 'reboot' });
      runs.push(run);
      return r.fulfill({ json: run });
    }
    return r.fulfill({ json: { available: true, reason: null, kinds: ['reboot'], runs } });
  });
  await boot(page, 'servers?module=server');
  await waitList(page);
  await page.getByText('Bergwerk Apps', { exact: true }).first().click();
  const card = page.getByTestId('host-security');
  await expect(card.getByTestId('host-issue-crowdsec')).toBeVisible();
  await expect(card.getByTestId('host-fix-crowdsec_start')).toHaveCount(0);
  await expect(card.getByTestId('host-repairs')).toHaveCount(0);
  await card.getByTestId('host-fix-reboot').click();
  const dlg = page.getByTestId('host-action-confirm');
  await expect(dlg).toContainText('Die Websites auf diesem Server sind dann einige Minuten nicht erreichbar.');
  await expect(dlg).not.toContainText('CMX One ist dann');
  if (process.env.CMX_SHOT) {
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.CMX_SHOT}/dialog.png` });
  }
  await page.getByTestId('host-action-run').click();
  await expect(card.getByTestId('host-repair-runs')).toContainText('Server neu starten');
  await expect(card.getByTestId('host-fix-reboot')).toBeDisabled();
  await expect(card.getByTestId('host-fix-doctor')).toHaveCount(0);
  if (process.env.CMX_SHOT) await card.screenshot({ path: `${process.env.CMX_SHOT}/karte.png` });
});
