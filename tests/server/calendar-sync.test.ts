import { ApiError, type Appointment, type AppointmentInput, type CmxApi } from '@cmx/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { calendarHooks } from '../../apps/server/src/dav/calendar-sync';
import { startFakeCalDav, type FakeCardDav } from './fake-carddav';
import { Client, startServer } from './helpers';
import { loginAs, setupOidc } from './oidc-helpers';

/** Phase 6 (G25): Abgleich der eigenen Termine mit dem Stalwart-Kalender (CalDAV, lokaler Ersatzdienst). */
const ME = '00000000-0001-4000-8000-000000000001';
const KICKOFF = '00000000-0012-4000-8000-000000000001'; // Fixture: Testbenutzer und Kim nehmen teil
const WORKSHOP = '00000000-0012-4000-8000-000000000002'; // Fixture: nur Alex
const err = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as ApiError;
  }
  throw new Error('Fehler erwartet');
};
const cal = (body: string) => `BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//Stalwart//DE\n${body.trim()}\nEND:VCALENDAR\n`;
const strip = (a: Appointment): AppointmentInput => {
  const { id: _i, version: _v, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, sync: _s, ...rest } = a;
  return rest;
};

calendarHooks.today = () => '2026-12-06';
afterAll(() => {
  delete calendarHooks.today;
});

