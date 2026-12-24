import { expect, test } from '@playwright/test';
import { BACKEND, boot, mockOnly } from './helpers';

/** WebScan (24.12.2026, Regel 123): eigene Seite unter System, ohne Bezug zu Kontakten */
test('WebScan: Formular, Pflichtangaben und Hinweis auf den eigenen Scanner', async ({ page }) => {
  await boot(page, 'webscan?module=system');
  await expect(page.getByRole('navigation', { name: 'System Navigation' }).getByRole('link', { name: 'WebScan' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('Noch keine Berichte')).toBeVisible();
  await expect(page.getByTestId('webscan-own-hint')).toBeVisible();
  await expect(page.getByTestId('webscan-check')).toBeDisabled();
  await page.getByLabel('Name', { exact: true }).fill('Muster AG');
  await expect(page.getByTestId('webscan-check')).toBeDisabled();
  await page.getByLabel('Domain').fill('https://muster.ch');
  await page.getByTestId('webscan-check').click();
  await expect(page.getByText(BACKEND ? /ohne https:\/\// : /nur mit dem echten Server/).first()).toBeVisible();
});

test('WebScan: nicht ohne Administrationsrecht', async ({ page }) => {
  mockOnly();
  await boot(page, 'webscan?module=system', { role: 'member' });
  await expect(page.getByText('diesen Bereich')).toBeVisible();
  await expect(page.getByTestId('page-webscan')).toHaveCount(0);
});

test('WebScan: Scanner wählen, Adresse bestätigen, Fortschritt, Bericht, erneut scannen', async ({ page }) => {
  test.skip(!BACKEND, 'braucht die HTTP-Schnittstelle');
  const run = { id: 'r1', name: 'Muster AG', serverId: 's1', scanner: 'Scanner', targets: ['203.0.113.10'], domains: ['muster.ch'], state: 'running', step: '203.0.113.10: alle 65535 TCP-Ports …', error: null, startedAt: '2026-12-24T01:00:00Z', finishedAt: null, actorName: 'Toni Fischer', reportFile: null, dataFile: null, ports: 0, findings: 0, urgent: 0, blocked: false };
  let runs: unknown[] = [];
  let started: unknown;
  await page.route('**/api/v1/webscan', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { runs, servers: [{ id: 's1', name: 'Scanner' }] } });
    started = route.request().postDataJSON();
    runs = [run];
    return route.fulfill({ json: run });
  });
  await page.route('**/api/v1/webscan/check', (route) => route.fulfill({ json: { scannerIp: '198.51.100.9', targets: [{ ip: '203.0.113.10', hostname: 'host.example', owner: 'Provider AG', country: 'CH' }] } }));
  await boot(page, 'webscan?module=system');
  // der einzige eingebundene Scanner ist vorgewählt
  await expect(page.getByTestId('webscan-own-hint')).toHaveCount(0);
  // im Feld steht zuerst der Link „Neuer Scanner“, darum hier ohne selectOption
  const choose = async (label: string) => {
    await page.getByTestId('webscan-scanner').getByRole('button', { name: /Scannen von/ }).click();
    await page.getByRole('option', { name: label, exact: true }).click();
  };
  await choose('CMX One (dieser Server)');
  await expect(page.getByTestId('webscan-own-hint')).toBeVisible();
  await choose('Scanner');
  // neuen Scanner einbinden: IP und Kennwort, Fingerabdruck bestätigen
  await page.route('**/api/v1/webscan/scanner', (route) => route.fulfill({ json: route.request().postDataJSON().fingerprint ? { state: 'ready', serverId: 's1' } : { state: 'confirm', fingerprint: 'SHA256:abc' } }));
  await page.getByTestId('webscan-add-scanner').click();
  const dialog = page.getByTestId('webscan-scanner-dialog');
  await dialog.getByLabel('IP-Adresse').fill('198.51.100.9');
  await dialog.getByLabel('Kennwort', { exact: true }).fill('geheim');
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/ws4.png' });
  await page.getByTestId('webscan-scanner-run').click();
  await expect(page.getByTestId('webscan-fingerprint')).toHaveText('SHA256:abc');
  await page.getByTestId('webscan-scanner-run').click();
  await expect(dialog).toHaveCount(0);
  await page.getByLabel('Name', { exact: true }).fill('Muster AG');
  await page.getByLabel('Öffentliche IP oder Hostname').fill('203.0.113.10');
  await page.getByLabel('Domain').fill('muster.ch');
  await page.getByTestId('webscan-check').click();
  await expect(page.getByTestId('webscan-confirm')).toContainText('Gehört diese Adresse zu Muster AG?');
  await expect(page.getByTestId('webscan-confirm')).toContainText('198.51.100.9');
  // geänderte Eingabe verlangt eine neue Prüfung
  await page.getByLabel('Domain').fill('muster.example');
  await expect(page.getByTestId('webscan-start')).toHaveCount(0);
  await page.getByTestId('webscan-check').click();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/ws1.png' });
  await page.getByTestId('webscan-start').click();
  await expect(page.getByTestId('webscan-running')).toContainText('alle 65535 TCP-Ports');
  expect(started).toEqual({ name: 'Muster AG', serverId: 's1', targets: ['203.0.113.10'], domains: ['muster.example'], confirmed: ['203.0.113.10'] });
  const done = { ...run, state: 'succeeded', step: '', finishedAt: '2026-12-24T01:20:00Z', ports: 4, findings: 3, urgent: 1, reportFile: { id: 'f1', name: 'WebScan Muster AG.pdf' }, dataFile: { id: 'f2', name: 'WebScan Muster AG.zip' } };
  runs = [done, { ...done, id: 'r2', blocked: true, urgent: 0 }, { ...done, id: 'r3', state: 'failed', error: 'Der Scanner ist nicht erreichbar.', reportFile: null, dataFile: null, urgent: 0 }];
  await expect(page.getByTestId('webscan-run')).toHaveCount(3);
  await expect(page.getByTestId('webscan-run').nth(0)).toContainText('1 dringend');
  await expect(page.getByTestId('webscan-run').nth(1)).toContainText('vermutlich gesperrt');
  await expect(page.getByTestId('webscan-run').nth(2)).toContainText('Der Scanner ist nicht erreichbar.');
  if (process.env.SHOT) {
    await page.screenshot({ path: '/tmp/ws2.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: '/tmp/ws3.png' });
  }
  await page.getByLabel('Name', { exact: true }).fill('');
  await page.getByTestId('webscan-again').first().click();
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Muster AG');
  await expect(page.getByLabel('Domain')).toHaveValue('muster.ch');
});
