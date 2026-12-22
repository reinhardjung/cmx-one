import { afterEach, describe, expect, it } from 'vitest';
import { DISPLAY_FEEDS, DISPLAY_ROTATION, type DisplayDevice, type DisplayPairStart, type DisplayView } from '@cmx/contracts';
import { checkDisplayDevices } from '../../apps/server/src/display/watch';
import { resetMonitorCache } from '../../apps/server/src/monitoring/overview';
import { resetDisplayThrottle } from '../../apps/server/src/routes/display-devices';
import { Client, ORIGIN, startServer } from './helpers';

/** Bildschirme direkt in CMX: Anmeldung mit Code, Anzeige nur mit dem Geheimnis des Geräts, Verwaltung nur Administration. */
afterEach(() => {
  resetDisplayThrottle();
  resetMonitorCache();
});

async function setup(role: 'admin' | 'member' = 'admin') {
  const s = await startServer();
  const c = new Client(s.url);
  await c.login(role);
  return { s, c };
}
const pair = async (url: string) => (await (await fetch(`${url}/api/v1/display/pair`, { method: 'POST', headers: { Origin: ORIGIN } })).json()) as DisplayPairStart;
const view = (url: string, secret?: string) => fetch(`${url}/api/v1/display/view`, { headers: secret ? { Authorization: `Bearer ${secret}` } : {} });
const opts = { ticketGroups: [] as string[], greeting: 'Grüezi', line: 'Schön, dass du da bist', wifiSsid: 'Gaeste', wifiPassword: 'geheim123', wifiShowPassword: false };

