import { ApiError } from '@cmx/contracts';
import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { remainingErrors, useLiveErrors } from '../../apps/web/src/app/live-errors';

/** Regel 172: Eine rote Meldung verschwindet, sobald ihr Feld ausgefüllt oder geändert ist. */
describe('Rote Meldungen am Feld', () => {
  const errors = { title: 'Titel fehlt.', 'variants.0.title': 'Bezeichnung fehlt.', 'variants.1.title': 'Bezeichnung fehlt.' };
  const before = { title: '', variants: [{ id: 'a', title: '' }, { id: 'b', title: '' }] };

  it('blendet nur die Meldung des geänderten Feldes aus', () => {
    const now = { title: '', variants: [{ id: 'a', title: 'S' }, { id: 'b', title: '' }] };
    expect(Object.keys(remainingErrors(errors, before, now))).toEqual(['title', 'variants.1.title']);
  });

  it('eine gelöschte oder verschobene Zeile nimmt ihre Meldung mit', () => {
    expect(remainingErrors(errors, before, { title: 'x', variants: [{ id: 'b', title: '' }] })).toEqual({ 'variants.0.title': 'Bezeichnung fehlt.' });
    expect(Object.keys(remainingErrors({ 'variants.0.title': 'x' }, before, { ...before, variants: [...before.variants].reverse() }))).toEqual(['variants.1.title']);
  });

  it('Meldungen ohne Feld bleiben, Meldungen zu einer Liste verschwinden mit dem ersten Eintrag', () => {
    expect(remainingErrors({ usage: 'Wird verwendet.' }, { name: '' }, { name: 'x' })).toEqual({ usage: 'Wird verwendet.' });
    expect(remainingErrors({ positions: 'Fehlt.' }, { positions: [] }, { positions: [{ id: 'p' }] })).toEqual({});
  });

  it('gilt auch für die Fehlerantwort des Servers und beginnt nach jedem Speichern neu', () => {
    const first = new ApiError('validation', 'Bitte prüfen.', [{ field: 'name', message: 'Fehlt.' }]);
    const { result, rerender } = renderHook(({ e, v }: { e: ApiError | null; v: { name: string } }) => useLiveErrors(e, v), { initialProps: { e: first as ApiError | null, v: { name: '' } } });
    expect(result.current).toBe(first);
    rerender({ e: first, v: { name: 'x' } });
    expect(result.current).toBeNull();
    const again = new ApiError('validation', 'Bitte prüfen.', [{ field: 'name', message: 'Zu kurz.' }]);
    rerender({ e: again, v: { name: 'x' } });
    expect(result.current?.fieldErrors[0]?.message).toBe('Zu kurz.');
    const server = new ApiError('unavailable', 'Nicht erreichbar.');
    rerender({ e: server, v: { name: 'y' } });
    expect(result.current).toBe(server);
  });
});
