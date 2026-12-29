import type { WebscanStatus } from '@cmx/contracts';
import { expect, test, type Page } from '@playwright/test';
import { BACKEND, boot, mockOnly, selectOption } from './helpers';

const SCANNER = { id: 's1', name: 'Scanner Contabo', ipAddress: '198.51.100.9', ready: true };
const NOW: WebscanStatus = { state: 'new', step: '', error: '', scanner: '', checked: null, consentNeeded: true, consent: null, report: null, data: null, receipt: null, ports: 0, findings: 0, urgent: 0, blocked: false, log: [] };
const LINK = { id: 'k1', scope: null, signer: '', signedAt: null, file: null, notify: null, seenIp: null, url: 'http://localhost:5174/netscan/0b8f7c1e-1111-4222-8333-444455556666' };
const ip = (page: Page) => page.getByLabel('Öffentliche IP des Routers');
const domain = (page: Page) => page.getByLabel('Domain');
const contact = (page: Page) => page.getByTestId('field-contact').getByTestId('creatable-value');
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) await page.screenshot({ path: `/tmp/shot/${name}.png` });
};

/** Prüfen, Unterschrift und Scan brauchen einen echten Scanner: Hier antwortet der Test, die Einträge selbst sind echt */
async function fakeScans(page: Page, st: { now: Partial<WebscanStatus>; scanner?: unknown }, on: Partial<Record<'check' | 'start' | 'consent' | 'send', () => void>> = {}) {
  await page.route('**/api/v1/webscan/setup', (r) => r.fulfill({ json: { scanner: st.scanner === undefined ? SCANNER : st.scanner, publicKey: 'ssh-ed25519 AAAATEST cmx' } }));
  await page.route('**/api/v1/netscan/targets/*', (r) => r.fulfill({ json: { emails: [{ value: 'info@kunde.example', name: '' }], mobiles: [], invoice: true } }));
  await page.route(/\/api\/v1\/webscans\/[^/]+\/(status|check|start|consent|send)$/, (r) => {
    on[r.request().url().split('/').pop() as 'check']?.();
    return r.fulfill({ json: { ...NOW, ...st.now } });
  });
}

test('WebScan: Liste mit „+“ wie NetScan; ohne Scanner kein Scan, nur „Scanner verbinden“', async ({ page }) => {
  await boot(page, 'webscan?module=system');
  await expect(page.getByRole('navigation', { name: 'System Navigation' }).getByRole('link', { name: 'WebScan' })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByText('Noch keine WebScans.')).toBeVisible();
  await expect(page.getByTestId('webscan-no-scanner')).toContainText('nie über CMX One selbst');
  await page.getByTestId('page-add').click();
  await expect(page.getByTestId('webscan-editor')).toBeVisible();
  await selectOption(page, 'field-contact', 'Atelier Nord');
  await domain(page).fill('muster.ch');
  await expect(page.getByTestId('webscan-check')).toBeDisabled();
  // anlegen geht trotzdem
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/webscan\/[0-9a-f-]{36}/);
  await expect(page.getByRole('heading', { name: /WebScan Atelier Nord/ })).toBeVisible();
  await page.getByTestId('webscan-add-scanner').click();
  await expect(page.getByTestId('webscan-scanner-dialog').getByRole('heading', { name: 'Scanner verbinden' })).toBeVisible();
});

test('WebScan: nicht ohne Administrationsrecht', async ({ page }) => {
  mockOnly();
  for (const path of ['webscan', 'webscan/new']) {
    await boot(page, `${path}?module=system`, { role: 'member' });
    await expect(page.getByText('diesen Bereich')).toBeVisible();
    await expect(page.getByTestId('page-webscan').or(page.getByTestId('webscan-editor'))).toHaveCount(0);
  }
});

