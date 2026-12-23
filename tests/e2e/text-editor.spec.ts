import { expect, test, type Locator, type Page } from '@playwright/test';
import { boot, waitList } from './helpers';

const PROJECT = '#/projects?module=projects';
const T = 'tickets/00000000-000e-4000-8000-000000000001?module=tickets';

/** Formatierten oder reinen Text einfügen, wie es der Browser beim Einfügen tut */
const paste = (el: Locator, html: string, text: string) =>
  el.evaluate(
    (n, d) => {
      const dt = new DataTransfer();
      if (d.html) dt.setData('text/html', d.html);
      dt.setData('text/plain', d.text);
      n.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    },
    { html, text },
  );
const field = (page: Page) => page.getByTestId('ticket-editor').getByRole('textbox', { name: 'Beschreibung' });
const bar = (page: Page) => page.getByTestId('ticket-editor').getByRole('toolbar', { name: 'Formatierung' }).first();
const saveAndReload = async (page: Page) => {
  await page.getByTestId('editor-save').click();
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await page.reload();
};

/** Regel 102 (22.12.2026): einfacher Editor statt Textfeld */
test('Einfacher Editor: Zeilen, Fett, Liste, HTML-Ansicht; gespeichert und wieder geladen', async ({ page }) => {
  await boot(page, T);
  const d = field(page);
  await d.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await page.keyboard.type('Zeile eins');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Zeile drei ');
  await bar(page).getByTestId('rt-bold').click();
  await page.keyboard.type('wichtig');
  await bar(page).getByTestId('rt-bold').click();
  await page.keyboard.press('Enter');
  await bar(page).getByTestId('rt-ul').click();
  await page.keyboard.type('Punkt A');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Punkt B');
  await expect(d.locator('strong, b')).toHaveText('wichtig');
  await expect(d.locator('li')).toHaveText(['Punkt A', 'Punkt B']);
  await saveAndReload(page);
  await expect(d).toHaveText('Zeile eins\n\nZeile drei wichtig\nPunkt A\nPunkt B', { useInnerText: true });
  await expect(d.locator('strong')).toHaveText('wichtig');

  // HTML-Ansicht zeigt den Quelltext, Änderungen werden bereinigt übernommen
  await bar(page).getByTestId('rt-html').click();
  const src = page.getByTestId('ticket-editor').getByRole('textbox', { name: 'Beschreibung' });
  await expect(src).toHaveValue(/<strong>wichtig<\/strong>/);
  await src.fill('<p>Neu <em>kursiv</em></p>\n<p onclick="x()">zwei</p><script>alert(1)</script>');
  await bar(page).getByTestId('rt-html').click();
  await expect(d).toHaveText('Neu kursiv\nzwei', { useInnerText: true });
  await expect(d.locator('em')).toHaveText('kursiv');
  await expect(d.locator('script, [onclick]')).toHaveCount(0);
});

test('Einfacher Editor: reiner Text bleibt unverändert, Einfügen mit und ohne Formatierung, Zitat ein und aus', async ({ page }) => {
  await boot(page, T);
  const d = field(page);
  const text = 'a < b && c\n  eingerückt\n\n<b>kein HTML</b> &amp;';
  await d.click();
  await page.keyboard.press('ControlOrMeta+a');
  await paste(d, '', text);
  await expect(d).toHaveText(text, { useInnerText: true });
  await saveAndReload(page);
  await expect(d).toHaveText(text, { useInnerText: true });
  // Anklicken und verlassen ändert nichts
  await d.click();
  await page.getByLabel('Betreff').first().click();
  await expect(page.getByRole('button', { name: 'Archivieren' }).first()).toBeEnabled(); // gesperrt bei ungespeicherten Änderungen

  await d.click();
  await page.keyboard.press('ControlOrMeta+a');
  await paste(d, '<html><body><!--StartFragment--><p class="x" style="color:red">Aus <b>Word</b></p><ul><li>eins</li></ul><img src="x"><!--EndFragment--></body></html>', 'Aus Word\neins');
  await expect(d.locator('strong, b')).toHaveText('Word');
  await expect(d.locator('li')).toHaveText('eins');
  await expect(d.locator('img, [style], .x')).toHaveCount(0);

  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  await page.keyboard.type('Zitat');
  await bar(page).getByTestId('rt-quote').click();
  await expect(d.locator('blockquote')).toHaveText('Zitat');
  await bar(page).getByTestId('rt-quote').click();
  await expect(d.locator('blockquote')).toHaveCount(0);
  await expect(d).toHaveText('Zitat');
});

