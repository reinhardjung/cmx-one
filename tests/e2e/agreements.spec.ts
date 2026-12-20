import { expect, test } from '@playwright/test';
import { boot } from './helpers';

/** Verträge und Abos (Reiny 20.12.2026): angebrochener erster Monat kostenlos, „Automatisch versenden“ pro Vertrag. */
test('neuer Vertrag: automatisch versenden nur mit automatisch verrechnen', async ({ page }) => {
  await boot(page, 'agreements/new?module=business');
  const ed = page.getByTestId('agreement-editor');
  await expect(ed).toBeVisible();
  const send = ed.getByRole('switch', { name: 'Automatisch versenden (sonst Entwurf)' });
  const invoice = ed.getByRole('switch', { name: 'Automatisch verrechnen' });
  await expect(invoice).toBeChecked();
  await expect(send).not.toBeChecked();
  await send.click({ force: true });
  await expect(send).toBeChecked();
  await invoice.click({ force: true });
  await expect(invoice).not.toBeChecked();
  await expect(send).not.toBeChecked();
  await expect(send).toBeDisabled();
  await expect(ed.getByText('Der Rechnungslauf erstellt sie am 20. des Vormonats, fällig am 1.')).toBeVisible();
});
