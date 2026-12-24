import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sanitizeRichText, type AgreementInput, type AgreementPosition, type HelpEntrySummary, type HelpInfo, type KnowledgeEntryInput, type TicketInput } from '@cmx/contracts';
import { runSlaTick } from '../../apps/server/src/sla';
import { Client, startServer } from './helpers';

/** Wissen (Textbausteine, Hilfeseite) und SLAs (20.12.2026). */
const CONTACT = '00000000-0003-4000-8000-000000000001';
const ARTICLE = '00000000-0004-4000-8000-000000000001';

async function setup(role: 'admin' | 'member' = 'admin') {
  const s = await startServer();
  const c = new Client(s.url);
  await c.login(role);
  const api = c.api();
  // feste Ergebnisse unabhängig vom Testzeitpunkt: Uhr rund um die Uhr (Bürozeiten prüft ein eigener Test)
  if (role === 'admin') await api.slaCalendar.save({ days: [1, 2, 3, 4, 5, 6, 7], start: '00:00', end: '24:00', holidays: [] });
  return { s, c, api };
}

const ticket = (over: Partial<TicketInput> = {}): TicketInput => ({
  subject: 'Drucker druckt nicht',
  description: '',
  status: 'open',
  statusId: null,
  priority: 'high',
  contactId: CONTACT,
  projectId: null,
  serverId: null,
  groupId: null,
  fileIds: [],
  responsibleUserId: null,
  timeSpentMinutes: 0,
  dueDate: null,
  ...over,
});

/** Position eines Vertrags */
const pos = (over: Partial<AgreementPosition> = {}): AgreementPosition => ({ id: randomUUID(), title: 'Concierge', articleId: ARTICLE, quantity: 1, monthlyPrice: 99, vatPercent: null, ...over });
const agreement = (over: Partial<AgreementInput> = {}): AgreementInput => ({
  title: 'Concierge',
  contactId: CONTACT,
  positions: [pos()],
  interval: 'month',
  freeMonths: 0,
  discountPercent: 0,
  startDate: '2026-01-01',
  noticeMonths: 0,
  cancelledOn: null,
  endDate: null,
  nextInvoiceDate: null,
  autoInvoice: false,
  autoSend: false,
  paymentDays: 30,
  notes: [],
  responsibleUserId: null,
  ...over,
});

/** Abo-Artikel mit Service-Level „Standard“ und laufender Vertrag für CONTACT */
async function withSla(api: ReturnType<Client['api']>) {
  const level = (await api.lookups.list('ticket.slaLevel')).find((l) => l.label === 'Standard')!;
  expect(level).toBeTruthy();
  const a = await api.articles.get(ARTICLE);
  const { id, version, createdAt, updatedAt, createdBy, updatedBy, deletedAt, archived, ...data } = a;
  void [createdAt, updatedAt, createdBy, updatedBy, deletedAt, archived];
  const saved = await api.articles.save({ id, expectedVersion: version, data: { ...data, billing: 'subscription', billingUnit: 'month', slaLevelId: level.id } as never });
  expect(saved.slaLevelId).toBe(level.id);
  await api.agreements.save({ data: agreement() });
  return level;
}

