import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import pg from 'pg';

/** Echte Anmeldung über Pocket ID (Test-Container). Passkeys werden durch Einmal-Anmeldecodes der Admin-API ersetzt. */
const env = Object.fromEntries(readFileSync('var/pocketid-test.env', 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)));
const e2e = JSON.parse(readFileSync('var/oidc-e2e.json', 'utf8')) as { pocketId: string; api: string; admin: string; v3: boolean; users: Record<string, string> };

async function pocketIdLogin(page: Page, user: string) {
  const r = await fetch(`${e2e.admin}/users/${e2e.users[user]}/one-time-access-token`, {
    method: 'POST',
    headers: { 'X-API-KEY': env.POCKETID_API_KEY!, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresAt: new Date(Date.now() + 10 * 60_000).toISOString() }),
  });
  expect(r.ok).toBe(true);
  const { token } = (await r.json()) as { token: string };
  // Einlösen wie die Pocket-ID-Oberfläche („Alternative Anmeldung“ mit Code); setzt die Pocket-ID-Sitzung im Testbrowser
  // Pocket ID 3: Code im Body statt im Pfad
  const redeem = e2e.v3
    ? await page.request.post(`${e2e.pocketId}/api/one-time-access-token`, { data: { token } })
    : await page.request.post(`${e2e.pocketId}/api/one-time-access-token/${token}`);
  expect(redeem.ok()).toBe(true);
}

/** CMX-Anmeldeknopf → Pocket ID (bestätigt ggf. „Anmelden bei …“) → zurück zu CMX */
async function signInViaPocketId(page: Page) {
  await page.getByTestId('sign-in-button').click();
  await page.waitForURL((u) => u.port === '1412' || u.port === '5175', { timeout: 15_000 });
  if (page.url().includes(':1412')) {
    const confirm = page.getByRole('button', { name: /^(Anmelden|Sign in)$/ });
    await confirm.click({ timeout: 15_000 });
  }
  await page.waitForURL(/localhost:5175/, { timeout: 15_000 });
}

test('Anmeldung über Pocket ID, Rücksprung, Rolle aus Gruppe; Abmeldung beendet auch die Pocket-ID-Sitzung', async ({ page }) => {
  await pocketIdLogin(page, 'ada');
  await page.goto('/#/contacts?module=start');
  await expect(page.getByTestId('sign-in')).toBeVisible();
  await expect(page.getByText('Simulierte Anmeldung')).toHaveCount(0);
  await signInViaPocketId(page);
  await expect(page.getByTestId('page-contacts')).toBeVisible();
  await expect(page).toHaveURL(/#\/contacts\?module=start$/);
  // Name und Rolle nur noch als Tooltip am Avatar (Entscheid 04.12.2026)
  await expect(page.getByTestId('user-card').getByLabel(/Ada Test/)).toBeVisible();
  const session = await page.request.get('/api/v1/session');
  expect((await session.json()).user).toMatchObject({ role: 'admin', email: 'ada@example.invalid' });
  // Cookies: Sitzung HttpOnly, kein Token im Browser-Speicher
  const cookies = await page.context().cookies('http://localhost:5175');
  expect(cookies.find((c) => c.name === 'cmx_session')).toMatchObject({ httpOnly: true, sameSite: 'Strict' });
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }))).not.toMatch(/eyJ/);

  await page.getByTestId('logout').click();
  // Zentrale Abmeldung: Pocket ID beendet seine Sitzung und leitet zurück (ggf. nach Bestätigung)
  await page.waitForURL((u) => u.port === '1412' || u.pathname === '/', { timeout: 15_000 });
  if (page.url().includes(':1412')) {
    const confirm = page.getByRole('button', { name: /abmelden|sign out|log out/i });
    if (await confirm.isVisible({ timeout: 3000 }).catch(() => false)) await confirm.click();
    await page.waitForURL(/^http:\/\/localhost:5175\//, { timeout: 15_000 });
  }
  await expect(page.getByTestId('sign-in')).toBeVisible();
  expect((await page.request.get('/api/v1/session')).status()).toBe(401);
  // Zentrale Abmeldung: erneute Anmeldung verlangt wieder eine Pocket-ID-Anmeldung
  await page.getByTestId('sign-in-button').click();
  await page.waitForURL(/localhost:1412/, { timeout: 15_000 });
  await expect(page).not.toHaveURL(/localhost:5175\/#\/contacts/);
});

test('Nur-Lesen-Gruppe: Anmeldung ja, Schreiben serverseitig verweigert', async ({ page }) => {
  await pocketIdLogin(page, 'lea');
  await page.goto('/#/contacts?module=start');
  await signInViaPocketId(page);
  await expect(page.getByTestId('page-contacts')).toBeVisible();
  expect((await (await page.request.get('/api/v1/session')).json()).user.role).toBe('readonly');
  await expect(page.getByTestId('page-add')).toHaveCount(0);
});

test('Benutzer ohne CMX-Gruppe erhält verständliche Ablehnung, keine Sitzung', async ({ page }) => {
  await pocketIdLogin(page, 'kim');
  await page.goto('/');
  await signInViaPocketId(page);
  await expect(page.getByTestId('sign-in-error')).toContainText('keiner CMX-Gruppe');
  expect((await page.request.get('/api/v1/session')).status()).toBe(401);
  await expect(page).not.toHaveURL(/auth_error/);
});

