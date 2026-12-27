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

/** Mehrere Artikel je Vertrag, nur Abo-Artikel zur Auswahl (Reiny 22.12.2026) */
test('Vertrag mit mehreren Artikeln: nur Abos wählbar, Betrag über alle Positionen, eine Rechnung', async ({ page }) => {
  await boot(page, 'agreements/new?module=business');
  const ed = page.getByTestId('agreement-editor');
  const cards = ed.getByTestId('agreement-position');
  await expect(cards).toHaveCount(1);
  const pick = async (i: number, search: string, option: RegExp) => {
    await cards.nth(i).getByTestId('agreement-article').getByRole('combobox').fill(search);
    await page.getByRole('option', { name: option }).click();
  };
  await cards.nth(0).getByTestId('agreement-article').getByRole('combobox').fill('Support');
  await expect(page.getByRole('option', { name: /Support-Stunde/ })).toHaveCount(0);
  await pick(0, 'Managed', /Managed Hosting/);
  await expect(ed.getByTestId('agreement-title')).toHaveValue('Managed Hosting');
  await ed.getByRole('button', { name: 'Artikel hinzufügen' }).last().click();
  await expect(cards).toHaveCount(2);
  await pick(1, 'Wartung', /Wartung/);
  await cards.nth(1).getByTestId('agreement-quantity').fill('2');
  await expect(ed.getByTestId('agreement-amount')).toHaveValue(/229\.00/);
  await expect(cards.nth(1).getByTestId('agreement-position-total')).toHaveValue('180.00');
  await ed.getByTestId('agreement-contact').getByRole('combobox').fill('a');
  await page.getByRole('option').first().click();
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(ed.getByText(/VT-\d{2}-\d{4} Managed Hosting/)).toBeVisible();
  await ed.getByTestId('agreement-invoice-now').click();
  await expect(ed.getByTestId('agreement-invoices').getByRole('listitem')).toHaveCount(1);
  await ed.getByTestId('agreement-invoices').getByRole('link').click();
  await expect(page.getByTestId('position-article')).toHaveCount(2);
});

test('Regel 108: „+“ neben einer Vertragsposition fügt direkt darunter ein', async ({ page }) => {
  await boot(page, 'agreements/new?module=business');
  const cards = page.getByTestId('agreement-position');
  await cards.nth(0).getByTestId('agreement-price').fill('10');
  await cards.nth(0).getByTestId('add-position-below').click();
  await cards.nth(1).getByTestId('agreement-price').fill('30');
  await cards.nth(0).getByTestId('add-position-below').click();
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0).getByTestId('agreement-price')).toHaveValue('10');
  await expect(cards.nth(2).getByTestId('agreement-price')).toHaveValue('30');
});
