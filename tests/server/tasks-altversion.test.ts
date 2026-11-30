import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

const strip = <T extends Record<string, unknown>>(o: T) => {
  const { id: _i, version: _v, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...rest } = o;
  return rest;
};

/** Aufgaben wie CMX Projects (Altversion): Unteraufgaben, Meilenstein, Abhängigkeiten, Zeitbuchungen. */
describe('Aufgabenstruktur', () => {
  it('Zeitbuchungen ergeben die erfasste Zeit; Unteraufgabe und Abhängigkeit werden gespeichert', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const [a, b] = (await api.tasks.list({ page: 1, pageSize: 10 })).items;
    const saved = await api.tasks.save({
      id: a!.id,
      expectedVersion: a!.version,
      data: { ...strip(a as never), isMilestone: true, dependsOnIds: [b!.id], timeEntries: [
        { id: crypto.randomUUID(), date: '2026-11-20', minutes: 90, note: 'Analyse', userId: null },
        { id: crypto.randomUUID(), date: '2026-11-21', minutes: 45, note: '', userId: null },
      ] } as never,
    });
    expect(saved.timeSpentMinutes).toBe(135);
    expect(saved.isMilestone).toBe(true);
    expect(saved.dependsOnIds).toEqual([b!.id]);
    const child = await api.tasks.save({ data: { ...strip(b as never), title: 'Teil A', parentTaskId: a!.id, dependsOnIds: [], timeEntries: [] } as never });
    expect(child.parentTaskId).toBe(a!.id);
    const kids = await api.tasks.list({ page: 1, pageSize: 10, filters: { parentTaskId: a!.id } });
    expect(kids.items.map((x) => x.id)).toEqual([child.id]);
  });

  it('verhindert Kreise bei Unteraufgaben und Abhängigkeiten', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const [a, b] = (await api.tasks.list({ page: 1, pageSize: 10 })).items;
    const child = await api.tasks.save({ data: { ...strip(b as never), title: 'Kind', parentTaskId: a!.id, dependsOnIds: [], timeEntries: [] } as never });
    // a unter sein eigenes Kind hängen → Kreis
    await expect(api.tasks.save({ id: a!.id, expectedVersion: a!.version, data: { ...strip(a as never), parentTaskId: child.id } as never })).rejects.toThrow();
    // b erfordert a, a erfordert b → Kreis
    const b2 = await api.tasks.save({ id: b!.id, expectedVersion: b!.version, data: { ...strip(b as never), dependsOnIds: [a!.id] } as never });
    const a1 = await api.tasks.get(a!.id);
    await expect(api.tasks.save({ id: a!.id, expectedVersion: a1.version, data: { ...strip(a1 as never), dependsOnIds: [b2.id] } as never })).rejects.toThrow();
    // ungültige Dauer
    await expect(api.tasks.save({ id: a!.id, expectedVersion: a1.version, data: { ...strip(a1 as never), timeEntries: [{ id: crypto.randomUUID(), date: '2026-11-20', minutes: 0, note: '', userId: null }] } as never })).rejects.toThrow();
  });
});
