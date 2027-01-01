import { expect, test } from '@playwright/test';
import { BACKEND, boot, chooseIn, selectOption, waitList } from './helpers';

/** Terminbuchung (Regel 190): Zeiten festlegen, Dienstleistung buchbar machen, Kunde bucht und verschiebt, Termin im Kalender */
test('Terminbuchung: Einstellungen, Artikel, Buchungsseite, Verschieben', async ({ page, browser }) => {
  await boot(page, 'articles?module=business');
  await waitList(page);
  await page.getByRole('row', { name: /A-110/ }).getByRole('link').first().click();
  const card = page.getByTestId('article-booking-card');
  await card.getByText('Kunde wählt dafür einen Termin').click();
  await card.getByText('Online-Meeting (Meet)').click();
  await expect(card).toContainText('Den Meet-Link bekommt der Kunde mit der Terminbestätigung.');
  await selectOption(page, 'field-article-booking-minutes', '30 Minuten');
  await card.getByText('Auch ohne Kauf buchbar').click();
  await page.getByRole('button', { name: 'Speichern', exact: true }).click();
  await expect(page.getByText('Ungespeichert')).toHaveCount(0);
  await expect(card).toContainText('/termin/A-110');

  // wer bietet das an: beim Einschalten die zuständige Person, mindestens eine ist Pflicht
  const people = card.getByTestId('article-booking-people');
  await expect(people.getByTestId('article-booking-people-chip')).toHaveCount(1);
  const me = (await people.getByTestId('article-booking-people-chip').textContent())!.trim();
  await selectOption(page, 'article-booking-people-add', 'Kim Berger');
  await expect(people.getByTestId('article-booking-people-chip')).toHaveCount(2);
  await people.getByRole('button', { name: 'Kim Berger entfernen' }).click();
  await expect(people.getByTestId('article-booking-people-chip')).toHaveCount(1);

  // bei mehreren Varianten je Variante abweichend
  await page.getByTestId('variant-add-below').first().click();
  const variant = page.getByTestId('variant-card').nth(1);
  await expect(variant.getByTestId('variant-booking-people')).toContainText(`Wie im Artikel: ${me}`);
  await chooseIn(page, variant.getByTestId('variant-booking-people-add'), 'Kim Berger');
  await expect(variant.getByTestId('variant-booking-people-chip')).toHaveText(['Kim Berger']);
  await variant.locator('button[aria-label="Variante entfernen"]').click();
  await expect(page.getByTestId('variant-booking-people')).toHaveCount(0);

  // der Hinweis führt an die richtige Stelle
  await card.getByRole('button', { name: 'buchbaren Zeiten' }).click();
  const panel = page.getByTestId('booking-settings');
  await panel.getByText('Kunden können bei mir Termine buchen').click();
  for (const d of ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag']) if (!(await panel.getByRole('checkbox', { name: d, exact: true }).isChecked())) await panel.getByText(d, { exact: true }).click();
  await panel.getByTestId('booking-day-1').scrollIntoViewIfNeeded();
  await panel.getByTestId('booking-calendar-add').click();
  await panel.getByTestId('booking-save').click();
  await expect(panel.getByTestId('booking-calendar')).toContainText('Bitte');
  await panel.getByLabel('Kalender 1 entfernen').click();
  await panel.getByTestId('booking-save').click();
  await expect(page.getByText('Buchbare Zeiten gespeichert').first()).toBeVisible();
  // Zuschlag: mit Prozentzeichen ein Prozentsatz, ohne ein Betrag
  const extra = page.getByTestId('booking-surcharges');
  await extra.getByLabel(`Zuschlag ${me}`).fill('viel');
  await extra.getByTestId('booking-surcharge-save').click();
  await expect(extra).toContainText('Zum Beispiel 50% oder 50.');
  await extra.getByLabel(`Zuschlag ${me}`).fill('50 %');
  await extra.getByTestId('booking-surcharge-save').click();
  await expect(page.getByText('Zuschläge gespeichert').first()).toBeVisible();
  await expect(extra.getByLabel(`Zuschlag ${me}`)).toHaveValue('50%');
  await page.reload();
  await expect(page.getByTestId('article-booking-surcharge')).toContainText(`${me} 50%`);
  await expect(page.getByTestId('article-booking-card').getByTestId('field-article-booking-minutes')).toContainText('30 Minuten');
  await expect(page.getByTestId('article-booking-hint')).toHaveCount(0);
  if (!BACKEND) return;

  const guest = await (await browser.newContext({ baseURL: 'http://localhost:5174', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })).newPage();
  await guest.goto('/termin/A-110');
  await expect(guest.getByRole('heading', { name: 'Managed Hosting' })).toBeVisible();
  await guest.locator('.times a').first().click();
  await guest.getByLabel('Vor- und Nachname').fill('Berta Beispiel');
  await guest.getByLabel('E-Mail').fill('berta@kunde.example');
  await guest.waitForTimeout(3100); // Mindestzeit gegen Spam
  await guest.getByRole('button', { name: 'Termin buchen' }).click();
  await expect(guest.getByText('Der Termin ist gebucht.')).toBeVisible();
  await expect(guest.getByRole('link', { name: 'Am Meeting teilnehmen' })).toBeVisible();
  const before = await guest.locator('.slot b').textContent();
  await guest.getByRole('link', { name: 'Verschieben' }).click();
  await guest.locator('.cal a').nth(1).click();
  await guest.locator('.times a').nth(3).click();
  await guest.getByRole('button', { name: 'Termin verschieben' }).click();
  await expect(guest.getByText('Der Termin ist verschoben.')).toBeVisible();
  expect(await guest.locator('.slot b').textContent()).not.toBe(before);
  await guest.getByRole('link', { name: 'Absagen' }).click();
  await guest.getByRole('button', { name: 'Termin absagen' }).click();
  await expect(guest.getByText('Der Termin ist abgesagt.')).toBeVisible();
  await expect(guest.locator('.slot')).toHaveCount(0);
  // schmaler Bildschirm: nichts ragt hinaus
  expect(await guest.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await guest.context().close();
});