describe('Kalender-Abgleich mit Stalwart (CalDAV)', () => {
  let dav: FakeCardDav;
  let api: CmxApi;
  const ics = (id: string) => dav.cards.get(`${id}.ics`)?.card ?? '';
  const save = async (a: Appointment, patch: Partial<AppointmentInput>) => api.appointments.save({ id: a.id, expectedVersion: a.version, data: { ...strip(a), ...patch } });

  it('gleicht in beide Richtungen ab, erhält fremde Angaben, entscheidet Konflikte und behandelt Absagen und Löschungen', async () => {
    process.env.CMX_DAV_ALLOW_HTTP = '1';
    dav = await startFakeCalDav();
    const srv = await startServer();
    const c = new Client(srv.url);
    await c.login('admin');
    api = c.api();

    // ---- Einrichtung: nur https (Ausnahme Test), Passwort nötig, Geheimnis nie in Antworten
    expect(await api.calendarSync.get()).toBeNull();
    expect((await err(api.calendarSync.save({ enabled: true, url: 'https://anna:pw@mail.example.invalid/dav/cal/', username: 'anna', password: 'x' }))).fieldErrors[0]!.field).toBe('url');
    expect((await err(api.calendarSync.save({ enabled: true, url: dav.url, username: 'anna@example.invalid' }))).fieldErrors[0]!.field).toBe('password');
    expect((await err(api.calendarSync.run())).code).toBe('validation');
    const s0 = await api.calendarSync.save({ enabled: true, url: dav.url, username: 'anna@example.invalid', password: 'app-passwort' });
    expect(s0).toMatchObject({ enabled: true, hasPassword: true, state: 'never', conflicts: 0 });
    expect(JSON.stringify(s0)).not.toContain('app-passwort');
    expect(await api.calendarSync.test()).toEqual({ ok: true, message: 'Verbindung in Ordnung: Kalender „Kalender“.' });

    // ---- Erstabgleich: eigene Termine hinaus, neue Kalendereinträge herein; Serientermine, alte und ungültige nicht
    const own = await api.appointments.save({
      data: { title: 'Offerte besprechen', description: 'Punkte:\nPreis; Termin', location: 'Büro, Zürich', allDay: false, startDate: '2026-12-10', startTime: '14:00', endDate: '2026-12-10', endTime: '15:00', userIds: [ME], contactIds: [], contactId: null, projectId: null, meetingId: null, reminderMinutes: 15 },
    });
    dav.put('zahnarzt.ics', cal('BEGIN:VEVENT\nUID:stalwart-1\nDTSTAMP:20261201T000000Z\nDTSTART:20261215T080000Z\nDTEND:20261215T090000Z\nSUMMARY:Zahnarzt\nLOCATION:Praxis\nEND:VEVENT'));
    dav.put('serie.ics', cal('BEGIN:VEVENT\nUID:serie-1\nDTSTART;TZID=Europe/Zurich:20261207T090000\nRRULE:FREQ=WEEKLY\nSUMMARY:Daily\nEND:VEVENT'));
    dav.put('alt.ics', cal('BEGIN:VEVENT\nUID:alt-1\nDTSTART;VALUE=DATE:20260101\nSUMMARY:Neujahr\nEND:VEVENT'));
    dav.put('aufgabe.ics', cal('BEGIN:VTODO\nUID:todo-1\nSUMMARY:Einkaufen\nEND:VTODO'));
    let s = await api.calendarSync.run();
    expect(s).toMatchObject({ state: 'ok', error: null, conflicts: 0, failed: 0, skipped: 3 });
    expect(s!.last).toMatchObject({ pulled: 1, pushed: 2, deleted: 0 });
    expect(s!.last!.message).toBe('1 übernommen, 2 übertragen, 3 nicht übernommen');
    expect(ics(own.id)).toContain('DTSTART;TZID=Europe/Zurich:20261210T140000');
    expect(ics(own.id)).toContain('DESCRIPTION:Punkte:\\nPreis\\; Termin');
    expect(ics(own.id)).toContain(`UID:urn:uuid:${own.id}`);
    expect(ics(KICKOFF)).toContain('SUMMARY:Kick-off Kundenportal');
    expect(ics(WORKSHOP)).toBe(''); // ohne Teilnahme nicht übertragen
    for (const x of ['VALARM', 'ATTENDEE', 'ORGANIZER', 'CATEGORIES', 'X-']) expect(ics(KICKOFF)).not.toContain(x); // keine Einladungen, keine CMX-Felder
    const list = await api.appointments.list({ page: 1, pageSize: 50, search: 'Zahnarzt' });
    expect(list.total).toBe(1);
    const dent = await api.appointments.get(list.items[0]!.id);
    expect(dent).toMatchObject({ title: 'Zahnarzt', location: 'Praxis', startDate: '2026-12-15', startTime: '09:00', endTime: '10:00', userIds: [ME], reminderMinutes: null, sync: { state: 'synced', conflict: null } });
    expect((await api.appointments.get(own.id)).sync).toMatchObject({ state: 'synced' });
    expect((await api.appointments.get(WORKSHOP)).sync).toBeUndefined();
    expect((await api.calendarSync.run())!.last).toMatchObject({ pulled: 0, pushed: 0, deleted: 0, message: '3 nicht übernommen' });

    // ---- nur fremde Angaben im Kalender geändert (Alarm): nichts zu übernehmen; danach lokale Änderung → zurück mit Alarm
    dav.put(`${KICKOFF}.ics`, ics(KICKOFF).replace('END:VEVENT', 'BEGIN:VALARM\r\nTRIGGER:-PT10M\r\nACTION:DISPLAY\r\nDESCRIPTION:Bald\r\nEND:VALARM\r\nEND:VEVENT'));
    expect((await api.calendarSync.run())!.last).toMatchObject({ pulled: 0, pushed: 0 });
    const k1 = await save(await api.appointments.get(KICKOFF), { title: 'Kick-off Kundenportal (verschoben)', startTime: '15:00', endTime: '16:00' });
    expect(k1.sync?.state).toBe('pending');
    const etagBefore = dav.cards.get(`${KICKOFF}.ics`)!.etag;
    dav.log.length = 0;
    expect((await api.calendarSync.run())!.last).toMatchObject({ pushed: 1 });
    expect(dav.log.find((l) => l.method === 'PUT')).toMatchObject({ ifMatch: etagBefore });
    expect(ics(KICKOFF)).toContain('SUMMARY:Kick-off Kundenportal (verschoben)');
    expect(ics(KICKOFF)).toContain('DTSTART;TZID=Europe/Zurich:20261126T150000');
    expect(ics(KICKOFF)).toContain('BEGIN:VALARM');

    // ---- nur CMX-eigene Felder geändert (Erinnerung, Kontakte): nichts zu übertragen
    await save(await api.appointments.get(own.id), { reminderMinutes: 60 });
    expect((await api.calendarSync.run())!.last).toMatchObject({ pushed: 0, pulled: 0 });
    expect((await api.appointments.get(own.id)).sync?.state).toBe('synced');

    // ---- Änderung im Kalender wird übernommen, CMX-eigene Felder bleiben
    dav.put('zahnarzt.ics', dav.cards.get('zahnarzt.ics')!.card.replace('DTSTART:20261215T080000Z', 'DTSTART:20261216T130000Z').replace('DTEND:20261215T090000Z', 'DTEND:20261216T140000Z'));
    await save(await api.appointments.get(dent.id), { reminderMinutes: 30 });
    expect((await api.calendarSync.run())!.last).toMatchObject({ pulled: 1, pushed: 0 });
    expect(await api.appointments.get(dent.id)).toMatchObject({ startDate: '2026-12-16', startTime: '14:00', reminderMinutes: 30, title: 'Zahnarzt' });

    // ---- beidseitig unterschiedlich geändert → Konflikt, nichts überschrieben; Entscheid „Kalender-Stand“
    await save(await api.appointments.get(own.id), { title: 'Offerte (CMX)' });
    dav.put(`${own.id}.ics`, ics(own.id).replace(/^SUMMARY:.*$/m, 'SUMMARY:Offerte (Kalender)'));
    s = await api.calendarSync.run();
    expect(s).toMatchObject({ conflicts: 1 });
    expect(s!.last!.message).toContain('1 Konflikt');
    expect(ics(own.id)).toContain('SUMMARY:Offerte (Kalender)');
    const conflicted = await api.appointments.get(own.id);
    expect(conflicted.title).toBe('Offerte (CMX)');
    expect(conflicted.sync).toMatchObject({ state: 'conflict', conflict: { kind: 'changed', local: { title: 'Offerte (CMX)', when: '10.12.2026 14:00 – 15:00' }, remote: { title: 'Offerte (Kalender)' } } });
    // noch ein Lauf: Konflikt bleibt bestehen, nichts wird übertragen
    expect((await api.calendarSync.run())!.last).toMatchObject({ pushed: 0, pulled: 0, conflicts: 1 });
    const resolved = await api.calendarSync.resolveConflict(own.id, 'remote');
    expect(resolved).toMatchObject({ title: 'Offerte (Kalender)', reminderMinutes: 60, sync: { state: 'synced', conflict: null } });
    expect((await err(api.calendarSync.resolveConflict(own.id, 'remote'))).code).toBe('not_found');
    // Konflikt mit Entscheid „CMX-Stand behalten“: CMX überschreibt danach den Kalender (bedingt)
    await save(await api.appointments.get(own.id), { location: 'Sitzungszimmer' });
    dav.put(`${own.id}.ics`, ics(own.id).replace(/^LOCATION:.*$/m, 'LOCATION:Online'));
    await api.calendarSync.run();
    expect((await api.calendarSync.resolveConflict(own.id, 'local'))!.sync?.state).toBe('synced');
    expect(ics(own.id)).toContain('LOCATION:Sitzungszimmer');

    // ---- im Kalender gelöscht = Absage: mit weiteren Teilnehmenden bleibt der Termin, sonst Papierkorb
    dav.remove(`${KICKOFF}.ics`);
    dav.remove('zahnarzt.ics');
    expect((await api.calendarSync.run())!.last).toMatchObject({ deleted: 2 });
    const kick = await api.appointments.get(KICKOFF);
    expect(kick.deletedAt).toBeNull();
    expect(kick.userIds).not.toContain(ME);
    expect(kick.sync).toBeUndefined();
    expect((await api.appointments.get(dent.id)).deletedAt).not.toBeNull();

    // ---- in CMX gelöscht bzw. nicht mehr teilnehmend → im Kalender gelöscht (bedingt)
    const extra = await api.appointments.save({ data: { ...strip(own as Appointment), title: 'Nur kurz', userIds: [ME, '00000000-0001-4000-8000-000000000002'] } });
    await api.calendarSync.run();
    expect(ics(extra.id)).toContain('SUMMARY:Nur kurz');
    await save(await api.appointments.get(extra.id), { userIds: ['00000000-0001-4000-8000-000000000002'] });
    const ownNow = await api.appointments.get(own.id);
    await api.appointments.remove(ownNow.id, ownNow.version);
    dav.log.length = 0;
    expect((await api.calendarSync.run())!.last).toMatchObject({ deleted: 2 });
    expect(dav.log.filter((l) => l.method === 'DELETE').every((l) => !!l.ifMatch)).toBe(true);
    expect(dav.cards.has(`${extra.id}.ics`)).toBe(false);
    expect(dav.cards.has(`${own.id}.ics`)).toBe(false);

    // ---- in CMX gelöscht, im Kalender aber geändert → Konflikt; Entscheid „Kalender-Stand wiederherstellen“
    const back = await api.appointments.save({ data: { ...strip(own as Appointment), title: 'Retour', userIds: [ME] } });
    await api.calendarSync.run();
    const b1 = await api.appointments.get(back.id);
    await api.appointments.remove(b1.id, b1.version);
    dav.put(`${back.id}.ics`, ics(back.id).replace(/^SUMMARY:.*$/m, 'SUMMARY:Retour (geändert)'));
    expect((await api.calendarSync.run())!.last).toMatchObject({ conflicts: 1 });
    const restored = await api.calendarSync.resolveConflict(back.id, 'remote');
    expect(restored).toMatchObject({ title: 'Retour (geändert)', deletedAt: null, userIds: [ME] });

    // ---- Serientermin wird zu einem einzelnen Termin → jetzt übernommen
    dav.put('serie.ics', cal('BEGIN:VEVENT\nUID:serie-1\nDTSTART;TZID=Europe/Zurich:20261207T090000\nDTEND;TZID=Europe/Zurich:20261207T093000\nSUMMARY:Daily (einmalig)\nEND:VEVENT'));
    s = await api.calendarSync.run();
    expect(s).toMatchObject({ skipped: 2 });
    expect(s!.last!.pulled).toBe(1);
    expect((await api.appointments.list({ page: 1, pageSize: 50, search: 'Daily' })).total).toBe(1);

    // ---- Abgleich entfernen und neu einrichten: eigene Einträge werden wieder zugeordnet statt doppelt angelegt
    const before = (await api.appointments.list({ page: 1, pageSize: 200 })).total;
    expect(await api.calendarSync.save({ enabled: false, url: '', username: '', password: '' })).toBeNull();
    expect((await api.appointments.get(back.id)).sync).toBeUndefined();
    await api.calendarSync.save({ enabled: true, url: dav.url, username: 'anna@example.invalid', password: 'app-passwort' });
    s = await api.calendarSync.run();
    expect(s).toMatchObject({ state: 'ok', conflicts: 0 });
    expect(s!.last).toMatchObject({ pulled: 0, pushed: 0 });
    expect((await api.appointments.list({ page: 1, pageSize: 200 })).total).toBe(before);

    // ---- ohne Abgleich gelöscht und Papierkorb geleert, danach neu eingerichtet: der Termin kommt nicht zurück (Regel 143)
    await api.calendarSync.save({ enabled: false, url: '', username: '', password: '' });
    const gone = await api.appointments.get(back.id);
    await api.appointments.remove(gone.id, gone.version);
    await srv.db.query('DELETE FROM appointment WHERE id = $1', [gone.id]);
    await api.calendarSync.save({ enabled: true, url: dav.url, username: 'anna@example.invalid', password: 'app-passwort' });
    expect((await api.calendarSync.run())!.last).toMatchObject({ pulled: 0 });
    expect((await api.appointments.list({ page: 1, pageSize: 200 })).total).toBe(before - 1);

    // ---- falsches Passwort: verständlicher Fehler, nichts verändert
    dav.password = 'neu';
    expect(await api.calendarSync.test()).toEqual({ ok: false, message: 'Anmeldung abgelehnt (Benutzername oder App-Passwort prüfen).' });
    s = await api.calendarSync.run();
    expect(s).toMatchObject({ state: 'error', error: 'Anmeldung abgelehnt (Benutzername oder App-Passwort prüfen).' });
    expect((await api.appointments.list({ page: 1, pageSize: 200 })).total).toBe(before - 1);
    dav.password = 'app-passwort';
    await dav.close();
  });

  it('ist persönlich: andere sehen weder Einrichtung noch Konflikte; Lesende können nicht einrichten', async () => {
    const { srv, idp } = await setupOidc();
    const a = await loginAs(srv, idp, 'chef', 'cmx_admin', 'Chef');
    const m = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
    const r = await loginAs(srv, idp, 'leo', 'cmx_readonly', 'Leo');
    await a.api.calendarSync.save({ enabled: false, url: 'https://mail.example.invalid/dav/cal/chef/default', username: 'chef', password: 'geheim' });
    expect((await a.api.calendarSync.get())!.url).toBe('https://mail.example.invalid/dav/cal/chef/default/');
    expect(await m.api.calendarSync.get()).toBeNull();
    expect(await r.api.calendarSync.get()).toBeNull();
    expect((await err(r.api.calendarSync.save({ enabled: true, url: 'https://mail.example.invalid/dav/cal/leo/', username: 'leo', password: 'x' }))).code).toBe('forbidden');
    const appt = await a.api.appointments.save({
      data: { title: 'Gemeinsam', description: '', location: '', allDay: true, startDate: '2026-12-20', startTime: '', endDate: '2026-12-20', endTime: '', userIds: [a.id, m.id], contactIds: [], contactId: null, projectId: null, meetingId: null, reminderMinutes: null },
    });
    // Status nur für den, der einen Abgleich eingerichtet hat
    expect((await a.api.appointments.get(appt.id)).sync).toMatchObject({ state: 'pending' });
    expect((await m.api.appointments.get(appt.id)).sync).toBeUndefined();
    expect((await err(m.api.calendarSync.resolveConflict(appt.id, 'local'))).code).toBe('not_found');
    // inaktiv: kein Lauf
    expect((await err(a.api.calendarSync.run())).code).toBe('validation');
  });
});
