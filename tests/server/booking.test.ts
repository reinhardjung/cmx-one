import { emptyContactInput, type Article, type ArticleInput, type BookingSettingsInput, type CmxApi } from '@cmx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { KeyRing } from '../../apps/server/src/auth/keys';
import { bookingHooks, refreshCalendars, tellCalendarChanges } from '../../apps/server/src/booking/core';
import { bookingMailHooks, queueReminders, resetBookingMail, runBookingMail } from '../../apps/server/src/booking/mail';
import { createShopBooking, shopBookable, shopBookings, shopPeople } from '../../apps/server/src/booking/shop';
import { calendarHooks } from '../../apps/server/src/dav/calendar-sync';
import { withTx } from '../../apps/server/src/db/pool';
import { resetBookingLimits } from '../../apps/server/src/routes/booking';
import { helpStamp } from '../../apps/server/src/routes/article-pages';
import { systemActor } from '../../apps/server/src/routes/payrexx';
import { startFakeCalDav } from './fake-carddav';
import { Client, ORIGIN, startServer, type TestServer } from './helpers';

/** Terminbuchung (Regel 190): keine Doppelbuchung, private Zeiten bleiben geheim, ein Kauf zählt einmal, eine Erinnerung */
const MEET = 'https://meet.example.test';
const ME = '00000000-0001-4000-8000-000000000001';
// Montag, 7. Juni 2027, 06:00 in Zürich
const NOW = Date.parse('2027-06-07T04:00:00Z');
let mails: { to: string; subject: string; text: string; ics: string }[] = [];
beforeEach(() => {
  mails = [];
  resetBookingLimits();
  resetBookingMail();
  bookingHooks.now = () => NOW;
  calendarHooks.today = () => '2027-06-07';
  bookingMailHooks.transport = (async (_c: unknown, m: { to: string; subject: string; text: string; attachments: { content: Buffer }[] }) => (mails.push({ to: m.to, subject: m.subject, text: m.text, ics: m.attachments[0]?.content.toString() ?? '' }), { messageId: '', response: '' })) as never;
});
afterEach(() => {
  bookingHooks.now = bookingHooks.fetch = undefined;
  calendarHooks.today = undefined;
  bookingMailHooks.transport = undefined;
});

const HOURS = [1, 2, 3, 4, 5].map((day) => ({ day, start: '09:00', end: '12:00' }));
const settings = (o: Partial<BookingSettingsInput> = {}): BookingSettingsInput => ({ enabled: true, leadHours: 24, hours: HOURS, calendars: [], ...o });
const appointment = (o: Record<string, unknown>) => ({ data: { title: 'Zahnarzt Dr. Geheim', description: '', location: '', allDay: false, startDate: '2027-06-08', startTime: '09:00', endDate: '2027-06-08', endTime: '10:00', userIds: [ME], contactIds: [], contactId: null, projectId: null, meetingId: null, reminderMinutes: null, ...o } }) as never;

