import { randomUUID } from 'node:crypto';
import { bytesToBase64, type SendReceiptCommand } from '@cmx/contracts';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer as netServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer as tlsServer, TLSSocket } from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KeyRing } from '../../apps/server/src/auth/keys';
import { runDeliveryTick, type Transport } from '../../apps/server/src/mail/delivery';
import { sendMail, SmtpError } from '../../apps/server/src/mail/smtp';
import { Client, startServer } from './helpers';
import { loginAs, setupOidc } from './oidc-helpers';

/** Altversion 3.5 „Beleg per E-Mail versenden“: echter SMTP-Dialog gegen einen lokalen TLS-Testserver (kein Versand nach aussen). */
let dir = '';
let key: Buffer;
let cert: Buffer;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'cmx-smtp-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem')], { stdio: 'ignore' });
  key = readFileSync(join(dir, 'k.pem'));
  cert = readFileSync(join(dir, 'c.pem'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

interface Received {
  from: string;
  to: string;
  auth: string;
  data: string;
}
type Mode = { starttls?: boolean; smtps?: boolean; failAuth?: boolean; dropAfterData?: boolean; reject?: number };

/** Minimaler SMTP-Server (STARTTLS oder SMTPS) für Tests */
async function fakeSmtp(mode: Mode = { starttls: true }) {
  const received: Received[] = [];
  const handle = (raw: Socket | TLSSocket, secure: boolean) => {
    let sock: Socket | TLSSocket = raw;
    let buf = '';
    let inData = false;
    let tlsOn = secure;
    const cur: Received = { from: '', to: '', auth: '', data: '' };
    const out = (s: string) => sock.write(s);
    const onLine = (line: string) => {
      const cmd = line.toUpperCase();
      if (cmd.startsWith('EHLO')) out(`250-fake.local\r\n${mode.starttls && !tlsOn ? '250-STARTTLS\r\n' : ''}250 AUTH PLAIN LOGIN\r\n`);
      else if (cmd === 'STARTTLS') {
        out('220 Bereit\r\n');
        sock.removeAllListeners('data');
        const t = new TLSSocket(sock, { isServer: true, key, cert });
        tlsOn = true;
        sock = t;
        t.on('data', onData);
      } else if (cmd.startsWith('AUTH PLAIN')) {
        cur.auth = Buffer.from(line.slice(11), 'base64').toString('utf8');
        out(mode.failAuth ? '535 Falsch\r\n' : '235 OK\r\n');
      } else if (cmd.startsWith('MAIL FROM')) {
        cur.from = line.slice(10);
        out(mode.reject === 1 ? '451 Später\r\n' : '250 OK\r\n');
      } else if (cmd.startsWith('RCPT TO')) {
        cur.to = line.slice(8);
        out('250 OK\r\n');
      } else if (cmd === 'DATA') {
        inData = true;
        out('354 Los\r\n');
      } else if (cmd === 'QUIT') {
        out('221 Tschüss\r\n');
        sock.end();
      } else out('500 ?\r\n');
    };
    const onData = (d: Buffer) => {
      buf += d.toString('utf8');
      for (;;) {
        if (inData) {
          const end = buf.indexOf('\r\n.\r\n');
          if (end < 0) return;
          cur.data = buf.slice(0, end + 2);
          buf = buf.slice(end + 5);
          inData = false;
          received.push({ ...cur });
          if (mode.dropAfterData) return sock.destroy();
          out('250 Angenommen\r\n');
          continue;
        }
        const i = buf.indexOf('\r\n');
        if (i < 0) return;
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        onLine(line);
      }
    };
    sock.on('data', onData);
    sock.on('error', () => undefined);
    out('220 fake ESMTP\r\n');
  };
  const server: Server = mode.smtps ? tlsServer({ key, cert }, (s) => handle(s, true)) : netServer((s) => handle(s, false));
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { received, port: (server.address() as AddressInfo).port, close: () => new Promise<void>((r) => server.close(() => r())) };
}

const msg = { from: { address: 'buchhaltung@example.ch', name: 'Müller & Söhne' }, to: 'kunde@example.ch', subject: 'Rechnung RE-2026-001 für Zürich', text: 'Hallo\n.\nIm Anhang die Rechnung.', attachments: [{ name: 'Rechnung RE-001 (Zürich).pdf', mime: 'application/pdf', content: Buffer.from('%PDF-1.4 test') }] };

describe('SMTP-Client (STARTTLS/SMTPS, Zertifikatsprüfung)', () => {
  it('STARTTLS + AUTH PLAIN: Nachricht mit kodiertem Betreff, Punkt-Maskierung und PDF-Anhang', async () => {
    const s = await fakeSmtp({ starttls: true });
    try {
      const r = await sendMail({ host: 'localhost', port: s.port, tls: 'starttls', user: 'info', password: 'pässwort', ca: cert }, msg);
      expect(r.messageId).toMatch(/^<.+@example\.ch>$/);
      const m = s.received[0]!;
      expect(m.auth).toBe('\0info\0pässwort');
      expect(m.from).toBe('<buchhaltung@example.ch>');
      expect(m.to).toBe('<kunde@example.ch>');
      expect(m.data).toContain('Subject: =?UTF-8?B?');
      expect(m.data).toContain(`Message-ID: ${r.messageId}`);
      expect(m.data).toContain("filename*=UTF-8''Rechnung%20RE-001%20%28Z%C3%BCrich%29.pdf");
      expect(m.data).toContain(Buffer.from('%PDF-1.4 test').toString('base64'));
      expect(m.data).not.toMatch(/^\.\r?$/m);
    } finally {
      await s.close();
    }
  });
  it('SMTPS', async () => {
    const s = await fakeSmtp({ smtps: true });
    try {
      await sendMail({ host: 'localhost', port: s.port, tls: 'smtps', user: '', password: '', ca: cert }, msg);
      expect(s.received).toHaveLength(1);
    } finally {
      await s.close();
    }
  });
  it('kein Versand ohne vertrauenswürdiges Zertifikat und ohne STARTTLS (kein Klartext-Fallback)', async () => {
    const s = await fakeSmtp({ starttls: true });
    const p = await fakeSmtp({ starttls: false });
    try {
      const e1 = await sendMail({ host: 'localhost', port: s.port, tls: 'starttls', user: 'u', password: 'p' }, msg).catch((e) => e);
      expect(e1).toBeInstanceOf(SmtpError);
      expect(e1.message).toMatch(/Zertifikat/);
      expect(e1.permanent).toBe(true);
      const e2 = await sendMail({ host: 'localhost', port: p.port, tls: 'starttls', user: 'u', password: 'p', ca: cert }, msg).catch((e) => e);
      expect(e2.message).toMatch(/kein STARTTLS/);
      expect(s.received).toHaveLength(0);
      expect(p.received).toHaveLength(0);
    } finally {
      await s.close();
      await p.close();
    }
  });
  it('Fehlerphasen: vor DATA wiederholbar, nach DATA unklar', async () => {
    const a = await fakeSmtp({ starttls: true, failAuth: true });
    const b = await fakeSmtp({ starttls: true, dropAfterData: true });
    try {
      const e1: SmtpError = await sendMail({ host: 'localhost', port: a.port, tls: 'starttls', user: 'u', password: 'p', ca: cert }, msg).catch((e) => e);
      expect([e1.phase, e1.code, e1.permanent]).toEqual(['before_data', 535, true]);
      const e2: SmtpError = await sendMail({ host: 'localhost', port: b.port, tls: 'starttls', user: 'u', password: 'p', ca: cert, timeoutMs: 2000 }, msg).catch((e) => e);
      expect(e2.phase).toBe('after_data');
    } finally {
      await a.close();
      await b.close();
    }
  });
});

describe('Versandaufträge (API + Worker)', () => {
  const pdf = bytesToBase64(new TextEncoder().encode('%PDF-1.4\n% Beleg\n'));
  async function setup(mode: Mode = { starttls: true }) {
    const srv = await startServer();
    const smtp = await fakeSmtp(mode);
    const c = new Client(srv.url);
    await c.login('admin');
    const api = c.api();
    const receipt = (await api.receipts.list({ page: 1, pageSize: 1 })).items[0]!;
    const keys = new KeyRing(srv.config.instanceKey);
    const transport: Transport = (cfg, m) => sendMail({ ...cfg, ca: cert, timeoutMs: 3000 }, m);
    const tick = (now?: Date, t: Transport = transport) => runDeliveryTick(srv.db, keys, { now, transport: t });
    const settings = await api.mail.saveSettings({ smtpHost: 'localhost', smtpPort: smtp.port, smtpTls: 'starttls', fromAddress: 'buchhaltung@example.ch', fromName: 'CMX Test', smtpUser: 'info', password: 'Geheim-SMTP-42', timezone: 'Europe/Zurich', expectedVersion: 0 });
    const cmd = (p: Partial<SendReceiptCommand> = {}): SendReceiptCommand => ({ receiptId: receipt.id, receiptVersion: receipt.version, requestId: randomBytes(16).toString('hex'), to: 'kunde@example.ch', subject: `Rechnung ${receipt.number}`, body: 'Im Anhang findest Du den Beleg.', pdf: { name: 'Beleg.pdf', content: pdf }, attachments: [], confirmed: true, ...p });
    return { srv, smtp, c, api, receipt, tick, settings, cmd };
  }

  it('Einstellungen: Passwort nur verschlüsselt gespeichert, nie zurückgegeben; Beibehalten und Löschen', async () => {
    const { srv, api, settings, smtp } = await setup();
    try {
      expect(settings).toMatchObject({ passwordConfigured: true, configured: true, version: 1 });
      expect(JSON.stringify(await api.mail.settings())).not.toContain('Geheim');
      const raw = (await srv.db.query('SELECT smtp_password FROM mail_settings')).rows[0].smtp_password as Buffer;
      expect(raw.toString('latin1')).not.toContain('Geheim-SMTP-42');
      const kept = await api.mail.saveSettings({ ...settings, fromName: 'Neu', expectedVersion: 1 });
      expect(kept.passwordConfigured).toBe(true);
      await expect(api.mail.saveSettings({ ...settings, expectedVersion: 1 })).rejects.toMatchObject({ code: 'conflict' });
      const cleared = await api.mail.saveSettings({ ...kept, clearPassword: true, expectedVersion: 2 });
      expect(cleared.passwordConfigured).toBe(false);
    } finally {
      await smtp.close();
    }
  });

  it('Versand beauftragen → Worker übergibt an SMTP (PDF, Anhang, entschlüsseltes Passwort), Historie und Idempotenz', async () => {
    const { api, tick, cmd, smtp, receipt } = await setup();
    try {
      const c1 = cmd({ attachments: [{ name: 'AGB.txt', mime: 'text/plain', content: bytesToBase64(new TextEncoder().encode('AGB')) }] });
      const d = await api.deliveries.send(c1);
      expect(d).toMatchObject({ state: 'pending', recipient: 'kunde@example.ch', attachments: ['AGB.txt'], pdfName: 'Beleg.pdf' });
      // dieselbe Anfrage liefert denselben Auftrag; anderer Inhalt unter derselben ID wird abgelehnt
      expect((await api.deliveries.send(c1)).id).toBe(d.id);
      await expect(api.deliveries.send({ ...c1, to: 'andere@example.ch' })).rejects.toMatchObject({ code: 'conflict' });
      const r = await tick();
      expect(r.accepted).toBe(1);
      expect(smtp.received).toHaveLength(1);
      expect(smtp.received[0]!.auth).toBe('\0info\0Geheim-SMTP-42');
      expect(smtp.received[0]!.data).toContain('filename="Beleg.pdf"');
      expect(smtp.received[0]!.data).toContain('filename="AGB.txt"');
      const [h] = await api.deliveries.list(receipt.id);
      expect(h).toMatchObject({ id: d.id, state: 'accepted', attempts: 1 });
      expect(h!.acceptedAt).toBeTruthy();
      // keine zweite Übergabe
      expect((await tick()).accepted).toBe(0);
    } finally {
      await smtp.close();
    }
  });

  it('nur für den Auftraggeber sichtbar; Bestätigung, Einstellungen und Belegversion werden geprüft', async () => {
    const { srv, idp } = await setupOidc();
    const smtp = await fakeSmtp();
    try {
      const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada');
      const ben = await loginAs(srv, idp, 'ben', 'cmx_member', 'Ben');
      const lea = await loginAs(srv, idp, 'lea', 'cmx_readonly', 'Lea');
      const receipt = (await ada.api.receipts.list({ page: 1, pageSize: 1 })).items[0]!;
      await ada.api.mail.saveSettings({ smtpHost: 'localhost', smtpPort: smtp.port, smtpTls: 'starttls', fromAddress: 'ada@example.ch', fromName: 'Ada', smtpUser: '', timezone: 'Europe/Zurich', expectedVersion: 0 });
      const cmd = (p: Partial<SendReceiptCommand> = {}): SendReceiptCommand => ({ receiptId: receipt.id, receiptVersion: receipt.version, requestId: randomBytes(16).toString('hex'), to: 'kunde@example.ch', subject: 'Rechnung', body: 'Hallo', pdf: { name: 'Beleg.pdf', content: pdf }, attachments: [], confirmed: true, ...p });
      const d = await ada.api.deliveries.send(cmd());
      expect(await ben.api.deliveries.list(receipt.id)).toEqual([]);
      await expect(ben.api.deliveries.cancel(d.id)).rejects.toMatchObject({ code: 'not_found' });
      await expect(ben.api.deliveries.send(cmd())).rejects.toMatchObject({ code: 'validation' }); // keine eigenen Einstellungen
      expect((await ben.api.mail.settings()).configured).toBe(false);
      await expect(lea.api.deliveries.send(cmd())).rejects.toMatchObject({ code: 'forbidden' });
      await expect(ada.api.deliveries.send(cmd({ confirmed: false }))).rejects.toMatchObject({ code: 'validation' });
      await expect(ada.api.deliveries.send(cmd({ receiptVersion: receipt.version + 1 }))).rejects.toMatchObject({ code: 'conflict' });
      await expect(ada.api.deliveries.send(cmd({ pdf: { name: 'x.pdf', content: bytesToBase64(new TextEncoder().encode('kein pdf')) } }))).rejects.toMatchObject({ code: 'validation' });
    } finally {
      await smtp.close();
    }
  });

  it('Beleg nach dem Auftrag geändert → fehlgeschlagen mit Mitteilung, kein Versand', async () => {
    const { srv, api, tick, cmd, smtp, receipt } = await setup();
    try {
      await api.deliveries.send(cmd());
      await srv.db.query('UPDATE receipt SET version = version + 1 WHERE id = $1', [receipt.id]);
      expect((await tick()).failed).toBe(1);
      expect(smtp.received).toHaveLength(0);
      const [h] = await api.deliveries.list(receipt.id);
      expect(h).toMatchObject({ state: 'failed', error: 'Beleg wurde nach dem Auftrag geändert' });
      expect((await api.notifications.list()).some((n) => n.title === 'Versand fehlgeschlagen')).toBe(true);
    } finally {
      await smtp.close();
    }
  });

  it('Fehler vor DATA: später erneut (Backoff); Abbruch nach DATA: unklar, kein Neuversand', async () => {
    const { srv, api, tick, cmd, smtp, receipt } = await setup();
    try {
      const d = await api.deliveries.send(cmd());
      const now = new Date();
      const r1 = await tick(now, async () => {
        throw new SmtpError('Verbindung abgelehnt', 'before_data');
      });
      expect(r1.retried).toBe(1);
      const row = (await srv.db.query('SELECT state, attempts, available_at FROM receipt_delivery WHERE id = $1', [d.id])).rows[0];
      expect(row.state).toBe('pending');
      expect(row.attempts).toBe(1);
      expect(new Date(row.available_at).getTime()).toBeGreaterThan(now.getTime());
      expect((await tick(now)).accepted).toBe(0); // noch nicht fällig
      const later = new Date(now.getTime() + 2 * 60_000);
      const r2 = await tick(later, async () => {
        throw new SmtpError('Verbindung getrennt', 'after_data');
      });
      expect(r2.unknown).toBe(1);
      expect((await api.deliveries.list(receipt.id))[0]!.state).toBe('unknown');
      expect((await tick(new Date(later.getTime() + 3600_000))).accepted).toBe(0);
      expect(smtp.received).toHaveLength(0);
    } finally {
      await smtp.close();
    }
  });

  it('Terminversand und Abbrechen', async () => {
    const { api, tick, cmd, smtp, receipt } = await setup();
    try {
      const d = await api.deliveries.send(cmd({ sendLocal: '2099-01-15T09:00', timezone: 'Europe/Zurich' }));
      expect(d.scheduledAt).toBe('2099-01-15T08:00:00.000Z');
      expect((await tick()).accepted).toBe(0);
      expect((await tick(new Date('2099-01-15T08:00:30Z'))).accepted).toBe(1);
      const e = await api.deliveries.send(cmd({ sendLocal: '2099-02-01T09:00', timezone: 'Europe/Zurich' }));
      expect((await api.deliveries.cancel(e.id)).state).toBe('cancelled');
      await expect(api.deliveries.cancel(d.id)).rejects.toMatchObject({ code: 'conflict' });
      await expect(api.deliveries.send(cmd({ sendLocal: '2001-01-01T09:00', timezone: 'Europe/Zurich' }))).rejects.toMatchObject({ code: 'validation' });
      expect((await api.deliveries.list(receipt.id)).map((x) => x.state)).toEqual(['cancelled', 'accepted']);
    } finally {
      await smtp.close();
    }
  });

  it('Versandplan: fällige Termine erzeugen genau einen Auftrag, nächster Termin rückt vor; Belegänderung hält den Plan an', async () => {
    const { srv, api, tick, smtp, receipt } = await setup();
    try {
      const rule = await api.deliveries.saveRule(receipt.id, { receiptVersion: receipt.version, frequency: 'monthly', startDate: '2026-01-31', endDate: null, sendTime: '09:00', timezone: 'Europe/Zurich', to: 'kunde@example.ch', subject: 'Monatsrechnung', body: 'Hallo', pdf: { name: 'Beleg.pdf', content: pdf }, attachments: [], confirmed: true, expectedVersion: 0 });
      expect(rule).toMatchObject({ state: 'active', frequency: 'monthly', version: 1 });
      expect(rule.pdfSha256).toMatch(/^[a-f0-9]{64}$/);
      const due = new Date(rule.nextAt!);
      // viel später: verpasste Termine werden nicht nachgeholt, nur ein Auftrag
      const r = await tick(new Date(due.getTime() + 70 * 86400_000));
      expect([r.scheduled, r.accepted]).toEqual([1, 1]);
      expect(smtp.received).toHaveLength(1);
      const after = (await api.deliveries.rule(receipt.id))!;
      expect(new Date(after.nextAt!).getTime()).toBeGreaterThan(due.getTime() + 70 * 86400_000);
      expect(after.lastAt).toBe(due.toISOString());
      await srv.db.query('UPDATE receipt SET version = version + 1 WHERE id = $1', [receipt.id]);
      await tick(new Date(new Date(after.nextAt!).getTime() + 60_000));
      expect(await api.deliveries.rule(receipt.id)).toMatchObject({ state: 'blocked', lastError: 'Beleg wurde geändert' });
      expect(smtp.received).toHaveLength(1);
      const stopped = await api.deliveries.saveRule(receipt.id, { ...after, receiptVersion: receipt.version + 1, frequency: 'never', pdf: { name: 'x.pdf', content: '' }, attachments: [], confirmed: false, expectedVersion: after.version + 0 });
      expect(stopped).toMatchObject({ state: 'paused', nextAt: null });
    } finally {
      await smtp.close();
    }
  });

  it('Wiederkehrende Rechnung (Reiny 22.12.2026): je Termin neue Rechnung mit Link zur Vorlage, versendet; „alle 5 Minuten“ nur Admin und endet nach 12', async () => {
    const { srv, api, smtp, c } = await setup();
    try {
      const keys = new KeyRing(srv.config.instanceKey);
      const transport: Transport = (cfg, m) => sendMail({ ...cfg, ca: cert, timeoutMs: 3000 }, m);
      const tick = (now: Date) => runDeliveryTick(srv.db, keys, { now, transport, storageDir: srv.config.storageDir, config: srv.config });
      let tpl = (await api.receipts.list({ page: 1, pageSize: 200 })).items.find((x) => x.area === 'sales' && x.type === 'invoice' && x.contactId)!;
      // Regel 137: Server und Instanz stehen auch auf dem PDF, das der Server erstellt
      const inst = (await srv.db.query("UPDATE instance SET name = 'Portal-Instanz' WHERE id = (SELECT id FROM instance ORDER BY id LIMIT 1) RETURNING id::text")).rows[0].id as string;
      const { id: tid, version: tver, ...tdata } = tpl;
      const line = { title: '', articleId: null, variantId: null, serverId: null, instanceId: null, quantity: 1, unitPrice: 10, discountPercent: null, vatPercent: 8.1, note: '' };
      // Regel 147: die Teile der Vorlage gehen samt angepasster Menge mit
      const set = { ...line, id: randomUUID(), kind: 'article' as const, title: 'Arbeitsplatz', articleId: '00000000-0004-4000-8000-000000000002', showParts: true, parts: [{ id: randomUUID(), articleId: null, variantId: null, title: 'Notebook', number: '', quantity: 2.5, baseQuantity: 2, unitId: null, group: 'material' as const, cost: 1, salesPrice: 4 }] };
      tpl = await api.receipts.save({ id: tid, expectedVersion: tver, data: { ...tdata, positions: [...tdata.positions, set, { ...line, id: randomUUID(), kind: 'instance', instanceId: inst }] } });
      const base = { receiptVersion: tpl.version, startDate: '2026-01-05', endDate: null, sendTime: '09:00', timezone: 'Europe/Zurich', to: 'kunde@example.ch', subject: tpl.subject, body: 'Hallo', pdf: { name: 'Beleg.pdf', content: pdf }, attachments: [], confirmed: true, expectedVersion: 0 };
      const rule = await api.deliveries.saveRule(tpl.id, { ...base, frequency: 'every5min', mode: 'invoice' });
      expect(rule).toMatchObject({ mode: 'invoice', frequency: 'every5min', runs: 0, state: 'active' });
      expect((await api.receipts.get(tpl.id)).recurringTemplate).toBe(true);
      // Regel 99: mit Payrexx-Zugang trägt auch die neue Rechnung den festen CMX-Zahlungslink
      await srv.db.query("UPDATE system_setting SET value = 'meinefirma' WHERE key = 'receipt_payrexx_instance'");
      const pay = (await (await c.req('GET', '/api/v1/payrexx-settings')).json()) as { version: number };
      expect((await c.req('PUT', '/api/v1/payrexx-settings', { secret: 'api-geheim', version: pay.version })).status).toBe(200);
      // Vorlage ohne eigenen Betreff (= ihre Nummer): die neue Rechnung trägt ihre eigene Nummer als Betreff
      await srv.db.query('UPDATE receipt SET subject = number WHERE id = $1', [tpl.id]);
      let at = new Date(rule.nextAt!);
      const r = await tick(at);
      expect([r.scheduled, r.accepted]).toEqual([1, 1]);
      const made = (await srv.db.query('SELECT id::text, number, status, template_receipt_id::text AS t, service_from::text AS sf FROM receipt WHERE template_receipt_id = $1', [tpl.id])).rows;
      expect(made).toHaveLength(1);
      expect(made[0]).toMatchObject({ status: 'sent', t: tpl.id });
      expect(made[0].number).not.toBe(tpl.number);
      const sent = (await srv.db.query('SELECT pdf_bytes FROM receipt_delivery WHERE receipt_id = $1', [made[0].id])).rows[0].pdf_bytes as Buffer;
      expect(sent.toString('latin1')).toContain(`/api/v1/pay/${made[0].id}/`);
      const got = await api.receipts.get(made[0].id);
      expect(got.positions.at(-1)).toMatchObject({ kind: 'instance', instanceId: inst });
      expect(got.positions.at(-2)).toMatchObject({ showParts: true, parts: [{ title: 'Notebook', quantity: 2.5, baseQuantity: 2 }] });
      expect(got.templateReceiptId).toBe(tpl.id);
      expect(got.subject).toBe(got.number);
      expect(smtp.received).toHaveLength(1);
      expect(smtp.received[0]!.data).toContain(made[0].number);
      // Testlauf endet nach 12 Versänden
      for (let i = 1; i < 12; i++) {
        at = new Date(at.getTime() + 5 * 60_000);
        await tick(at);
      }
      const done = (await api.deliveries.rule(tpl.id))!;
      expect(done).toMatchObject({ state: 'finished', runs: 12, nextAt: null });
      expect((await srv.db.query('SELECT count(*)::int AS n FROM receipt WHERE template_receipt_id = $1', [tpl.id])).rows[0].n).toBe(12);
      expect((await api.receipts.get(tpl.id)).recurringTemplate).toBe(false);
      // halbjährlich geht für alle; „alle 5 Minuten“ nur für die Administration
      const half = await api.deliveries.saveRule(tpl.id, { ...base, frequency: 'halfyearly', mode: 'invoice', expectedVersion: done.version });
      expect(half.frequency).toBe('halfyearly');
      const m = new Client(srv.url);
      await m.login('member');
      await expect(m.api().deliveries.saveRule(tpl.id, { ...base, frequency: 'every5min', mode: 'invoice' })).rejects.toMatchObject({ code: 'validation' });
    } finally {
      await smtp.close();
    }
  });
});
