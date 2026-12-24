import { EMPTY_TILE, TILE_SOURCES, tileTypesFor, type CmxApi, type DashboardTile, type TileView } from '@cmx/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { MockDb } from '../../apps/web/src/adapters/mock/db';
import { createMockApi } from '../../apps/web/src/adapters/mock/mock-api';
import { releasedLink } from '../../apps/web/src/app/released-tile-link';
import { parseHash } from '../../apps/web/src/app/router';
import { parseTile, tileMatcher } from '../../apps/web/src/app/tile-filters';
import { listAll } from '../../apps/web/src/modules/projects/boards';

/** Regel 132: Die Liste hinter einer selbst erstellten Kachel zeigt genau das, was die Kachel zählt. */
let api: CmxApi;
beforeAll(() => {
  const db = new MockDb();
  db.setControls({ latency: 0, role: 'admin' });
  api = createMockApi(db);
});
const service = (path: string) => (path === 'payments' ? api.transactions : path === 'files' ? api.files : api[path as 'tickets']) as CmxApi['tickets'];
/** Anzahl der Einträge in der Liste, die der letzte Klick geöffnet hat */
async function opened(): Promise<number> {
  const r = parseHash(window.location.hash);
  const path = r.segments.join('/');
  const raw = r.params.get('tile');
  const tile = parseTile(path === 'payments' ? 'transactions' : path === 'files' ? 'files-all' : path, raw);
  const known = raw === 'all' ? 0 : raw!.split(',').filter((x) => x !== 'recent').length;
  expect(tile.parts, `unbekannter Filter in ${raw}`).toHaveLength(known);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Zurich' });
  const match = await tileMatcher(tile, api, { today, lookups: await api.lookups.all() });
  return (await listAll(service(path) as never, {})).filter(match).length;
}
async function views(source: string, metric: string, period: DashboardTile['period'], subjects: DashboardTile['subjects'] = []): Promise<[DashboardTile, TileView][]> {
  const input = { ...EMPTY_TILE, name: 'Test', source, metric, period, subjects } as typeof EMPTY_TILE;
  const m = TILE_SOURCES.find((s) => s.key === source)!.metrics.find((x) => x.key === metric)!;
  return (await api.displayTiles.preview({ ...input, type: tileTypesFor(m)[0]!.key })).map((v) => [{ id: 'x', name: 'Test', source, metric, period, subjects, type: v.type }, v]);
}
const COUNTED = [
  ['receipts', ['open', 'due-week', 'overdue', 'supplier-open', 'quotes', 'created']],
  ['payments', ['incoming-count', 'unassigned']],
  ['articles', ['count']],
  ['contacts', ['count', 'new']],
  ['agreements', ['active', 'ending']],
  ['files', ['count', 'new']],
  ['tickets', ['open', 'new', 'unread', 'closed', 'overdue', 'priority', 'group']],
  ['projects', ['running', 'state', 'overdue']],
  ['tasks', ['open', 'overdue', 'week']],
  ['inventory', ['count', 'state']],
] as const;

describe('Freigegebene Kacheln: Zahl und Liste stimmen überein', () => {
  for (const [source, metrics] of COUNTED)
    it.each([...metrics])(`${source}/%s`, async (metric) => {
      const ctx = { lookups: await api.lookups.all(), users: await api.users.list() };
      for (const period of ['last30', 'last12m'] as const)
        for (const [tile, view] of await views(source, metric, period)) {
          const link = releasedLink(tile, view, ctx)!;
          if (tile.type === 'number' && view.data.state === 'ok') {
            link.open();
            expect(await opened(), `${period}, ganze Kachel`).toBe(view.data.value);
          }
          if (tile.type !== 'bars') continue;
          for (const p of view.data.parts) {
            const part = link.part(p.label);
            expect(part, `Zeile ${p.label}`).toBeTruthy();
            part!();
            expect(await opened(), `${period}, Zeile ${p.label}`).toBe(p.value);
          }
        }
    });

  it('Auswahl einzelner Gruppen gilt auch in der Liste', async () => {
    const lookups = await api.lookups.all();
    const groups = lookups.filter((l) => l.type === 'ticket.group').slice(0, 2);
    const [tile, view] = (await views('tickets', 'open', 'last30', groups.map((g) => ({ id: g.id, label: g.label })))).find(([t]) => t.type === 'number')!;
    releasedLink(tile, view, { lookups, users: [] })!.open();
    expect(await opened()).toBe(view.data.value);
  });

  it('Tabellenzeilen führen zu ihrem Eintrag', async () => {
    for (const [source, metric] of [['tickets', 'open'], ['receipts', 'open'], ['projects', 'running'], ['tasks', 'open']] as const) {
      const [tile, view] = (await views(source, metric, 'last30')).find(([t]) => t.type === 'table')!;
      releasedLink(tile, view, { lookups: [], users: [] })!.part(view.data.table.rows[0]!.cells[0]!)!();
      expect(await opened(), source).toBeGreaterThan(0);
    }
  });

  it('jede Quelle führt irgendwohin, ausser Uhr, Wetter, Text und Kamera', async () => {
    for (const s of TILE_SOURCES)
      for (const m of s.metrics) {
        const link = releasedLink({ id: 'x', name: '', source: s.key, metric: m.key, type: 'number', period: 'last30', subjects: [] }, undefined, { lookups: [], users: [] });
        expect(!!link, `${s.key}/${m.key}`).toBe(!['cameras', 'general'].includes(s.key));
        if (!link) continue;
        window.location.hash = '';
        link.open();
        expect(window.location.hash, `${s.key}/${m.key}`).toMatch(/^#\/\w/);
      }
  });
});