const AUTHENTICATOR = { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } as const;
type Passkey = { credentialId: string; isResidentCredential: boolean; privateKey: string; signCount: number; rpId?: string; userHandle?: string };
/** Nachgebildetes Passkey-Gerät von Chromium; gilt je Fenster, darum mit demselben Passkey auch im neuen */
async function authenticator(page: Page, credentials: Passkey[] = []) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', { options: AUTHENTICATOR });
  for (const credential of credentials) await cdp.send('WebAuthn.addCredential', { authenticatorId, credential });
  return async () => (await cdp.send('WebAuthn.getCredentials', { authenticatorId })).credentials;
}

test('Regel 182: heikle Aktion verlangt den Passkey nochmals, Eingaben bleiben erhalten, danach 10 Minuten frei', async ({ page, context }) => {
  // Passkey im Konto hinterlegen; angemeldet ist Pia danach nur per Einmal-Code
  await pocketIdLogin(page, 'pia');
  const keys = await authenticator(page);
  await page.goto(`${e2e.pocketId}/settings/account`);
  await page.getByRole('button', { name: /Passkey hinzufügen|Add Passkey/i }).first().click();
  await expect.poll(async () => (await keys()).length).toBe(1);
  const passkey = await keys();

  await page.goto('/#/credentials/new?module=server');
  await signInViaPocketId(page);
  await page.getByTestId('credential-title').fill('Passkey-Probe');
  await page.getByTestId('credential-password').fill('Geheim-182');
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('credential-password-view')).toBeVisible();

  // Abbrechen: verständliche Meldung, nichts angezeigt
  await page.getByTestId('credential-reveal').click();
  await expect(page.getByTestId('step-up')).toBeVisible();
  await page.getByTestId('step-up-cancel').click();
  await expect(page.getByText('Nicht mit Passkey bestätigt', { exact: false })).toBeVisible();
  await expect(page.getByTestId('credential-password-view')).toHaveValue('••••••••••••');

  // Ändern: die Eingabe steht noch da, wird nach dem Passkey von selbst gespeichert
  await page.getByTestId('credential-username').fill('root');
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('step-up')).toBeVisible();
  await page.waitForTimeout(800); // Einblenden abwarten
  if (process.env.CMX_SHOT_DIR) await page.screenshot({ path: `${process.env.CMX_SHOT_DIR}/bestaetigen.png` });
  const popupOpens = context.waitForEvent('page');
  await page.getByTestId('step-up-confirm').click();
  const popup = await popupOpens;
  await popup.waitForURL(/localhost:1412/);
  await authenticator(popup, passkey);
  // Pocket ID verlangt trotz bestehender Sitzung den Passkey
  const proceed = popup.getByRole('button', { name: /Mit Passkey fortfahren|passkey/i });
  await expect(proceed).toBeVisible();
  if (process.env.CMX_SHOT_DIR) await popup.screenshot({ path: `${process.env.CMX_SHOT_DIR}/pocketid.png` });
  const closed = popup.waitForEvent('close');
  await proceed.click();
  await closed;
  await expect(page.getByTestId('step-up')).toHaveCount(0);
  await expect(page.getByTestId('credential-username')).toHaveValue('root');
  const saved = async () => ((await (await page.request.get('/api/v1/credentials?page=1&pageSize=25&q=Passkey-Probe')).json()) as { items: { username: string }[] }).items[0]?.username;
  await expect.poll(saved).toBe('root');

  // innerhalb der 10 Minuten ohne weitere Rückfrage
  await page.getByTestId('credential-reveal').click();
  await expect(page.getByTestId('credential-password-view')).toHaveValue('Geheim-182');
  await expect(page.getByTestId('step-up')).toHaveCount(0);

  // Aktion mit eigenem Tab (WordPress, Terminal): Die Bestätigung läuft im selben Tab, danach übernimmt CMX One ihn wieder
  const db = new pg.Client({ connectionString: `${(process.env.CMX_TEST_PG_URL ?? 'postgres://cmx@127.0.0.1:55432').replace(/\/$/, '')}/cmx_oidc_e2e` });
  await db.connect();
  await db.query('UPDATE user_session SET confirmed_at = NULL');
  await db.end();
  const tabOpens = context.waitForEvent('page');
  const result = page.evaluate(async (path) => {
    const m = (await import(/* @vite-ignore */ path)) as typeof import('../../apps/web/src/app/step-up');
    const w = window.open('about:blank', '_blank')!;
    const release = m.confirmInWindow(w);
    const ok = await m.requestConfirmation(async () => (await (await fetch('/api/v1/session/confirmation')).json()).confirmed);
    release();
    w.opener = null;
    w.location.replace('/#/contacts?module=start');
    return ok;
  }, '/src/app/step-up.ts');
  const tab = await tabOpens;
  await tab.waitForURL(/localhost:1412/);
  await authenticator(tab, passkey);
  await tab.getByRole('button', { name: /Mit Passkey fortfahren|passkey/i }).click();
  expect(await result).toBe(true);
  await expect(tab.getByTestId('page-contacts')).toBeVisible();
});
