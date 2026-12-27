import { MAILBOX_PLACE } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { alarmHooks } from '../../apps/server/src/routes/alarms';
import { objectPath } from '../../apps/server/src/routes/files';
import { contactReportTick, createContactReport, currentPeriod, duePeriod } from '../../apps/server/src/reports/contact-report';
import type { Db } from '../../apps/server/src/db/pool';
import { Client, startServer } from './helpers';

/**
 * Kundenbericht pro Kontakt (Reiny 20.12.2026): am Kontakt aktivierbar mit wählbaren Abschnitten; am 25. für den
 * Zeitraum 25. Vormonat bis 24. ein PDF je aktiviertem Kunden mit Daten, Ablage in Dateien → „Kundenberichte“ am
 * Kontakt, Versand an die Standard-E-Mail; Knopf im Kontakt-Editor (nur Administration) ohne Versand.
 */
afterEach(() => {
  alarmHooks.transport = undefined;
});

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });

/** Kunde mit Server, Instanz, Ticket (heute erledigt), Stunden und Gerät */
async function customer(db: Db, email: string | null, enabled = true) {
  const id = randomUUID();
  await db.query("INSERT INTO contact (id, kind, display_name, company_name, customer_number) VALUES ($1, 'organization', 'Bäckerei Test AG', 'Bäckerei Test AG', 'K-4711')", [id]);
  if (email) await db.query("INSERT INTO contact_channel (id, contact_id, position, type, value, is_default) VALUES ($1, $2, 0, 'email', $3, true)", [randomUUID(), id, email]);
  const server = randomUUID();
  await db.query("INSERT INTO server (id, name, status, hostname, contact_id) VALUES ($1, 'VPS Bäckerei', 'active', 'vps1.baeckerei.ch', $2)", [server, id]);
  await db.query("INSERT INTO instance (id, name, status, server_id, domain, application, contact_id) VALUES ($1, 'Website', 'active', $2, 'baeckerei.ch', 'Astro', $3)", [randomUUID(), server, id]);
  const ticket = randomUUID();
  await db.query("INSERT INTO ticket (id, subject, status, priority, contact_id, number) VALUES ($1, 'Drucker druckt nicht', 'closed', 'normal', $2, $3)", [ticket, id, `T-${ticket.slice(0, 8)}`]);
  await db.query("INSERT INTO ticket_status_history (ticket_id, status) VALUES ($1, 'closed')", [ticket]);
  await db.query("INSERT INTO time_entry (id, entry_date, minutes, description, billable, ticket_id) VALUES ($1, $2, 90, 'Druckertreiber ersetzt', true, $3)", [randomUUID(), today(), ticket]);
  await db.query("INSERT INTO inventory_item (id, name, part_status, contact_id) VALUES ($1, 'Laserdrucker', 'lent', $2)", [randomUUID(), id]);
  if (enabled) await db.query('INSERT INTO contact_report_setting (contact_id, enabled) VALUES ($1, true)', [id]);
  return id;
}

