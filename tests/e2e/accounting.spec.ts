import { readZip } from '@cmx/contracts';
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { boot, mockOnly, selectOption } from './helpers';

/** Regel 135: Übergabe an das Buchhaltungsprogramm (erfundene Daten) */
async function setup(page: Page, program: string, codes: [string, string]) {
  await boot(page, 'payments?module=business');
  await page.getByTestId('open-settings').click();
  await page.getByRole('tab', { name: 'Buchhaltung', exact: true }).click();
  await selectOption(page, 'accounting-program', program);
  const fill = async (id: string, v: string) => void ((await page.getByTestId(id).count()) && (await page.getByTestId(id).fill(v)));
  for (const [id, v] of [['receivables', '1100'], ['payables', '2000'], ['revenue', '3400'], ['expense', '4400'], ['bank-0', '1020'], ['vat-8.1-sales', codes[0]], ['vat-8.1-purchase', codes[1]]] as const) await fill(`accounting-${id}`, v);
}
const save = async (page: Page) => {
  await page.getByTestId('accounting-save').click();
  await expect(page.getByText('Einstellungen der Buchhaltung gespeichert')).toBeVisible();
};

test('Banana: Konten erfassen, neue Belege herunterladen, danach sind sie übergeben', async ({ page }) => {
  mockOnly();
  await boot(page, 'payments?module=business');
  await expect(page.getByTestId('pay-year-card')).toBeVisible();
  await expect(page.getByTestId('accounting-transfer')).toHaveCount(0);
  await setup(page, 'Banana', ['V81', 'M81']);
  await page.getByTestId('accounting-revenue').fill('');
  await page.getByTestId('accounting-save').click();
  await expect(page.getByText('Kontonummer angeben.')).toBeVisible();
  await page.getByTestId('accounting-revenue').fill('3400');
  await save(page);
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const s = JSON.parse(sessionStorage.getItem('cmx.mock.state.v3')!);
    const r = s.collections.receipts.find((x: { id: string }) => x.id === '00000000-0005-4000-8000-000000000002');
    const own = { ...r, type: 'invoice', area: 'sales', origin: 'created', status: 'sent', currency: 'CHF', manualAmount: null, vatIncluded: false, partialPayments: [], filingYear: null, receiptDate: '2026-11-20', servicePeriod: '2026-11', serviceFrom: null, serviceTo: null };
    const position = (net: number) => [{ ...r.positions[0], id: crypto.randomUUID(), kind: 'article', quantity: 1, unitPrice: net, discountPercent: 0, discountAmount: null, vatPercent: 8.1 }];
    s.collections.receipts = [
      { ...own, number: 'RE-261120-100000', subject: 'Wartung November', positions: position(1000) },
      { ...own, id: '00000000-0005-4000-8000-0000000000a1', number: 'RE-261121-100000', area: 'purchase', origin: 'received', status: 'accepted', subject: 'Hosting', positions: position(100) },
      { ...own, id: '00000000-0005-4000-8000-0000000000a2', number: 'RE-261122-100000', area: 'purchase', origin: 'received', status: 'accepted', subject: 'Büromaterial', positions: [], manualAmount: 54 },
      { ...own, id: '00000000-0005-4000-8000-0000000000a3', number: 'RE-261123-100000', currency: 'EUR', subject: 'Beratung', positions: position(500) },
    ];
    sessionStorage.setItem('cmx.mock.state.v3', JSON.stringify(s));
  });
  await page.reload();
  await selectOption(page, 'year-select', '2026');
  const card = page.getByTestId('pay-year-card');
  await expect(card.getByTestId('accounting-scope')).toContainText('Nur neue (3)');
  await card.getByTestId('accounting-notes').locator('summary').click();
  await expect(card.getByTestId('accounting-notes')).toContainText('lautet auf EUR');
  await card.scrollIntoViewIfNeeded();
  const [dl] = await Promise.all([page.waitForEvent('download'), card.getByTestId('accounting-run').click()]);
  expect(dl.suggestedFilename()).toMatch(/^Banana 2026 vom .*\.zip$/);
  const zip = await readZip(new Uint8Array(await readFile(await dl.path())));
  const text = new TextDecoder().decode(zip.find((e) => e.name === 'Buchungen 2026.txt')!.data);
  expect(text.split('\r\n')[0]).toBe('Date\tDateDocument\tDocInvoice\tDescription\tAccountDebit\tAccountCredit\tAmount\tVatCode\tDateExpiration\tDocLink\tExternalReference');
  expect(text).toContain('\t1100\t3400\t1081.00\tV81\t');
  await expect(card.getByTestId('accounting-scope')).toContainText('Nur neue (0)');
  await expect(card.getByTestId('accounting-count')).toContainText('3 schon übergeben');
  await selectOption(page, 'accounting-scope', 'Alle des Jahres');
  await expect(card).toContainText('nicht doppelt buchen');
});

test('bexio: Zugang erfassen, ohne Verbindung erscheint unter Zahlungen nichts', async ({ page }) => {
  mockOnly();
  await setup(page, 'bexio', ['UN81', 'VM81']);
  await expect(page.getByTestId('accounting-receivables')).toHaveCount(0);
  await expect(page.getByTestId('bexio-connect')).toBeDisabled();
  await page.getByTestId('bexio-client-id').fill('app-123');
  await page.getByTestId('bexio-client-secret').fill('geheim');
  await save(page);
  await expect(page.getByTestId('bexio-client-secret')).toHaveValue('');
  await expect(page.getByTestId('bexio-connect')).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('accounting-transfer')).toHaveCount(0);
});

test('bexio: Rückkehr von der Anmeldung öffnet die Einstellungen mit dem Ergebnis', async ({ page }) => {
  mockOnly();
  await boot(page, 'payments?module=business');
  await page.goto('/?bexio=cancelled#/payments?module=business');
  await expect(page.getByText('Verbindung mit bexio abgebrochen')).toBeVisible();
  await expect(page.getByTestId('accounting-settings')).toBeVisible();
  expect(page.url()).not.toContain('bexio=');
});