async function setup(o: { article?: Partial<ArticleInput>; settings?: BookingSettingsInput | null } = {}) {
  const s = await startServer({ meetUrl: MEET, shopOrigin: 'https://shop.example.test' });
  const c = new Client(s.url);
  await c.login('admin');
  const api = c.api();
  await api.senders.save(null, { name: 'Büro', fromName: 'Büro', fromAddress: 'info@example.ch', smtpHost: 'smtp.example.invalid', smtpPort: 587, smtpTls: 'starttls', smtpUser: 'info', password: 'x', expectedVersion: 0 } as never);
  await s.db.query('DELETE FROM appointment');
  if (o.settings !== null) await api.booking.save(o.settings ?? settings());
  const article = await service(api, o.article);
  const keys = new KeyRing(s.config.instanceKey);
  return { s, c, api, article, keys, send: () => runBookingMail(s.db, s.config, keys) };
}
async function service(api: CmxApi, o: Partial<ArticleInput> = {}): Promise<Article> {
  const src = await api.articles.list({ page: 1, pageSize: 1 });
  const { id: _i, version: _v, createdAt: _a, updatedAt: _b, createdBy: _c, updatedBy: _d, deletedAt: _e, archived: _f, numberLocked: _n, ...rest } = await api.articles.get(src.items[0]!.id);
  const v = { ...rest.variants[0]!, id: crypto.randomUUID(), number: '', parts: [], isDefault: true };
  return api.articles.save({ data: { ...rest, title: 'Beratung', number: `BER-${Math.floor(Math.random() * 1e6)}`, kind: 'service', structure: 'variants', brandId: null, categoryIds: [], suppliers: [], fileIds: [], publicFileIds: [], links: [], notes: [], customFields: [], variants: [v], billing: 'once', bookingMinutes: 60, bookingMeet: true, bookingOpen: false, bookingUserIds: [ME], responsibleUserId: ME, ...o } as ArticleInput });
}
async function purchase(s: TestServer, api: CmxApi, article: Article, quantity = 1, key = `shop:${crypto.randomUUID()}`, personId: string | null = null, variantId: string | null = null) {
  const contact = await api.contacts.save({ data: { ...emptyContactInput(null, 'person'), firstName: 'Petra', lastName: 'Muster', persons: [{ id: crypto.randomUUID(), isDefault: true, salutationId: null, firstName: 'Petra', lastName: 'Muster', jobTitle: '', department: '', role: '', greeting: '', birthday: null, label: '', channels: [{ id: crypto.randomUUID(), type: 'email', value: 'petra@example.ch', isDefault: true }] }] } as never });
  const receipt = '00000000-0005-4000-8000-000000000002';
  const book = () => withTx(s.db, async (tx) => createShopBooking(tx, { key, contactId: contact.id, articleId: article.id, quantity, receiptId: receipt, title: article.title, personId, variantId }, await systemActor(tx)));
  const link = (await book())!;
  return { ...link, book, contact, receipt, path: new URL(link.url).pathname };
}
const get = async (s: TestServer, path: string) => {
  const r = await fetch(`${s.url}${path}`, { redirect: 'manual' });
  return { status: r.status, headers: r.headers, html: await r.text() };
};
const post = async (s: TestServer, path: string, body: Record<string, string>, headers: Record<string, string> = {}) => {
  const r = await fetch(`${s.url}${path}`, { method: 'POST', redirect: 'manual', headers: { Origin: ORIGIN, 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(body).toString() });
  return { status: r.status, location: r.headers.get('location') ?? '', html: await r.text() };
};
/** freie Zeiten auf der Seite in Ortszeit (Sommerzeit) */
const times = (html: string, day: string) => [...html.matchAll(/zeit=(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):00\.000Z/g)].filter((m) => m[1] === day).map((m) => `${String(Number(m[2]) + 2).padStart(2, '0')}:${m[3]}`);
const at = (day: string, time: string) => new Date(`${day}T${time}:00+02:00`).toISOString();

describe('Terminbuchung: nach dem Kauf', () => {
  it('Terminwahl per E-Mail, Termin mit Meet, Bestätigungen an beide, Verschieben über denselben Link', async () => {
    const { s, api, article, send } = await setup();
    const p = await purchase(s, api, article);
    // zweimal verbucht: gleicher Link, eine E-Mail
    expect(await p.book()).toEqual({ url: p.url, embedUrl: p.embedUrl });
    await send();
    expect(mails.map((m) => [m.to, m.subject])).toEqual([['petra@example.ch', 'Termin wählen: Beratung']]);
    expect(mails[0]!.text).toContain(p.url);
    expect(mails[0]!.text).not.toContain(MEET);

    const page = await get(s, p.path);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(page.html).toMatch(/1 Stunde<.*Online-Meeting</);
    // 24 Stunden Vorlauf: heute nichts
    expect(times(page.html, '2027-06-07')).toEqual([]);
    expect(times(page.html, '2027-06-08')).toEqual(['09:00', '09:30', '10:00', '10:30', '11:00']);

    const r = await post(s, p.path, { start: at('2027-06-08', '10:00') });
    expect([r.status, r.location]).toEqual([303, `${p.path}?ok=gebucht`]);
    const [a] = (await api.appointments.list({ page: 1, pageSize: 10 })).items;
    expect(a).toMatchObject({ title: 'Beratung: Petra Muster', startDate: '2027-06-08', startTime: '10:00', endTime: '11:00', userIds: [ME], contactId: p.contact.id });
    const m = await api.meetings.get(a!.meetingId!);
    expect(m).toMatchObject({ contactIds: [p.contact.id], receiptId: p.receipt, state: 'planned' });

    mails = [];
    await send();
    expect(mails.map((x) => x.subject)).toEqual(['Termin gebucht: Beratung', 'Neuer Termin: Beratung mit Petra Muster']);
    expect(mails[0]!.text).toContain(m.inviteUrl);
    expect(mails[0]!.text).toContain('Dienstag, 08.06.2027, 10:00 bis 11:00 Uhr');
    expect(mails[0]!.ics).toMatch(/SEQUENCE:0[\s\S]*DTSTART;TZID=Europe\/Zurich:20270608T100000/);
    expect(mails[1]!.text).not.toContain(m.inviteUrl); // der Gästelink gehört dem Kunden

    // Verschieben: die eigene Zeit gilt dabei als frei, der Termin bleibt derselbe
    const choose = await get(s, `${p.path}?termin=1`);
    expect(times(choose.html, '2027-06-08')).toContain('10:30');
    expect((await post(s, p.path, { start: at('2027-06-08', '10:30'), termin: '1' })).location).toBe(`${p.path}?ok=verschoben`);
    const list = (await api.appointments.list({ page: 1, pageSize: 10 })).items;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: a!.id, startTime: '10:30', endTime: '11:30' });
    expect((await api.meetings.get(a!.meetingId!)).plannedAt).toBe(at('2027-06-08', '10:30'));
    mails = [];
    await send();
    expect(mails.map((x) => x.subject)).toEqual(['Termin verschoben: Beratung', 'Termin verschoben: Beratung mit Petra Muster']);
    expect(mails[0]!.ics).toContain('SEQUENCE:1');

    // kurz vorher nicht mehr
    bookingHooks.now = () => Date.parse(at('2027-06-08', '08:00'));
    expect((await get(s, p.path)).html).not.toContain('Verschieben');
    expect((await post(s, p.path, { start: at('2027-06-10', '09:00'), termin: '1' })).status).toBe(422);
    expect(await shopBookings(s.db, p.receipt)).toMatchObject([{ url: p.url, quantity: 1, booked: 1 }]);
  });

  it('Menge 3: drei einzelne Termine, direkt hintereinander möglich, alle mit demselben Meet-Link, keiner doppelt', async () => {
    const { s, api, article, send } = await setup();
    const p = await purchase(s, api, article, 3);
    expect((await get(s, p.path)).html).toContain('Termin 1 von 3 wählen');
    for (const t of ['09:00', '10:00', '11:00']) expect((await post(s, p.path, { start: at('2027-06-08', t) })).status).toBe(303);
    expect((await post(s, p.path, { start: at('2027-06-09', '09:00') })).status).toBe(422);
    const list = (await api.appointments.list({ page: 1, pageSize: 10 })).items;
    expect(list.map((a) => a.title).sort()).toEqual(['Beratung: Petra Muster (1/3)', 'Beratung: Petra Muster (2/3)', 'Beratung: Petra Muster (3/3)']);
    expect(new Set(await Promise.all(list.map(async (a) => (await api.meetings.get(a.meetingId!)).inviteUrl))).size).toBe(1);
    await send();
    // alle gewählt, bevor die Einladung hinausging: keine überflüssige E-Mail
    expect(mails.filter((m) => m.subject.startsWith('Termin wählen'))).toEqual([]);
    expect(mails.filter((m) => m.to === 'petra@example.ch')).toHaveLength(3);
    // im Kalender gelöscht: Der Kunde kann neu wählen
    await api.appointments.remove(list[0]!.id);
    const again = await get(s, p.path);
    expect(again.html).toContain('Termin 3 von 3 wählen');
    expect((await post(s, p.path, { start: at('2027-06-09', '09:00') })).status).toBe(303);
  });

  it('Absagen: nach Rückfrage, E-Mail an beide, Zeit wieder frei, neu wählbar, kurz vorher nicht mehr', async () => {
    const { s, api, article, send } = await setup();
    const p = await purchase(s, api, article);
    await post(s, p.path, { start: at('2027-06-08', '10:00') });
    const [a] = (await api.appointments.list({ page: 1, pageSize: 10 })).items;
    await send();
    mails = [];
    expect((await get(s, p.path)).html).toContain('absagen=1');
    // der Link allein sagt noch nichts ab
    expect((await get(s, `${p.path}?absagen=1`)).html).toContain('Diesen Termin absagen?');
    expect((await api.appointments.list({ page: 1, pageSize: 10 })).total).toBe(1);
    expect((await post(s, p.path, { absagen: '1' }, { Origin: 'https://fremd.example' })).status).toBe(403);
    const r = await post(s, p.path, { absagen: '1' });
    expect([r.status, r.location]).toEqual([303, `${p.path}?ok=abgesagt`]);
    expect((await api.appointments.list({ page: 1, pageSize: 10 })).total).toBe(0);
    await expect(api.meetings.get(a!.meetingId!)).rejects.toMatchObject({ code: 'not_found' });
    await send();
    expect(mails.map((m) => m.subject)).toEqual(['Termin abgesagt: Beratung', 'Termin abgesagt: Beratung mit Petra Muster']);
    expect(mails[0]!.text).toContain('Dienstag, 08.06.2027, 10:00 bis 11:00 Uhr');
    expect(mails[0]!.text).not.toContain(MEET);
    expect(mails[0]!.ics).toMatch(/SEQUENCE:1[\s\S]*STATUS:CANCELLED|STATUS:CANCELLED[\s\S]*SEQUENCE:1/);
    // zweimal abgesagt: nichts Weiteres
    expect((await post(s, p.path, { absagen: '1' })).status).toBe(422);
    // keine Erinnerung nach eigener Absage
    await s.db.query("UPDATE booking SET invited_at = now() - interval '4 days'");
    await queueReminders(s.db);
    expect(await send()).toBe(0);
    const page = await get(s, r.location);
    expect(page.html).toContain('Der Termin ist abgesagt.');
    expect(times(page.html, '2027-06-08')).toContain('10:00');
    expect((await post(s, p.path, { start: at('2027-06-08', '10:00') })).status).toBe(303);
    bookingHooks.now = () => Date.parse(at('2027-06-08', '08:00'));
    expect((await get(s, p.path)).html).not.toContain('absagen=1');
    expect((await post(s, p.path, { absagen: '1' })).status).toBe(422);
    expect((await api.appointments.list({ page: 1, pageSize: 10 })).total).toBe(1);
  });

  it('im Kalender verschoben, gelöscht oder zurückgeholt: Der Kunde bekommt je eine E-Mail, auch bei mehreren Änderungen', async () => {
    const { s, api, article, send } = await setup();
    const p = await purchase(s, api, article);
    await post(s, p.path, { start: at('2027-06-08', '10:00') });
    await send();
    mails = [];
    const later = () => s.db.query("UPDATE appointment SET updated_at = now() - interval '3 minutes'");
    const change = async (time: string, end: string, title?: string) => {
      const { id, version, createdAt: _a, updatedAt: _b, createdBy: _c, updatedBy: _d, deletedAt: _e, archived: _f, ...data } = (await api.appointments.list({ page: 1, pageSize: 10 })).items[0]!;
      await api.appointments.save({ id, expectedVersion: version, data: { ...data, startTime: time, endTime: end, ...(title ? { title } : {}) } as never });
      return id;
    };
    await change('11:00', '12:00');
    await tellCalendarChanges(s.db);
    expect(await send()).toBe(0); // noch keine zwei Minuten Ruhe
    const id = await change('14:00', '15:00');
    await later();
    await tellCalendarChanges(s.db);
    await tellCalendarChanges(s.db);
    await send();
    expect(mails.map((m) => [m.to, m.subject])).toEqual([['petra@example.ch', 'Termin verschoben: Beratung']]);
    expect(mails[0]!.text).toContain('Dienstag, 08.06.2027, 14:00 bis 15:00 Uhr');
    expect(mails[0]!.ics).toContain('SEQUENCE:1');
    expect((await api.meetings.get((await api.appointments.get(id)).meetingId!)).plannedAt).toBe(at('2027-06-08', '14:00'));
    // nur der Titel: keine E-Mail
    mails = [];
    await change('14:00', '15:00', 'Beratung intern');
    await later();
    await tellCalendarChanges(s.db);
    expect(await send()).toBe(0);

    await api.appointments.remove(id);
    await later();
    await tellCalendarChanges(s.db);
    await send();
    expect(mails.map((m) => [m.to, m.subject])).toEqual([['petra@example.ch', 'Termin abgesagt: Beratung']]);
    expect(mails[0]!.text).toContain('14:00 bis 15:00 Uhr');
    expect(mails[0]!.text).toContain(p.url);
    mails = [];
    await api.appointments.restore(id);
    await later();
    await tellCalendarChanges(s.db);
    await send();
    expect(mails.map((m) => m.subject)).toEqual(['Termin gebucht: Beratung']);
    expect(mails[0]!.text).toContain(MEET);
    // vergangene Termine: aufräumen löst nichts aus
    mails = [];
    bookingHooks.now = () => Date.parse(at('2027-06-09', '08:00'));
    await api.appointments.remove(id);
    await later();
    await tellCalendarChanges(s.db);
    expect(await send()).toBe(0);
  });

  it('erinnert genau einmal und nur, wenn kein Termin gewählt ist', async () => {
    const { s, api, article, send } = await setup();
    const a = await purchase(s, api, article);
    await purchase(s, api, article);
    await send();
    await post(s, a.path, { start: at('2027-06-08', '09:00') });
    await send();
    mails = [];
    await queueReminders(s.db);
    expect(await send()).toBe(0);
    await s.db.query("UPDATE booking SET invited_at = now() - interval '4 days'");
    await queueReminders(s.db);
    await queueReminders(s.db);
    await send();
    expect(mails.map((m) => m.subject)).toEqual(['Termin noch offen: Beratung']);
  });

  it('ohne buchbare Zeiten geht die E-Mail erst hinaus, wenn sie festgelegt sind', async () => {
    const { s, api, article, send } = await setup({ settings: null });
    const p = await purchase(s, api, article);
    await send();
    expect(mails).toEqual([]);
    expect((await get(s, p.path)).html).toContain('keine Zeit frei');
    expect((await s.db.query("SELECT count(*)::int AS n FROM notification WHERE title LIKE 'Terminbuchung: keine%'")).rows[0].n).toBeGreaterThan(0);
    await api.booking.save(settings());
    await s.db.query('UPDATE booking_mail SET next_at = now()');
    await send();
    expect(mails).toHaveLength(1);
  });

  it('nur Dienstleistungen mit Dauer; stornierter Beleg sperrt die Wahl', async () => {
    const { s, api, article } = await setup();
    const plain = await service(api, { bookingMinutes: null, bookingMeet: true, bookingOpen: true });
    expect(plain).toMatchObject({ bookingMinutes: null, bookingMeet: false, bookingOpen: false });
    const product = await service(api, { kind: 'product', bookingMinutes: 30 });
    expect(product.bookingMinutes).toBeNull();
    expect(await shopBookable(s.db, [article.id, plain.id, product.id])).toEqual(new Set([article.id]));
    const p = await purchase(s, api, article);
    await s.db.query("UPDATE receipt SET status = 'cancelled' WHERE id = $1", [p.receipt]);
    expect((await post(s, p.path, { start: at('2027-06-08', '09:00') })).status).toBe(422);
  });
});