describe('Kundenbericht pro Kontakt', () => {
  it('Zeiträume: am 25. der Zeitraum 25. Vormonat bis 24., davor nichts; Knopf ab dem letzten 25. bis heute', () => {
    expect(duePeriod(new Date('2026-12-24T12:00:00Z'))).toBeNull();
    expect(duePeriod(new Date('2026-12-25T08:00:00Z'))).toEqual({ start: '2026-11-25', end: '2026-12-25' });
    expect(duePeriod(new Date('2027-01-31T12:00:00Z'))).toEqual({ start: '2026-12-25', end: '2027-01-25' });
    expect(currentPeriod(new Date('2026-12-20T12:00:00Z'))).toEqual({ start: '2026-11-25', end: '2026-12-21' });
    expect(currentPeriod(new Date('2027-01-02T12:00:00Z'))).toEqual({ start: '2026-12-25', end: '2027-01-03' });
    expect(currentPeriod(new Date('2026-12-26T12:00:00Z'))).toEqual({ start: '2026-12-25', end: '2026-12-27' });
  });

  it('Knopf: PDF in Dateien → Kundenberichte, am Kontakt, ohne Versand; nur Administration', async () => {
    const s = await startServer();
    const id = await customer(s.db, 'info@baeckerei.ch');
    const sent: unknown[] = [];
    alarmHooks.transport = async (_cfg, msg) => void sent.push(msg);
    const c = new Client(s.url);
    await c.login();
    const res = await c.req('POST', `/api/v1/contacts/${id}/report`, {});
    expect(res.status).toBe(200);
    const { fileId, name } = (await res.json()) as { fileId: string; name: string };
    expect(name).toMatch(/^Kundenbericht Bäckerei Test AG \d{4}-\d{2}-25 bis \d{4}-\d{2}-\d{2}\.pdf$/);
    const file = (await s.db.query('SELECT f.*, d.name AS folder FROM file f JOIN folder d ON d.id = f.folder_id WHERE f.id = $1', [fileId])).rows[0];
    expect(file).toMatchObject({ folder: 'Kundenberichte', mime_type: 'application/pdf', area: 'files', name });
    expect((await s.db.query("SELECT 1 FROM file_link WHERE file_id = $1 AND entity_type = 'contact' AND entity_id = $2", [fileId, id])).rowCount).toBe(1);
    const pdf = (await readFile(objectPath(s.config.storageDir, file.storage_key))).toString('latin1');
    expect(pdf.startsWith('%PDF-')).toBe(true);
    // Umlaute stehen als WinAnsi-Escape im PDF, daher nur ASCII-Texte prüfen
    for (const t of ['Kundenbericht', 'K-4711', 'baeckerei.ch', 'vps1.baeckerei.ch', 'Drucker druckt nicht', 'Druckertreiber ersetzt', '1,50 h', 'Laserdrucker']) expect(pdf, t).toContain(t);
    expect(sent).toEqual([]);
    expect((await s.db.query('SELECT count(*)::int AS n FROM contact_report WHERE contact_id = $1', [id])).rows[0].n).toBe(0);
    expect((await c.req('POST', `/api/v1/contacts/${randomUUID()}/report`, {})).status).toBe(404);

    const ro = new Client(s.url);
    await ro.login('member');
    expect((await ro.req('POST', `/api/v1/contacts/${id}/report`, {})).status).toBe(403);
  });

  it('Lauf am 25.: Bericht je Kunde mit Daten, Versand an die Standard-E-Mail, einmal je Zeitraum; ohne Daten kein Bericht', async () => {
    const s = await startServer();
    const withMail = await customer(s.db, 'info@baeckerei.ch');
    const noMail = await customer(s.db, null);
    const off = await customer(s.db, 'aus@example.ch', false);
    const empty = randomUUID();
    await s.db.query("INSERT INTO contact (id, kind, display_name) VALUES ($1, 'organization', 'Ohne Daten GmbH')", [empty]);
    await s.db.query('INSERT INTO contact_report_setting (contact_id, enabled) VALUES ($1, true)', [empty]);
    await s.db.query("INSERT INTO contact_channel (id, contact_id, position, type, value, is_default) VALUES ($1, $2, 0, 'email', 'leer@example.ch', true)", [randomUUID(), empty]);
    // Stichtag so wählen, dass heute im Zeitraum liegt
    const [y, m, d] = today().split('-').map(Number) as [number, number, number];
    const base = d >= 25 ? new Date(Date.UTC(y, m, 25, 8)) : new Date(Date.UTC(y, m - 1, 25, 8));
    const period = duePeriod(base)!;
    expect(today() >= period.start && today() < period.end).toBe(true);

    // vor dem 25.: nichts
    expect(await contactReportTick(s.db, s.config, new Date(base.getTime() - 86_400_000))).toBe(0);

    // ohne SMTP-Konto: Fehler vermerkt, nichts gesendet
    for (let i = 0; i < 100 && (await contactReportTick(s.db, s.config, base)) > 0; i++);
    const rows = async (id: string) => (await s.db.query('SELECT * FROM contact_report WHERE contact_id = $1', [id])).rows;
    const [a] = await rows(withMail);
    expect(a).toMatchObject({ period_start: expect.anything(), sent_to: 'info@baeckerei.ch', sent_at: null });
    expect(a.file_id).toBeTruthy();
    expect(a.error).toContain(MAILBOX_PLACE);
    const [b] = await rows(noMail);
    expect(b.file_id).toBeTruthy();
    expect(b.sent_to).toBeNull();
    const [e] = await rows(empty);
    expect(e.file_id).toBeNull();
    expect(e.sent_to).toBeNull();
    // nicht aktiviert: kein Bericht
    expect(await rows(off)).toEqual([]);
    // eigene Firma nie
    expect((await s.db.query('SELECT count(*)::int AS n FROM contact_report r JOIN contact c ON c.id = r.contact_id WHERE c.is_own_company')).rows[0].n).toBe(0);

    // nochmals: nichts Neues
    expect(await contactReportTick(s.db, s.config, base)).toBe(0);
    expect((await rows(withMail)).length).toBe(1);

    // erneuter Lauf für den Zeitraum ersetzt den früheren Bericht und sendet über das SMTP-Konto der Alarme
    const sent: { to: string; subject: string; text: string; attachments: { name: string }[] }[] = [];
    alarmHooks.transport = async (_cfg, msg) => void sent.push(msg as never);
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    await api.mail.saveSettings({ smtpHost: 'smtp.example.invalid', smtpPort: 587, smtpTls: 'starttls', fromAddress: 'admin@example.invalid', fromName: 'CMX Admin', smtpUser: 'admin', password: 'Smtp-Geheim-1', timezone: 'Europe/Zurich', expectedVersion: 0 });
    await api.alarms.saveSettings({ email: 'alarm@example.invalid', phone: '', expectedVersion: 0 });
    const fileId = await createContactReport(s.db, s.config, withMail, period, base);
    expect(fileId).not.toBe(a.file_id);
    expect((await s.db.query('SELECT deleted_at FROM file WHERE id = $1', [a.file_id])).rows[0].deleted_at).not.toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'info@baeckerei.ch', subject: expect.stringMatching(/^Kundenbericht Bäckerei Test AG – \d{2}\.\d{2}\.\d{4} – \d{2}\.\d{2}\.\d{4}$/) });
    expect(sent[0]!.text).toContain('Websites, Server, Tickets, geleistete Stunden und Geräte');
    expect(sent[0]!.attachments[0]!.name).toMatch(/^Kundenbericht Bäckerei Test AG .*\.pdf$/);
    const [a2] = await rows(withMail);
    expect(a2).toMatchObject({ file_id: fileId, sent_to: 'info@baeckerei.ch', error: null });
    expect(a2.sent_at).not.toBeNull();
  });

  it('Karte am Kontakt: aktivieren, Abschnitte wählen (mindestens einer), nur Administration; Bericht enthält nur Gewähltes', async () => {
    const s = await startServer();
    const id = await customer(s.db, 'info@baeckerei.ch', false);
    const c = new Client(s.url);
    await c.login();
    const get = async () => (await c.req('GET', `/api/v1/contacts/${id}/report-settings`)).json();
    expect(await get()).toEqual({ enabled: false, sections: ['websites', 'servers', 'tickets', 'hours', 'devices', 'mailscan'], email: 'info@baeckerei.ch' });
    expect((await c.req('PUT', `/api/v1/contacts/${id}/report-settings`, { enabled: true, sections: [] })).status).toBe(422);
    expect((await c.req('PUT', `/api/v1/contacts/${id}/report-settings`, { enabled: true, sections: ['unbekannt'] })).status).toBe(422);
    const saved = await (await c.req('PUT', `/api/v1/contacts/${id}/report-settings`, { enabled: true, sections: ['tickets', 'devices'] })).json();
    expect(saved).toEqual({ enabled: true, sections: ['tickets', 'devices'], email: 'info@baeckerei.ch' });
    expect(await get()).toEqual(saved);
    // Bericht nur mit Tickets und Geräten
    const { fileId } = (await (await c.req('POST', `/api/v1/contacts/${id}/report`, {})).json()) as { fileId: string };
    const key = (await s.db.query('SELECT storage_key FROM file WHERE id = $1', [fileId])).rows[0].storage_key;
    const pdf = (await readFile(objectPath(s.config.storageDir, key))).toString('latin1');
    for (const t of ['Drucker druckt nicht', 'Laserdrucker']) expect(pdf, t).toContain(t);
    for (const t of ['baeckerei.ch)', 'vps1.baeckerei.ch', 'Druckertreiber ersetzt', 'Geleistete Stunden']) expect(pdf, t).not.toContain(t);

    const m = new Client(s.url);
    await m.login('member');
    expect((await m.req('GET', `/api/v1/contacts/${id}/report-settings`)).status).toBe(403);
    expect((await m.req('PUT', `/api/v1/contacts/${id}/report-settings`, { enabled: false, sections: [] })).status).toBe(403);
  });

  it('Jetzt senden (Test): sofort an die eingetragene Adresse, ohne den Monatslauf als erledigt zu vermerken', async () => {
    const s = await startServer();
    const id = await customer(s.db, 'test@reiny.example');
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    // ohne SMTP-Konto: klare Meldung
    const noSmtp = await c.req('POST', `/api/v1/contacts/${id}/report/send`, {});
    expect(noSmtp.status).toBe(503);
    expect(await noSmtp.text()).toContain(MAILBOX_PLACE);
    const sent: { to: string; subject: string; attachments: { name: string }[] }[] = [];
    alarmHooks.transport = async (_cfg, msg) => void sent.push(msg as never);
    await api.mail.saveSettings({ smtpHost: 'smtp.example.invalid', smtpPort: 587, smtpTls: 'starttls', fromAddress: 'admin@example.invalid', fromName: 'CMX Admin', smtpUser: 'admin', password: 'Smtp-Geheim-1', timezone: 'Europe/Zurich', expectedVersion: 0 });
    // Postfach eintragen genügt (Reiny 27.12.2026), die Alarme müssen dafür nicht gespeichert werden
    expect((await api.alarms.settings()).mailSenderName).toBeTruthy();
    const r = await (await c.req('POST', `/api/v1/contacts/${id}/report/send`, {})).json();
    expect(r).toMatchObject({ sentTo: 'test@reiny.example', name: expect.stringMatching(/^Kundenbericht Bäckerei Test AG /) });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'test@reiny.example' });
    expect(sent[0]!.attachments[0]!.name).toBe(r.name);
    // kein Monatsbericht vermerkt: der Lauf am 25. bleibt fällig
    expect((await s.db.query('SELECT count(*)::int AS n FROM contact_report WHERE contact_id = $1', [id])).rows[0].n).toBe(0);
    const [y, m, d] = today().split('-').map(Number) as [number, number, number];
    const base = d >= 25 ? new Date(Date.UTC(y, m, 25, 8)) : new Date(Date.UTC(y, m - 1, 25, 8));
    for (let i = 0; i < 100 && (await contactReportTick(s.db, s.config, base)) > 0; i++);
    expect((await s.db.query('SELECT sent_to FROM contact_report WHERE contact_id = $1', [id])).rows[0].sent_to).toBe('test@reiny.example');
    // ohne E-Mail-Adresse: Hinweis
    const none = await customer(s.db, null);
    const e = await c.req('POST', `/api/v1/contacts/${none}/report/send`, {});
    expect(e.status).toBe(422);
    // nur Administration
    const m2 = new Client(s.url);
    await m2.login('member');
    expect((await m2.req('POST', `/api/v1/contacts/${id}/report/send`, {})).status).toBe(403);
  });
});