describe('SLAs', () => {
  it('Standard-Stufe mit Vorgabezeiten; Zeiten speichern mit Prüfung', async () => {
    const { api } = await setup();
    const level = (await api.lookups.list('ticket.slaLevel')).find((l) => l.label === 'Standard')!;
    const all = await api.slaTimes.list();
    const std = all.find((x) => x.levelId === level.id)!;
    expect(std.times.map((t) => [t.priority, t.responseMinutes, t.resolveMinutes])).toEqual([
      ['urgent', 60, 480],
      ['high', 240, 1440],
      ['normal', 480, 4320],
      ['low', 1440, 10080],
    ]);
    await expect(api.slaTimes.save(level.id, [{ priority: 'high', responseMinutes: 60, resolveMinutes: 30 }])).rejects.toMatchObject({ code: 'validation' });
    const next = std.times.map((t) => (t.priority === 'high' ? { ...t, responseMinutes: 120 } : t));
    expect((await api.slaTimes.save(level.id, next)).times.find((t) => t.priority === 'high')?.responseMinutes).toBe(120);
    // neue Stufe startet mit den Vorgabezeiten
    const premium = await api.lookups.create('ticket.slaLevel', 'Premium');
    expect((await api.slaTimes.list()).find((x) => x.levelId === premium.id)?.times).toHaveLength(4);
  });

  it('Ticket übernimmt Stufe aus dem Abo des Kontakts, ohne Abo kein SLA; erste öffentliche Antwort erfüllt die Reaktion', async () => {
    const { api } = await setup();
    const none = await api.tickets.save({ data: ticket() });
    expect(none.sla ?? null).toBeNull();
    await withSla(api);
    const t = await api.tickets.save({ data: ticket() });
    expect(t.sla).toMatchObject({ level: 'Standard', response: { limitMinutes: 240, state: 'running' }, resolve: { limitMinutes: 1440, state: 'running' } });
    // Priorität ändern → neue Zeiten
    const u = await api.tickets.save({ id: t.id, expectedVersion: t.version, data: { ...ticket(), priority: 'urgent' } });
    expect(u.sla?.response.limitMinutes).toBe(60);
    await api.comments.add('ticket', t.id, 'Wir schauen es uns an.');
    expect((await api.tickets.get(t.id)).sla?.response.state).toBe('met');
    // ohne Kontakt kein SLA
    expect((await api.tickets.save({ data: ticket({ contactId: null }) })).sla ?? null).toBeNull();
  });

  it('Vertrag mit mehreren Artikeln: der strengste Service-Level gilt', async () => {
    const { s, api } = await setup();
    await withSla(api);
    const premium = await api.lookups.create('ticket.slaLevel', 'Premium');
    const std = (await api.slaTimes.list()).find((x) => x.levelId === premium.id)!;
    await api.slaTimes.save(premium.id, std.times.map((t) => (t.priority === 'high' ? { ...t, responseMinutes: 30, resolveMinutes: 90 } : t)));
    const other = '00000000-0004-4000-8000-000000000003';
    await s.db.query('UPDATE article SET sla_level_id = $2 WHERE id = $1', [other, premium.id]);
    await s.db.query("DELETE FROM agreement WHERE title = 'Concierge'");
    await api.agreements.save({ data: agreement({ positions: [pos(), pos({ articleId: other })] }) });
    expect((await api.tickets.save({ data: ticket() })).sla).toMatchObject({ level: 'Premium', response: { limitMinutes: 30 }, resolve: { limitMinutes: 90 } });
  });

  it('Signal „neues Ticket“ liefert die neuen Tickets mit Zeitpunkt (Zeitstempel kommen als Text aus der Datenbank)', async () => {
    const { s, c, api } = await setup();
    const since = new Date(Date.now() - 60_000).toISOString();
    const t = await api.tickets.save({ data: ticket({ subject: 'Signal-Test' }) });
    const res = await c.fetch(`${s.url}/api/v1/me/ticket-signals?since=${encodeURIComponent(since)}`);
    expect(res.status).toBe(200);
    const rows = (await res.json()) as { id: string; createdAt: string }[];
    const hit = rows.find((x) => x.id === t.id);
    expect(hit?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('Minutentakt: Übernahme für Tickets ohne Editor, Warnung bei 75 % und bei Überschreitung je genau einmal, „Wartet“ hält an', async () => {
    const { s, api } = await setup();
    await withSla(api);
    const t = await api.tickets.save({ data: ticket() });
    // wie ein Ticket aus dem E-Mail-Eingang: ohne Übernahme, 3,5 Std. alt (Reaktion 4 Std. → 87 %)
    await s.db.query("UPDATE ticket SET sla_basis = NULL, sla_level_id = NULL, sla_response_minutes = NULL, sla_resolve_minutes = NULL, created_at = now() - interval '210 minutes' WHERE id = $1", [t.id]);
    await s.db.query("UPDATE ticket_status_history SET at = now() - interval '210 minutes' WHERE ticket_id = $1", [t.id]);
    const r1 = await runSlaTick(s.db);
    expect(r1.assigned).toBeGreaterThanOrEqual(1);
    expect(r1.notified).toBeGreaterThanOrEqual(1);
    const n1 = (await s.db.query("SELECT title FROM notification WHERE kind = 'sla' AND ref_ticket_id = $1", [t.id])).rows.map((r) => r.title);
    expect(n1).toEqual(expect.arrayContaining(['SLA bald fällig: Reaktion']));
    expect((await runSlaTick(s.db)).notified).toBe(0);
    // 5 Std. → Reaktion überschritten
    await s.db.query("UPDATE ticket SET created_at = now() - interval '5 hours' WHERE id = $1", [t.id]);
    await s.db.query("UPDATE ticket_status_history SET at = now() - interval '5 hours' WHERE ticket_id = $1", [t.id]);
    await runSlaTick(s.db);
    const n2 = (await s.db.query("SELECT title FROM notification WHERE kind = 'sla' AND ref_ticket_id = $1", [t.id])).rows.map((r) => r.title);
    expect(n2).toEqual(expect.arrayContaining(['SLA überschritten: Reaktion']));
    expect((await api.tickets.get(t.id)).sla?.response.state).toBe('breached');
    // Signale: eigene SLA-Mitteilungen (ohne Verantwortlichen gehen sie an die Administration)
    const sig = await api.notifications.sla(new Date(Date.now() - 3600_000).toISOString());
    expect(sig.some((x) => x.ticketId === t.id)).toBe(true);
    // „Wartet“ seit 4 Std. → verbrauchte Zeit bleibt bei 1 Std.
    const w = await s.db.query("INSERT INTO ticket_status_history (ticket_id, status, at) VALUES ($1, 'waiting', now() - interval '4 hours')", [t.id]);
    expect(w.rowCount).toBe(1);
    await s.db.query("UPDATE ticket SET status = 'waiting' WHERE id = $1", [t.id]);
    const p = (await api.tickets.get(t.id)).sla!;
    expect(p.resolve.paused).toBe(true);
    expect(p.resolve.usedMinutes).toBe(60);
  });
});

describe('Wissen und Hilfeseite', () => {
  const entry = (over: Partial<KnowledgeEntryInput> = {}): KnowledgeEntryInput => ({ title: 'Outlook neu einrichten', body: '<p>Hallo {Vorname}</p><script>x</script>', categoryId: null, keywords: 'mail, outlook', public: true, fileIds: [], ...over });

  it('anlegen, bereinigen, prüfen; Liste mit Suche', async () => {
    const { api } = await setup();
    const k = await api.knowledge.save({ data: entry() });
    expect(k.body).toBe('<p>Hallo {Vorname}</p>');
    await expect(api.knowledge.save({ data: entry({ title: ' ', body: '' }) })).rejects.toMatchObject({ code: 'validation' });
    const list = await api.knowledge.list({ page: 1, pageSize: 20, search: 'outlook' } as never);
    expect(list.items.some((x) => x.id === k.id)).toBe(true);
    expect((await api.knowledge.info()).helpUrl).toMatch(/\/help$/);
  });

  it('Sicherheitstipps (Regel 127): acht sichtbare Anleitungen in „Sicherheit“, wohlgeformt und vom Partner änderbar', async () => {
    const { s, api } = await setup();
    const anon = new Client(s.url);
    const get = async <T>(p: string) => (await (await anon.fetch(`${s.url}/api/v1/help/${p}`)).json()) as T;
    const cat = (await get<HelpInfo>('info')).categories.find((c) => c.label === 'Sicherheit')!;
    expect(cat.count).toBe(8);
    const tips = await get<HelpEntrySummary[]>(`entries?category=${cat.id}`);
    for (const t of tips) {
      const k = await api.knowledge.get(t.id);
      expect(sanitizeRichText(k.body), t.title).toBe(k.body);
      expect(k.body).not.toContain('ß');
      expect(k.body).toMatch(/Quellen?: <a href="https:\/\/www\.bacs\.admin\.ch\//);
    }
    const first = await api.knowledge.get(tips[0]!.id);
    await api.knowledge.save({ id: first.id, expectedVersion: first.version, data: { ...first, public: false } });
    expect((await get<HelpInfo>('info')).categories.find((c) => c.id === cat.id)!.count).toBe(7);
  });

  it('Hilfeseite ohne Anmeldung: nur sichtbare Einträge, keine archivierten, keine anderen API-Pfade', async () => {
    const { s, api } = await setup();
    const pub = await api.knowledge.save({ data: entry() });
    const internal = await api.knowledge.save({ data: entry({ title: 'Intern: Passwort zurücksetzen', public: false }) });
    const anon = new Client(s.url);
    const list = (await (await anon.fetch(`${s.url}/api/v1/help/entries`)).json()) as { id: string }[];
    expect(list.map((x) => x.id)).toContain(pub.id);
    expect(list.map((x) => x.id)).not.toContain(internal.id);
    const one = await anon.fetch(`${s.url}/api/v1/help/entries/${pub.id}`);
    expect(one.status).toBe(200);
    expect(((await one.json()) as { html: string }).html).toBe('<p>Hallo {Vorname}</p>');
    expect((await anon.fetch(`${s.url}/api/v1/help/entries/${internal.id}`)).status).toBe(404);
    const found = (await (await anon.fetch(`${s.url}/api/v1/help/entries?q=hallo%20outlook`)).json()) as { id: string }[];
    expect(found.map((x) => x.id)).toEqual([pub.id]);
    await api.knowledge.setArchived(pub.id, true);
    expect((await anon.fetch(`${s.url}/api/v1/help/entries/${pub.id}`)).status).toBe(404);
    expect((await anon.fetch(`${s.url}/api/v1/knowledge`)).status).toBe(401);
    const info = (await (await anon.fetch(`${s.url}/api/v1/help/info`)).json()) as { title: string };
    expect(typeof info.title).toBe('string');
  });
});

describe('SLA-Bürozeiten (22.12.2026)', () => {
  it('Vorgabe Mo–Fr 8–17 mit Feiertagen, Speichern nur mit Einstellungsrecht, ungültige Zeiten abgelehnt', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login('admin');
    const api = c.api();
    const cal = await api.slaCalendar.get();
    expect(cal).toEqual({ days: [1, 2, 3, 4, 5], start: '08:00', end: '17:00', holidays: expect.arrayContaining(['neujahr', 'bundesfeiertag', 'weihnachten']) });
    await expect(api.slaCalendar.save({ ...cal, start: '18:00' })).rejects.toThrow(/nach dem Beginn/);
    await expect(api.slaCalendar.save({ ...cal, days: [] })).rejects.toThrow(/Arbeitstag/);
    expect(await api.slaCalendar.save({ ...cal, days: [5, 1, 1], end: '18:00' })).toEqual({ ...cal, days: [1, 5], end: '18:00' });
    expect((await api.slaCalendar.get()).end).toBe('18:00');
    const m = new Client(s.url);
    await m.login('member');
    await expect(m.api().slaCalendar.save(cal)).rejects.toThrow();
  });
});
