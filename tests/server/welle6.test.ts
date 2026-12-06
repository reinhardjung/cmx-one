import { describe, expect, it } from 'vitest';
import { staticEntries } from '../../apps/web/src/modules/dashboard/registry';
import { Client, startServer } from './helpers';

/** Welle 6: Dashboard-Konfiguration wie CMX One 1.17 – hierarchische Kachelschlüssel je Benutzerkonto. */
describe('Dashboard-Konfiguration (Original-Baum)', () => {
  it('speichert alle Einträge des Baums („Alle ausblenden“) und Rail-Module getrennt', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login('member');
    const api = c.api();
    const ids = staticEntries().map((e) => e.id);
    expect(ids.length).toBeGreaterThan(200);
    const tiles = [...ids.filter((x) => x.includes(':')), 'start', ...Array.from({ length: 50 }, (_, i) => `start:servers:server-${i}`)];
    const p = await api.preferences.update({ hiddenTiles: tiles, hiddenModules: ['server', 'nav:keys'] });
    expect(new Set(p.hiddenTiles)).toEqual(new Set(tiles));
    expect(p.hiddenModules.sort()).toEqual(['nav:keys', 'server']);
    // gilt für das Benutzerkonto: neue Sitzung liest denselben Stand
    const again = new Client(s.url);
    await again.login('member');
    expect((await again.api().preferences.get()).hiddenTiles).toContain('start:general:panel-attention');
  });

  it('weist zu viele oder ungültige Schlüssel ab', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login('admin');
    const api = c.api();
    await expect(api.preferences.update({ hiddenTiles: Array.from({ length: 2001 }, (_, i) => `start:x:${i}`) })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.preferences.update({ hiddenTiles: ['start:<script>'] })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.preferences.update({ hiddenModules: Array.from({ length: 201 }, (_, i) => `m${i}`) })).rejects.toMatchObject({ code: 'validation' });
  });
});
