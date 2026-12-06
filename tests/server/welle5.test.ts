import { sid } from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { runTrashPurgeTick } from '../../apps/server/src/trash';
import { Client, startServer } from './helpers';

/** Welle 5: Papierkorb mit 90-Tage-Frist (G33) und gemeinsamer Ticketverlauf (G28) gegen die echte Datenbank. */
const TICKET_1 = sid(14, 1);

async function setup(role: 'admin' | 'member' = 'admin') {
  const s = await startServer();
  const c = new Client(s.url);
  await c.login(role);
  return { s, c, api: c.api() };
}
const task = (title: string) => ({ title, description: '', status: 'open', priority: 'normal', projectId: null, startDate: null, dueDate: null, progress: 0, responsibleUserId: null, timeSpentMinutes: 0, parentTaskId: null, isMilestone: false, dependsOnIds: [] }) as never;

describe('G33 Papierkorb', () => {
  it('Liste nennt „wird gelöscht am“ = Löschzeitpunkt + 90 Tage', async () => {
    const { api } = await setup();
    const a = await api.tasks.save({ data: task('Frist-Test') });
    await api.tasks.remove(a.id, a.version);
    const t = (await api.trash.list()).find((x) => x.id === a.id)!;
    expect(Date.parse(t.purgeAt) - Date.parse(t.deletedAt)).toBe(90 * 86_400_000);
  });

  it('nach 90 Tagen automatisch endgültig gelöscht (mit Audit), jüngere bleiben; noch verwendete bleiben liegen', async () => {
    const { api, s } = await setup();
    const old = await api.tasks.save({ data: task('Alt im Papierkorb') });
    const young = await api.tasks.save({ data: task('Jung im Papierkorb') });
    await api.tasks.remove(old.id, old.version);
    await api.tasks.remove(young.id, young.version);
    await s.db.query(`UPDATE task SET deleted_at = now() - interval '91 days' WHERE id = $1`, [old.id]);
    await s.db.query(`UPDATE task SET deleted_at = now() - interval '89 days' WHERE id = $1`, [young.id]);
    // verwendeter Kontakt (Belege verweisen darauf) bleibt trotz Frist liegen
    await api.contacts.remove(sid(3, 101));
    await s.db.query(`UPDATE contact SET deleted_at = now() - interval '120 days' WHERE id = $1`, [sid(3, 101)]);
    const r = await runTrashPurgeTick(s.db, s.config.storageDir);
    expect(r.purged).toBeGreaterThanOrEqual(1);
    expect(r.skipped).toBeGreaterThanOrEqual(1);
    const ids = (await api.trash.list()).map((x) => x.id);
    expect(ids).not.toContain(old.id);
    expect(ids).toContain(young.id);
    expect(ids).toContain(sid(3, 101));
    const audit = await api.audit('task', old.id);
    expect(audit.some((x) => x.summary.includes('nach 90 Tagen im Papierkorb automatisch gelöscht'))).toBe(true);
  });

  it('„Papierkorb leeren“ nur für Admins; Mitglieder dürfen einzelne Einträge weiterhin endgültig löschen', async () => {
    const { api } = await setup('member');
    const a = await api.tasks.save({ data: task('Mitglied') });
    await api.tasks.remove(a.id, a.version);
    await expect(api.trash.empty()).rejects.toMatchObject({ code: 'forbidden' });
    await api.trash.purge('task', a.id);
    expect((await api.trash.list()).some((x) => x.id === a.id)).toBe(false);
  });
});

describe('G28 Ticketverlauf', () => {
  it('Statuswechsel nennen, wer sie gesetzt hat', async () => {
    const { api } = await setup();
    const me = (await api.auth.session())!.user.id;
    const t = await api.tickets.get(TICKET_1);
    await api.tickets.save({ id: t.id, expectedVersion: t.version, data: { ...t, status: 'waiting', statusId: null } as never });
    const h = (await api.tickets.timing(TICKET_1)).history;
    expect(h.at(-1)).toMatchObject({ status: 'waiting', userId: me });
  });
});
