import { expect, test, type Page } from '@playwright/test';
import { BACKEND, boot, mockOnly, selectOption } from './helpers';

const target = (page: Page) => page.getByTestId('webscan-target').getByRole('combobox');
/** nicht eingetragener Name: einfach eintippen und das Feld verlassen */
async function typeName(page: Page, name: string) {
  await target(page).fill(name);
  await target(page).press('Tab');
  await expect(page.getByTestId('webscan-target').getByTestId('creatable-value')).toHaveText(name);
}

/** WebScan (24.12.2026, Regel 123): eigene Seite unter System; Ziel ist ein eingetragener Server oder ein freier Name */
test('WebScan: Formular, Pflichtangaben und Hinweis auf den eigenen Scanner', async ({ page }) => {
  await boot(page, 'webscan?module=system');
  await expect(page.getByRole('navigation', { name: 'System Navigation' }).getByRole('link', { name: 'WebScan' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('Noch keine Berichte')).toBeVisible();
  await expect(page.getByTestId('webscan-own-hint')).toBeVisible();
  await expect(page.getByTestId('webscan-check')).toBeDisabled();
  await typeName(page, 'Muster AG');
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
  const run = { id: 'r1', name: 'Muster AG', targetServerId: null, serverId: 's1', scanner: 'Scanner', targets: ['203.0.113.10'], domains: ['muster.ch'], state: 'running', step: '203.0.113.10: alle 65535 TCP-Ports …', error: null, startedAt: '2026-12-24T01:00:00Z', finishedAt: null, actorName: 'Toni Fischer', reportFile: null, dataFile: null, ports: 0, findings: 0, urgent: 0, blocked: false, contactId: null, customer: '', consent: null, articleId: null, variantId: null, receipt: null, log: [] };
  let runs: unknown[] = [];
  let started: unknown;
  await page.route('**/api/v1/webscan', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { runs, consents: [], servers: [{ id: 's1', name: 'Scanner' }], pending: [{ id: 's2', name: 'Scanner Bern', ipAddress: '198.51.100.20' }], publicKey: 'ssh-ed25519 AAAATEST cmx', candidates: [{ id: 's1', name: 'Scanner', external: false, self: false, contactId: null, target: '198.51.100.9', domains: [] }] } });
    started = route.request().postDataJSON();
    runs = [run];
    return route.fulfill({ json: run });
  });
  await page.route('**/api/v1/webscan/check', (route) => route.fulfill({ json: { consentNeeded: false, consent: null, scannerIp: '198.51.100.9', targets: [{ ip: '203.0.113.10', hostname: 'host.example', owner: 'Provider AG', country: 'CH' }] } }));
  await boot(page, 'webscan?module=system');
  // der einzige eingebundene Scanner ist vorgewählt
  await expect(page.getByTestId('webscan-own-hint')).toHaveCount(0);
  const choose = async (label: string) => {
    await page.getByTestId('webscan-scanner').getByRole('combobox').click();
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
  // der Terminal-Weg ist nur aufklappbar
  await expect(dialog).toContainText('198.51.100.9');
  await expect(page.getByTestId('webscan-fingerprint')).toBeHidden();
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/scan-a.png' });
  await dialog.getByText('Fingerabdruck genau vergleichen').click();
  await expect(page.getByTestId('webscan-fingerprint')).toHaveText('SHA256:abc');
  await page.getByTestId('webscan-scanner-run').click();
  await expect(dialog).toHaveCount(0);
  // eingetragener Server ohne Zugang: die Wahl führt mit Name und IP zum Verbinden, auch ohne Kennwort
  await choose('Scanner Bern (noch nicht verbunden)');
  await expect(dialog.getByLabel('IP-Adresse')).toHaveValue('198.51.100.20');
  await page.getByTestId('webscan-scanner-run').click();
  await expect(dialog).toContainText('Bitte das Kennwort eingeben.');
  await dialog.getByTestId('webscan-scanner-login').getByRole('combobox').click();
  await page.getByRole('option', { name: 'Mit SSH-Schlüssel' }).click();
  await expect(page.getByTestId('webscan-scanner-key')).toHaveText('ssh-ed25519 AAAATEST cmx');
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/scan-b.png' });
  const sent = page.waitForRequest('**/api/v1/webscan/scanner');
  await page.getByTestId('webscan-scanner-run').click();
  expect((await sent).postDataJSON()).toMatchObject({ ipAddress: '198.51.100.20', username: 'root', password: '' });
  await expect(dialog).toContainText('Ist das dein Server?');
  await dialog.getByRole('button', { name: 'Abbrechen' }).click();
  await expect(page.getByTestId('webscan-scanner')).toContainText('Scanner');
  // nie von dem Server aus, der geprüft wird
  await target(page).click();
  await page.getByTestId('webscan-target').getByRole('option', { name: /^Scanner/ }).click();
  await expect(page.getByLabel('Öffentliche IP oder Hostname')).toHaveValue('198.51.100.9');
  await expect(page.getByTestId('webscan-scanner')).toContainText('CMX One (dieser Server)');
  await typeName(page, 'Muster AG');
  await expect(page.getByLabel('Öffentliche IP oder Hostname')).toHaveValue('');
  await expect(page.getByTestId('webscan-scanner').getByTestId('creatable-value')).toHaveText('Scanner');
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
  expect(started).toEqual({ name: 'Muster AG', contactId: null, targetServerId: null, serverId: 's1', targets: ['203.0.113.10'], domains: ['muster.example'], confirmed: ['203.0.113.10'] });
  const done = { ...run, state: 'succeeded', step: '', finishedAt: '2026-12-24T01:20:00Z', ports: 4, findings: 3, urgent: 1, reportFile: { id: 'f1', name: 'WebScan Muster AG.pdf' }, dataFile: { id: 'f2', name: 'WebScan Muster AG.zip' } };
  runs = [done, { ...done, id: 'r2', blocked: true, urgent: 0 }, { ...done, id: 'r3', state: 'failed', error: 'Der Scanner ist nicht erreichbar.', reportFile: null, dataFile: null, urgent: 0 }];
  await page.getByTestId('webscan-customer-toggle').click();
  await expect(page.getByTestId('webscan-run')).toHaveCount(3);
  await expect(page.getByTestId('webscan-run').nth(0)).toContainText('1 dringend');
  await expect(page.getByTestId('webscan-run').nth(1)).toContainText('vermutlich gesperrt');
  await expect(page.getByTestId('webscan-run').nth(2)).toContainText('Der Scanner ist nicht erreichbar.');
  if (process.env.SHOT) {
    await page.screenshot({ path: '/tmp/ws2.png' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: '/tmp/ws3.png' });
  }
  await typeName(page, 'Andere AG');
  await page.getByTestId('webscan-again').first().click();
  await expect(page.getByTestId('webscan-target').getByTestId('creatable-value')).toHaveText('Muster AG');
  await expect(page.getByLabel('Domain')).toHaveValue('muster.ch');
});