test('WebScan: Scanner neu verbinden, wenn der Zugang fehlt', async ({ page }) => {
  test.skip(!BACKEND, 'braucht die HTTP-Schnittstelle');
  const st = { now: {}, scanner: { ...SCANNER, ready: false } };
  await fakeScans(page, st);
  await boot(page, 'webscan?module=system');
  await expect(page.getByTestId('webscan-no-scanner')).toContainText('keinen Zugang mehr zum Scanner „Scanner Contabo“');
  await page.route('**/api/v1/webscan/scanner', (route) => {
    const ready = !!route.request().postDataJSON().fingerprint;
    if (ready) st.scanner = SCANNER;
    return route.fulfill({ json: ready ? { state: 'ready', serverId: 's1' } : { state: 'confirm', fingerprint: 'SHA256:abc' } });
  });
  await page.getByTestId('webscan-add-scanner').click();
  const dialog = page.getByTestId('webscan-scanner-dialog');
  await expect(dialog.getByLabel('IP-Adresse')).toHaveValue('198.51.100.9');
  await page.getByTestId('webscan-scanner-run').click();
  await expect(dialog).toContainText('Bitte das Kennwort eingeben.');
  await dialog.getByTestId('webscan-scanner-login').getByRole('combobox').click();
  await page.getByRole('option', { name: 'Mit SSH-Schlüssel' }).click();
  await expect(page.getByTestId('webscan-scanner-key')).toHaveText('ssh-ed25519 AAAATEST cmx');
  const sent = page.waitForRequest('**/api/v1/webscan/scanner');
  await page.getByTestId('webscan-scanner-run').click();
  expect((await sent).postDataJSON()).toMatchObject({ ipAddress: '198.51.100.9', username: 'root', password: '' });
  // der Terminal-Weg ist nur aufklappbar
  await expect(dialog).toContainText('Ist das dein Server?');
  await expect(page.getByTestId('webscan-fingerprint')).toBeHidden();
  await dialog.getByText('Fingerabdruck genau vergleichen').click();
  await expect(page.getByTestId('webscan-fingerprint')).toHaveText('SHA256:abc');
  await page.getByTestId('webscan-scanner-run').click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('webscan-scanner')).toContainText('Gescannt wird über „Scanner Contabo“ (198.51.100.9).');
});

