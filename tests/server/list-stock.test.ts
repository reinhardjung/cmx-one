import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

/** Original CMX One: Bestand „Aktive / Archivierte / Alle“ über der Liste. */
describe('Listenbestand', () => {
  it('aktiv (Standard), nur archivierte, alle', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login('admin');
    const api = c.api();
    const all = await api.tasks.list({ page: 1, pageSize: 100 });
    const first = all.items[0]!;
    await api.tasks.setArchived(first.id, true);
    expect((await api.tasks.list({ page: 1, pageSize: 100 })).total).toBe(all.total - 1);
    const archived = await api.tasks.list({ page: 1, pageSize: 100, archivedOnly: true });
    expect(archived.items.map((t) => t.id)).toEqual([first.id]);
    expect((await api.tasks.list({ page: 1, pageSize: 100, includeArchived: true })).total).toBe(all.total);
  });
});
