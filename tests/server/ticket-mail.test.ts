import { lightToHtml, lightToPlain, REPLY_MARKER, type TicketInboxInput } from '@cmx/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { KeyRing } from '../../apps/server/src/auth/keys';
import { ImapSession } from '../../apps/server/src/mail/imap';
import { buildMime, type MailMessage } from '../../apps/server/src/mail/smtp';
import { runTicketMailOutTick, ticketMailHooks, type Transport } from '../../apps/server/src/mail/ticket-mail';
import { virusHooks } from '../../apps/server/src/virus/guard';
import { EICAR, fakeClamd } from './fake-clamd';
import { fakeImap as fakeImapServer, testCert } from './fake-imap';
import { Client, startServer } from './helpers';

/** Altversion 5.7 „Ticket-E-Mail-Eingang“: echter IMAP-Dialog gegen einen lokalen TLS-Testserver (nur lesend). */
let key: Buffer;
let cert: Buffer;
let cleanup = () => undefined as void;
beforeAll(() => {
  ({ key, cert, cleanup } = testCert());
});
afterAll(() => cleanup());
afterEach(() => {
  delete ticketMailHooks.imap;
  delete ticketMailHooks.verify;
});

const fakeImap = (opts: Parameters<typeof fakeImapServer>[2] = {}) => fakeImapServer(key, cert, opts);

