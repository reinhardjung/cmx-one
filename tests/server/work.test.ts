import { sid } from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { runReminderTick } from '../../apps/server/src/work-reminders';
import { Client, startServer } from './helpers';

/** Welle 4: Zeiterfassung (G26) und Termine (G25) gegen die echte Datenbank. */
const TASK_1 = sid(13, 1);
const TICKET_2 = sid(14, 2);
const PROJ_WEBSITE = sid(6, 4);
const ORG_ATELIER = sid(3, 101);

async function setup() {
  const s = await startServer();
  const c = new Client(s.url);
  await c.login();
  return { s, c, api: c.api() };
}
const entry = (target: Record<string, string>, minutes: number, extra: Record<string, unknown> = {}) => ({ userId: null, date: '2026-11-24', minutes, description: 'Test', billable: true, rate: 120, taskId: null, ticketId: null, projectId: null, ...target, ...extra });

describe('G26 Zeiterfassung', () => {
  it('Migration: Seed-Zeiten liegen als Zeiteinträge vor; Summen an Aufgabe und Ticket, Ticketzeiten nutzen sie', async () => {
    const { api } = await setup();
    expect((await api.tasks.get(TASK_1)).timeSpentMinutes).toBe(90);
    const t = await api.tickets.get(TICKET_2);
    expect(t.timeSpentMinutes).toBe(45);
    expect((await api.tickets.timing(TICKET_2)).workMinutes).toBe(45);
    const all = await api.timeEntries.list({ page: 1, pageSize: 50, filters: { effectiveProjectId: PROJ_WEBSITE } });
    // Aufgabe 1 (Website) und direkter Projekteintrag
    expect(all.items.map((x) => x.minutes).sort((a, b) => a - b)).toEqual([30, 90]);
    expect(all.items.every((x) => x.contactId === ORG_ATELIER)).toBe(true);
  });

  it('genau ein Bezug, Dauer 1–1440; Löschen und Wiederherstellen führen die Summe nach', async () => {
    const { api } = await setup();
    await expect(api.timeEntries.save({ data: entry({ taskId: TASK_1, ticketId: TICKET_2 }, 30) })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.timeEntries.save({ data: entry({ taskId: TASK_1 }, 0) })).rejects.toMatchObject({ code: 'validation' });
    const x = await api.timeEntries.save({ data: entry({ taskId: TASK_1 }, 30) });
    expect(x.targetTitle).toBe('Inhalte migrieren');
    expect((await api.tasks.get(TASK_1)).timeSpentMinutes).toBe(120);
    await api.timeEntries.remove(x.id);
    expect((await api.tasks.get(TASK_1)).timeSpentMinutes).toBe(90);
    await api.timeEntries.restore(x.id);
    expect((await api.tasks.get(TASK_1)).timeSpentMinutes).toBe(120);
  });

  it('Timer: Start (Serverzeit), zweiter Start stoppt den ersten, Stopp ergibt mindestens 1 Minute', async () => {
    const { api, s } = await setup();
    const a = await api.timeEntries.start({ taskId: TASK_1 }, 'Analyse');
    expect(a.runningSince).toBeTruthy();
    expect(a.minutes).toBe(0);
    expect((await api.timeEntries.running())?.id).toBe(a.id);
    // 5 Minuten zurückdatieren
    await s.db.query(`UPDATE time_entry SET running_since = now() - interval '5 minutes' WHERE id = $1`, [a.id]);
    const b = await api.timeEntries.start({ ticketId: TICKET_2 }, '');
    const aDone = await api.timeEntries.get(a.id);
    expect(aDone.runningSince).toBeNull();
    expect(aDone.minutes).toBe(5);
    const stopped = await api.timeEntries.stop(b.id);
    expect(stopped.minutes).toBeGreaterThanOrEqual(1);
    expect(await api.timeEntries.running()).toBeNull();
    await expect(api.timeEntries.stop(b.id)).rejects.toMatchObject({ code: 'validation' });
  });

  it('Übernahme in eine neue Rechnung: Positionen, Projekt/Kontakt, danach verrechnet und unveränderlich', async () => {
    const { api } = await setup();
    const x1 = await api.timeEntries.save({ data: entry({ projectId: PROJ_WEBSITE }, 90, { description: 'Konzept' }) });
    const x2 = await api.timeEntries.save({ data: entry({ taskId: TASK_1 }, 45, { description: '' }) });
    const r = await api.timeEntries.bill([x1.id, x2.id], null);
    expect(r.type).toBe('invoice');
    expect(r.status).toBe('draft');
    expect(r.contactId).toBe(ORG_ATELIER);
    expect(r.projectId).toBe(PROJ_WEBSITE);
    expect(r.number).toMatch(/^RE-\d{6}-\d{6}/);
    expect(r.positions.map((p) => [p.title, p.quantity, p.unitPrice])).toEqual([
      ['Konzept', 1.5, 120],
      ['Inhalte migrieren', 0.75, 120],
    ]);
    expect(r.positions[0]!.note).toContain('24.11.2026');
    const billed = await api.timeEntries.get(x1.id);
    expect(billed.receiptId).toBe(r.id);
    await expect(api.timeEntries.save({ id: billed.id, expectedVersion: billed.version, data: { ...entry({ projectId: PROJ_WEBSITE }, 60) } })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.timeEntries.bill([x1.id], null)).rejects.toMatchObject({ code: 'validation' });
    // offen verrechenbar filtert verrechnete heraus
    const open = await api.timeEntries.list({ page: 1, pageSize: 50, filters: { billable: 'true', billed: 'offen' } });
    expect(open.items.some((x) => x.id === x1.id)).toBe(false);
  });

  it('Übernahme in einen bestehenden Entwurf; fehlender Satz und fremder Kontakt werden abgewiesen', async () => {
    const { api } = await setup();
    const noRate = await api.timeEntries.save({ data: entry({ projectId: PROJ_WEBSITE }, 30, { rate: null }) });
    await expect(api.timeEntries.bill([noRate.id], null)).rejects.toMatchObject({ code: 'validation', message: expect.stringContaining('Satz') });
    const portal = await api.timeEntries.save({ data: entry({ taskId: sid(13, 2) }, 60) }); // Kundenportal → Bergwerk
    const draft = (await api.timeEntries.bill([portal.id], null));
    const other = await api.timeEntries.save({ data: entry({ projectId: PROJ_WEBSITE }, 30) });
    await expect(api.timeEntries.bill([other.id], draft.id)).rejects.toMatchObject({ code: 'validation', message: expect.stringContaining('anderen Kontakt') });
    const more = await api.timeEntries.save({ data: entry({ taskId: sid(13, 2) }, 15, { description: 'Nachtrag' }) });
    const r = await api.timeEntries.bill([more.id], draft.id);
    expect(r.id).toBe(draft.id);
    expect(r.positions.map((p) => p.title)).toEqual(['Test', 'Nachtrag']);
  });
});