test('WebScan: anlegen, prüfen, unterschreiben lassen, warten, Bericht senden und verrechnen; beim nächsten Mal ausgefüllt', async ({ page }) => {
  test.skip(!BACKEND, 'braucht die HTTP-Schnittstelle');
  await page.clock.install();
  const st: { now: Partial<WebscanStatus> } = { now: {} };
  const did: string[] = [];
  const at = '2026-12-29T21:00:00Z';
  await fakeScans(page, st, {
    check: () => (did.push('check'), (st.now = { checked: [{ ip: '203.0.113.10', hostname: 'host.example', owner: 'Provider AG', country: 'CH' }], consent: { ...LINK } })),
    consent: () => did.push('consent'),
    start: () => (did.push('start'), (st.now = { ...st.now, state: 'waiting', checked: null, log: [{ id: 'l1', at, text: 'Wartet auf einen anderen Scan und startet von selbst' }] })),
    send: () => did.push('send'),
  });
  await boot(page, 'webscan/new?module=system');
  await expect(page.getByTestId('webscan-check')).toBeDisabled();
  await domain(page).fill('muster.ch');
  await selectOption(page, 'field-contact', 'Atelier Nord');
  // von Hand Eingetragenes bleibt bei der Wahl des Kontakts
  await expect(domain(page)).toHaveValue('muster.ch');
  await ip(page).fill('203.0.113.10');
  await page.getByTestId('webscan-article').getByRole('combobox').click();
  await page.getByRole('option').first().click();
  // Prüfen speichert zuerst; danach steht der Link für die Unterschrift da
  await page.getByTestId('webscan-check').click();
  await expect(page).toHaveURL(/webscan\/[0-9a-f-]{36}/);
  await expect(page.getByTestId('webscan-checked')).toContainText('203.0.113.10 host.example · Provider AG · CH');
  await expect(page.getByTestId('webscan-checked')).toContainText('198.51.100.9');
  await expect(page.getByTestId('webscan-link').or(page.getByLabel('Link für den Kunden')).first()).toHaveValue(LINK.url);
  await expect(page.getByTestId('webscan-start')).toBeDisabled();
  await shot(page, 'webscan-pruefen');
  // geänderte Angaben verlangen eine neue Prüfung
  await domain(page).fill('muster.example');
  await expect(page.getByTestId('webscan-start')).toHaveCount(0);
  await domain(page).fill('muster.ch');
  await page.getByTestId('webscan-consent-email').click();
  await page.getByRole('menuitem', { name: 'info@kunde.example' }).click();
  await page.getByTestId('confirm-ok').click();
  await expect.poll(() => did).toEqual(['check', 'consent']);
  // der Kunde hat den Link geöffnet: seine IP nur als Vorschlag
  st.now = { ...st.now, consent: { ...LINK, seenIp: '203.0.113.50' } };
  await page.clock.runFor(11_000);
  await expect(page.getByTestId('webscan-seen-ip')).toContainText('203.0.113.50');
  await shot(page, 'webscan-ip-vorschlag');
  await page.getByTestId('webscan-seen-ip-use').click();
  await expect(ip(page)).toHaveValue('203.0.113.10, 203.0.113.50');
  await expect(page.getByTestId('webscan-start')).toHaveCount(0);
  await page.getByTestId('webscan-check').click();
  await expect(page.getByTestId('webscan-start')).toBeDisabled();
  // unterschrieben: Der Knopf wird von selbst frei
  st.now = { ...st.now, consent: { ...LINK, url: null, signer: 'Mia Muster', signedAt: at, scope: 'always' } };
  await page.clock.runFor(11_000);
  await expect(page.getByTestId('scan-consent')).toContainText('Einverständnis von Mia Muster');
  await page.getByTestId('webscan-start').click();
  await expect(page.getByTestId('webscan-waiting')).toContainText('Höchstens drei laufen gleichzeitig');
  await expect(page.getByTestId('webscan-state')).toHaveText('Wartet');
  await expect(ip(page)).toBeDisabled();
  st.now = { ...st.now, state: 'running', step: '203.0.113.10: alle 65535 TCP-Ports …' };
  await page.clock.runFor(4000);
  await expect(page.getByTestId('webscan-running')).toContainText('alle 65535 TCP-Ports');
  await shot(page, 'webscan-laeuft');
  st.now = {
    ...st.now, state: 'done', step: '', ports: 4, findings: 3, urgent: 1, blocked: true, report: { id: 'f1', name: 'WebScan Atelier Nord GmbH 2026-12-29.pdf' }, data: { id: 'f2', name: 'WebScan Atelier Nord GmbH 2026-12-29.zip' },
    log: [{ id: 'l5', at, text: 'Bericht erstellt: 4 offene Ports, 3 Hinweise' }, { id: 'l4', at, text: 'Scan gestartet über „Scanner Contabo“' }, { id: 'l3', at, text: 'Einverständnis unterschrieben von Mia Muster, auch für künftige Scans' }, { id: 'l2', at, text: 'Link für die Unterschrift per E-Mail an info@kunde.example verschickt' }],
  };
  await page.clock.runFor(4000);
  await expect(page.getByTestId('webscan-result')).toContainText('4 offene Ports, 3 Hinweise');
  await expect(page.getByTestId('webscan-result')).toContainText('1 dringend');
  await expect(page.getByTestId('webscan-result')).toContainText('vermutlich gesperrt');
  await expect(page.getByTestId('webscan-files')).toContainText('.zip');
  await expect(page.getByTestId('webscan-log')).toContainText('Bericht erstellt');
  // rechte Spalte wie bei NetScan
  await expect(page.getByTestId('webscan-editor').locator('h2, h3').filter({ hasText: /^(Zuständig|Kontakt|Verrechnung|Dateien)$/ })).toHaveText(['Zuständig', 'Kontakt', 'Verrechnung', 'Dateien']);
  await shot(page, 'webscan-fertig');
  await expect(page.getByTestId('webscan-send-sms')).toBeDisabled();
  await page.getByTestId('webscan-send-email').click();
  await page.getByRole('menuitem', { name: 'info@kunde.example' }).click();
  await page.getByTestId('confirm-ok').click();
  await expect.poll(() => did.at(-1)).toBe('send');
  await page.route('**/api/v1/webscans/*/receipt', (r) => r.fulfill({ json: { id: '00000000-0000-4000-8000-000000000001', number: 'R-1' } }));
  const billed = page.waitForRequest('**/api/v1/webscans/*/receipt');
  await page.getByTestId('webscan-receipt').click();
  await billed;

  // beim nächsten Mal genügt die Wahl des Kontakts; ein anderer erbt nichts
  st.now = {};
  await page.goto('/#/webscan/new?module=system');
  await selectOption(page, 'field-contact', 'Atelier Nord');
  await expect(ip(page)).toHaveValue('203.0.113.10, 203.0.113.50');
  await expect(domain(page)).toHaveValue('muster.ch');
  await page.getByTestId('field-contact').getByRole('combobox').fill('Bergwerk');
  await page.getByRole('option').first().click();
  await expect(ip(page)).toHaveValue('');
  await expect(domain(page)).toHaveValue('');
  await domain(page).fill('bergwerk.example');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/webscan\/[0-9a-f-]{36}/);

  // Liste: Kontakt und Artikel sind Links, der Rest der Zeile öffnet den Scan
  await page.goto('/#/webscan?module=system');
  const row = page.getByRole('row').filter({ hasText: 'Atelier Nord' });
  await expect(row.getByTestId('link-customer')).toHaveAttribute('href', /#\/contacts\//);
  await expect(row.getByTestId('link-article')).toHaveAttribute('href', /#\/articles\//);
  await expect(row).toContainText('203.0.113.10, 203.0.113.50, muster.ch');
  await shot(page, 'webscan-liste');
  await row.getByText('203.0.113.10').click();
  await expect(contact(page)).toHaveText(/Atelier Nord/);
  if (process.env.SHOT) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: '/tmp/shot/webscan-handy.png', fullPage: true });
  }
});

