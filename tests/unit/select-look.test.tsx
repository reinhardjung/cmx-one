import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SelectField } from '@cmx/core';

/** Regel 142 (Reiny 27.12.2026): Jedes Auswahlfeld sieht offen und geschlossen aus wie „Einheit“ – keine Farbmarke, kein Pfeil. */
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : []));

const options = Array.from({ length: 9 }, (_, i) => ({ value: `v${i}`, label: `Wert ${i}` }));
const show = (props: object = {}) => {
  const onChange = vi.fn();
  render(createElement(SelectField<string>, { label: 'Feld', value: 'v2', onChange, options, 'data-testid': 'f', ...props }));
  const field = within(screen.getByTestId('f'));
  return { onChange, field, input: field.getByRole('combobox') };
};

describe('Optik der Auswahlfelder', () => {
  afterEach(cleanup);

  it('keine Browser-Auswahl (<select>) und keine eigene Auswahl von HeroUI in den Modulen', () => {
    // Shop: eigene Oberfläche für Kunden
    const wrong = walk('apps/web/src').filter((f) => !f.endsWith('shop/ShopApp.tsx') && /<select\b|\bListBox\b|Select as HSelect/.test(readFileSync(f, 'utf8')));
    expect(wrong).toEqual([]);
  });

  it('feste Werte: Suchfeld mit dem gewählten Wert als Text', () => {
    const { field } = show();
    expect(field.getByTestId('creatable-value').textContent).toBe('Wert 2');
    expect(field.getByTestId('field-clear')).toBeTruthy();
  });

  it('Pflichtfeld: kein ×, nicht Gewähltes verschwindet beim Verlassen', () => {
    const { field, input, onChange } = show({ required: true });
    expect(field.queryByTestId('field-clear')).toBeNull();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: 'xyz' } });
    expect(field.queryByText(/hinzufügen/)).toBeNull();
    fireEvent.blur(input);
    expect(field.getByTestId('creatable-value').textContent).toBe('Wert 2');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('offen steht die Liste auf dem gewählten Wert: Enter ändert nichts, Pfeil und Enter wählen den nächsten', () => {
    const { input, onChange } = show();
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('v2');
    fireEvent.click(input);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onChange).toHaveBeenLastCalledWith('v3');
  });
});
