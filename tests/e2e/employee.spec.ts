import { expect, test, type Page } from '@playwright/test';
import { BACKEND, boot, selectOption } from './helpers';

/** KI-Mitarbeiter „Cemi“ (Regel 117): Tagesüberblick, Karte im Ticket, Menü KI und Einstellungen. */
async function newTicket(page: Page, subject: string) {
  await page.goto('/#/tickets/new?module=tickets');
  await page.getByTestId('field-subject').getByRole('textbox').or(page.locator('input[data-testid="field-subject"]')).fill(subject);
  await selectOption(page, 'field-ticket-group', 'Support');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/#\/tickets\/(?!new)/);
}

test('Start: Tagesüberblick zuerst, Zeile öffnet den Datensatz, Kachel lässt sich ausblenden', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  const tile = page.getByTestId('tile-day');
  await expect(tile).toContainText('Cemi, KI-Mitarbeiter');
  await expect(tile.getByTestId('day-intro')).toContainText(BACKEND ? /Guten (Morgen|Tag|Abend)\./ : 'Guten Morgen.');
  // steht über den Kennzahlen
  const y = async (l: ReturnType<Page['getByTestId']>) => (await l.boundingBox())!.y;
  expect(await y(tile)).toBeLessThan(await y(page.getByText('Personen und Organisationen')));
  const rows = tile.getByRole('listitem');
  expect(await rows.count()).toBeLessThanOrEqual(6);
  if (await rows.count()) {
    await rows.first().getByRole('link').click();
    await expect(page).toHaveURL(/#\/(servers|tickets|appointments|receipts|agreements)\/[0-9a-f-]{36}/);
    await page.goBack();
  }
  await page.getByRole('button', { name: 'Kachel Tagesüberblick ausblenden' }).click();
  await expect(tile).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Personen und Organisationen')).toBeVisible();
  await expect(tile).toHaveCount(0);
});

test('Menü KI: Dashboard und Assistent; der Assistent zeigt nur noch Gespräche', async ({ page }) => {
  await boot(page, 'ki?module=assistant');
  await expect(page.getByTestId('page-ki').getByRole('heading', { level: 1 })).toHaveText('Dashboard');
  for (const k of ['open', 'today', 'used', 'queue', 'prepared', 'result', 'days', 'chats', 'ai']) await expect(page.getByTestId(`overview-${k}`)).toBeVisible();
  // im Backend-Testlauf ist die KI eingerichtet, aber absichtlich nicht erreichbar
  await expect(page.getByTestId('overview-ai')).toContainText(BACKEND ? 'nicht erreichbar' : 'erreichbar');
  await page.getByRole('link', { name: 'Assistent', exact: true }).first().click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('KI-Assistent');
  await expect(page.getByText('Wartet auf Freigabe')).toHaveCount(0);
});

test('Einstellungen: Name und Bild gelten überall, ausgeschaltet verschwindet die Kachel', async ({ page }) => {
  await boot(page, 'dashboard?module=start');
  await expect(page.getByTestId('tile-day')).toBeVisible();
  await page.getByTestId('open-settings').click();
  const dlg = page.getByTestId('settings-dialog');
  await dlg.getByRole('tab', { name: 'KI-Mitarbeiter' }).click();
  const panel = dlg.getByTestId('employee-settings');
  await expect(panel.getByTestId('employee-save')).toBeDisabled();
  await panel.getByRole('textbox', { name: 'Name' }).fill('Robi');
  await panel.getByRole('radio', { name: 'Roboter' }).click();
  await panel.getByTestId('employee-save').click();
  await expect(panel.getByTestId('employee-save')).toBeDisabled();
  await expect(page.getByTestId('tile-day')).toContainText('Robi, KI-Mitarbeiter');
  await panel.getByText('KI-Mitarbeiter ist eingeschaltet').click();
  await panel.getByTestId('employee-save').click();
  await expect(page.getByTestId('tile-day')).toHaveCount(0);
});

test('Einstellungen: ohne Administration kein Zugriff', async ({ page }) => {
  await boot(page, 'ki?module=assistant', { role: 'member' });
  await page.getByTestId('open-settings').click();
  const dlg = page.getByTestId('settings-dialog');
  await dlg.getByRole('tab', { name: 'KI-Mitarbeiter' }).click();
  await expect(dlg.getByTestId('employee-settings')).toHaveCount(0);
});

test('Ticket: Vorschlag übernehmen füllt nur Feld und Antwort, gesendet wird nichts', async ({ page }) => {
  test.skip(BACKEND, 'im Backend-Lauf ist die KI absichtlich nicht erreichbar; der Ablauf steht in tests/server/employee.test.ts');
  await boot(page, 'knowledge/new?module=tickets');
  const ed = page.getByTestId('knowledge-editor');
  await ed.getByRole('textbox', { name: 'Titel' }).fill('Outlook Passwort zurücksetzen');
  await ed.getByRole('textbox', { name: 'Text', exact: true }).click();
  await page.keyboard.type('Bitte öffnen Sie die Kontoeinstellungen.');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/#\/knowledge\/(?!new)/);
  await newTicket(page, 'Dringend: Outlook Passwort geht nicht');
  const card = page.getByTestId('prep-card');
  await expect(card).toHaveAttribute('data-state', 'done');
  await expect(page.getByText('Von Cemi vorbereitet')).toBeVisible();
  await expect(page.getByTestId('ai-card')).toHaveCount(0);
  // gleich unter den Dateien (rechte Spalte, Regel 104)
  await expect(card.getByTestId('prep-knowledge')).toContainText('Outlook Passwort zurücksetzen');

  await card.getByRole('button', { name: 'Priorität übernehmen' }).click();
  await expect(card.getByTestId('prep-priority')).toContainText('Übernommen');
  // das Feld rechts zeigt den neuen Wert, gespeichert ist er noch nicht
  await expect(page.getByTestId('ticket-editor').getByTestId('creatable-value').filter({ hasText: 'Hoch' })).toBeVisible();
  await expect(page.getByTestId('editor-save')).toBeEnabled();

  await card.getByTestId('prep-reply').click();
  await expect(page.getByTestId('comment-text')).toContainText('Bitte öffnen Sie die Kontoeinstellungen.');
  await expect(page.getByTestId('comment')).toHaveCount(0);

  // im Dashboard zählt es als übernommen
  await page.getByTestId('editor-save').click();
  await page.goto('/#/ki?module=assistant');
  await expect(page.getByTestId('overview-used')).toContainText('1 von 1');
});