test('WebScan: Kunde wählen, unterschreiben lassen, erst dann starten; Bericht senden und verrechnen', async ({ page }) => {
  test.skip(!BACKEND, 'braucht die HTTP-Schnittstelle');
  await page.clock.install();
  const now = '2026-12-28T10:00:00Z';
  const consent = { id: 'k1', scope: null as string | null, signer: '', signedAt: null as string | null, file: null as unknown, notify: null, contactId: '', customer: 'Atelier Nord GmbH', name: '', targetServerId: null, targets: [], domains: ['muster.ch'], url: 'http://localhost:5174/netscan/0b8f7c1e-1111-4222-8333-444455556666' as string | null };
  let consents: unknown[] = [];
  let runs: unknown[] = [];
  let started = 0;
  await page.route('**/api/v1/webscan', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { runs, consents, servers: [], pending: [], publicKey: '', candidates: [] } });
    started++;
    runs = [{ id: 'r1', name: 'Atelier Nord GmbH', targetServerId: null, serverId: null, scanner: 'CMX One (dieser Server)', targets: [], domains: ['muster.ch'], state: 'succeeded', step: '', error: null, startedAt: now, finishedAt: now, actorName: '', reportFile: { id: 'f1', name: 'WebScan.pdf' }, dataFile: null, ports: 0, findings: 3, urgent: 1, blocked: false, contactId: consent.contactId, customer: consent.customer, consent, articleId: null, variantId: null, receipt: null, log: [{ id: 'l1', at: now, text: 'Bericht geöffnet' }] }];
    return route.fulfill({ json: runs[0] });
  });
  await page.route('**/api/v1/webscan/check', (route) => route.fulfill({ json: { scannerIp: '198.51.100.7', targets: [], consentNeeded: true, consent: null } }));
  await page.route('**/api/v1/webscan/consents', (route) => {
    consent.contactId = route.request().postDataJSON().contactId;
    consents = [consent];
    return route.fulfill({ json: consent });
  });
  await page.route('**/api/v1/netscan/targets/*', (route) => route.fulfill({ json: { emails: [{ value: 'info@kunde.example', name: '' }], mobiles: [], invoice: true } }));
  await boot(page, 'webscan?module=system');
  await selectOption(page, 'webscan-contact', 'Atelier Nord');
  await page.getByLabel('Domain').fill('muster.ch');
  await page.getByTestId('webscan-check').click();
  await expect(page.getByTestId('webscan-start')).toHaveCount(0);
  await page.getByTestId('webscan-consent').click();
  const box = page.getByTestId('webscan-confirm');
  await expect(box).toContainText('Sobald er unterschrieben hat');
  await expect(page.getByTestId('webscan-start')).toBeDisabled();
  const mailed = page.waitForRequest('**/api/v1/webscan/consents/k1/send');
  await page.route('**/api/v1/webscan/consents/k1/send', (route) => route.fulfill({ status: 204 }));
  await box.getByTestId('webscan-consent-email').click();
  await page.getByRole('menuitem', { name: 'info@kunde.example' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Senden' }).click();
  expect((await mailed).postDataJSON()).toEqual({ via: 'email', to: 'info@kunde.example' });
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/wc1.png', fullPage: true });
  Object.assign(consent, { scope: 'always', signer: 'Mia Muster', signedAt: now, url: null, notify: 'info@kunde.example', file: { id: 'f9', name: 'Einverständnis.pdf' } });
  await page.clock.runFor(11_000);
  await expect(box).toContainText('Einverständnis von Mia Muster');
  await expect(box).toContainText('kurze Info an info@kunde.example');
  await expect(page.getByTestId('webscan-start')).toBeEnabled();
  await page.getByTestId('webscan-start').click();
  await expect(page.getByTestId('webscan-customer')).toContainText('Atelier Nord GmbH');
  expect(started).toBe(1);
  await page.getByTestId('webscan-customer-toggle').click();
  await expect(page.getByTestId('webscan-run')).toContainText('gilt auch für künftige Scans');
  await page.getByTestId('webscan-log').click();
  await expect(page.getByTestId('webscan-log')).toContainText('Bericht geöffnet');
  await expect(page.getByTestId('webscan-send-email')).toBeEnabled();
  await expect(page.getByTestId('webscan-send-sms')).toBeDisabled();
  if (process.env.SHOT) {
    await page.screenshot({ path: '/tmp/wc2.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: '/tmp/wc3.png', fullPage: true });
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  await page.route('**/api/v1/webscan/r1/receipt', (route) => route.fulfill({ json: { id: 'b1', number: 'R-1' } }));
  await page.getByTestId('webscan-receipt').click();
  await expect(page.getByTestId('webscan-receipt-create')).toBeDisabled();
  await page.getByTestId('webscan-article').getByRole('combobox').click();
  await page.getByRole('option').first().click();
  const billed = page.waitForRequest('**/api/v1/webscan/r1/receipt');
  await page.getByTestId('webscan-receipt-create').click();
  expect((await billed).postDataJSON()).toEqual({ articleId: expect.any(String), variantId: expect.any(String) });
});

test('WebScan: eingetragenen Server wählen, externen Server hinzufügen, „Extern“ in Liste und am Server', async ({ page }) => {
  await boot(page, 'webscan?module=system');
  // eingetragen: IP ausgefüllt, gefunden auch über die IP
  await target(page).fill('192.0.2.12');
  await page.getByRole('option', { name: /^Bergwerk Apps/ }).click();
  await expect(page.getByLabel('Öffentliche IP oder Hostname')).toHaveValue('192.0.2.12');
  await expect(page.getByText('Aus dem Eintrag übernommen, für diesen Scan änderbar.')).toBeVisible();
  if (process.env.SHOT) {
    await target(page).click();
    await page.screenshot({ path: '/tmp/ws5.png' });
  }
  // der eingetippte Text kommt in den Dialog mit
  await target(page).fill('Muster AG, Firewall');
  await page.getByRole('option', { name: 'Externen Server hinzufügen' }).click();
  const dlg = page.getByTestId('webscan-external-dialog');
  await expect(dlg.getByLabel('Name')).toHaveValue('Muster AG, Firewall');
  await dlg.getByLabel('Öffentliche IP').fill('192.0.2.12');
  await expect(dlg.getByText('Diese IP ist schon als „Bergwerk Apps“ eingetragen.')).toBeVisible();
  await dlg.getByLabel('Öffentliche IP').fill('203.0.113.10');
  await dlg.getByLabel('Domain').fill('https://Muster.ch/');
  await dlg.getByTestId('webscan-external-save').click();
  await expect(dlg).toHaveCount(0);
  await expect(page.getByTestId('webscan-target').getByTestId('creatable-value')).toHaveText('Muster AG, FirewallExtern');
  await expect(page.getByLabel('Domain')).toHaveValue('muster.ch');

  await page.goto('/#/servers?module=server');
  const row = page.getByRole('row').filter({ hasText: 'Muster AG, Firewall' });
  await expect(row).toContainText('Extern');
  await expect(row.getByTestId('status-menu')).toHaveCount(0);
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/ws6.png' });
  await row.getByText('Muster AG, Firewall').click();
  const ed = page.getByTestId('server-editor');
  await expect(ed.getByText('Nicht von CMX One verwaltet')).toBeVisible();
  await expect(ed.getByText('WebScan-Berichte')).toBeVisible();
  await expect(ed.getByText('Interne Notizen').first()).toBeVisible();
  for (const id of ['server-monitoring', 'field-sshPort', 'server-monitor', 'server-new-instance']) await expect(ed.getByTestId(id)).toHaveCount(0);
  await expect(ed.getByText('SSH', { exact: false })).toHaveCount(0);
  if (process.env.SHOT) await page.screenshot({ path: '/tmp/ws7.png', fullPage: true });
  await ed.getByTestId('server-webscan').click();
  await expect(page.getByLabel('Öffentliche IP oder Hostname')).toHaveValue('203.0.113.10');
  // zurück zum verwalteten Server
  await page.goBack();
  await ed.getByText('Externer Server', { exact: true }).click();
  await expect(ed.getByTestId('server-monitoring')).toBeVisible();
});
