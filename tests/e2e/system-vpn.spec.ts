import { expect, test } from '@playwright/test';
import { boot, mockOnly } from './helpers';

/** System → VPN (Regel 181, 31.12.2026): Notzugang bei Ausfall, gemeinsames VPN */
test('VPN: Notzugang nur für die eigene Adresse öffnen und wieder schliessen', async ({ page }) => {
  mockOnly();
  await boot(page, 'system-vpn?module=system');
  await expect(page.getByTestId('vpn-connection')).toContainText('verbunden');
  await expect(page.getByTestId('vpn-lock')).toContainText('nur über das VPN');
  await page.getByTestId('vpn-emergency-open').click();
  await expect(page.getByTestId('vpn-confirm')).toContainText('203.0.113.7');
  await page.getByTestId('vpn-confirm-start').click();
  await expect(page.getByTestId('updates-run')).toContainText('Wartet auf Server');
  await expect(page.getByTestId('vpn-emergency')).toContainText('203.0.113.7', { timeout: 15_000 });
  await page.getByTestId('vpn-emergency-close').click();
  await expect(page.getByTestId('vpn-emergency-open')).toBeVisible({ timeout: 15_000 });
});

test('VPN: gemeinsamem VPN beitreten, falscher Code wird abgelehnt', async ({ page }) => {
  mockOnly();
  await boot(page, 'system-vpn?module=system');
  await expect(page.getByTestId('vpn-join')).toBeDisabled();
  await page.getByTestId('vpn-code').fill('unvollständig');
  await page.getByTestId('vpn-join').click();
  await page.getByTestId('vpn-confirm-start').click();
  await expect(page.getByText('Das ist kein vollständiger Beitrittscode')).toBeVisible();
  await page.getByTestId('vpn-confirm').getByRole('button', { name: 'Abbrechen' }).click();
  await page.getByTestId('vpn-code').fill(`CMXVPN1.${'a'.repeat(120)}`);
  await page.getByTestId('vpn-join').click();
  await page.getByTestId('vpn-confirm-start').click();
  await expect(page.getByTestId('vpn-url')).toHaveText('https://netz.example.ch', { timeout: 15_000 });
  await expect(page.getByTestId('vpn-confirm-hint')).toBeVisible();
  await expect(page.getByTestId('vpn-leave')).toBeVisible();
});

test('VPN: nur für die Administration', async ({ page }) => {
  mockOnly();
  await boot(page, 'system-vpn?module=system', { role: 'member' });
  await expect(page.getByTestId('page-system-vpn')).toHaveCount(0);
});

test('Terminal ohne VPN: klarer Hinweis statt leerem Fenster, nach dem Verbinden öffnet es', async ({ page }) => {
  mockOnly();
  let vpn = false;
  await page.route('https://terminal.example.invalid/**', (r) =>
    r.request().url().endsWith('/cmx-zugang') ? r.fulfill({ status: vpn ? 200 : 403, headers: { 'Access-Control-Allow-Origin': '*' }, body: vpn ? 'vpn' : '' }) : r.fulfill({ contentType: 'text/html', body: 'Terminal' }),
  );
  await boot(page, 'servers?module=server', { terminal: true });
  await page.getByText('Atelier Web', { exact: true }).first().click();
  await page.getByTestId('ssh-menu').click();
  await page.getByRole('menuitem', { name: 'In CMX One öffnen' }).click();
  const hint = page.getByTestId('terminal-vpn');
  await expect(hint).toContainText('Das Terminal gibt es nur über das VPN');
  await expect(hint.getByRole('link', { name: 'System → VPN' })).toHaveAttribute('href', /system-vpn/);
  await expect(hint.getByText('Trotzdem öffnen')).toHaveCount(0);
  await page.getByTestId('terminal-vpn-retry').click();
  await expect(hint).toBeVisible();
  vpn = true;
  await page.getByTestId('terminal-vpn-retry').click();
  await expect(hint).toHaveCount(0);
  await expect(page.getByTestId('terminal-iframe')).toHaveAttribute('allow', /local-network/);
});