test('Einfacher Editor: Tippen mitten im Text behält den Cursor, Shift+Enter speichert', async ({ page }) => {
  await boot(page, T);
  const d = field(page);
  await d.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Anfang Ende');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
  await page.keyboard.type('Mitte ');
  await expect(d).toHaveText('Anfang Mitte Ende');
  await page.keyboard.press('Shift+Enter');
  await expect(page.getByText('Gespeichert').first()).toBeVisible();
  await expect(d).toHaveText('Anfang Mitte Ende');
});

test('Einfacher Editor: formatierte Antwort und lesbare Vorschau in der Projektliste', async ({ page }) => {
  await boot(page, T);
  const c = page.getByTestId('comment-text');
  await c.click();
  await page.keyboard.type('Bitte ');
  await page.keyboard.press('ControlOrMeta+b');
  await page.keyboard.type('sofort');
  await page.getByTestId('comment-add').click();
  await expect(page.getByTestId('comment').first().locator('strong')).toHaveText('sofort');
  await expect(c).toHaveText('');

  await page.goto(`/${PROJECT}`);
  await waitList(page);
  await expect(page.getByText(/<(p|strong|ul)>/)).toHaveCount(0);
});

test('Einfacher Editor: geschützte Leerzeichen des Browsers (Safari) werden nicht gespeichert, eigene bleiben', async ({ page }) => {
  await boot(page, T);
  const d = field(page);
  const html = page.getByTestId('ticket-editor').getByTestId('rt-html').first();
  const src = page.getByTestId('ticket-editor').locator('textarea').first();
  const set = (h: string) => d.evaluate((n, x) => { n.innerHTML = x; n.dispatchEvent(new InputEvent('input', { bubbles: true })); }, h);
  await set('<p>Anfang&nbsp;<b>Mitte</b>&nbsp;Ende</p>');
  await html.click();
  await expect(src).toHaveValue('<p>Anfang <strong>Mitte</strong> Ende</p>');
  await src.fill('<p>10&nbsp;000 <em>CHF</em></p>');
  await html.click();
  await d.click();
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type('!');
  await expect.poll(() => d.innerText()).toBe('10\u00a0000 CHF!');
  await html.click();
  await expect(src).toHaveValue(/10(&nbsp;|\u00a0)000/);
});

/** Reiny 23.12.2026: Links stehen im Text, nicht darunter */
test('Links: Adressen im Text sind im Feld anklickbar, der gespeicherte Text bleibt gleich', async ({ page }) => {
  await boot(page, T);
  const d = field(page);
  const text = 'Vorfall in CMX: https://example.com/#/a?b=1&c=2.\nQuelle: wazuh';
  await d.click();
  await page.keyboard.press('ControlOrMeta+a');
  await paste(d, '', text);
  await saveAndReload(page);
  const link = d.locator('a');
  await expect(link).toHaveText('https://example.com/#/a?b=1&c=2');
  await expect(d).toHaveText(text, { useInnerText: true });
  await expect(page.getByTestId('ticket-links')).toHaveCount(0);
  await page.context().route('https://example.com/**', (r) => r.fulfill({ body: 'ok' }));
  const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
  await expect(tab).toHaveURL('https://example.com/#/a?b=1&c=2');
  await tab.close();
  // öffnen und verlassen ändert nichts am Ticket
  await page.getByTestId('field-subject').click();
  await page.getByTestId('editor-add').click();
  await expect(page).toHaveURL(/tickets\/new/);
  await expect(page.getByText('Ungespeicherte Änderungen verwerfen?')).toHaveCount(0);
  await page.goBack();
  await expect(link).toHaveCount(1);
  // neu getippte Adresse wird beim Verlassen des Felds zum Link; gespeichert bleibt reiner Text
  await d.click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('ControlOrMeta+End');
  await page.keyboard.type(' https://neu.example.com');
  await page.getByTestId('field-subject').click();
  await expect(link).toHaveCount(2);
  await bar(page).getByTestId('rt-html').click();
  await expect(page.getByTestId('ticket-editor').getByRole('textbox', { name: 'Beschreibung' })).not.toHaveValue(/<a/);
});

test('Links: eine Adresse im Text kann ein eigenes Ziel bekommen', async ({ page }) => {
  await boot(page, T);
  const d = field(page);
  await d.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('https://alt.example.com');
  await page.getByTestId('field-subject').click();
  await expect(d.locator('a')).toHaveCount(1);
  await d.focus();
  await page.keyboard.press('ControlOrMeta+a');
  await bar(page).getByTestId('rt-link').click();
  await page.getByTestId('rt-link-url').fill('https://neu.example.com/');
  await page.getByTestId('rt-link-apply').click();
  await saveAndReload(page);
  await expect(d.locator('a')).toHaveAttribute('href', 'https://neu.example.com/');
  await expect(d).toHaveText('https://alt.example.com');
});
