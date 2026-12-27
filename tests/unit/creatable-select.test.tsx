import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement as h, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SearchSelect } from '../../packages/core/src/creatable-select';

afterEach(cleanup);

type Props = Partial<Parameters<typeof SearchSelect<string>>[0]>;
function Field({ start = null, ...p }: Props & { start?: string | null }) {
  const [value, setValue] = useState<string | null>(start);
  return h(SearchSelect<string>, { value, onChange: setValue, strict: true, options: [{ value: 'schwarz', label: 'schwarz' }, { value: 'weiss', label: 'weiss' }], ...p });
}
const type = (text: string) => fireEvent.change(screen.getByRole('combobox'), { target: { value: text } });
const texts = () => screen.queryAllByRole('option').map((o) => o.textContent);

describe('Auswahlfeld mit Hinzufügen (Regel 139)', () => {
  it('Enter legt den neuen Wert an und wählt ihn', async () => {
    const onCreate = vi.fn(async (l: string) => l);
    render(h(Field, { onCreate }));
    fireEvent.focus(screen.getByRole('combobox'));
    expect(screen.getByTestId('creatable-hint')).toBeTruthy();
    type('  hell   grün ');
    expect(texts()).toEqual(['„hell grün“ hinzufügen']);
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(onCreate).toHaveBeenCalledExactlyOnceWith('hell grün');
    await waitFor(() => expect(screen.getByRole<HTMLInputElement>('combobox').value).toBe(''));
  });

  it('während des Anlegens weitergetippt: Text und Liste bleiben, Zahlenfeld behält die neue Eingabe', async () => {
    for (const number of [false, true]) {
      let done = (_: string) => {};
      const onChange = vi.fn();
      render(h(Field, { onCreate: () => new Promise<string>((r) => (done = r)), onChange, ...(number ? { onQueryChange: vi.fn() } : {}) }));
      type('neu');
      fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
      type('schw');
      await act(async () => done('neu'));
      expect(screen.getByRole<HTMLInputElement>('combobox').value).toBe('schw');
      expect(texts()[0]).toBe('schwarz');
      expect(onChange.mock.calls).toEqual(number ? [] : [['neu']]);
      cleanup();
    }
  });

  it('gleicher Wert in anderer Schreibweise: kein Hinzufügen; ohne Recht nie', () => {
    const { unmount } = render(h(Field, { onCreate: async (l: string) => l }));
    type(' SCHWARZ ');
    expect(texts()).toEqual(['schwarz']);
    unmount();
    render(h(Field));
    type('türkis');
    expect(texts()).toEqual([]);
    expect(screen.getByText('Keine Treffer')).toBeTruthy();
  });

  it('deaktivierter Wert: wieder aktivieren in seiner Schreibweise', () => {
    const onCreate = vi.fn(async (l: string) => l);
    render(h(Field, { onCreate, inactive: ['Türkis'] }));
    type('türkis');
    fireEvent.click(screen.getByRole('option', { name: '„Türkis“ wieder aktivieren' }));
    expect(onCreate).toHaveBeenCalledWith('Türkis');
  });

  it('nicht gewählter Text verschwindet beim Verlassen, die Auswahl bleibt', () => {
    render(h(Field, { start: 'weiss', onCreate: async (l: string) => l }));
    type('türkis');
    fireEvent.blur(screen.getByRole('combobox'));
    expect(screen.getByTestId('creatable-value').textContent).toBe('weiss');
  });

  it('früher eingetippter Wert bleibt wählbar und lässt sich in die Tabelle aufnehmen', () => {
    render(h(Field, { start: 'türkis', onCreate: async (l: string) => l, options: [{ value: 'türkis', label: 'türkis', loose: true }] }));
    type('türkis');
    expect(texts()).toEqual(['türkis', '„türkis“ hinzufügen']);
  });

  it('genau Eingetipptes ist vorgewählt, auch hinter anderen Treffern', () => {
    render(h(Field, { options: [{ value: '150', label: '150' }, { value: '15', label: '15' }] }));
    type('15');
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(screen.getByTestId('creatable-value').textContent).toBe('15');
  });

  it('nirgends mehr Vorschlagslisten des Browsers (datalist)', () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.tsx') ? [join(dir, e.name)] : []));
    expect(['apps/web/src', 'packages/core/src'].flatMap(files).filter((f) => /<datalist/.test(readFileSync(f, 'utf8')))).toEqual([]);
  });
});
