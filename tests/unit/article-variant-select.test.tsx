import * as fx from '@cmx/fixtures';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement as h, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Article } from '@cmx/contracts';
import { ReceiptPositions } from '../../apps/web/src/modules/receipts/ReceiptPositions';
import { ArticleVariantSelect } from '../../apps/web/src/modules/shared/ArticleVariantSelect';

vi.mock('../../apps/web/src/modules/shared/fields', () => ({ LookupLabel: () => null, useAddInTab: () => () => undefined }));
vi.mock('../../apps/web/src/app/context', async (load) => ({ ...(await load<object>()), useApp: () => ({ lookups: [], settings: {} }), useCan: () => () => true, useLookupLabel: () => () => '' }));

afterEach(cleanup);

const base = fx.articles[0]!;
const article = (id: string, title: string, variants: { id: string; number?: string; name?: string }[]): Article => ({
  ...base,
  id,
  title,
  variants: variants.map((v, i) => ({ ...base.variants[0]!, id: v.id, number: v.number ?? '', name: v.name ?? '', isDefault: i === 0 })),
});
// wie auf dem Server nach der Übernahme der Artikelliste: kein Artikel hat eine Nummer
const articles = [article('a1', 'Villa', [{ id: 'v1' }]), article('a2', 'Attika', [{ id: 'v2' }]), article('a3', 'Kabel', [{ id: 'v3', number: 'K-10', name: '2 m' }, { id: 'v4', name: '5 m' }])];

function Field({ onChange }: { onChange?: (a: string | null, v: string | null) => void }) {
  const [value, setValue] = useState<string | null>(null);
  return h(ArticleVariantSelect, { articles, value, onChange: (a, v) => (setValue(v), onChange?.(a, v)), testId: 'feld' });
}
const texts = () => screen.getAllByRole('option').map((o) => o.textContent);

describe('Artikel- und Serverauswahl in Belegen und Leistungen', () => {
  it('zeigt ohne Eingabe alle Artikel, auch ohne Artikelnummer', () => {
    render(h(Field));
    fireEvent.focus(screen.getByRole('combobox'));
    expect(texts()).toEqual(['Attika', 'K-10 · Kabel · 2 m', 'Kabel · 5 m', 'Villa']);
  });

  it('filtert beim Tippen über Titel und Nummer', () => {
    render(h(Field));
    const input = screen.getByRole('combobox');
    fireEvent.change(input, { target: { value: 'vill' } });
    expect(texts()).toEqual(['Villa']);
    fireEvent.change(input, { target: { value: 'k-10' } });
    expect(texts()).toEqual(['K-10 · Kabel · 2 m']);
  });

  it('liefert Artikel und Variante und zeigt danach Nummer und Name (Regel 169)', () => {
    const onChange = vi.fn();
    render(h(Field, { onChange }));
    const input = screen.getByRole('combobox');
    fireEvent.focus(input);
    fireEvent.click(screen.getByRole('option', { name: 'Villa' }));
    expect(onChange).toHaveBeenLastCalledWith('a1', 'v1');
    expect(screen.getByTestId('creatable-value').textContent).toBe('Villa');
    fireEvent.change(input, { target: { value: 'K-10' } });
    fireEvent.click(screen.getByRole('option'));
    expect(onChange).toHaveBeenLastCalledWith('a3', 'v3');
    expect(screen.getByTestId('creatable-value').textContent).toBe('K-10 · Kabel · 2 m');
  });

  it('Serverposition: der eigene CMX-Server steht nicht zur Wahl, bleibt aber in bestehenden Belegen', () => {
    const position = { id: 'p1', kind: 'server' as const, title: '', articleId: null, variantId: null, serverId: null as string | null, quantity: 1, unitPrice: null, discountPercent: null, vatPercent: 8.1, note: '' };
    const servers = [{ ...fx.servers[0]!, id: 's1', name: 'example.ch · ONE', own: true }, { ...fx.servers[1]!, id: 's2', name: 'Kundenserver' }];
    const onChange = vi.fn();
    const props = { articles, servers, ro: false, errors: {}, onChange, onSwitch: () => undefined, onVariant: () => undefined, instances: [], pieceUnitId: 'stk', addMenu: () => null };
    const { rerender } = render(h(ReceiptPositions, { ...props, positions: [position] }));
    fireEvent.focus(within(screen.getByTestId('position-server-select')).getByRole('combobox'));
    expect(texts()).toEqual(['Kundenserver']);
    fireEvent.click(screen.getByRole('option'));
    expect(onChange).toHaveBeenCalledWith([{ ...position, serverId: 's2', unitId: 'stk' }]);
    rerender(h(ReceiptPositions, { ...props, positions: [{ ...position, serverId: 's1' }] }));
    expect(screen.getByTestId('creatable-value').textContent).toBe('example.ch · ONE');
  });

  it('Belegposition bietet Artikel ohne Nummer an', () => {
    const position = { id: 'p1', kind: 'article' as const, title: '', articleId: null, variantId: null, serverId: null, quantity: 1, unitPrice: null, discountPercent: null, vatPercent: 8.1, note: '' };
    const onVariant = vi.fn();
    render(h(ReceiptPositions, { positions: [position], articles, servers: [], ro: false, errors: {}, onChange: () => undefined, onSwitch: () => undefined, onVariant, instances: [], pieceUnitId: 'stk', addMenu: () => null }));
    const field = within(screen.getByTestId('position-article-select'));
    fireEvent.focus(field.getByRole('combobox'));
    fireEvent.click(field.getByRole('option', { name: 'Attika' }));
    expect(onVariant).toHaveBeenCalledWith(position, 'a2', 'v2');
  });
});
