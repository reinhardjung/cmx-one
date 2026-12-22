import type { BudgetItemInput } from '@cmx/contracts';
import { emptyBudgetItem } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

/** Budgetposten (22.12.2026, Regel 114) */
const CONTACT = '00000000-0003-4000-8000-000000000001';
const input = (o: Partial<BudgetItemInput> = {}): BudgetItemInput => ({ ...emptyBudgetItem('2026-12-22'), title: 'Telefon', category: 'Kommunikation', amount: 290, contactIds: [CONTACT], ...o });
const fields = (p: Promise<unknown>) => p.then(() => [], (e: { fieldErrors?: { field: string }[] }) => (e.fieldErrors ?? []).map((x) => x.field));

describe('Budgetposten', () => {
  it('anlegen, suchen, ändern, kopieren, löschen; ein Kontakt zählt nur bei einem Posten', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login('admin');
    const api = c.api();
    const a = await api.budgetItems.save({ data: input({ title: '  Telefon ' }) });
    expect(a).toMatchObject({ title: 'Telefon', kind: 'expense', interval: 'month', amount: 290, startDate: '2026-12-01', endDate: null, contactIds: [CONTACT] });
    expect((await api.budgetItems.list({ page: 1, pageSize: 10, search: 'kommunikation' })).items.map((x) => x.id)).toEqual([a.id]);

    expect(await fields(api.budgetItems.save({ data: input({ title: '', amount: 0 }) }))).toEqual(expect.arrayContaining(['title', 'amount']));
    expect(await fields(api.budgetItems.save({ data: input({ title: 'Doppelt' }) }))).toEqual(['contactIds']);
    // gleichzeitig: nur einer darf gewinnen
    const other = '00000000-0003-4000-8000-000000000002';
    const both = await Promise.allSettled(['A', 'B'].map((title) => api.budgetItems.save({ data: input({ title, contactIds: [other] }) })));
    expect(both.filter((x) => x.status === 'fulfilled')).toHaveLength(1);

    // den eigenen Posten ändern ist kein Konflikt; ohne Kontakte als Quelle bleiben keine gespeichert
    const b = await api.budgetItems.save({ id: a.id, expectedVersion: a.version, data: { ...a, amount: 300 } });
    expect(b.amount).toBe(300);
    const copy = await api.budgetItems.duplicate(a.id);
    expect(copy.contactIds).toEqual([CONTACT]);
    const none = await api.budgetItems.save({ id: copy.id, expectedVersion: copy.version, data: { ...copy, source: 'none' } });
    expect(none.contactIds).toEqual([]);
    await api.budgetItems.remove(a.id, b.version);
    expect((await api.budgetItems.save({ data: input({ title: 'Neu' }) })).contactIds).toEqual([CONTACT]);
  });

  it('nur Administration: weder Liste, Datensatz, Verlauf, Papierkorb noch Export für andere', async () => {
    const s = await startServer();
    const admin = new Client(s.url);
    await admin.login('admin');
    const a = await admin.api().budgetItems.save({ data: input({ title: 'Löhne geheim' }) });
    const gone = await admin.api().budgetItems.save({ data: input({ title: 'Löhne gelöscht', source: 'none' }) });
    await admin.api().budgetItems.remove(gone.id, gone.version);
    for (const role of ['member', 'readonly'] as const) {
      const c = new Client(s.url);
      await c.login(role);
      const api = c.api();
      const code = (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string }) => e.code);
      expect(await code(api.budgetItems.list({ page: 1, pageSize: 10 })), role).toBe('forbidden');
      expect(await code(api.budgetItems.get(a.id)), role).toBe('forbidden');
      expect(await code(api.budgetItems.save({ data: input({ title: 'x' }) })), role).toBe('forbidden');
      expect(await code(api.audit('budget', a.id)), role).toBe('forbidden');
      expect((await api.trash.list()).map((x) => x.entity), role).not.toContain('budget');
      expect(JSON.stringify(await api.search('Löhne')), role).not.toContain('geheim');
    }
  });
});
