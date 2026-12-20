import { sid } from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

/** Issue 9 (20.12.2026): Rabatt pro Belegposition als Betrag oder in Prozent wird gespeichert und geprüft. */
describe('Belegposition: Rabatt als Betrag', () => {
  it('speichert den Betrag, lehnt negativ und „beides“ ab', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const r = await api.receipts.get(sid(5, 1));
    const withDisc = (patch: Record<string, unknown>) => r.positions.map((p) => (p.kind === 'article' ? { ...p, ...patch } : p));
    const { id, version, ...rest } = r;
    const saved = await api.receipts.save({ id, expectedVersion: version, data: { ...rest, positions: withDisc({ discountPercent: null, discountAmount: 50 }) } as never });
    const again = await api.receipts.get(saved.id);
    expect(again.positions.find((p) => p.kind === 'article')).toMatchObject({ discountAmount: 50, discountPercent: null });
    const { id: id2, version: v2, ...rest2 } = again;
    await expect(api.receipts.save({ id: id2, expectedVersion: v2, data: { ...rest2, positions: withDisc({ discountPercent: null, discountAmount: -5 }) } as never })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.receipts.save({ id: id2, expectedVersion: v2, data: { ...rest2, positions: withDisc({ discountPercent: 10, discountAmount: 5 }) } as never })).rejects.toMatchObject({ code: 'validation' });
  });
});
