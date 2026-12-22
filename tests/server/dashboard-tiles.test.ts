import { EMPTY_TILE, MAX_DASHBOARD_TILES, type DisplayTileInput, type TicketInput } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';
import { loginAs, setupOidc } from './oidc-helpers';

/** Auswahl freigegebener Kacheln je Person und Dashboard, Erledigt-Zeitpunkt der Tickets (Regel 112) */
const tile = (name: string): DisplayTileInput => ({ ...EMPTY_TILE, name, source: 'tickets', metric: 'open', dashboard: true });
async function setup() {
  const c = new Client((await startServer()).url);
  await c.login('admin');
  return c.api();
}

describe('Freigegebene Kacheln im Dashboard', () => {
  it('Auswahl gilt je Person und Dashboard, behält die Reihenfolge und verliert gelöschte Kacheln', async () => {
    const { srv, idp } = await setupOidc();
    const admin = (await loginAs(srv, idp, 'chef', 'cmx_admin', 'Chef')).api;
    const [a, b] = [await admin.displayTiles.save(undefined, tile('A')), await admin.displayTiles.save(undefined, tile('B'))];
    expect((await admin.preferences.get()).dashboardTiles).toEqual({});
    const chosen = { business: [b.id, a.id], 'tickets:support': [a.id] };
    expect((await admin.preferences.update({ dashboardTiles: chosen })).dashboardTiles).toEqual(chosen);
    // andere Einstellungen lassen die Auswahl stehen; andere Personen sehen sie nicht
    expect((await admin.preferences.update({ theme: 'dark' })).dashboardTiles).toEqual(chosen);
    expect((await (await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada Muster')).api.preferences.get()).dashboardTiles).toEqual({});
    await admin.displayTiles.remove(a.id);
    expect((await admin.preferences.get()).dashboardTiles).toEqual({ business: [b.id] });
    // unbekannte Kachel fällt weg statt das Speichern zu verhindern
    expect((await admin.preferences.update({ dashboardTiles: { start: [a.id, b.id] } })).dashboardTiles).toEqual({ start: [b.id] });
  });

  it('ungültige Auswahl wird abgelehnt und ändert nichts', async () => {
    const admin = await setup();
    const a = await admin.displayTiles.save(undefined, tile('A'));
    await admin.preferences.update({ dashboardTiles: { business: [a.id] } });
    for (const bad of [{ business: ['x'] }, { 'a b': [a.id] }, { business: a.id }, { business: Array.from({ length: MAX_DASHBOARD_TILES + 1 }, () => crypto.randomUUID()) }])
      await expect(admin.preferences.update({ dashboardTiles: bad as never })).rejects.toMatchObject({ code: 'validation' });
    expect((await admin.preferences.get()).dashboardTiles).toEqual({ business: [a.id] });
  });
});

it('Tickets: erledigt am = letzter Wechsel auf erledigt, nach dem Wiederöffnen leer', async () => {
  const api = await setup();
  const data: TicketInput = { subject: 'Test', description: '', status: 'open', statusId: null, priority: 'normal', contactId: null, projectId: null, fileIds: [], responsibleUserId: null, timeSpentMinutes: 0 } as never;
  const t = await api.tickets.save({ data });
  expect(t.closedAt ?? null).toBeNull();
  const from = Date.now() - 5000;
  const done = await api.tickets.save({ id: t.id, expectedVersion: t.version, data: { ...data, status: 'closed' } });
  expect(Date.parse((await api.tickets.get(t.id)).closedAt!)).toBeGreaterThan(from);
  await api.tickets.save({ id: t.id, expectedVersion: done.version, data: { ...data, status: 'open' } });
  expect((await api.tickets.get(t.id)).closedAt ?? null).toBeNull();
});