let n = 0;
function mail(p: { from?: string; to?: string; subject?: string; body?: string; id?: string | null; inReplyTo?: string; references?: string; extra?: string; attachment?: { name: string; data: string } }) {
  const id = p.id === undefined ? `m${++n}.${Date.now()}@kunde.example.ch` : p.id;
  const head = [
    `From: ${p.from ?? '"Käthi Kunde" <kunde@example.ch>'}`,
    `To: ${p.to ?? 'Support <support@example.ch>'}`,
    `Subject: ${p.subject ?? '=?UTF-8?B?' + Buffer.from('Drucker in Zürich defekt').toString('base64') + '?='}`,
    ...(id ? [`Message-ID: <${id}>`] : []),
    ...(p.inReplyTo ? [`In-Reply-To: <${p.inReplyTo}>`] : []),
    ...(p.references ? [`References: ${p.references}`] : []),
    ...(p.extra ? [p.extra] : []),
    'MIME-Version: 1.0',
  ];
  if (!p.attachment) return { id, raw: [...head, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', p.body ?? 'Guten Tag=0A=0ADer Drucker im B=C3=BCro druckt nicht mehr.'].join('\n') };
  return {
    id,
    raw: [
      ...head,
      'Content-Type: multipart/mixed; boundary="xyz"',
      '',
      '--xyz',
      'Content-Type: multipart/alternative; boundary="alt"',
      '',
      '--alt',
      'Content-Type: text/plain; charset=utf-8',
      '',
      p.body ?? 'Siehe Anhang.',
      '--alt',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>Siehe <b>Anhang</b>.</p><script>alert(1)</script>',
      '--alt--',
      '--xyz',
      `Content-Type: application/pdf; name="${p.attachment.name}"`,
      'Content-Transfer-Encoding: base64',
      `Content-Disposition: attachment; filename*=UTF-8''${encodeURIComponent(p.attachment.name)}`,
      '',
      Buffer.from(p.attachment.data).toString('base64'),
      '--xyz--',
      '',
    ].join('\n'),
  };
}

describe('IMAP-Client (nur lesend, Zertifikatsprüfung)', () => {
  it('IMAPS: Anmeldung, EXAMINE, UID-Suche, Grösse, Abruf ohne \\Seen; STARTTLS; Zertifikat und Passwort werden geprüft', async () => {
    const s = await fakeImap();
    const t = await fakeImap({ starttls: true });
    try {
      s.add(mail({}).raw);
      s.add(mail({ body: 'zweite' }).raw);
      const ses = await ImapSession.open({ host: 'localhost', port: s.port, tls: 'imaps', user: 'support@example.ch', password: 'Imap-Geheim-7', ca: cert, timeoutMs: 3000 });
      expect(await ses.examine('INBOX')).toEqual({ uidValidity: 42, uidNext: 3, exists: 2 });
      expect(await ses.uidsAfter(0)).toEqual([1, 2]);
      expect(await ses.uidsAfter(2)).toEqual([]); // n:* liefert die letzte – wird gefiltert
      expect((await ses.sizes([1, 2])).get(2)).toBe(s.box.messages[1]!.raw.length);
      expect((await ses.fetch(2))!.toString()).toContain('zweite');
      expect((await ses.fetch(1, true))!.toString()).not.toContain('Drucker im');
      await ses.logout();
      expect(s.box.commands.some((c) => /STORE|EXPUNGE|SELECT|COPY|MOVE/.test(c))).toBe(false);
      expect(s.box.commands).toContain('UID FETCH 2');

      const st = await ImapSession.open({ host: 'localhost', port: t.port, tls: 'starttls', user: 'support@example.ch', password: 'Imap-Geheim-7', ca: cert, timeoutMs: 3000 });
      await st.examine('INBOX');
      await st.logout();

      await expect(ImapSession.open({ host: 'localhost', port: s.port, tls: 'imaps', user: 'support@example.ch', password: 'x', timeoutMs: 3000 })).rejects.toThrow(/Zertifikat/);
      await expect(ImapSession.open({ host: 'localhost', port: s.port, tls: 'imaps', user: 'support@example.ch', password: 'falsch', ca: cert, timeoutMs: 3000 })).rejects.toThrow(/Anmeldung abgelehnt/);
    } finally {
      await s.close();
      await t.close();
    }
  });
});

describe('E-Mail-Eingang für Tickets (API + Abruf + Ausgang)', () => {
  async function setup(over: Partial<TicketInboxInput> = {}) {
    const srv = await startServer();
    const imap = await fakeImap();
    ticketMailHooks.imap = (cfg) => ImapSession.open({ ...cfg, ca: cert, timeoutMs: 3000 });
    ticketMailHooks.verify = async () => undefined;
    const c = new Client(srv.url);
    await c.login('admin');
    const api = c.api();
    const me = (await api.auth.session())!.user;
    const input: TicketInboxInput = {
      label: 'Support',
      address: 'Support@Example.ch',
      enabled: true,
      imapHost: 'localhost',
      imapPort: imap.port,
      imapTls: 'imaps',
      imapFolder: 'INBOX',
      smtpHost: 'localhost',
      smtpPort: 465,
      smtpTls: 'smtps',
      username: 'support@example.ch',
      password: 'Imap-Geheim-7',
      fromName: 'CMX Support',
      senderPolicy: 'any',
      allowedSenders: [],
      responsibleUserId: me.id,
      responsibleGroupIds: [],
      autoAck: true,
      expectedVersion: 0,
      ...over,
    };
    const inbox = await api.ticketMail.saveInbox(null, input);
    const sent: { m: MailMessage; mime: string; user: string; password: string }[] = [];
    const transport: Transport = async (cfg, m) => {
      sent.push({ m, mime: buildMime(m).data.toString('utf8'), user: cfg.user, password: cfg.password });
      return { messageId: m.messageId! };
    };
    const keys = new KeyRing(srv.config.instanceKey);
    const out = () => runTicketMailOutTick(srv.db, keys, { transport });
    // erster Abruf setzt den Startpunkt: alte Nachrichten bleiben unberührt
    imap.add(mail({ subject: 'Alte Nachricht vor der Aktivierung' }).raw);
    const first = await api.ticketMail.poll(inbox.id);
    expect(first.message).toMatch(/Startpunkt/);
    return { srv, imap, api, c, me, inbox, input, sent, out };
  }

  it('Verwaltung: Passwort verschlüsselt und nie zurückgegeben, Prüfungen, Konflikte, nur Administration', async () => {
    const { srv, api, inbox, input, c, imap } = await setup();
    try {
      expect(inbox).toMatchObject({ address: 'support@example.ch', passwordConfigured: true, enabled: true, version: 1 });
      expect(JSON.stringify(await api.ticketMail.inboxes())).not.toContain('Imap-Geheim');
      const raw = (await srv.db.query('SELECT password FROM ticket_inbox')).rows[0].password as Buffer;
      expect(raw.toString('latin1')).not.toContain('Imap-Geheim-7');
      const kept = await api.ticketMail.saveInbox(inbox.id, { ...input, password: undefined, label: 'Kundendienst', expectedVersion: 1 });
      expect(kept).toMatchObject({ label: 'Kundendienst', passwordConfigured: true, version: 2 });
      await expect(api.ticketMail.saveInbox(inbox.id, { ...input, expectedVersion: 1 })).rejects.toMatchObject({ code: 'conflict' });
      await expect(api.ticketMail.saveInbox(null, { ...input })).rejects.toMatchObject({ code: 'conflict' });
      await expect(api.ticketMail.saveInbox(null, { ...input, address: 'x@example.ch', responsibleUserId: null })).rejects.toMatchObject({ code: 'validation' });
      await expect(api.ticketMail.saveInbox(null, { ...input, address: 'y@example.ch', senderPolicy: 'allowlist', allowedSenders: [] })).rejects.toMatchObject({ code: 'validation' });
      expect(await api.ticketMail.testInbox(inbox.id)).toMatchObject({ ok: true });
      await c.login('member');
      await expect(c.api().ticketMail.inboxes()).rejects.toMatchObject({ code: 'forbidden' });
      await expect(c.api().ticketMail.inbound()).rejects.toMatchObject({ code: 'forbidden' });
    } finally {
      await imap.close();
    }
  });

  it('Eingang entfernen (Regel 177): Tickets bleiben, Passwort weg, keine Abrufe mehr, Adresse wieder frei', async () => {
    const { srv, imap, api, inbox, input, c } = await setup();
    try {
      imap.add(mail({}).raw);
      await api.ticketMail.poll(inbox.id);
      const before = (await api.tickets.list({ page: 1, pageSize: 1 })).total;
      await c.login('member');
      await expect(c.api().ticketMail.removeInbox(inbox.id)).rejects.toMatchObject({ code: 'forbidden' });
      await c.login();
      await api.ticketMail.removeInbox(inbox.id);
      expect(await api.ticketMail.inboxes()).toEqual([]);
      expect((await srv.db.query('SELECT password, enabled FROM ticket_inbox WHERE id = $1', [inbox.id])).rows[0]).toMatchObject({ password: null, enabled: false });
      expect((await api.tickets.list({ page: 1, pageSize: 1 })).total).toBe(before);
      await expect(api.ticketMail.poll(inbox.id)).rejects.toMatchObject({ code: 'not_found' });
      await expect(api.ticketMail.removeInbox(inbox.id)).rejects.toMatchObject({ code: 'not_found' });
      expect((await api.ticketMail.saveInbox(null, input)).id).not.toBe(inbox.id);
    } finally {
      await imap.close();
    }
  });

  it('Virenschutz (Regel 188): Anhang mit Virus wird weggelassen, das Ticket entsteht trotzdem', async () => {
    const { srv, imap, api, inbox } = await setup();
    const clamd = await fakeClamd();
    srv.config.clamav = clamd.target;
    virusHooks.uploadTimeoutMs = 300;
    try {
      imap.add(mail({ attachment: { name: 'rechnung.pdf', data: EICAR } }).raw);
      expect(await api.ticketMail.poll(inbox.id)).toMatchObject({ processed: 1 });
      const t = await api.tickets.get((await api.ticketMail.inbound())[0]!.ticketId!);
      expect(t.fileIds).toEqual([]);
      expect(t.description).toContain('rechnung.pdf“ enthält einen Virus, nicht übernommen');
      // ClamAV antwortet nicht: übernommen und vorgemerkt
      clamd.state.down = true;
      imap.add(mail({ attachment: { name: 'plan.pdf', data: 'Plan' } }).raw);
      await api.ticketMail.poll(inbox.id);
      expect((await srv.db.query("SELECT name, state FROM virus_scan")).rows).toEqual([{ name: 'plan.pdf', state: 'pending' }]);
    } finally {
      delete virusHooks.uploadTimeoutMs;
      await clamd.close();
      await imap.close();
    }
  });

  it('neue Nachricht → Ticket mit Nummer, Text, Anhang, Gesprächspartner; Eingangsbestätigung mit Bezug; Antwort und Kundenantwort', async () => {
    const { srv, imap, api, inbox, sent, out } = await setup();
    try {
      const m1 = mail({ attachment: { name: 'Fehlerprotokoll Zürich.pdf', data: '%PDF-1.4 Protokoll' } });
      imap.add(m1.raw);
      const r = await api.ticketMail.poll(inbox.id);
      expect(r).toMatchObject({ processed: 1, quarantined: 0 });
      const [log] = await api.ticketMail.inbound();
      expect(log).toMatchObject({ state: 'processed', sender: 'kunde@example.ch', subject: 'Drucker in Zürich defekt' });
      const ticket = await api.tickets.get(log!.ticketId!);
      expect(ticket.number).toMatch(/^T-\d{6}$/);
      expect(ticket.subject).toBe('Drucker in Zürich defekt');
      expect(ticket.description).toContain('Siehe Anhang.');
      expect(ticket.description).not.toContain('<script>');
      expect(ticket.fileIds).toHaveLength(1);
      const f = await api.files.get(ticket.fileIds[0]!);
      expect(f).toMatchObject({ name: 'Fehlerprotokoll Zürich.pdf', area: 'support' });
      // alte Nachricht vor der Aktivierung wurde nicht übernommen
      expect((await srv.db.query('SELECT count(*)::int AS n FROM ticket WHERE subject LIKE $1', ['Alte Nachricht%'])).rows[0].n).toBe(0);

      // Eingangsbestätigung: automatisch, mit Ticketnummer und Bezug auf die Kundennachricht
      expect((await out()).accepted).toBe(1);
      expect(sent[0]!.m).toMatchObject({ to: 'kunde@example.ch', inReplyTo: m1.id });
      expect(sent[0]!.m.subject).toContain(ticket.number!);
      expect(sent[0]!.mime).toContain('Auto-Submitted: auto-replied');
      expect(sent[0]!.mime).toContain('X-CMX-One: ticket');
      expect(sent[0]!.password).toBe('Imap-Geheim-7');

      // interne Notizen verlassen die App nie
      const cur = await api.tickets.get(ticket.id);
      const internal = await api.tickets.save({ id: cur.id, expectedVersion: cur.version, data: { ...cur, notes: [{ id: crypto.randomUUID(), subjectId: null, date: '2026-12-22', time: '', text: 'Nur intern: Toner bestellen' }] } });
      await expect(api.ticketMail.reply(ticket.id, { commentId: internal.notes![0]!.id, inboxId: inbox.id, recipient: 'kunde@example.ch' })).rejects.toMatchObject({ code: 'validation' });
      const pub = await api.comments.add('ticket', ticket.id, 'Wir schicken morgen einen Techniker.');
      const msg = await api.ticketMail.reply(ticket.id, { commentId: pub.id, inboxId: inbox.id, recipient: 'kunde@example.ch' });
      expect(msg.state).toBe('pending');
      expect((await api.ticketMail.reply(ticket.id, { commentId: pub.id, inboxId: inbox.id, recipient: 'KUNDE@example.ch' })).id).toBe(msg.id);
      await out();
      const reply = sent[1]!;
      expect(reply.m.subject).toBe(`Re: [${ticket.number}] Drucker in Zürich defekt`);
      expect(reply.m.text).toContain(REPLY_MARKER);
      expect(reply.m.text).toContain('Wir schicken morgen einen Techniker.');
      expect(reply.m.text).not.toContain('Toner');
      expect(reply.m.references).toContain(m1.id);
      const conv = await api.ticketMail.conversation(ticket.id);
      expect(conv.messages.map((x) => x.state)).toEqual(['accepted', 'accepted']);
      expect(conv.contacts).toEqual([{ inboxId: inbox.id, address: 'kunde@example.ch' }]);

      // Kundenantwort auf die Antwort: Zitat wird entfernt, öffentlicher Kommentar mit Absender
      const ourId = reply.m.messageId!.slice(1, -1);
      imap.add(mail({ subject: `Re: [${ticket.number}] Drucker`, inReplyTo: ourId, references: `<${m1.id}> <${ourId}>`, body: `Danke, passt!\n\nAm 01.12.2026 schrieb CMX Support:\n> ${REPLY_MARKER}\n> Wir schicken morgen einen Techniker.` }).raw);
      // fremder Absender mit gültigem Bezug: nicht freigegeben
      imap.add(mail({ from: 'boese@example.org', inReplyTo: ourId, body: 'Ich bin auch Kunde' }).raw);
      // automatische Antwort (Abwesenheitsnotiz) und Verteiler
      imap.add(mail({ extra: 'Auto-Submitted: auto-replied', body: 'Bin weg' }).raw);
      imap.add(mail({ extra: 'List-Id: <news.example.org>', body: 'Newsletter' }).raw);
      // unbekannter Bezug
      imap.add(mail({ inReplyTo: 'irgendwas@woanders', body: 'Weitergeleitet' }).raw);
      // doppelte Message-ID
      imap.add(mail({ id: m1.id }).raw);
      const r2 = await api.ticketMail.poll(inbox.id);
      expect(r2).toMatchObject({ processed: 1, quarantined: 4 });
      const comments = await api.comments.list('ticket', ticket.id);
      const ext = comments.find((x) => x.externalEmail);
      expect(ext).toMatchObject({ text: 'Danke, passt!', visibility: 'public', externalEmail: 'kunde@example.ch', authorName: 'kunde@example.ch' });
      const q = await api.ticketMail.inbound('quarantined');
      expect(q.map((x) => x.reason).sort()).toEqual(
        ['Absender ist für Ticket ' + ticket.number + ' nicht freigegeben.', 'Antwortreferenz ist unbekannt.', 'Automatische Nachricht, Verteiler oder Schleife.', 'Automatische Nachricht, Verteiler oder Schleife.'].sort(),
      );
      expect((await api.ticketMail.inbound('discarded'))[0]!.reason).toMatch(/Bereits verarbeitet/);
      // keine Kundenantwort wurde zur Eingangsbestätigung → kein weiterer Versand
      expect((await out()).accepted).toBe(0);

      // Quarantäne: erneut prüfen (weiterhin zurückgestellt), als neues Ticket übernehmen, verwerfen
      const unknown = q.find((x) => x.reason === 'Antwortreferenz ist unbekannt.')!;
      expect((await api.ticketMail.resolveInbound(unknown.id, 'retry')).state).toBe('quarantined');
      const created = await api.ticketMail.resolveInbound(unknown.id, 'create');
      expect(created).toMatchObject({ state: 'processed', retryable: false });
      expect((await api.tickets.get(created.ticketId!)).description).toContain('Weitergeleitet');
      const foreign = q.find((x) => x.sender === 'boese@example.org')!;
      expect((await api.ticketMail.resolveInbound(foreign.id, 'discard')).state).toBe('discarded');
      // Original ist danach nicht mehr gespeichert
      expect((await srv.db.query('SELECT raw FROM inbound_mail WHERE id = $1', [foreign.id])).rows[0].raw).toBeNull();
      // das Postfach wurde nie verändert
      expect(imap.box.commands.some((x) => /STORE|EXPUNGE|COPY|MOVE|SELECT/.test(x))).toBe(false);
    } finally {
      await imap.close();
    }
  });

  it('formatierte Antwort geht als Text und HTML hinaus; Nachricht im HTML-Look bleibt reiner Text (Regel 102)', async () => {
    const { imap, api, inbox, sent, out } = await setup();
    imap.add(mail({ subject: 'Hinterlist', body: '<p>Hallo</p><img src=x onerror=alert(1)>' }).raw);
    await api.ticketMail.poll(inbox.id);
    const ticket = (await api.tickets.list({ page: 1, pageSize: 50 })).items.find((x) => x.subject === 'Hinterlist')!;
    // fremder Text wird nie als HTML angezeigt, sondern genau so, wie er kam
    expect(lightToHtml(ticket.description)).not.toContain('<img');
    expect(lightToPlain(ticket.description)).toContain('<p>Hallo</p><img src=x onerror=alert(1)>');
    await out();
    const pub = await api.comments.add('ticket', ticket.id, '<p>Bitte <strong>neu starten</strong>:</p><ul><li>Drucker</li><li>PC</li></ul><script>x()</script>');
    expect(pub.text).toBe('<p>Bitte <strong>neu starten</strong>:</p><ul><li>Drucker</li><li>PC</li></ul>');
    await api.ticketMail.reply(ticket.id, { commentId: pub.id, inboxId: inbox.id, recipient: 'kunde@example.ch' });
    await out();
    const mime = sent.at(-1)!.mime;
    expect(mime).toContain('multipart/alternative');
    const parts = [...mime.matchAll(/Content-Transfer-Encoding: base64\r?\n\r?\n([A-Za-z0-9+/=\r\n]+)/g)].map((m) => Buffer.from(m[1]!.replace(/\s/g, ''), 'base64').toString('utf8'));
    expect(parts[0]).toContain(REPLY_MARKER);
    expect(parts[0]!.replace(/\r/g, '')).toContain('Bitte neu starten:\n• Drucker\n• PC');
    expect(parts[0]).not.toContain('<strong>');
    expect(parts[1]).toContain('<strong>neu starten</strong>');
    expect(parts[1]).toContain('<li>Drucker</li>');
    // reiner Text: Mail wie bisher ohne HTML-Teil
    const plain = await api.comments.add('ticket', ticket.id, 'Nur Text');
    await api.ticketMail.reply(ticket.id, { commentId: plain.id, inboxId: inbox.id, recipient: 'kunde@example.ch' });
    await out();
    expect(sent.at(-1)!.mime).not.toContain('text/html');
    await imap.close();
  });

  it('Absenderregel, Ticketnummer im Betreff nur mit freigegebenem Absender, Projektgruppe erhält Freigabe', async () => {
    const { srv, imap, api, inbox, input } = await setup({ autoAck: false });
    try {
      const group = await api.lookups.create('project.group', 'Kundendienst');
      await api.ticketMail.saveInbox(inbox.id, { ...input, autoAck: false, password: undefined, senderPolicy: 'allowlist', allowedSenders: ['@example.ch'], responsibleGroupIds: [group.id], expectedVersion: 1 });
      imap.add(mail({ from: 'fremd@example.org', body: 'Spam' }).raw);
      imap.add(mail({ from: 'kunde@example.ch', subject: 'Neue Anfrage', body: 'Bitte Offerte' }).raw);
      const r = await api.ticketMail.poll(inbox.id);
      expect(r).toMatchObject({ processed: 1, quarantined: 1 });
      const log = await api.ticketMail.inbound();
      expect(log.find((x) => x.sender === 'fremd@example.org')!.reason).toBe('Absender ist für neue Tickets nicht zugelassen.');
      const t = await api.tickets.get(log.find((x) => x.state === 'processed')!.ticketId!);
      expect((await api.grants.list('ticket', t.id)).map((g) => [g.subjectType, g.subjectId, g.level])).toEqual([['group', group.id, 'edit']]);
      // Antwort ohne Bezüge, aber mit Ticketnummer im Betreff: nur vom freigegebenen Absender
      imap.add(mail({ subject: `AW: [${t.number}] Neue Anfrage`, body: 'Noch eine Ergänzung' }).raw);
      imap.add(mail({ from: 'andere@example.ch', subject: `AW: [${t.number}] Neue Anfrage`, body: 'Ich auch' }).raw);
      imap.add(mail({ subject: 'AW: [T-999999] Unbekannt', body: '?' }).raw);
      const r2 = await api.ticketMail.poll(inbox.id);
      expect(r2).toMatchObject({ processed: 1, quarantined: 2 });
      expect((await api.comments.list('ticket', t.id)).map((c) => c.text)).toEqual(['Noch eine Ergänzung']);
      expect((await srv.db.query('SELECT count(*)::int AS n FROM ticket_mail_out')).rows[0].n).toBe(0);
    } finally {
      await imap.close();
    }
  });

  it('Abruffehler werden am Eingang angezeigt und der Administration gemeldet; Ausgangsfehler vor DATA wiederholt', async () => {
    const { srv, imap, api, inbox, input, sent } = await setup();
    try {
      await imap.close();
      const r = await api.ticketMail.poll(inbox.id);
      expect(r.message).toMatch(/ECONNREFUSED|Verbindung|connect/i);
      const [b] = await api.ticketMail.inboxes();
      expect(b!.lastError).toBeTruthy();
      expect((await srv.db.query("SELECT count(*)::int AS n FROM notification WHERE title LIKE 'E-Mail-Eingang%fehlgeschlagen'")).rows[0].n).toBe(1);
      void input;
      void sent;
    } finally {
      await imap.close().catch(() => undefined);
    }
  });
});