describe('Terminbuchung: belegt ist belegt', () => {
  it('zwei Kunden gleichzeitig auf dieselbe Zeit: genau einer bekommt sie', async () => {
    const { s, api, article } = await setup();
    const all = await Promise.all(Array.from({ length: 6 }, () => purchase(s, api, article)));
    const r = await Promise.all(all.map((p, i) => post(s, p.path, { start: at('2027-06-08', i % 2 ? '09:30' : '09:00') })));
    expect(r.map((x) => x.status).sort()).toEqual([303, 409, 409, 409, 409, 409]);
    expect(r.find((x) => x.status === 409)!.html).toContain('inzwischen vergeben');
    expect((await api.appointments.list({ page: 1, pageSize: 10 })).total).toBe(1);
  });

  it('Termine, ganze Tage, Meetings und Feiertage fehlen, ohne dass die Seite etwas verrät', async () => {
    const { s, api, article } = await setup();
    await api.appointments.save(appointment({}));
    await api.appointments.save(appointment({ allDay: true, title: 'Ferien', startDate: '2027-06-09', endDate: '2027-06-10', startTime: '', endTime: '' }));
    await api.meetings.save(null, { title: 'Intern', plannedAt: at('2027-06-11', '10:00'), contactIds: [] } as never);
    const p = await purchase(s, api, article);
    const { html } = await get(s, `${p.path}?tag=2027-06-08`);
    const friday = (await get(s, `${p.path}?tag=2027-06-11`)).html;
    expect(times(html, '2027-06-08')).toEqual(['10:00', '10:30', '11:00']);
    expect(html).not.toContain('tag=2027-06-09');
    expect(html).not.toContain('tag=2027-06-10');
    expect(times(friday, '2027-06-11')).toEqual(['09:00', '11:00']);
    expect(html + friday).not.toMatch(/Geheim|Ferien|Intern|belegt/);
    expect((await post(s, p.path, { start: at('2027-06-08', '09:30') })).status).toBe(409);
    expect((await post(s, p.path, { start: at('2027-06-08', '10:10') })).status).toBe(409);
  });

  it('Serientermine aus dem Stalwart-Kalender, auch eben erst eingetragene', async () => {
    process.env.CMX_DAV_ALLOW_HTTP = '1';
    const dav = await startFakeCalDav();
    const { s, api, article } = await setup();
    await api.calendarSync.save({ enabled: true, url: dav.url, username: 'anna@example.invalid', password: 'app-passwort' });
    const p = await purchase(s, api, article);
    dav.put('serie.ics', 'BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:s1\nSUMMARY:Therapie\nLOCATION:Praxis\nDTSTART;TZID=Europe/Zurich:20270601T090000\nDTEND;TZID=Europe/Zurich:20270601T103000\nRRULE:FREQ=WEEKLY\nEND:VEVENT\nEND:VCALENDAR\n');
    // noch nicht abgeglichen: Vor dem Buchen wird frisch gelesen
    expect((await post(s, p.path, { start: at('2027-06-08', '09:30') })).status).toBe(409);
    expect(times((await get(s, p.path)).html, '2027-06-08')).toEqual(['10:30', '11:00']);
    const kept = (await s.db.query('SELECT busy_ics FROM calendar_sync_skip')).rows[0].busy_ics;
    expect(kept).toContain('RRULE:FREQ=WEEKLY');
    expect(kept).not.toMatch(/Therapie|Praxis|s1/);
    expect((await post(s, p.path, { start: at('2027-06-08', '10:30') })).status).toBe(303);
    await dav.close();
  });

  it('privater Kalender: nur Zeiten gespeichert, Adresse geheim, bei Ausfall gilt der letzte Stand', async () => {
    const { s, api, article, keys } = await setup();
    let body = 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:p\nSUMMARY:Geburtstag Oma\nDTSTART;TZID=Europe/Zurich:20270608T090000\nDTEND;TZID=Europe/Zurich:20270608T110000\nEND:VEVENT\nEND:VCALENDAR';
    const urls: string[] = [];
    bookingHooks.fetch = async (url) => (urls.push(url), { url, status: 200, body: Buffer.from(body) });
    const saved = await api.booking.save(settings({ calendars: [{ id: null, label: 'Privat', url: 'webcal://p01-caldav.icloud.example/published/2/GEHEIM' }] }));
    expect(urls).toEqual(['https://p01-caldav.icloud.example/published/2/GEHEIM']);
    expect(saved.calendars).toMatchObject([{ label: 'Privat', host: 'p01-caldav.icloud.example', error: null }]);
    expect(JSON.stringify(await api.booking.settings())).not.toMatch(/GEHEIM|Oma/);
    const row = (await s.db.query('SELECT url, busy_ics FROM booking_calendar')).rows[0];
    expect(row.url.toString('latin1') + row.busy_ics).not.toMatch(/GEHEIM|Oma/);
    const p = await purchase(s, api, article);
    expect(times((await get(s, p.path)).html, '2027-06-08')).toEqual(['11:00']);

    bookingHooks.fetch = async () => Promise.reject(new Error('Zeitüberschreitung'));
    await refreshCalendars(s.db, keys, 0);
    expect((await api.booking.settings()).calendars[0]!.error).toContain('nicht erreichbar');
    expect(times((await get(s, p.path)).html, '2027-06-08')).toEqual(['11:00']);
    // Bezeichnung ändern, ohne die Adresse neu einzugeben
    const id = saved.calendars[0]!.id;
    expect((await api.booking.save(settings({ calendars: [{ id, label: 'Familie' }] }))).calendars).toMatchObject([{ id, label: 'Familie' }]);
    body = '<html>Anmeldung</html>';
    bookingHooks.fetch = async (url) => ({ url, status: 200, body: Buffer.from(body) });
    await expect(api.booking.save(settings({ calendars: [{ id: null, label: 'X', url: 'https://a.example.ch/' }] }))).rejects.toMatchObject({ fieldErrors: [{ field: 'calendars.0.url' }] });
  });
});

