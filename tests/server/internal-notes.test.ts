import { sid } from '@cmx/fixtures';
import { readZip, writeZip, type Note } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { OWN_SERVER_NOTE } from '../../apps/server/src/platform/install-owner';
import { Client, startServer } from './helpers';

/** Interne Notizen in allen Modulen (Regel 106, Migration 0129) */
const note = (text: string): Note => ({ id: crypto.randomUUID(), subjectId: null, date: '2026-12-22', time: '16:04', text });

async function boot() {
  const s = await startServer({ maxUploadBytes: 20 * 1024 * 1024 });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  return { s, c, api, me: (await api.auth.session())!.user.id };
}

describe('Interne Notizen', () => {
  it('Übernahme: Kommentare mit Verfasser und Zeit, einfache Notizfelder, nichts doppelt; Verlauf und Merkmal des eigenen Servers bleiben', async () => {
    const { s, api, me } = await boot();
    const q = (sql: string, p: unknown[] = []) => s.db.query(sql, p);
    const ids = { task: sid(13, 1), project: sid(12, 1), ticket: sid(14, 1) };
    for (const [entity, svc] of [['task', api.tasks], ['project', api.projects], ['ticket', api.tickets]] as const) {
      ids[entity] = (await svc.list({ page: 1, pageSize: 1 })).items[0]!.id;
      await q('DELETE FROM note WHERE owner_id = $1', [ids[entity]]);
      await q('DELETE FROM record_comment WHERE entity_id = $1', [ids[entity]]);
    }
    const comment = (entity: string, id: string, text: string, visibility: string, author: string | null, at: string) =>
      q('INSERT INTO record_comment (id, entity, entity_id, text, visibility, author_user_id, created_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6)', [entity, id, text, visibility, author, at]);
    await comment('task', ids.task, 'zuerst', 'internal', me, '2026-07-01T08:15:30Z');
    await comment('task', ids.task, '<p><strong>danach</strong></p>', 'public', me, '2026-12-01T23:30:00Z');
    await comment('project', ids.project, 'am Projekt', 'internal', me, '2026-12-02T08:00:00Z');
    await comment('ticket', ids.ticket, 'intern am Ticket', 'internal', me, '2026-12-02T08:00:00Z');
    await comment('ticket', ids.ticket, 'an den Kunden', 'public', me, '2026-12-02T09:00:00Z');
    await comment('ticket', ids.ticket, 'Entstört', 'internal', null, '2026-12-02T10:00:00Z');
    const [own, other] = (await q('SELECT id FROM server ORDER BY id LIMIT 2')).rows.map((r) => r.id as string);
    await q('DELETE FROM note WHERE owner_id = ANY($1::uuid[])', [[own, other]]);
    await q('UPDATE server SET notes = $2 WHERE id = $1', [own, OWN_SERVER_NOTE]);
    await q("UPDATE server SET notes = 'Kunde ruft vor Wartung an' WHERE id = $1", [other]);
    const inst = (await q('SELECT id FROM instance LIMIT 1')).rows[0].id;
    await q("DELETE FROM note WHERE owner_id = $1", [inst]);
    await q("UPDATE instance SET notes = 'Alter Text' WHERE id = $1", [inst]);

    expect((await q('SELECT move_legacy_notes() AS n')).rows[0].n).toBe(6);
    expect((await q('SELECT move_legacy_notes() AS n')).rows[0].n).toBe(0);

    // neueste zuerst, Zeit in der Schweiz (Sommer +2, Winter +1), Formatierung bleibt
    expect((await api.tasks.get(ids.task)).notes).toMatchObject([
      { text: '<p><strong>danach</strong></p>', date: '2026-12-02', time: '00:30', authorUserId: me },
      { text: 'zuerst', date: '2026-07-01', time: '10:15', authorUserId: me, createdAt: '2026-07-01T08:15:30.000Z' },
    ]);
    expect((await api.projects.get(ids.project)).notes!.map((n) => n.text)).toEqual(['am Projekt']);
    expect((await api.tickets.get(ids.ticket)).notes!.map((n) => n.text)).toEqual(['intern am Ticket']);
    expect((await api.comments.list('ticket', ids.ticket)).map((x) => x.text)).toEqual(['an den Kunden', 'Entstört']);
    // die alten Zeilen bleiben (als gelöscht markiert) in der Datenbank
    expect((await q('SELECT count(*)::int AS n FROM record_comment WHERE entity_id = ANY($1::uuid[])', [Object.values(ids)])).rows[0].n).toBe(6);
    expect((await q('SELECT notes FROM server WHERE id = $1', [own])).rows[0].notes).toBe(OWN_SERVER_NOTE);
    expect((await api.servers.get(own!)).notes).toEqual([]);
    expect((await api.servers.get(other!)).notes).toMatchObject([{ text: 'Kunde ruft vor Wartung an', authorUserId: null }]);
    expect((await api.instances.get(inst)).notes).toMatchObject([{ text: 'Alter Text' }]);
  });

  it('Import einer älteren Datensicherung wandelt Notizfelder und interne Kommentare um', async () => {
    const { s, api, me } = await boot();
    const task = (await api.tasks.list({ page: 1, pageSize: 1 })).items[0]!.id;
    await s.db.query('DELETE FROM note WHERE owner_id = $1', [task]);
    await s.db.query("INSERT INTO record_comment (id, entity, entity_id, text, visibility, author_user_id) VALUES (gen_random_uuid(), 'task', $1, 'Aus der alten Sicherung', 'internal', $2)", [task, me]);
    const zip = await api.systemData.exportZip();
    const file = new File([(await writeZip(await readZip(new Uint8Array(await zip.blob.arrayBuffer())))) as BlobPart], 'alt.zip', { type: 'application/zip' });
    await api.systemData.importZip(file, 'replace');
    expect((await api.tasks.get(task)).notes).toMatchObject([{ text: 'Aus der alten Sicherung', authorUserId: me }]);
  });

  it('Freigabe „Kommentieren“: eigene Notizen ja, fremde bleiben unverändert', async () => {
    const { s, c, api, me } = await boot();
    const p = await api.projects.save({ data: { name: 'Umbau', description: '', status: 'planned', progress: 0, startDate: null, dueDate: null, contactId: null, groupId: null, responsibleUserId: null, fileIds: [], notes: [note('Von der Leitung')] } });
    await s.db.query('UPDATE note SET created_by = NULL WHERE owner_id = $1', [p.id]);
    await s.db.query('UPDATE project SET created_by = NULL WHERE id = $1', [p.id]);
    await api.grants.set('project', p.id, [{ subjectType: 'user', subjectId: me, level: 'comment' }]);
    await c.login('member');
    const cur = await api.projects.get(p.id);
    expect(cur.myAccess).toBe('comment');
    const saved = await api.notes.save('project', p.id, [note('Von mir'), { ...cur.notes![0]!, text: 'verfälscht' }], { expectedVersion: cur.version });
    expect(saved.notes!.map((n) => [n.text, n.authorUserId])).toEqual([['Von mir', me], ['Von der Leitung', null]]);
    expect((await api.notes.save('project', p.id, [])).notes!.map((n) => n.text)).toEqual(['Von der Leitung']);
  });
});
