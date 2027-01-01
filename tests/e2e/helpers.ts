import { expect, test, type Page } from '@playwright/test';
import pg from 'pg';

export const FIXED_NOW = new Date('2026-11-26T10:00:00+01:00');

/** true = Lauf gegen das echte Backend (playwright.backend.config.ts) */
export const BACKEND = process.env.CMX_E2E_BACKEND === '1';
/** Name des angemeldeten Testbenutzers: im Backend aus dem „Das bin ich“-Kontakt der Fixtures (17.12.2026) */
export const ME_NAME = BACKEND ? 'Toni Fischer' : 'Testbenutzer';

/** Tests, die die Mock-Steuerung (Fehlerinjektion, leere Daten, Latenz) brauchen, laufen nur gegen den Mock. */
export const mockOnly = () => test.skip(BACKEND, 'benötigt Mock-Steuerung (Fehlerinjektion/leere Daten)');

/** Backend: Arbeitsdatenbank aus der Vorlage neu erzeugen (isoliert, synthetische Daten). */
async function resetBackendDb() {
  const base = (process.env.CMX_TEST_PG_URL ?? 'postgres://cmx@127.0.0.1:55432').replace(/\/$/, '');
  const c = new pg.Client({ connectionString: `${base}/postgres` });
  await c.connect();
  await c.query('DROP DATABASE IF EXISTS cmx_e2e WITH (FORCE)');
  await c.query('CREATE DATABASE cmx_e2e TEMPLATE cmx_e2e_template');
  await c.end();
}

/** Altbestand in der Arbeitsdatenbank herstellen, den die Oberfläche selbst nicht mehr erzeugt */
export async function backendSql(sql: string, values: unknown[] = []) {
  const base = (process.env.CMX_TEST_PG_URL ?? 'postgres://cmx@127.0.0.1:55432').replace(/\/$/, '');
  const c = new pg.Client({ connectionString: `${base}/cmx_e2e` });
  await c.connect();
  const { rows } = await c.query(sql, values);
  await c.end();
  return rows as Record<string, unknown>[];
}

/** Startet mit frischen Daten (Mock: sessionStorage; Backend: neue DB + Anmeldung), fester Uhrzeit und optionaler Mock-Steuerung. */
export async function boot(page: Page, hash: string, controls: Record<string, unknown> = {}) {
  await page.clock.setFixedTime(FIXED_NOW);
  if (BACKEND) {
    await resetBackendDb();
    const r = await page.request.post('/api/v1/dev/login', { data: { role: controls.role ?? 'admin' } });
    expect(r.ok()).toBe(true);
    await page.goto(`/#/${hash}`);
    return;
  }
  await page.addInitScript((c) => {
    if (!sessionStorage.getItem('cmx.e2e.init')) {
      sessionStorage.clear();
      sessionStorage.setItem('cmx.mock.controls.v1', JSON.stringify({ latency: 0, ...c }));
      sessionStorage.setItem('cmx.e2e.init', '1');
    }
  }, controls);
  await page.goto(`/#/${hash}`);
}

/** Auswahl öffnen: durchsuchbare Auswahl (Eingabefeld) oder klassisches Dropdown (Knopf) */
export async function openSelect(el: import('@playwright/test').Locator) {
  const input = el.getByRole('combobox');
  if (await input.count()) await input.first().click();
  else await el.getByRole('button').first().click();
}

/** Wert in einem bestimmten Auswahlfeld wählen (durchsuchbare Auswahl oder feste Werte) */
export async function chooseIn(page: Page, el: import('@playwright/test').Locator, label: string) {
  await el.first().waitFor(); // mit Backend lädt der Editor langsamer; sonst wird zu früh nach dem Eingabefeld gefragt
  await openSelect(el);
  await page.getByRole('option', { name: label, exact: true }).click();
}

export const selectOption = (page: Page, testId: string, label: string) => chooseIn(page, page.getByTestId(testId), label);

export async function waitList(page: Page) {
  await expect(page.getByTestId('state-loading')).toHaveCount(0);
}

/** Zeile markieren, per Leertaste: ein erzwungener Klick trifft daneben, wenn die Kacheln über der Liste gerade erst erscheinen */
export async function markRow(page: Page, name: string) {
  const box = page.getByRole('checkbox', { name: `${name} auswählen` });
  await box.press('Space');
  await expect(box).toBeChecked();
}

/** Ansicht wählen, wenn eine Liste mehr als zwei Ansichten hat (ein Knopf mit Auswahl, 15.12.2026) */
export async function pickView(page: Page, name: string) {
  await page.getByTestId('tb-view').click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}
