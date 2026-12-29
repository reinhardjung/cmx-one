import { afterEach, describe, expect, it } from 'vitest';
import { alarmHooks, flushAlarmDeliveries, resetAlarmFailures } from '../../apps/server/src/routes/alarms';
import { Client, startServer } from './helpers';
import { startFakeSmsly } from './fake-smsly';

/** 8.5 Alarmierung wie Altversion: Monitoring-Ereignisse → Tickets „[System]“, Alarmempfänger E-Mail/SMS. */
afterEach(() => {
  resetAlarmFailures();
  alarmHooks.transport = undefined;
});

async function setup() {
  const sms = await startFakeSmsly();
  const s = await startServer({ smslyUrl: sms.url });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const mails: { to: string; subject: string; text: string }[] = [];
  alarmHooks.transport = async (_cfg, msg) => void mails.push({ to: String(msg.to), subject: msg.subject, text: msg.text });
  await api.mail.saveSettings({ smtpHost: 'smtp.example.invalid', smtpPort: 587, smtpTls: 'starttls', fromAddress: 'admin@example.invalid', fromName: 'CMX Admin', smtpUser: 'admin', password: 'Smtp-Geheim-1', timezone: 'Europe/Zurich', expectedVersion: 0 });
  await api.sms.saveSettings({ sender: 'CMXOne', apiKey: sms.key, expectedVersion: 0 });
  const set = await api.alarms.saveSettings({ email: 'alarm@example.invalid', phone: '079 123 45 67', expectedVersion: 0 });
  expect(set).toMatchObject({ email: 'alarm@example.invalid', phone: '+41791234567', mailSenderName: expect.any(String) });
  const { key } = await api.alarms.createKey('Kuma', 'uptime-kuma');
  const { key: sysKey } = await api.alarms.createKey('System', 'system');
  const post = (source: string, body: unknown, k = source === 'uptime-kuma' ? key : sysKey) =>
    fetch(`${s.url}/api/v1/monitoring/${source}`, { method: 'POST', headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { s, c, api, sms, mails, post, key, sysKey };
}

const ev = (o: Record<string, unknown> = {}) => ({ schema: 1, event_id: `e-${Math.random()}`, incident_key: 'backup:main', resource: 'main', summary: 'Backup fehlgeschlagen', message: 'Kopia meldet Fehler 5', state: 'firing', occurred_at: 1_800_000_000, severity: 'critical', ...o });

describe('8.5 Alarmierung', () => {
  it('Eingang nur mit Schlüssel der Quelle; Fehlversuche begrenzt; Schlüssel einmal sichtbar und widerrufbar', async () => {
    const { s, api, post, key } = await setup();
    expect((await post('system', ev(), 'cmxa_falsch_falsch_falsch_falsch')).status).toBe(401);
    expect((await post('system', ev(), key)).status).toBe(401); // Kuma-Schlüssel gilt nicht für „system“
    expect((await fetch(`${s.url}/api/v1/monitoring/system`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status).toBe(401);
    expect((await post('unbekannt', ev())).status).toBe(401);
    const keys = await api.alarms.keys();
    expect(keys.map((k) => k.source).sort()).toEqual(['system', 'uptime-kuma']);
    expect(JSON.stringify(keys)).not.toContain('cmxa_');
    expect((await post('system', ev())).status).toBe(200);
    expect((await api.alarms.keys()).find((k) => k.source === 'system')?.lastUsedAt).not.toBeNull();
    await api.alarms.revokeKey(keys.find((k) => k.source === 'uptime-kuma')!.id);
    expect((await post('uptime-kuma', { monitor: { id: 1 }, heartbeat: { status: 0 } })).status).toBe(401);
    for (let i = 0; i < 20; i++) await post('system', ev(), `cmxa_${'x'.repeat(30)}${i}`);
    expect((await post('system', ev())).status).toBe(429);
  });

  it('ein Ticket je aktivem Vorfall, Entstörung als Kommentar, erneuter Ausfall → neues Ticket; Benachrichtigung je Zustand einmal', async () => {
    const { api, post, mails, sms } = await setup();
    const r1 = await (await post('system', ev({ event_id: 'a1' }))).json();
    expect(r1).toMatchObject({ schema: 1, accepted: true, ticket_id: expect.any(String) });
    const t1 = await api.tickets.get(r1.ticket_id);
    expect(t1).toMatchObject({ subject: '[System] Backup fehlgeschlagen', priority: 'urgent' });
    expect(t1.description).toContain('Kopia meldet Fehler 5');
    // gleiches Ereignis erneut: keine Wirkung; gleiche ID mit anderem Inhalt: 409
    expect(await (await post('system', ev({ event_id: 'a1' }))).json()).toMatchObject({ duplicate: true, ticket_id: r1.ticket_id });
    expect((await post('system', ev({ event_id: 'a1', message: 'anders' }))).status).toBe(409);
    // weiterer Alarm desselben Vorfalls: gleiches Ticket
    const r2 = await (await post('system', ev({ event_id: 'a2', occurred_at: 1_800_000_060 }))).json();
    expect(r2.ticket_id).toBe(r1.ticket_id);
    await flushAlarmDeliveries();
    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ to: 'alarm@example.invalid', subject: 'CMX One: Systemalarm – Backup fehlgeschlagen' });
    expect(mails[0]!.text).toContain(`#/tickets/${r1.ticket_id}`);
    expect(sms.sent).toHaveLength(1);
    expect(sms.sent[0]!.to).toBe('+41791234567');
    // veraltetes Ereignis ändert nichts
    await post('system', ev({ event_id: 'old', state: 'resolved', occurred_at: 1_700_000_000 }));
    expect((await api.alarms.incidents())[0]!.state).toBe('firing');
    // Entstörung: Kommentar, Ticket bleibt offen, Benachrichtigung „behoben“
    await post('system', ev({ event_id: 'a3', state: 'resolved', summary: 'Backup wieder erfolgreich', occurred_at: 1_800_000_120 }));
    await flushAlarmDeliveries();
    const comments = await api.comments.list('ticket', r1.ticket_id);
    expect(comments.map((c) => c.text)).toEqual(expect.arrayContaining([expect.stringContaining('[System] Entstört: Backup wieder erfolgreich')]));
    expect((await api.tickets.get(r1.ticket_id)).status).not.toBe('closed');
    expect(mails.map((m) => m.subject)).toEqual(['CMX One: Systemalarm – Backup fehlgeschlagen', 'CMX One: Systemalarm behoben – Backup wieder erfolgreich']);
    // erneuter Ausfall nach Entstörung → neues Ticket
    const r4 = await (await post('system', ev({ event_id: 'a4', occurred_at: 1_800_000_180 }))).json();
    expect(r4.ticket_id).not.toBe(r1.ticket_id);
    await flushAlarmDeliveries();
    expect(mails).toHaveLength(3);
    const inc = (await api.alarms.incidents())[0]!;
    expect(inc).toMatchObject({ state: 'firing', ticketId: r4.ticket_id, events: 5 });
    expect(inc.deliveries.filter((d) => d.state === 'accepted')).toHaveLength(6);
  });

  it('echter Uptime-Kuma-Webhook; geschlossenes Ticket → neues Ticket; ohne Empfänger kein Versand', async () => {
    const { api, post, mails } = await setup();
    await api.alarms.saveSettings({ email: '', phone: '', expectedVersion: 1 });
    const down = { heartbeat: { status: 0, time: '2027-01-15 08:00:00', msg: 'timeout of 48000ms exceeded' }, monitor: { id: 7, name: 'Website', url: 'https://example.invalid' }, msg: '[Website] [🔴 Down] timeout' };
    const r1 = await (await post('uptime-kuma', down)).json();
    const t = await api.tickets.get(r1.ticket_id);
    expect(t.subject).toBe('[System] Website ist nicht erreichbar');
    expect(t.description).toContain('timeout of 48000ms exceeded');
    // Ticket von Hand abschliessen → nächster Alarm erhält ein neues Ticket
    const { id, version, createdAt, updatedAt, createdBy, updatedBy, deletedAt, archived, ...rest } = t;
    void [createdAt, updatedAt, createdBy, updatedBy, deletedAt, archived];
    await api.tickets.save({ id, expectedVersion: version, data: { ...rest, status: 'closed', statusId: null } as never, pendingLookups: [] });
    const r2 = await (await post('uptime-kuma', { ...down, heartbeat: { ...down.heartbeat, time: '2027-01-15 08:05:00' } })).json();
    expect(r2.ticket_id).not.toBe(r1.ticket_id);
    const up = await (await post('uptime-kuma', { ...down, heartbeat: { status: 1, time: '2027-01-15 08:10:00', msg: 'OK' } })).json();
    expect(up.ticket_id).toBe(r2.ticket_id);
    expect((await api.alarms.incidents())[0]).toMatchObject({ state: 'resolved', summary: 'Website ist nicht erreichbar' });
    await flushAlarmDeliveries();
    expect(mails).toHaveLength(0);
    expect((await api.alarms.incidents())[0]!.deliveries).toEqual([]);
    // ungültige Formate
    expect((await post('uptime-kuma', { foo: 1 })).status).toBe(422);
  });

  it('Test-E-Mail/-SMS mit Sperre von 30 s; ohne SMTP-Konto „nicht eingerichtet“; nur Administration', async () => {
    const { s, api, mails, sms } = await setup();
    expect(await api.alarms.test('email')).toEqual({ state: 'accepted', error: null });
    expect(mails[0]!.subject).toBe('CMX One: Test der Alarmbenachrichtigung');
    await expect(api.alarms.test('email')).rejects.toMatchObject({ code: 'conflict' });
    expect((await api.alarms.test('sms')).state).toBe('accepted');
    expect(sms.sent).toHaveLength(1);
    expect((await api.sms.outbox())[0]).toMatchObject({ purpose: 'test' });
    await s.db.query('DELETE FROM mail_settings');
    await s.db.query("UPDATE alarm_delivery SET created_at = now() - interval '1 minute'");
    expect(await api.alarms.test('email')).toMatchObject({ state: 'not_configured' });
    const ro = new Client(s.url);
    await ro.login('readonly');
    await expect(ro.api().alarms.settings()).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('Alarmregeln: Wazuh je Regel und Server ein Ticket, „hoch“ nur E-Mail, „kritisch“ E-Mail und SMS; PatchMon ohne Benachrichtigung', async () => {
    const { api, mails, sms, s } = await setup();
    const { key: wKey } = await api.alarms.createKey('Wazuh', 'wazuh');
    const { key: pKey } = await api.alarms.createKey('PatchMon', 'patchmon');
    const post = (source: string, k: string, body: unknown) => fetch(`${s.url}/api/v1/monitoring/${source}`, { method: 'POST', headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
    // so meldet deploy/services/wazuh/alarms.py (Wazuh 5) – kanonische Ereignisse
    const alert = (id: string, severity: string, agent = 'web1', ruleId = 'a1b2') => ({ schema: 1, event_id: `wazuh:${id}`, incident_key: `rule:${ruleId}:${agent}`, resource: agent, summary: `sshd: Brute-Force-Versuch (${agent})`, message: `Versuch ${id}`, state: 'firing', severity });
    s.config.serviceLinks.security = 'https://secure.example.ch/';
    const link = '/cmx/ereignis/wazuh-findings-v5/.ds-wazuh-findings-v5-security-000001/aB_c-1';
    const a = await post('wazuh', wKey, { ...alert('1', 'warning'), link });
    const b = await post('wazuh', wKey, alert('2', 'warning'));
    const c = await post('wazuh', wKey, alert('3', 'warning', 'web2'));
    expect(a.ticket_id).toBe(b.ticket_id);
    expect(c.ticket_id).not.toBe(a.ticket_id);
    // „Ereignis öffnen“ führt zum Ereignis selbst; ohne oder mit fremdem Pfad wie bisher zur Startseite des Dienstes
    expect((await api.tickets.get(a.ticket_id)).description).toContain(`Ereignis öffnen: https://secure.example.ch${link}\n`);
    expect((await api.tickets.get(c.ticket_id)).description).toContain('Ereignis öffnen: https://secure.example.ch\n');
    expect(await api.tickets.get(a.ticket_id)).toMatchObject({ subject: '[System] sshd: Brute-Force-Versuch (web1)', priority: 'high' });
    await flushAlarmDeliveries();
    expect(mails).toHaveLength(2);
    expect(sms.sent).toHaveLength(0);
    const d = await post('wazuh', wKey, alert('4', 'critical', 'web1', 'c3d4'));
    await flushAlarmDeliveries();
    expect(await api.tickets.get(d.ticket_id)).toMatchObject({ priority: 'urgent' });
    expect(mails).toHaveLength(3);
    expect(sms.sent).toHaveLength(1);
    const p = await post('patchmon', pKey, { schema: 1, event_id: 'pm-1', incident_key: 'P2:7', resource: 'web1', summary: 'Neustart nötig (web1)', state: 'firing', severity: 'info', priority: 'low', channels: [] });
    await flushAlarmDeliveries();
    expect(await api.tickets.get(p.ticket_id)).toMatchObject({ priority: 'low' });
    expect(mails).toHaveLength(3);
    expect(sms.sent).toHaveLength(1);
  });

  describe('Verständliche Tickets (Regel 163)', () => {
    async function wazuh() {
      const x = await setup();
      x.s.config.serviceLinks.security = 'https://secure.example.ch/';
      const { key } = await x.api.alarms.createKey('Wazuh', 'wazuh');
      let n = 0;
      const send = async (o: Record<string, unknown>) =>
        (await x.post('wazuh', { schema: 1, event_id: `w-${++n}`, resource: 'web1', state: 'firing', severity: 'warning', occurred_at: 1_800_000_000 + n, ...o }, key)).json();
      const vulns = (o: Record<string, unknown> = {}) => send({ incident_key: 'vulns:web1', summary: 'Sicherheitslücke im Linux-Kern (web1)', what: 'Eine Lücke.', todo: 'Nichts tun.', details: ['linux: CVE-1'], raw: '{"id":"CVE-1"}', link: '/cmx/agent/001', replace: true, news: '', ...o });
      const comments = async (id: string) => (await x.api.comments.list('ticket', id)).map((c) => c.text);
      return { ...x, send, vulns, comments };
    }

    it('Aufbau im Ticket, Rohdaten nur getrennt und nur mit Leserecht; Wiederholung ohne Rohtext im Verlauf', async () => {
      const { s, api, send, comments } = await wazuh();
      const ev = { incident_key: 'rule:a:web1', summary: 'Jemand probiert Kennwörter aus (web1)', what: 'Viele falsche Anmeldungen.', todo: 'Prüfe CrowdSec.', details: ['Adresse des Absenders: 203.0.113.9'] };
      const { ticket_id: id } = await send({ ...ev, raw: '{"erste":1}' });
      const t = await api.tickets.get(id);
      expect(t.subject).toBe('[System] Jemand probiert Kennwörter aus (web1)');
      expect(t.description).toBe('<p><strong>Was ist los:</strong> Viele falsche Anmeldungen.</p><p><br></p><p><strong>Was tun:</strong> Prüfe CrowdSec.</p><p><br></p><p><strong>Einzelheiten:</strong></p><ul><li>Adresse des Absenders: 203.0.113.9</li><li><a href="https://secure.example.ch" target="_blank" rel="noopener noreferrer">In Wazuh ansehen</a></li></ul>');
      expect(await api.tickets.raw(id)).toBe('{"erste":1}');
      expect((await send({ ...ev, raw: '{"zweite":2}' })).ticket_id).toBe(id);
      expect(await api.tickets.raw(id)).toBe('{"zweite":2}\n\n{"erste":1}');
      expect((await comments(id)).join()).toContain('Adresse des Absenders');
      expect((await comments(id)).join()).not.toContain('zweite');
      expect((await fetch(`${s.url}/api/v1/tickets/${id}/raw`)).status).toBe(401);
      await expect(api.tickets.raw('00000000-0000-4000-8000-000000000000')).rejects.toMatchObject({ code: 'not_found' });
    });

    it('Sicherheitslücken: Text wird nachgeführt, Neues als Eintrag und auf Wunsch mit E-Mail, schliesst sich selbst', async () => {
      const { s, api, mails, sms, vulns, comments } = await wazuh();
      const { ticket_id: id } = await vulns();
      await flushAlarmDeliveries();
      expect(mails).toHaveLength(1);
      // nur Nachführung: kein Eintrag, keine Mail
      await vulns({ summary: 'Sicherheitslücken (web1)', what: 'Zwei Lücken.', raw: '{"id":"CVE-2"}' });
      expect(await api.tickets.get(id)).toMatchObject({ subject: '[System] Sicherheitslücken (web1)', description: expect.stringContaining('Zwei Lücken.') });
      expect(await api.tickets.raw(id)).toBe('{"id":"CVE-2"}');
      expect(await comments(id)).toEqual([]);
      await vulns({ what: 'Drei Lücken.', news: 'Neu dazugekommen: CVE-3.', notify_again: true });
      await flushAlarmDeliveries();
      expect(await comments(id)).toEqual(['[System] Neu dazugekommen: CVE-3.']);
      expect(mails).toHaveLength(2);
      expect(mails[1]!.text).toContain('Neu dazugekommen: CVE-3.');
      expect(sms.sent).toHaveLength(0);
      // neue kritische Lücke: im selben Ticket, zusätzlich per SMS
      expect((await vulns({ news: 'Neue kritische Sicherheitslücke: CVE-4.', notify_again: true, severity: 'critical', channels: ['email', 'sms'] })).ticket_id).toBe(id);
      await flushAlarmDeliveries();
      expect(mails).toHaveLength(3);
      expect(sms.sent).toHaveLength(1);
      expect(sms.sent[0]!.message).toContain('Neue kritische Sicherheitslücke: CVE-4.');
      // von Hand geänderter Text bleibt stehen
      await s.db.query("UPDATE ticket SET description = 'Meine Notiz' WHERE id = $1", [id]);
      await vulns({ what: 'Vier Lücken.' });
      expect((await api.tickets.get(id)).description).toBe('Meine Notiz');
      // behoben
      await vulns({ state: 'resolved', what: '', replace: false, message: 'Keine Lücke mehr.', close_ticket: true, severity: 'info' });
      await flushAlarmDeliveries();
      expect((await api.tickets.get(id)).status).toBe('closed');
      expect((await api.tickets.timing(id)).history.map((h) => h.status)).toEqual(['open', 'closed']);
      expect((await comments(id)).join()).toContain('[System] Automatisch geschlossen: Keine Lücke mehr.');
      expect(mails).toHaveLength(4);
      // tritt wieder eine auf: neues Ticket
      expect((await vulns()).ticket_id).not.toBe(id);
    });

    it('von Hand geschlossen oder gelöscht: neues Ticket nur, wenn wirklich etwas neu ist', async () => {
      const { s, vulns } = await wazuh();
      const { ticket_id: id } = await vulns();
      for (const sql of ["UPDATE ticket SET status = 'closed' WHERE id = $1", 'UPDATE ticket SET deleted_at = now() WHERE id = $1']) {
        await s.db.query(sql, [id]);
        expect((await vulns({ what: 'Weniger Lücken.' })).ticket_id).toBe(id);
      }
      expect((await vulns({ news: 'Neu dazugekommen: CVE-9.' })).ticket_id).not.toBe(id);
    });

    it('alte Tickets mit Rohtext und je Tag schliessen sich, sobald es das gemeinsame gibt; andere bleiben offen', async () => {
      const { s, api, send, vulns, comments } = await wazuh();
      const json = '{"collector":"packages","data":{"vulnerability":{"id":"CVE-2026-146241"}}}';
      const old = [
        await send({ incident_key: 'rule:x:web1', summary: 'High severity vulnerability (web1)', message: json }),
        await send({ incident_key: 'vuln:web1:2026-12-28', summary: 'Schwachstellen auf web1', message: 'CVE-1 (High)' }),
      ];
      const keep = [
        await send({ incident_key: 'rule:ssh:web1', summary: 'SSH (web1)', message: 'Anmeldung' }),
        await send({ incident_key: 'rule:x:kunde-web1', resource: 'kunde-web1', summary: 'High severity vulnerability (kunde-web1)', message: json }),
      ];
      const neu = await vulns();
      const number = (await api.tickets.get(neu.ticket_id)).number;
      for (const o of old) {
        expect((await api.tickets.get(o.ticket_id)).status).toBe('closed');
        expect((await comments(o.ticket_id)).join()).toContain(`stehen jetzt zusammen im Ticket ${number}`);
      }
      for (const k of keep) expect((await api.tickets.get(k.ticket_id)).status).toBe('open');
      // Server ohne Lücke: alte Tickets schliessen sich auch ohne neues Ticket
      const r = await send({ incident_key: 'vulns:kunde-web1', resource: 'kunde-web1', summary: 'Keine mehr', message: 'Keine mehr', state: 'resolved', close_ticket: true });
      expect(r.ticket_id).toBeNull();
      expect((await api.tickets.get(keep[1]!.ticket_id)).status).toBe('closed');
      expect((await s.db.query("SELECT count(*)::int AS n FROM alarm_incident WHERE state = 'firing'")).rows[0].n).toBe(2);
    });
  });
});