describe('Terminbuchung: ohne Kauf über den Link', () => {
  const form = (o: Record<string, string> = {}) => ({ name: 'Nora Neu', company: 'Neu AG', email: 'Nora@neu.example', phone: '', message: 'Umzug besprechen', _falle: '', _t: helpStamp(Date.now() - 10_000), ...o });
  const open = async () => {
    const x = await setup({ article: { bookingOpen: true, bookingMeet: false, bookingMinutes: 30 } });
    const code = (await x.api.articlePages.codes([x.article.id]))[0]!.code!;
    return { ...x, path: `/termin/${code}` };
  };
  it('legt Kontakt und Termin an, führt auf die eigene Seite; eine bekannte Adresse bleibt ein Kontakt', async () => {
    const { s, api, path, send } = await open();
    expect((await get(s, path)).html).not.toContain('name="email"');
    expect((await get(s, `${path}?zeit=${at('2027-06-08', '09:00')}`)).html).toContain('name="email"');
    const r = await post(s, path, form({ start: at('2027-06-08', '09:00') }));
    expect(r.status).toBe(303);
    expect(r.location).toMatch(/^\/termin\/[0-9a-f-]{36}\?ok=gebucht$/);
    expect((await get(s, r.location)).html).toContain('Der Termin ist gebucht');
    expect((await post(s, path, form({ start: at('2027-06-08', '09:30') }))).status).toBe(303);
    const contacts = (await api.contacts.list({ page: 1, pageSize: 50, search: 'nora@neu.example' })).items;
    expect(contacts.filter((c) => c.kind === 'person')).toMatchObject([{ firstName: 'Nora', lastName: 'Neu' }]);
    const a = (await api.appointments.list({ page: 1, pageSize: 10 })).items;
    expect(a).toHaveLength(2);
    expect(a[0]).toMatchObject({ meetingId: null, contactId: contacts.find((c) => c.kind === 'person')!.id });
    expect(a[0]!.description).toContain('Umzug besprechen');
    await send();
    expect(mails[0]!.text).not.toContain('online');
  });
  it('Falle, fehlende Angaben, fremde Herkunft, zu viele Buchungen, ausgeschaltet', async () => {
    const { s, api, article, path } = await open();
    const start = at('2027-06-08', '09:00');
    expect((await post(s, path, form({ start, _falle: 'x' }))).status).toBe(200);
    expect((await post(s, path, form({ start, _t: helpStamp() }))).status).toBe(200);
    expect((await post(s, path, form({ start, email: 'kein-at' }))).status).toBe(422);
    expect((await post(s, path, form({ start: '' }))).html).toContain('Bitte eine Zeit wählen');
    expect((await post(s, path, form({ start }), { Origin: 'https://fremd.example' })).status).toBe(403);
    expect((await api.appointments.list({ page: 1, pageSize: 10 })).total).toBe(0);
    resetBookingLimits();
    for (const t of ['09:00', '09:30', '10:00']) expect((await post(s, path, form({ start: at('2027-06-08', t) }))).status).toBe(303);
    expect((await post(s, path, form({ start: at('2027-06-08', '11:00') }))).html).toContain('schon 3 Termine');
    await s.db.query('UPDATE article SET booking_open = false WHERE id = $1', [article.id]);
    expect((await get(s, path)).status).toBe(404);
    expect((await get(s, `/termin/${crypto.randomUUID()}`)).status).toBe(404);
  });
  it('einbetten nur im eigenen Online-Shop, bleibt beim Buchen eingebettet', async () => {
    const { s, api, article } = await setup();
    const p = await purchase(s, api, article);
    const e = new URL(p.embedUrl);
    const page = await get(s, e.pathname + e.search);
    expect(page.headers.get('content-security-policy')).toContain('frame-ancestors https://shop.example.test');
    expect(page.html).toContain('cmx-termin');
    expect((await post(s, e.pathname + e.search, { start: at('2027-06-08', '09:00') })).location).toContain('einbetten=1');
  });
});