describe('Anmeldung eines Geräts', () => {
  it('Code anzeigen, in CMX anmelden, danach Bildschirm mit Daten; Abmelden sperrt das Gerät', async () => {
    const { s, c } = await setup();
    const p = await pair(s.url);
    expect(p.code).toMatch(/^[0-9]{6}$/);
    expect(p.secret.length).toBeGreaterThanOrEqual(40);
    // Geheimnis nie im Klartext gespeichert
    expect((await s.db.query('SELECT count(*)::int AS n FROM display_pairing WHERE secret_hash = $1', [p.secret])).rows[0].n).toBe(0);
    expect(((await (await view(s.url, p.secret)).json()) as DisplayView).state).toBe('pairing');

    const bad = await c.req('POST', '/api/v1/display-devices', { code: '000000', name: 'Empfang', screen: 'empfang', options: opts });
    expect(bad.status).toBe(422);
    const res = await c.req('POST', '/api/v1/display-devices', { code: p.code, name: 'Empfang', screen: 'empfang', options: opts });
    expect(res.status).toBe(200);
    const d = (await res.json()) as DisplayDevice;
    expect(d).toMatchObject({ name: 'Empfang', screen: 'empfang', online: false, lastSeenAt: null, options: opts });
    // Code nur einmal
    expect((await c.req('POST', '/api/v1/display-devices', { code: p.code, name: 'Zweit', screen: 'tickets', options: opts })).status).toBe(422);

    const v = (await (await view(s.url, p.secret)).json()) as DisplayView;
    expect(v.state).toBe('ready');
    if (v.state !== 'ready') return;
    expect(v).toMatchObject({ name: 'Empfang', screen: 'empfang', options: opts });
    expect(v.weather).not.toBeNull();
    const listed = (await (await c.req('GET', '/api/v1/display-devices')).json()) as DisplayDevice[];
    expect(listed.find((x) => x.id === d.id)).toMatchObject({ online: true });

    expect((await c.req('DELETE', `/api/v1/display-devices/${d.id}`)).status).toBe(200);
    expect((await view(s.url, p.secret)).status).toBe(401);
  });

  it('ändern, neu laden (neues Merkmal für die Anzeige), Versionskonflikt', async () => {
    const { s, c } = await setup();
    const p = await pair(s.url);
    const d = (await (await c.req('POST', '/api/v1/display-devices', { code: p.code, name: 'Serverraum', screen: 'it-lage', options: opts })).json()) as DisplayDevice;
    const u = (await (await c.req('PUT', `/api/v1/display-devices/${d.id}`, { name: 'Serverraum', screen: 'it-wechsel', options: opts, version: d.version })).json()) as DisplayDevice;
    expect(u).toMatchObject({ screen: 'it-wechsel', version: d.version + 1 });
    expect((await c.req('PUT', `/api/v1/display-devices/${d.id}`, { name: 'X', screen: 'tickets', options: opts, version: d.version })).status).toBe(409);
    expect((await c.req('PUT', `/api/v1/display-devices/${d.id}`, { name: 'X', screen: 'gibtsnicht', options: opts })).status).toBe(422);
    const before = (await (await view(s.url, p.secret)).json()) as Extract<DisplayView, { state: 'ready' }>;
    expect(before.feeds.map((f) => f.feed)).toEqual([...DISPLAY_ROTATION]);
    expect(before.weather).toBeNull();
    await c.req('POST', `/api/v1/display-devices/${d.id}/reload`);
    const after = (await (await view(s.url, p.secret)).json()) as Extract<DisplayView, { state: 'ready' }>;
    expect(after.reloadToken).not.toBe(before.reloadToken);
  });

  it('Kontakt und Verantwortliche: freiwillig, beim Anmelden und Ändern; Kontakt in Gebrauch bleibt vor endgültigem Löschen geschützt', async () => {
    const { s, c } = await setup();
    const contact = (await s.db.query('SELECT id, version FROM contact WHERE deleted_at IS NULL AND NOT is_own_company ORDER BY id LIMIT 1')).rows[0] as { id: string; version: number };
    const user = (await s.db.query('SELECT id FROM app_user WHERE active ORDER BY id LIMIT 1')).rows[0].id as string;
    const p = await pair(s.url);
    const d = (await (await c.req('POST', '/api/v1/display-devices', { code: p.code, name: 'Kunde', screen: 'tickets', options: opts, contactId: contact.id, responsibleUserId: user })).json()) as DisplayDevice;
    expect(d).toMatchObject({ contactId: contact.id, responsibleUserId: user });
    // die Anzeige selbst erfährt nichts davon
    const v = await (await view(s.url, p.secret)).text();
    expect(v).not.toContain(contact.id);
    expect(v).not.toContain(user);
    // Papierkorb wie bei Servern: verschieben geht, endgültig löschen erst ohne Verknüpfung
    await s.db.query('UPDATE contact SET deleted_at = now() WHERE id = $1', [contact.id]);
    await expect(s.db.query('DELETE FROM contact WHERE id = $1', [contact.id])).rejects.toMatchObject({ code: '23503' });
    expect(((await (await c.req('GET', `/api/v1/display-devices/${d.id}`)).json()) as DisplayDevice).contactId).toBe(contact.id);
    // unbekannt oder ungültig wird abgelehnt
    expect((await c.req('PUT', `/api/v1/display-devices/${d.id}`, { name: 'Kunde', screen: 'tickets', options: opts, contactId: 'x' })).status).toBe(422);
    expect((await c.req('PUT', `/api/v1/display-devices/${d.id}`, { name: 'Kunde', screen: 'tickets', options: opts, contactId: '00000000-0000-4000-8000-00000000dead' })).status).toBe(409);
    // leeren
    const u = (await (await c.req('PUT', `/api/v1/display-devices/${d.id}`, { name: 'Kunde', screen: 'tickets', options: opts, contactId: null, responsibleUserId: null, version: d.version })).json()) as DisplayDevice;
    expect(u).toMatchObject({ contactId: null, responsibleUserId: null });
  });

  it('ohne Geheimnis 401, Fehlversuche je IP gebremst; Verwaltung nur Administration; fremde Herkunft abgelehnt', async () => {
    const { s } = await setup();
    expect((await view(s.url)).status).toBe(401);
    for (let i = 0; i < 29; i++) await view(s.url, 'x'.repeat(43));
    expect((await view(s.url, 'x'.repeat(43))).status).toBe(429);
    expect((await fetch(`${s.url}/api/v1/display/pair`, { method: 'POST', headers: { Origin: 'https://fremd.example' } })).status).toBe(403);
    const m = new Client(s.url);
    await m.login('member');
    expect((await m.req('GET', '/api/v1/display-devices')).status).toBe(403);
  });
});

