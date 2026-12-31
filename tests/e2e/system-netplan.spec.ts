import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { boot, chooseIn, mockOnly } from './helpers';

/** System → Netzplan (Regel 187, 31.12.2026) */
test('Netzplan: letzter Menüpunkt, Ansichten, Klick erklärt, Anfrage verfolgen', async ({ page }) => {
  mockOnly();
  await boot(page, 'system?module=system');
  await page.getByRole('navigation', { name: 'System Navigation' }).getByRole('link').last().click();
  await expect(page.getByTestId('page-system-netplan')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Netzplan');
  const info = page.getByTestId('netplan-info');
  await page.locator('[data-node="netbird"]').click();
  await expect(info).toContainText('In Ordnung');
  await expect(info).toContainText('Das VPN ist verbunden.');
  await page.locator('[data-node="fwcmx"]').press('Enter');
  await expect(info).toContainText('CMX One kann diese Firewall nicht lesen.');
  await page.getByTestId('netplan-views').getByText('VPN ausgefallen').click();
  await expect(info).toContainText('CMX One läuft weiter');
  await expect(page.locator('[data-node="termix"]')).toContainText('gesperrt, bleibt zu');
  await page.getByTestId('netplan-views').getByText('Anfrage verfolgen').click();
  await chooseIn(page, page.getByTestId('netplan-cases'), 'Ein bekannter Angreifer kommt');
  for (let i = 0; i < 3; i++) await page.getByTestId('netplan-next').click();
  await expect(page.getByTestId('netplan-steps')).toContainText('Gestoppt');
  await expect(page.getByTestId('netplan-next')).toBeDisabled();
});

test('Netzplan: Adresse des Büros steht in den Regeln und in der draw.io-Datei', async ({ page }) => {
  mockOnly();
  await boot(page, 'system-netplan?module=system');
  const office = page.getByTestId('netplan-office');
  await office.fill('198.51.100');
  await expect(page.getByText('Das ist keine gültige IP-Adresse.')).toBeVisible();
  await page.getByTestId('netplan-office-mine').click();
  await expect(office).toHaveValue('203.0.113.7');
  await expect(page.getByTestId('netplan-rules-cmx').getByRole('row', { name: /TCP 22 203\.0\.113\.7/ })).toBeVisible();
  const load = page.waitForEvent('download');
  await page.getByTestId('netplan-export').click();
  const file = await load;
  expect(file.suggestedFilename()).toMatch(/^Netzplan.*\.drawio$/);
  const xml = await readFile((await file.path())!, 'utf8');
  expect(xml).toMatch(/^<mxfile /);
  expect(xml).toContain('203.0.113.7');
});

test('Netzplan: nur für die Administration', async ({ page }) => {
  mockOnly();
  await boot(page, 'system-netplan?module=system', { role: 'member' });
  await expect(page.getByTestId('page-system-netplan')).toHaveCount(0);
});
