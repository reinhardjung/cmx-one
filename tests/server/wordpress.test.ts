import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

/** Shop → Home: WordPress-Instanzen; ohne WordPress-Anbindung ehrlich ohne Messwerte. */
describe('WordPress-Übersicht', () => {
  it('liefert nur aktive WordPress-Instanzen mit Server, ohne erfundene Messwerte', async () => {
    const srv = await startServer();
    const c = new Client(srv.url);
    expect((await c.req('GET', '/api/v1/wordpress/sites')).status).toBe(401);
    await c.login('admin');
    const api = c.api();
    const before = await api.wordpress.sites();
    expect(before.map((s) => s.name)).toEqual(['Atelier Magazin', 'Atelier Website', 'Bergwerk Shop', 'Kundenbereich', 'Projektseite', 'Website Staging']);
    expect(before.every((s) => s.site === null && s.error === null)).toBe(true);
    expect(before.find((s) => s.name === 'Bergwerk Shop')!.serverName).not.toBe('');

    // Anwendung mit Zusatz zählt, ähnliche Namen nicht; Papierkorb und Archiv bleiben aussen vor
    const base = { status: 'active' as const, serverId: null, domain: 'x.example.invalid', appVersion: '', contactId: null, notes: '', responsibleUserId: null, installPath: '' };
    await api.instances.save({ data: { ...base, name: 'Multisite', application: 'WordPress Multisite' } });
    await api.instances.save({ data: { ...base, name: 'Kein WP', application: 'WordPressy' } });
    const gone = await api.instances.save({ data: { ...base, name: 'Alt', application: 'wordpress' } });
    await api.instances.remove(gone.id, gone.version);
    const arch = await api.instances.save({ data: { ...base, name: 'Archiviert', application: 'WordPress' } });
    await api.instances.setArchived(arch.id, true);
    const after = (await api.wordpress.sites()).map((s) => s.name);
    expect(after).toContain('Multisite');
    expect(after).not.toContain('Kein WP');
    expect(after).not.toContain('Alt');
    expect(after).not.toContain('Archiviert');

    // Leserecht genügt: auch „Nur lesen“ sieht dieselbe Liste
    const ro = new Client(srv.url);
    await ro.login('readonly');
    expect((await ro.api().wordpress.sites()).length).toBe(after.length);
  });
});
