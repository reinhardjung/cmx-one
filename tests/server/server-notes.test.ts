import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

/** Notizen am Server (17.12.2026): Kachel wie bei Kontakten, gespeichert in note (owner_type server) */
describe('Server-Notizen', () => {
  it('speichert, lädt und entfernt Notizen am Server; endgültiges Löschen räumt sie weg', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const server = await api.servers.save({ data: { name: 'Web 1', status: 'active', hostname: 'web1.example.ch', ipAddress: '', os: 'Debian', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: 'deploy' } });
    expect(server.notes).toEqual([]);
    const note = { id: crypto.randomUUID(), subjectId: null, date: '2026-12-17', time: '20:43', text: 'Doctor-Ausgabe\nalles ok' };
    const saved = await api.servers.save({ id: server.id, expectedVersion: server.version, data: { ...server, notes: [note] } });
    expect(saved.notes).toMatchObject([{ ...note, authorUserId: saved.updatedBy }]);
    expect((await api.servers.get(server.id)).notes![0]!.text).toBe('Doctor-Ausgabe\nalles ok');
    const rows = (await s.db.query("SELECT owner_type FROM note WHERE owner_id = $1", [server.id])).rows;
    expect(rows).toEqual([{ owner_type: 'server' }]);
    const cleared = await api.servers.save({ id: server.id, expectedVersion: saved.version, data: { ...saved, notes: [] } });
    expect(cleared.notes).toEqual([]);
    await api.servers.save({ id: server.id, expectedVersion: cleared.version, data: { ...cleared, notes: [note] } });
    await s.db.query('DELETE FROM server WHERE id = $1', [server.id]);
    expect((await s.db.query('SELECT count(*)::int AS n FROM note WHERE owner_id = $1', [server.id])).rows[0].n).toBe(0);
  });
});
