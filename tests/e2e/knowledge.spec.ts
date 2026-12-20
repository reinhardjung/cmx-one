import { expect, test } from '@playwright/test';
import { boot } from './helpers';

/** Wissen (Regel 83, Reiny 20.12.2026): Eintrag anlegen und im Ticket als Textbaustein mit ausgefüllten Platzhaltern einfügen. */
test('Wissen: Eintrag anlegen und im Ticket-Antwortfeld einfügen', async ({ page }) => {
  await boot(page, 'knowledge/new?module=tickets');
  const ed = page.getByTestId('knowledge-editor');
  await expect(ed).toBeVisible();
  await expect(ed.getByTestId('knowledge-placeholders')).toContainText('{Vorname}');
  await ed.getByRole('textbox', { name: 'Titel' }).fill('Antwort Zertifikat');
  const body = ed.getByRole('textbox', { name: 'Text', exact: true });
  await body.click();
  await page.keyboard.type('Guten Tag, Ticket {Ticketnummer} ist erledigt.');
  await page.getByTestId('editor-save').click();
  await expect(page).toHaveURL(/#\/knowledge\/(?!new)/);

  await page.goto('/#/tickets/00000000-000e-4000-8000-000000000001?module=tickets');
  await page.getByTestId('comment-insert-template').click();
  const picker = page.getByTestId('knowledge-picker');
  await picker.getByTestId('knowledge-picker-search').fill('Zertifikat');
  await expect(picker.getByTestId('knowledge-picker-item')).toHaveCount(1);
  await expect(picker.getByTestId('knowledge-picker-preview')).toContainText('Ticket T-000001 ist erledigt.');
  await picker.getByTestId('knowledge-picker-insert').click();
  await expect(page.getByTestId('comment-text')).toHaveValue(/Ticket T-000001 ist erledigt\./);
});
