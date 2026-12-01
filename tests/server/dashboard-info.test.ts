import { DEFAULT_WEATHER_PLACE, type MailboxSettingsInput } from '@cmx/contracts';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { ImapSession } from '../../apps/server/src/mail/imap';
import { dashboardHooks, resetDashboardCaches } from '../../apps/server/src/routes/dashboard-info';
import { fakeImap, testCert } from './fake-imap';
import { Client, startServer } from './helpers';
import { loginAs, setupOidc } from './oidc-helpers';

/** 8.3 Dashboard wie CMX One: Wetter über den CMX-Server, „Neue E-Mails“ (nur lesend), Systemstatus. */
let key: Buffer;
let cert: Buffer;
let cleanup = () => undefined as void;
beforeAll(() => {
  ({ key, cert, cleanup } = testCert());
});
afterAll(() => cleanup());
afterEach(() => {
  delete dashboardHooks.imap;
  delete dashboardHooks.now;
  delete process.env.CMX_WEATHER_URL;
  delete process.env.CMX_GEOCODING_URL;
  resetDashboardCaches();
});

/** Wetter- und Geocoding-Dienst wie Open-Meteo (lokal) */
async function fakeMeteo() {
  const calls: URL[] = [];
  const state = { fail: false, timezone: '' };
  const base = Date.UTC(2026, 11, 1, 0, 0, 0) / 1000;
  const server: Server = createServer((req: IncomingMessage, res) => {
    const u = new URL(req.url!, 'http://x');
    calls.push(u);
    if (state.fail) return void res.writeHead(503).end('{}');
    res.setHeader('content-type', 'application/json');
    if (u.pathname === '/v1/forecast') {
      res.end(
        JSON.stringify({
          timezone: state.timezone || u.searchParams.get('timezone'),
          current: { temperature_2m: 3.4, weather_code: 61, is_day: 1 },
          hourly: { time: Array.from({ length: 72 }, (_, i) => base + i * 3600), temperature_2m: Array.from({ length: 72 }, (_, i) => (i === 5 ? null : i / 2)), weather_code: Array.from({ length: 72 }, (_, i) => (i === 6 ? 1234 : 3)), is_day: Array.from({ length: 72 }, (_, i) => (i % 24 >= 7 && i % 24 < 17 ? 1 : 0)) },
        }),
      );
    } else if (u.pathname === '/v1/search') {
      res.end(
        JSON.stringify({
          results: [
            { name: 'Bern', admin1: 'Bern', country: 'Schweiz', latitude: 46.94809, longitude: 7.44744, timezone: 'Europe/Zurich' },
            { name: 'Bern', admin1: 'Indiana', country: 'USA', latitude: 40.39, longitude: -84.65, timezone: 'America/Indiana/Indianapolis' },
            { name: 'Kaputt', latitude: 999, longitude: 1, timezone: 'Europe/Zurich' },
            { name: 'Ohne Zone', latitude: 1, longitude: 1 },
          ],
        }),
      );
    } else res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.CMX_WEATHER_URL = url;
  process.env.CMX_GEOCODING_URL = url;
  return { calls, state, close: () => new Promise<void>((r) => server.close(() => r())) };
}

describe('Wetter (Open-Meteo über den CMX-Server)', () => {
  it('Vorgabe Zürich, Daten geprüft, 10 Minuten zwischengespeichert, bei Ausfall letzte Werte, ausgeblendet ohne Abfrage', async () => {
    const meteo = await fakeMeteo();
    let t = Date.UTC(2026, 11, 1, 9, 30);
    dashboardHooks.now = () => t;
    try {
      const srv = await startServer();
      const c = new Client(srv.url);
      await c.login('member');
      const api = c.api();
      expect(await api.weather.settings()).toEqual({ enabled: true, place: DEFAULT_WEATHER_PLACE });

      const w = await api.weather.get();
      expect(w).toMatchObject({ enabled: true, place: { name: 'Zürich' }, current: { temperature: 3.4, code: 61, isDay: true }, stale: false, error: null });
      expect(w.hourly).toHaveLength(72);
      expect(w.hourly[0]).toEqual({ time: '2026-12-01T00:00:00.000Z', temperature: 0, code: 3, isDay: false });
      expect(w.hourly[5]!.temperature).toBeNull(); // fehlender Wert bleibt leer
      expect(w.hourly[6]!.code).toBeNull(); // unbekannter Wettercode wird verworfen
      const q = meteo.calls[0]!.searchParams;
      expect([q.get('latitude'), q.get('longitude'), q.get('timezone'), q.get('timeformat'), q.get('forecast_days')]).toEqual(['47.3769', '8.5417', 'Europe/Zurich', 'unixtime', '3']);
      expect(meteo.calls[0]!.search).not.toMatch(/admin|member|@/); // nur Koordinaten, keine Benutzerdaten

      await api.weather.get();
      expect(meteo.calls).toHaveLength(1); // Zwischenspeicher
      t += 11 * 60_000;
      meteo.state.fail = true;
      expect(await api.weather.get()).toMatchObject({ stale: true, current: { temperature: 3.4 } });
      expect(meteo.calls).toHaveLength(2);
      await api.weather.get();
      expect(meteo.calls).toHaveLength(2); // nach Fehler höchstens einmal je Minute erneut
      t += 4 * 3600_000;
      expect(await api.weather.get()).toMatchObject({ place: { name: 'Zürich' }, current: null, hourly: [], error: 'Der Wetterdienst ist derzeit nicht erreichbar.' });

      // Zeitzone der Antwort muss zum Ort passen
      meteo.state.fail = false;
      meteo.state.timezone = 'America/New_York';
      t += 5 * 60_000;
      expect((await api.weather.get()).error).toMatch(/nicht erreichbar/);

      // Mitarbeitende dürfen Ort und Anzeige nicht ändern
      await expect(api.weather.saveSettings({ enabled: false, place: DEFAULT_WEATHER_PLACE })).rejects.toMatchObject({ code: 'forbidden' });
      await expect(api.weather.searchPlaces('Bern')).rejects.toMatchObject({ code: 'forbidden' });

      const a = new Client(srv.url);
      await a.login('admin');
      const admin = a.api();
      const before = meteo.calls.length;
      await admin.weather.saveSettings({ enabled: false, place: DEFAULT_WEATHER_PLACE });
      expect(await api.weather.get()).toMatchObject({ enabled: false, current: null, hourly: [] });
      expect(meteo.calls).toHaveLength(before);
      const audit = (await srv.db.query("SELECT summary FROM audit_log WHERE summary LIKE 'Wetter:%' ORDER BY at DESC LIMIT 1")).rows[0];
      expect(audit?.summary).toBe('Wetter: ausgeblendet');
    } finally {
      await meteo.close();
    }
  });

  it('Ortssuche (Administration): nur gültige Orte mit Zeitzone; Ort wechseln; ungültige Orte abgelehnt', async () => {
    const meteo = await fakeMeteo();
    try {
      const srv = await startServer();
      const c = new Client(srv.url);
      await c.login('admin');
      const api = c.api();
      const found = await api.weather.searchPlaces('Bern');
      expect(found.map((p) => `${p.name}/${p.region}/${p.timezone}`)).toEqual(['Bern/Bern/Europe/Zurich', 'Bern/Indiana/America/Indiana/Indianapolis']);
      expect(meteo.calls.at(-1)!.searchParams.get('language')).toBe('de');
      await expect(api.weather.searchPlaces('B')).rejects.toMatchObject({ code: 'validation' });

      const saved = await api.weather.saveSettings({ enabled: true, place: found[0]! });
      expect(saved.place).toMatchObject({ name: 'Bern', latitude: 46.9481, longitude: 7.4474 });
      const w = await api.weather.get();
      expect(w.place.name).toBe('Bern');
      expect(meteo.calls.at(-1)!.searchParams.get('latitude')).toBe('46.9481');

      await expect(api.weather.saveSettings({ enabled: true, place: { ...found[0]!, latitude: 91 } })).rejects.toMatchObject({ code: 'validation' });
      await expect(api.weather.saveSettings({ enabled: true, place: { ...found[0]!, timezone: 'Mars/Olympus' } })).rejects.toMatchObject({ code: 'validation' });
      await expect(api.weather.saveSettings({ enabled: true, place: { ...found[0]!, name: 'a\nb' } })).rejects.toMatchObject({ code: 'validation' });
    } finally {
      await meteo.close();
    }
  });
});

describe('Neue E-Mails (persönliches Postfach, nur lesend)', () => {
  const head = (from: string, subject: string, date: string, body = 'Text') => `From: ${from}\nTo: me@example.ch\nSubject: ${subject}\nDate: ${date}\nMessage-ID: <${Math.random()}@x>\n\n${body}\n`;

  it('Einrichten (Passwort verschlüsselt, nie zurückgegeben), ungelesene Nachrichten neueste zuerst, nichts wird als gelesen markiert', async () => {
    const imap = await fakeImap(key, cert, { user: 'me@example.ch', password: 'Post-Geheim-9' });
    dashboardHooks.imap = (cfg) => ImapSession.open({ ...cfg, ca: cert, timeoutMs: 3000 });
    try {
      imap.add(head('"Alt" <alt@example.ch>', 'Schon gelesen', 'Mon, 30 Nov 2026 08:00:00 +0100'), true);
      imap.add(head('=?UTF-8?Q?K=C3=A4thi_Kunde?= <kaethi@kunde.ch>', '=?UTF-8?B?' + Buffer.from('Offerte für Zürich').toString('base64') + '?=', 'Tue, 01 Dec 2026 09:15:00 +0100'));
      imap.add(head('info@lieferant.ch', 'Lieferavis', 'Tue, 01 Dec 2026 10:00:00 +0100', 'Geheimer Inhalt'));
      const { srv, idp } = await setupOidc();
      const { api } = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
      expect(await api.mailbox.unread()).toMatchObject({ configured: false, unread: 0, items: [] });
      await expect(api.mailbox.test()).rejects.toMatchObject({ code: 'validation' });

      const input: MailboxSettingsInput = { imapHost: 'localhost', imapPort: imap.port, imapTls: 'imaps', username: 'me@example.ch', folder: 'INBOX', webmailUrl: 'https://mail.example.ch', password: 'Post-Geheim-9', expectedVersion: 0 };
      await expect(api.mailbox.save({ ...input, webmailUrl: 'http://mail.example.ch' })).rejects.toMatchObject({ code: 'validation' });
      await expect(api.mailbox.save({ ...input, imapHost: 'a b' })).rejects.toMatchObject({ code: 'validation' });
      const s = await api.mailbox.save(input);
      expect(s).toMatchObject({ configured: true, passwordConfigured: true, version: 1, webmailUrl: 'https://mail.example.ch' });
      expect(JSON.stringify(s)).not.toContain('Post-Geheim-9');
      const raw = (await srv.db.query('SELECT password FROM user_mailbox')).rows[0].password as Buffer;
      expect(raw.toString('latin1')).not.toContain('Post-Geheim-9');
      await expect(api.mailbox.save(input)).rejects.toMatchObject({ code: 'conflict' });

      expect((await api.mailbox.test()).message).toMatch(/2 ungelesene Nachrichten/);
      const u = await api.mailbox.unread();
      expect(u).toMatchObject({ configured: true, unread: 2, webmailUrl: 'https://mail.example.ch', error: null });
      expect(u.items).toEqual([
        { uid: 3, fromName: '', fromAddress: 'info@lieferant.ch', subject: 'Lieferavis', date: '2026-12-01T09:00:00.000Z' },
        { uid: 2, fromName: 'Käthi Kunde', fromAddress: 'kaethi@kunde.ch', subject: 'Offerte für Zürich', date: '2026-12-01T08:15:00.000Z' },
      ]);
      expect(JSON.stringify(u)).not.toContain('Geheimer Inhalt'); // nur Kopfzeilen
      expect(imap.box.commands.some((x) => /STORE|EXPUNGE|SELECT|COPY|MOVE/.test(x))).toBe(false);
      expect(imap.box.messages.every((m, i) => m.seen === (i === 0))).toBe(true);

      // 60 s zwischengespeichert; „Jetzt prüfen“ frühestens nach 10 s
      const logins = () => imap.box.commands.filter((x) => x.startsWith('LOGIN')).length;
      const n = logins();
      await api.mailbox.unread();
      await api.mailbox.unread(true);
      expect(logins()).toBe(n);

      // andere Benutzer sehen davon nichts
      const ben = await loginAs(srv, idp, 'ben', 'cmx_admin', 'Ben');
      expect(await ben.api.mailbox.unread()).toMatchObject({ configured: false, items: [] });
      expect(await ben.api.mailbox.settings()).toMatchObject({ configured: false, imapHost: '' });

      // falsches Passwort: Kachel zeigt den Fehler statt Daten
      await api.mailbox.save({ ...input, password: 'falsch', expectedVersion: 1 });
      const bad = await api.mailbox.unread();
      expect(bad).toMatchObject({ configured: true, unread: 0, items: [] });
      expect(bad.error).toMatch(/Postfach nicht erreichbar: Anmeldung abgelehnt/);

      // trennen
      const off = await api.mailbox.save({ ...input, password: undefined, clearPassword: true, expectedVersion: 2 });
      expect(off).toMatchObject({ configured: false, passwordConfigured: false });
      expect(await api.mailbox.unread()).toMatchObject({ configured: false });
    } finally {
      await imap.close();
    }
  });
});

describe('Systemstatus (Administration)', () => {
  it('Prüfungen für Datenbank, Ablage, Speicher, Verschlüsselung und Mail-Warteschlangen; nur für Administration', async () => {
    const srv = await startServer();
    const c = new Client(srv.url);
    await c.login('admin');
    const st = await c.api().systemStatus();
    expect(st.version).toBe('test');
    expect(st.checks.map((x) => x.key)).toEqual(['database', 'storage', 'memory', 'load', 'encryption', 'ticketInbox', 'mailOut', 'receiptDelivery']);
    expect(st.checks.find((x) => x.key === 'database')).toMatchObject({ state: 'healthy', detail: expect.stringMatching(/^Erreichbar in \d+ ms/) });
    expect(st.checks.find((x) => x.key === 'storage')!.detail).toMatch(/frei von/);
    expect(st.checks.find((x) => x.key === 'encryption')!.state).toBe('healthy');
    expect(st.checks.find((x) => x.key === 'ticketInbox')!.detail).toBe('Kein Eingang aktiv');

    const m = new Client(srv.url);
    await m.login('member');
    await expect(m.api().systemStatus()).rejects.toMatchObject({ code: 'forbidden' });

    const noKey = await startServer({ instanceKey: null });
    const k = new Client(noKey.url);
    await k.login('admin');
    const st2 = await k.api().systemStatus();
    expect(st2.checks.find((x) => x.key === 'encryption')!.state).toBe('warning');
    expect(st2.state).not.toBe('healthy');
  });
});
