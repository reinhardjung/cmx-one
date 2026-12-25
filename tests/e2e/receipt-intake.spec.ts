import { expect, test, type Page } from '@playwright/test';
import { boot, mockOnly, selectOption } from './helpers';

/** Regel 133: Belegeingang, Ablage nach Jahr, Zahlungen ohne Beleg und Download für den Treuhänder (erfundene Daten) */
const RECEIPT = '00000000-0005-4000-8000-000000000002';

test('Einstellungen → Belege: Postfach auf eigener Seite anlegen, ändern und entfernen', async ({ page }) => {
  mockOnly();
  await boot(page, 'receipts?module=business');
  await page.getByTestId('open-settings').click();
  await page.getByRole('tab', { name: 'Belege', exact: true }).click();
  await page.getByTestId('receipt-inbox-add').click();
  await expect(page).toHaveURL(/#\/receipt-inboxes\/new/);
  await page.getByLabel('E-Mail-Adresse oder Benutzername').fill('belege@example.ch');
  await page.getByLabel('IMAP-Server').fill('imap.example.ch');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Erforderlich.').first()).toBeVisible();
  await page.getByLabel('Passwort').first().fill('geheim');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/#\/receipt-inboxes\/[0-9a-f-]{36}/);
  await page.getByTestId('editor-back').click();
  const item = page.getByTestId('receipt-inbox-item');
  await expect(item).toContainText('belege@example.ch');
  await item.getByRole('button', { name: 'belege@example.ch' }).click();
  await page.getByTestId('receipt-inbox-trash').click();
  await page.getByRole('dialog').getByTestId('confirm-ok').click();
  await expect(page.getByTestId('receipt-inbox-item')).toHaveCount(0);
});

/** Lieferantenrechnung aus dem Postfach und zwei Bankbuchungen in den Testspeicher legen */
async function withIntake(page: Page, hash: string, status = 'draft') {
  await boot(page, 'receipts?module=business');
  // eine Änderung, damit der Testspeicher geschrieben wird
  await page.goto(`/#/receipts/${RECEIPT}?module=business`);
  await page.getByLabel('Betreff').fill('Rechnung R-4711');
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.evaluate(
    ([id, st]) => {
      const s = JSON.parse(sessionStorage.getItem('cmx.mock.state.v3')!);
      const r = s.collections.receipts.find((x: { id: string }) => x.id === id);
      const file = { ...s.collections.files[0], id: '00000000-00f1-4000-8000-000000000001', name: '2026-11-20 Muster Hosting AG R-4711.pdf', mimeType: 'application/pdf', area: 'business', previewUrl: null, links: [`receipt:${id}`] };
      s.collections.files.push(file);
      Object.assign(r, {
        area: 'purchase', type: 'invoice', origin: 'received', status: st, paymentStatus: 'open', positions: [], manualAmount: 108.1, partialPayments: [], receiptDate: '2026-11-20', servicePeriod: null, originalFileId: file.id,
        intake: { receivedAt: '2026-11-21T08:00:00.000Z', sender: 'rechnung@muster-hosting.example', supplier: 'Muster Hosting AG', externalNumber: 'R-4711', iban: 'CH6630808001234567890', reference: '', hints: [{ tone: 'warn', text: 'Neue IBAN: Bitte vor dem Bezahlen beim Lieferanten nachfragen.' }] },
      });
      const base = { version: 1, createdAt: '2026-11-25T08:00:00.000Z', updatedAt: '2026-11-25T08:00:00.000Z', createdBy: null, updatedBy: null, deletedAt: null, archived: false, bankAccountId: s.collections.bankAccounts[0].id, currency: 'CHF', reference: '', receiptId: null, allocations: [], camtImportId: null, reversalOfId: null, valueDate: null, purpose: '', contactId: null, responsibleUserId: null };
      s.collections.transactions.push(
        { ...base, id: '00000000-00a1-4000-8000-000000000001', bookingDate: '2026-11-25', amount: -108.1, counterparty: 'Muster Hosting AG', counterpartyIban: 'CH6630808001234567890', externalRef: 'x1' },
        { ...base, id: '00000000-00a1-4000-8000-000000000002', bookingDate: '2026-11-24', amount: -20, counterparty: 'Unbekannt GmbH', counterpartyIban: '', externalRef: 'x2' },
        { ...base, id: '00000000-00a1-4000-8000-000000000003', bookingDate: '2026-11-23', amount: -500, counterparty: 'Eigener Betrieb', counterpartyIban: s.collections.bankAccounts[1].iban.replace(/\s/g, ''), externalRef: 'x3' },
      );
      sessionStorage.setItem('cmx.mock.state.v3', JSON.stringify(s));
    },
    [RECEIPT, status],
  );
  await page.goto(`/#/${hash}`);
  await page.reload();
}

test('Entwurf aus dem Postfach: Hinweise, Herkunft und Ablage mit wählbarem Jahr', async ({ page }) => {
  mockOnly();
  await withIntake(page, `receipts/${RECEIPT}?module=business`);
  await expect(page.getByTestId('intake-hints')).toContainText('Neue IBAN');
  await expect(page.getByTestId('original-source')).toContainText('rechnung@muster-hosting.example');
  await expect(page.getByTestId('filing-path')).toHaveText('Business / 2026 / Lieferanten / Rechnungen');
  await selectOption(page, 'field-filing-year', '2025');
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('filing-path')).toHaveText('Business / 2025 / Lieferanten / Rechnungen');
  // bestätigt: Die Hinweise sind erledigt
  await selectOption(page, 'field-receipt-status', 'Angenommen');
  await page.getByTestId('editor-save').click();
  await expect(page.getByTestId('intake-hints')).toHaveCount(0);
});

test('Zahlungen ohne Beleg: Kachel und Liste stimmen überein, der Vorschlag ordnet die Rechnung zu', async ({ page }) => {
  mockOnly();
  await withIntake(page, 'payments?module=business', 'accepted');
  const card = page.getByTestId('pay-missing-list');
  await expect(card.getByTestId('pay-missing-row')).toHaveCount(2);
  await expect(card).toContainText('2 Zahlungen');
  await expect(card.getByTestId('pay-missing-row').first()).toContainText('Vorschlag:');
  await card.getByRole('button', { name: 'Zahlungen ohne Beleg', exact: true }).click();
  await expect(page.getByTestId('tile-filter')).toContainText('Ohne Beleg');
  await expect(page.getByTestId('row')).toHaveCount(2);
  await page.goBack();
  await card.getByRole('link', { name: 'Muster Hosting AG' }).click();
  await expect(page.getByTestId('alloc-suggestion')).toContainText('gleiche IBAN');
  await page.getByTestId('alloc-suggestion-take').click();
  await expect(page.getByTestId('alloc-row')).toHaveCount(1);
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.goto('/#/payments?module=business');
  await expect(card.getByTestId('pay-missing-row')).toHaveCount(1);
});

test('Unterlagen für den Treuhänder: ZIP-Datei des gewählten Jahres', async ({ page }) => {
  await boot(page, 'payments?module=business');
  const download = page.waitForEvent('download');
  await page.getByTestId('year-download').click();
  expect((await download).suggestedFilename()).toBe('Buchhaltung 2026.zip');
});
