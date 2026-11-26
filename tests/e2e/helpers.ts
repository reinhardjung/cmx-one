import { expect, type Page } from '@playwright/test';

export const FIXED_NOW = new Date('2026-11-26T10:00:00+01:00');

/** Startet mit frischen Mockdaten, fester Uhrzeit und optionaler Mock-Steuerung. */
export async function boot(page: Page, hash: string, controls: Record<string, unknown> = {}) {
  await page.clock.setFixedTime(FIXED_NOW);
  await page.addInitScript((c) => {
    if (!sessionStorage.getItem('cmx.e2e.init')) {
      sessionStorage.clear();
      sessionStorage.setItem('cmx.mock.controls.v1', JSON.stringify({ latency: 0, ...c }));
      sessionStorage.setItem('cmx.e2e.init', '1');
    }
  }, controls);
  await page.goto(`/#/${hash}`);
}

export async function selectOption(page: Page, testId: string, label: string) {
  await page.getByTestId(testId).getByRole('button').first().click();
  await page.getByRole('option', { name: label, exact: true }).click();
}

export async function waitList(page: Page) {
  await expect(page.getByTestId('state-loading')).toHaveCount(0);
}