test('WebScan: „Jetzt scannen“ am externen Server füllt den neuen Scan; „Extern“ in Liste und am Server', async ({ page }) => {
  test.skip(!BACKEND, 'braucht die HTTP-Schnittstelle');
  await fakeScans(page, { now: {} });
  await boot(page, 'servers/new?module=server');
  await page.getByTestId('field-external').click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Atelier Nord, Firewall');
  const ed = page.getByTestId('server-editor');
  await ed.getByLabel(/IP/).first().fill('203.0.113.10');
  await ed.getByLabel(/Hostname|Domain/).first().fill('muster.ch');
  await selectOption(page, 'field-contact', 'Atelier Nord');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/servers\/[0-9a-f-]{36}/);
  const serverUrl = page.url();

  await page.goto('/#/servers?module=server');
  const row = page.getByRole('row').filter({ hasText: 'Atelier Nord, Firewall' });
  await expect(row).toContainText('Extern');
  await expect(row.getByTestId('status-menu')).toHaveCount(0);
  await row.getByText('Atelier Nord, Firewall').click();
  await expect(ed.getByText('Nicht von CMX One verwaltet')).toBeVisible();
  await expect(ed.getByText('WebScan-Berichte')).toBeVisible();
  await expect(ed.getByText('Interne Notizen').first()).toBeVisible();
  for (const id of ['server-monitoring', 'field-sshPort', 'server-monitor', 'server-new-instance']) await expect(ed.getByTestId(id)).toHaveCount(0);
  await ed.getByTestId('server-webscan').click();
  await expect(contact(page)).toHaveText(/Atelier Nord/);
  await expect(ip(page)).toHaveValue('203.0.113.10');
  await expect(domain(page)).toHaveValue('muster.ch');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/webscan\/[0-9a-f-]{36}/);
  // der Scan steht beim Server
  await page.goto(serverUrl);
  await expect(ed.getByTestId('webscan-run')).toContainText('203.0.113.10, muster.ch');
  await ed.getByText('Externer Server', { exact: true }).click();
  await expect(ed.getByTestId('server-monitoring')).toBeVisible();
});
