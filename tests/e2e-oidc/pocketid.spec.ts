import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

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