describe('Daten der Bildschirme', () => {
  it('jeder Bildschirm liefert dieselbe Form innerhalb der Grenzen', async () => {
    const { s, c } = await setup();
    for (const f of DISPLAY_FEEDS) {
      const p = await pair(s.url);
      await c.req('POST', '/api/v1/display-devices', { code: p.code, name: f.title, screen: f.key, options: opts });
      const v = (await (await view(s.url, p.secret)).json()) as Extract<DisplayView, { state: 'ready' }>;
      expect(v.feeds).toHaveLength(1);
      const d = v.feeds[0]!;
      expect(d).toMatchObject({ schema: 1, feed: f.key, title: f.title });
      expect(d.tiles.length).toBeLessThanOrEqual(12);
      expect(d.table.rows.length).toBeLessThanOrEqual(12);
      for (const r of d.table.rows) expect(r.cells.length).toBe(d.table.columns.length);
      resetDisplayThrottle();
    }
  });

  it('Tickets, Geschäft und KPI aus dem Monitoring', async () => {
    const { s, c } = await setup();
    const feed = async (screen: string) => {
      const p = await pair(s.url);
      await c.req('POST', '/api/v1/display-devices', { code: p.code, name: screen, screen, options: opts });
      return ((await (await view(s.url, p.secret)).json()) as Extract<DisplayView, { state: 'ready' }>).feeds[0]!;
    };
    const counts = (await s.db.query("SELECT count(*) FILTER (WHERE status <> 'closed') AS open FROM ticket WHERE deleted_at IS NULL AND NOT archived")).rows[0];
    const t = await feed('tickets');
    expect(t.tiles.map((x) => x.label)).toEqual(['Neu', 'In Arbeit', 'Wartet', 'Über der Frist', 'Heute erledigt']);
    expect(t.table.columns).toEqual(['Nummer', 'Betreff', 'Status', 'Priorität', 'Fällig']);
    expect(t.table.rows.length).toBe(Math.min(12, Number(counts.open)));
    const g = await feed('geschaeft');
    expect(g.tiles.map((x) => x.label)).toEqual(['Offene Rechnungen', 'Tickets', 'Projekte', 'Aufgaben', 'Zeiterfassung Woche']);
    expect(g.tiles[1]!.figure).toBe(String(Number(counts.open)));
    const w = await feed('sicherheit');
    expect(w.tiles[0]).toMatchObject({ label: 'Sicherheit', health: 'off' });
    const it2 = await feed('it-lage');
    expect(it2.tiles.every((x) => x.health !== 'off')).toBe(true);
    expect(it2.tiles.at(-1)!.label).toBe('Tickets');
  });
});

describe('Tickets nach Gruppe und Offline-Meldung', () => {
  it('Tickets-Bildschirm zeigt nur die gewählten Gruppen', async () => {
    const { s, c } = await setup();
    const sys = (await s.db.query("SELECT id FROM lookup_value WHERE type = 'ticket.group' AND normalized = 'system'")).rows[0].id as string;
    const n = Number((await s.db.query("SELECT count(*) AS n FROM ticket WHERE deleted_at IS NULL AND NOT archived AND status <> 'closed' AND group_id = $1", [sys])).rows[0].n);
    const p = await pair(s.url);
    await c.req('POST', '/api/v1/display-devices', { code: p.code, name: 'Support', screen: 'tickets', options: { ...opts, ticketGroups: [sys] } });
    const f = ((await (await view(s.url, p.secret)).json()) as Extract<DisplayView, { state: 'ready' }>).feeds[0]!;
    expect(f.subtitle).toBe('System · offen');
    expect(f.table.rows.length).toBe(Math.min(12, n));
    expect((await c.req('PUT', '/api/v1/display-devices/00000000-0000-4000-8000-000000000000', { name: 'X', screen: 'tickets', options: { ...opts, ticketGroups: ['kein'] } })).status).toBe(422);
  });

  it('länger offline → System-Ticket und Meldung; wieder online → entstört', async () => {
    const { s, c } = await setup();
    const p = await pair(s.url);
    const d = (await (await c.req('POST', '/api/v1/display-devices', { code: p.code, name: 'Lager', screen: 'tickets', options: opts })).json()) as DisplayDevice;
    await checkDisplayDevices(s.db, s.config);
    expect((await s.db.query("SELECT count(*)::int AS n FROM alarm_incident WHERE incident_key = $1", [`display:${d.id}`])).rows[0].n).toBe(0);
    await s.db.query("UPDATE display_device SET last_seen_at = now() - interval '10 minutes' WHERE id = $1", [d.id]);
    await checkDisplayDevices(s.db, s.config);
    await checkDisplayDevices(s.db, s.config);
    const t = (await s.db.query("SELECT t.subject, g.normalized FROM alarm_incident i JOIN ticket t ON t.id = i.ticket_id LEFT JOIN lookup_value g ON g.id = t.group_id WHERE i.incident_key = $1", [`display:${d.id}`])).rows;
    expect(t).toEqual([{ subject: '[System] Bildschirm offline: Lager', normalized: 'system' }]);
    expect((await s.db.query("SELECT count(*)::int AS n FROM notification WHERE title = 'Bildschirm offline: Lager'")).rows[0].n).toBeGreaterThan(0);
    await view(s.url, p.secret);
    await checkDisplayDevices(s.db, s.config);
    expect((await s.db.query('SELECT state FROM alarm_incident WHERE incident_key = $1', [`display:${d.id}`])).rows[0].state).toBe('resolved');
  });
});