describe('Leistungen abrechnen (22.12.2026)', () => {
  it('gleichzeitige Rechnungen: genau eine verrechnet, die andere wird abgewiesen', async () => {
    const { api, s } = await setup();
    const p = await api.projects.save({ data: { name: 'Fest', description: '', status: 'planned', progress: 0, startDate: null, dueDate: null, contactId: ORG_ATELIER, groupId: null, responsibleUserId: null, fileIds: [], billingMode: 'fixed', fixedPrice: 100 } as never });
    for (let i = 0; i < 4; i++) {
      const a = await api.timeEntries.save({ data: entry({ taskId: TASK_1 }, 30) });
      const b = await api.timeEntries.save({ data: entry({ taskId: TASK_1 }, 45) });
      const run = (ids: string[]) => api.services.invoice({ taskId: TASK_1 }, ids.map((id) => ({ key: `time:${id}` })));
      const res = await Promise.allSettled([run([a.id, b.id]), run([b.id, a.id]), run([a.id]), run([b.id])]);
      for (const x of res) if (x.status === 'rejected') expect(x.reason).toMatchObject({ code: 'validation' });
      for (const id of [a.id, b.id]) {
        const n = (await s.db.query('SELECT count(*)::int AS n FROM receipt_position WHERE time_entry_id = $1', [id])).rows[0].n;
        expect(n).toBe(1);
      }
    }
    const res = await Promise.allSettled([60, 60, 60].map((amount) => api.services.invoice({ projectId: p.id }, [{ key: `fixed:${p.id}`, amount }])));
    expect(res.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect((await api.projects.get(p.id)).fixedBilled).toBe(60);
  });

  it('gleichzeitiges Speichern zweier Entwürfe mit derselben Position (ohne Verklemmung)', async () => {
    const { api } = await setup();
    const x = await api.timeEntries.save({ data: entry({ taskId: TASK_1 }, 30) });
    const position = (await api.services.open({ taskId: TASK_1 })).services.find((y) => y.id === x.id)!.position;
    const d1 = await api.services.invoice({ taskId: TASK_1 }, [{ key: `time:${x.id}` }]);
    const empty = await api.receipts.save({ id: d1.id, expectedVersion: d1.version, data: { ...d1, positions: [] } });
    const d2 = await api.receipts.duplicate(d1.id);
    const save = (r: typeof d1, n: number) => api.receipts.save({ id: r.id, expectedVersion: r.version, data: { ...r, positions: [{ ...position, id: sid(99, n) }] } });
    const res = await Promise.allSettled([save(empty, 1), save(d2, 2)]);
    expect(res.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((res.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'validation', message: expect.stringContaining('bereits verrechnet') });
  });

  it('Belegliste als ZIP einspielen: Verbindung bleibt, fremde Verweise entfallen', async () => {
    const { api, c } = await setup();
    const x = await api.timeEntries.save({ data: entry({ taskId: TASK_1 }, 30) });
    const r = await api.services.invoice({ taskId: TASK_1 }, [{ key: `time:${x.id}` }]);
    const stranger = { ...r, id: sid(98, 1), number: '', positions: [{ ...r.positions[0]!, id: sid(98, 2), timeEntryId: sid(98, 3) }] };
    const res = await c.req('POST', '/api/v1/portability/receipts/import', { mode: 'overwrite', records: [r, stranger] });
    expect(await res.json()).toMatchObject({ created: 1, updated: 1, errors: [] });
    expect((await api.timeEntries.get(x.id)).receiptId).toBe(r.id);
    expect((await api.receipts.get(stranger.id)).positions[0]!.timeEntryId).toBeNull();
  });
});

describe('G25 Termine', () => {
  const base = { title: 'Abnahme', description: '', location: 'Zürich', allDay: false, startDate: '2026-12-03', startTime: '10:00', endDate: '2026-12-03', endTime: '11:00', userIds: [] as string[], contactIds: [] as string[], contactId: null, projectId: null, meetingId: null, reminderMinutes: 15 as number | null };

  it('speichert Termine mit Teilnehmenden; Ende vor Beginn und ungültige Erinnerung werden abgewiesen; ganztägig ohne Uhrzeit', async () => {
    const { api } = await setup();
    const users = await api.users.list();
    const a = await api.appointments.save({ data: { ...base, reminderMinutes: 10, userIds: [users[0]!.id], contactIds: [sid(3, 1), sid(3, 2)], contactId: ORG_ATELIER, projectId: PROJ_WEBSITE } });
    expect(a.contactIds).toEqual([sid(3, 1), sid(3, 2)]);
    expect(a.startTime).toBe('10:00');
    await expect(api.appointments.save({ data: { ...base, endTime: '09:00' } })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.appointments.save({ data: { ...base, reminderMinutes: 7 } })).rejects.toMatchObject({ code: 'validation' });
    const all = await api.appointments.save({ data: { ...base, allDay: true, startTime: '10:00', endDate: '2026-12-04' } });
    expect([all.startTime, all.endTime]).toEqual(['', '']);
    const list = await api.appointments.list({ page: 1, pageSize: 50, filters: { projectId: PROJ_WEBSITE } });
    expect(list.items.map((x) => x.title)).toContain('Abnahme');
  });

  it('Erinnerung: genau einmal je Beginn als Benachrichtigung an die Teilnehmenden', async () => {
    const { api, s } = await setup();
    const me = (await api.auth.session())!.user.id;
    const a = await api.appointments.save({ data: { ...base, title: 'Bald', userIds: [me] } });
    // Beginn in 10 Minuten (Zürcher Zeit), Vorlauf 15 Minuten → fällig
    await s.db.query(
      `UPDATE appointment SET start_date = (now() AT TIME ZONE 'Europe/Zurich' + interval '10 minutes')::date, start_time = (now() AT TIME ZONE 'Europe/Zurich' + interval '10 minutes')::time,
              end_date = (now() AT TIME ZONE 'Europe/Zurich' + interval '70 minutes')::date, end_time = (now() AT TIME ZONE 'Europe/Zurich' + interval '70 minutes')::time WHERE id = $1`,
      [a.id],
    );
    expect(await runReminderTick(s.db)).toBeGreaterThanOrEqual(1);
    expect(await runReminderTick(s.db)).toBe(0);
    const n = (await api.notifications.list()).filter((x) => x.title === 'Termin: Bald');
    expect(n).toHaveLength(1);
    expect(n[0]!.href).toContain(a.id);
  });
});