describe('Terminbuchung: mehrere Mitarbeiter', () => {
  const ALEX = '00000000-0001-4000-8000-000000000002';
  const KIM = '00000000-0001-4000-8000-000000000003';
  /** Alex und Kim arbeiten ebenfalls 9 bis 12 Uhr */
  async function team(o: Partial<ArticleInput> = {}) {
    const x = await setup({ article: { bookingUserIds: [ME, ALEX, KIM], ...o } });
    for (const id of [ALEX, KIM]) {
      await x.s.db.query("UPDATE app_user SET role = 'admin', active = true WHERE id = $1", [id]);
      await x.s.db.query('INSERT INTO booking_settings (user_id, enabled) VALUES ($1, true)', [id]);
      await x.s.db.query("INSERT INTO booking_hours (user_id, day, start_time, end_time) SELECT $1, d, '09:00', '12:00' FROM generate_series(1, 5) d", [id]);
    }
    return x;
  }
  const who = async (s: TestServer) => (await s.db.query('SELECT u.user_id::text AS id FROM appointment a JOIN appointment_user u ON u.appointment_id = a.id WHERE a.deleted_at IS NULL ORDER BY a.created_at, a.id')).rows.map((r) => r.id);

  it('Zuschlag als Prozentsatz oder Betrag, nur Administration; der Shop sieht Personen und Zuschlag', async () => {
    const { s, api, article } = await team();
    const list = await api.booking.saveSurcharges([{ userId: ME, surcharge: '50%' }, { userId: ALEX, surcharge: '50' }]);
    expect(list.find((p) => p.id === ME)).toMatchObject({ ready: true, surcharge: { kind: 'percent', value: 50 } });
    expect((await shopPeople(s.db, [article.variants[0]!.id])).get(article.variants[0]!.id)).toMatchObject({ anyone: false, people: [{ id: ME, surcharge: { kind: 'percent', value: 50 } }, { id: ALEX, surcharge: { kind: 'amount', value: 50 } }, { id: KIM, surcharge: null }] });
    await expect(api.booking.saveSurcharges([{ userId: ME, surcharge: 'viel' }])).rejects.toMatchObject({ fieldErrors: [{ field: `surcharge.${ME}` }] });
    await api.booking.saveSurcharges([{ userId: ALEX, surcharge: '' }]);
    expect((await shopPeople(s.db, [article.variants[0]!.id])).get(article.variants[0]!.id)!.anyone).toBe(true);
    const other = new Client(s.url);
    await other.login('readonly');
    await expect(other.api().booking.saveSurcharges([])).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('im Artikel mindestens eine Person, ohne Angabe die zuständige; nur wer dort steht, wird gebucht', async () => {
    const { s, api, article } = await team({ bookingUserIds: [ALEX] });
    expect(article.bookingUserIds).toEqual([ALEX]);
    await expect(service(api, { bookingUserIds: [] })).rejects.toMatchObject({ fieldErrors: [{ field: 'bookingUserIds' }] });
    expect((await service(api, { bookingUserIds: undefined })).bookingUserIds).toEqual([ME]);
    const p = await purchase(s, api, article);
    expect((await get(s, p.path)).html).not.toContain('Mit wem?');
    await s.db.query('UPDATE booking_settings SET enabled = false WHERE user_id = $1', [ALEX]);
    expect((await get(s, p.path)).html).toContain('keine Zeit frei');
    expect((await post(s, p.path, { start: at('2027-06-08', '09:00') })).status).toBe(422);
    await s.db.query('UPDATE booking_settings SET enabled = true WHERE user_id = $1', [ALEX]);
    await post(s, p.path, { start: at('2027-06-08', '09:00') });
    expect(await who(s)).toEqual([ALEX]);
  });

  it('gewählte Person: nur ihre Zeiten, in E-Mail und Kalendereintrag genannt, auch beim Verschieben', async () => {
    const { s, api, article, send } = await team();
    await api.appointments.save(appointment({ userIds: [KIM] }));
    const p = await purchase(s, api, article, 1, undefined, KIM);
    const page = await get(s, p.path);
    expect(page.html).toContain('mit Kim Berger');
    expect(times(page.html, '2027-06-08')).toEqual(['10:00', '10:30', '11:00']);
    expect((await post(s, p.path, { start: at('2027-06-08', '09:00') })).status).toBe(409);
    await post(s, p.path, { start: at('2027-06-08', '10:00') });
    await post(s, p.path, { start: at('2027-06-08', '11:00'), termin: '1' });
    expect((await who(s)).sort()).toEqual([KIM, KIM]);
    await send();
    const mail = mails.find((m) => m.subject === 'Termin verschoben: Beratung')!;
    expect(mail.text).toContain('mit Kim Berger');
    expect(mail.ics).toContain('Mit Kim Berger');
  });

  it('„Egal wer“: alle ohne Zuschlag, gleiche Zeit so oft wie Personen frei sind, danach bleibt die Person', async () => {
    const { s, api, article } = await team();
    await api.booking.saveSurcharges([{ userId: ME, surcharge: '50%' }]);
    const at9 = { start: at('2027-06-08', '09:00') };
    const buys = [];
    for (let i = 0; i < 3; i++) buys.push(await purchase(s, api, article, 2));
    // gleichzeitig: zwei Personen, zwei Termine, der dritte Kunde muss ausweichen; Testbenutzer mit Zuschlag springt nicht ein
    const r = await Promise.all(buys.map((p) => post(s, p.path, at9)));
    expect(r.map((x) => x.status).sort()).toEqual([303, 303, 409]);
    expect((await who(s)).sort()).toEqual([ALEX, KIM]);
    const mine = buys[r.findIndex((x) => x.status === 303)]!;
    expect(times((await get(s, mine.path)).html, '2027-06-08')).not.toContain('09:00');
    await post(s, mine.path, { start: at('2027-06-08', '11:00') });
    expect((await s.db.query('SELECT count(DISTINCT u.user_id)::int AS n FROM booking_slot x JOIN booking b ON b.id = x.booking_id JOIN appointment_user u ON u.appointment_id = x.appointment_id WHERE b.token = $1', [mine.path.split('/').pop()])).rows[0].n).toBe(1);
  });

  it('je Variante eigene Personen, ohne Angabe wie im Artikel; der offene Link fragt zuerst nach der Variante', async () => {
    const { s, api, article } = await team({ bookingUserIds: [ALEX], bookingOpen: true });
    const { id, version, createdAt: _a, updatedAt: _b, createdBy: _c, updatedBy: _d, deletedAt: _e, archived: _f, numberLocked: _n, ...data } = article;
    const [v1] = article.variants;
    const v2 = { ...v1!, id: crypto.randomUUID(), number: '', name: 'Profi', isDefault: false, bookingUsers: [{ id: crypto.randomUUID(), userId: KIM }, { id: crypto.randomUUID(), userId: ME }] };
    const a = await api.articles.save({ id, expectedVersion: version, data: { ...data, variants: [{ ...v1!, name: 'Anfänger' }, v2] } as ArticleInput });
    expect(a.variants.map((v) => v.bookingUsers!.map((u) => u.userId))).toEqual([[], [KIM, ME]]);
    const shop = await shopPeople(s.db, a.variants.map((v) => v.id));
    expect(a.variants.map((v) => shop.get(v.id)!.people.map((p) => p.id))).toEqual([[ALEX], [KIM, ME]]);

    const p = await purchase(s, api, a, 1, undefined, null, a.variants[1]!.id);
    await post(s, p.path, { start: at('2027-06-08', '09:00') });
    expect(await who(s)).toEqual([KIM]);
    const first = await purchase(s, api, a, 1, undefined, null, a.variants[0]!.id);
    await post(s, first.path, { start: at('2027-06-08', '09:00') });
    expect((await who(s)).sort()).toEqual([ALEX, KIM]);

    const path = `/termin/${(await api.articlePages.codes([a.id]))[0]!.code!}`;
    expect((await get(s, path)).html).toContain('Was soll es sein?');
    const pro = `${path}?variante=${a.variants[1]!.id}`;
    expect((await get(s, pro)).html).toMatch(/Beratung – Profi<[\s\S]*Mit wem\?/);
    const form = { name: 'Vera Test', email: 'vera@example.ch', _t: helpStamp(Date.now() - 60_000), start: at('2027-06-09', '09:00') };
    expect((await post(s, path, form)).status).toBe(422);
    expect((await post(s, `${pro}&person=${ALEX}`, form)).status).toBe(422);
    const r = await post(s, `${pro}&person=${ME}`, form);
    expect(r.status).toBe(303);
    expect((await api.appointments.list({ page: 1, pageSize: 10, search: 'Profi' } as never)).items.some((x) => x.title === 'Beratung – Profi: Vera Test' && x.userIds[0] === ME)).toBe(true);

    // eine Kopie des Artikels behält die Auswahl
    expect((await api.articles.duplicate(a.id)).variants[1]!.bookingUsers!.map((u) => u.userId)).toEqual([KIM, ME]);
  });

  it('offener Link: zuerst die Person wählen, ohne Wahl keine Buchung', async () => {
    const { s, api, article } = await team({ bookingOpen: true });
    const path = `/termin/${(await api.articlePages.codes([article.id]))[0]!.code!}`;
    const first = (await get(s, path)).html;
    expect(first).toContain('Mit wem?');
    expect(first).toContain('Egal, wer zuerst Zeit hat');
    const v = { name: 'Vera Test', email: 'vera@example.ch', _t: helpStamp(Date.now() - 60_000), start: at('2027-06-08', '09:00') };
    expect((await post(s, path, v)).status).toBe(422);
    expect((await get(s, `${path}?person=${KIM}`)).html).toContain('mit Kim Berger');
    expect((await get(s, `${path}?person=00000000-0000-4000-8000-000000000099`)).html).toContain('Mit wem?');
    const r = await post(s, `${path}?person=${KIM}`, v);
    expect(r.status).toBe(303);
    expect(await who(s)).toEqual([KIM]);
    expect((await get(s, r.location.split('?')[0]!)).html).toContain('mit Kim Berger');
  });
});

describe('Terminbuchung: Rechte und Portal', () => {
  it('ohne Schreibrecht kein Speichern, ohne Anmeldung nichts', async () => {
    const { s } = await setup();
    const other = new Client(s.url);
    await other.login('readonly');
    await expect(other.api().booking.save(settings({ enabled: false }))).rejects.toMatchObject({ code: 'forbidden' });
    const anon = new Client(s.url);
    expect((await anon.req('GET', '/api/v1/booking/settings')).status).toBe(401);
  });
  it('Portal zeigt offene Terminwahl, kommende Termine und buchbare Dienstleistungen', async () => {
    const { portalBookings } = await import('../../apps/server/src/booking/portal');
    const { s, api, article } = await setup({ article: { bookingOpen: true } });
    const p = await purchase(s, api, article, 2);
    await post(s, p.path, { start: at('2027-06-08', '09:00') });
    expect(await portalBookings(s.db, ORIGIN, p.contact.id)).toMatchObject([
      { title: 'Beratung', when: '', url: p.url, action: 'Termin wählen' },
      { title: 'Beratung', when: 'Dienstag, 08.06.2027, 09:00 bis 10:00 Uhr', action: 'Ändern' },
      { title: 'Beratung', action: 'Termin buchen' },
    ]);
    const other = await purchase(s, api, article);
    expect(JSON.stringify(await portalBookings(s.db, ORIGIN, other.contact.id))).not.toContain('08.06.2027');
  });
});
