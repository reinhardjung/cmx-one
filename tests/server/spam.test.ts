import { DEFAULT_ADDRESS_BOOK_ID, emptyContactInput } from '@cmx/contracts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { aiQueue } from '../../apps/server/src/ai/queue';
import { ImapSession } from '../../apps/server/src/mail/imap';
import { provisionHooks } from '../../apps/server/src/mail/provision';
import { runSpamTick } from '../../apps/server/src/mail/spam';
import { buildContactReportPdf, contactReportData } from '../../apps/server/src/reports/contact-report';
import { dashboardHooks, resetDashboardCaches } from '../../apps/server/src/routes/dashboard-info';
import { fakeImap, testCert } from './fake-imap';
import { startFakeOllama } from './fake-ollama';
import { loginAs, setupOidc } from './oidc-helpers';

/** MailScan (Regel 125): Sperrliste, KI-Prüfung, „Kein Spam“, Rechte und Verhalten bei Fehlern. */
let key: Buffer;
let cert: Buffer;
let cleanup = () => undefined as void;
beforeAll(() => {
  ({ key, cert, cleanup } = testCert());
});
afterAll(() => cleanup());
const closers: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  await aiQueue.idle();
  delete dashboardHooks.imap;
  delete provisionHooks.fetch;
  resetDashboardCaches();
  for (const c of closers.splice(0)) await c();
});

const mail = (from: string, subject: string, extra = '', body = 'Guten Tag') => `From: ${from}\nTo: ada@kmu.example\nSubject: ${subject}\nMessage-ID: <${subject.replace(/\W/g, '')}@x.example>\nDate: Thu, 24 Dec 2026 08:00:00 +0100\n${extra}\n${body}\n`;

/** zweite Frage, die jeden Treffer bestätigen muss */
const isConfirm = (b: Record<string, unknown>) => JSON.stringify(b.format).includes('aussortieren');
const first = (requests: Record<string, unknown>[]) => requests.filter((b) => !isConfirm(b));

async function setup(opts: { model?: string | null; junk?: boolean; prefix?: boolean } = {}) {
  const { srv, idp } = await setupOidc();
  const model = opts.model === undefined ? 'qwen2.5:7b' : opts.model;
  const ollama = await startFakeOllama(model ?? undefined);
  closers.push(() => ollama.close());
  if (model) srv.config.ai = { url: ollama.url, model, digest: ollama.digest, token: '' };
  // „SPAM“ und „PHISH“ im Betreff steuern das Urteil
  ollama.answer = (b) => {
    const text = (b.messages as { content: string }[])[1]!.content;
    if (isConfirm(b)) return JSON.stringify({ grund: 'Zweimal geprüft.', urteil: /ZWEIFEL|UNSICHER/.test(text) ? 'behalten' : 'aussortieren' });
    return JSON.stringify({ grund: 'Klare Anzeichen.', kind: text.includes('PHISH') ? 'phishing' : text.includes('SPAM') ? 'spam' : 'normal' });
  };
  const imap = await fakeImap(key, cert, { user: 'ada@kmu.example', password: 'Post-Geheim-9', junk: opts.junk ?? true, prefix: opts.prefix });
  closers.push(() => imap.close());
  dashboardHooks.imap = (cfg) => ImapSession.open({ ...cfg, ca: cert, timeoutMs: 3000 });
  const ada = await loginAs(srv, idp, 'ada', 'cmx_member', 'Ada Muster');
  const ben = await loginAs(srv, idp, 'ben', 'cmx_admin', 'Ben Meier');
  await ada.api.mailbox.save({ imapHost: 'localhost', imapPort: imap.port, imapTls: 'imaps', username: 'ada@kmu.example', folder: 'INBOX', webmailUrl: '', password: 'Post-Geheim-9', expectedVersion: 0 });
  const run = async () => {
    await srv.db.query('UPDATE spam_mailbox SET next_at = now()');
    await runSpamTick(srv.db, srv.config);
  };
  const subjects = (l: { raw: Buffer }[]) => l.map((m) => /^Subject: (.*)\r$/m.exec(m.raw.toString())![1]);
  return { srv, ollama, imap, ada, ben, run, inbox: () => subjects(imap.box.messages), junk: () => subjects(imap.box.folders.Spam) };
}

describe('MailScan', () => {
  it('schlägt Postfächer vom eigenen Mailserver und Adressen der Kontakte vor; „Extern“ ist, was woanders liegt', async () => {
    const { srv, ben, ada } = await setup();
    const dir = mkdtempSync(join(tmpdir(), 'cmx-prov-'));
    closers.push(async () => rmSync(dir, { recursive: true, force: true }));
    const file = join(dir, 'mail.json');
    writeFileSync(file, JSON.stringify({ url: 'http://stalwart:8080', user: 'admin', password: 'geheim-geheim-1', domain: 'kmu.example', imapHost: 'mail.kmu.example', webmailUrl: 'https://mail.kmu.example' }));
    srv.config.mailProvisionFile = file;
    provisionHooks.fetch = (async (_u: string, init: RequestInit) => {
      const [[method]] = (JSON.parse(init.body as string) as { methodCalls: [string][] }).methodCalls;
      return Response.json({ methodResponses: [[method, method === 'x:Account/query' ? { ids: ['1', '2'] } : { list: [{ name: 'ada', description: 'Ada Muster' }, { name: 'info', description: 'Zentrale' }] }, '0']] });
    }) as typeof fetch;
    const mail = (value: string) => [{ id: crypto.randomUUID(), type: 'email' as const, value, isDefault: true, label: '' }];
    const org = await ben.api.contacts.save({ data: { ...emptyContactInput(null, 'organization', DEFAULT_ADDRESS_BOOK_ID), companyName: 'Muster AG', displayName: 'Muster AG', channels: mail('Info@Muster.example') } });
    // „ada@…“ wird schon geprüft und fehlt
    // ohne die Kontakte der Startdaten
    const list = async () => {
      const r = await ben.api.spam.candidates();
      return { ...r, items: r.items.filter((i) => !i.address.endsWith('.invalid')) };
    };
    let c = await list();
    expect(c.server).toEqual({ domain: 'kmu.example', imapHost: 'mail.kmu.example', imapPort: 993 });
    expect(c.items).toEqual([
      { address: 'info@kmu.example', name: 'Zentrale', contactId: null, own: true },
      { address: 'info@muster.example', name: 'Muster AG', contactId: org.id, own: false },
    ]);
    const box = { contactId: org.id, imapHost: 'imap.anbieter.example', imapPort: 143, imapTls: 'starttls' as const, username: 'info@muster.example', folder: 'INBOX', active: false, password: 'x', expectedVersion: 0 };
    await ben.api.spam.saveMailbox(null, box);
    await ben.api.spam.saveMailbox(null, { ...box, imapHost: 'mail.kmu.example', username: 'info@kmu.example' });
    c = await list();
    expect(c.items).toEqual([]);
    expect(c.known).toContainEqual({ domain: 'muster.example', imapHost: 'imap.anbieter.example', imapPort: 143, imapTls: 'starttls' });
    expect((await ben.api.spam.overview()).mailboxes.map((m) => [m.username, m.external])).toEqual(expect.arrayContaining([['info@muster.example', true], ['info@kmu.example', false]]));
    await expect(ada.api.spam.candidates()).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('sortiert nur neue, unbekannte und sicher erkannte Mails aus; ungelesen bleibt ungelesen', async () => {
    const { srv, ollama, imap, ada, ben, run, inbox, junk } = await setup();
    imap.add(mail('x@alt.example', 'SPAM von frueher'));
    await srv.db.query("INSERT INTO user_vip_mail (user_id, address, label, position) VALUES ($1, 'chef@vip.example', 'Chef', 0)", [ada.id]);
    imap.box.folders.Gesendet.push({ uid: 900, seen: true, raw: Buffer.from('To: kunde@bekannt.example\r\nSubject: x\r\n\r\n') });
    await ben.api.spam.saveSettings({ mode: 'move', ticketOnFailure: true });
    await run(); // setzt nur den Anfang
    expect(first(ollama.requests)).toHaveLength(0);

    imap.add(mail('Mark <mark@seo.example>', 'SPAM Angebot'));
    imap.add(mail('Post <info@paket.example>', 'PHISH Paket', 'Content-Type: text/html\n', '<a href="https://login.boese.example/x">Hier</a>'));
    imap.add(mail('neu@firma.example', 'Anfrage Offerte'));
    imap.add(mail('neu2@firma.example', 'SPAM UNSICHER'));
    imap.add(mail('chef@vip.example', 'SPAM vom Chef'));
    imap.add(mail('kunde@bekannt.example', 'SPAM vom Kunden'));
    // bekannter Absender, aber gefälscht: wird trotzdem geprüft
    imap.add(mail('chef@vip.example', 'PHISH gefaelscht', 'Authentication-Results: mx; spf=fail; dmarc=fail header.from=vip.example\n'));
    await run();
    expect(junk()).toEqual(['SPAM Angebot', 'PHISH Paket', 'PHISH gefaelscht']);
    expect(inbox()).toEqual(['SPAM von frueher', 'Anfrage Offerte', 'SPAM UNSICHER', 'SPAM vom Chef', 'SPAM vom Kunden']);
    expect(imap.box.folders.Spam.every((m) => !m.seen)).toBe(true);
    expect(imap.box.commands.some((c) => /STORE|EXPUNGE|COPY/.test(c))).toBe(false);
    expect(first(ollama.requests)).toHaveLength(5);
    expect(JSON.stringify(ollama.requests)).toContain('boese.example');
    expect(JSON.stringify(ollama.requests)).toContain('ist gefälscht');

    const s = await ada.api.spam.status();
    expect(s).toMatchObject({ mode: 'move', checkedWeek: 7, spamWeek: 3, mailbox: { configured: true, error: '' } });
    expect(s.items.map((x) => [x.verdict, x.action]).sort()).toEqual([['phishing', 'moved'], ['phishing', 'moved'], ['spam', 'moved']]);
    // andere sehen davon nichts, auch nicht die Administration
    expect((await ben.api.spam.status()).items).toEqual([]);
    const box = (await ben.api.spam.overview()).mailboxes;
    expect(box).toMatchObject([{ own: true, name: 'Ada Muster', username: 'ada@kmu.example', checkedWeek: 7, spamWeek: 3, phishingWeek: 2 }]);
    expect(JSON.stringify(box)).not.toContain('SPAM');
    await expect(ben.api.spam.mailbox(box[0]!.id)).rejects.toMatchObject({ code: 'not_found' });
    await expect(ben.api.spam.removeMailbox(box[0]!.id)).rejects.toMatchObject({ code: 'not_found' });
    await expect(ada.api.spam.overview()).rejects.toMatchObject({ code: 'forbidden' });
    // von unauffälligen Mails bleibt kein Betreff gespeichert
    expect((await srv.db.query("SELECT 1 FROM spam_check WHERE verdict = 'ok' AND (subject <> '' OR from_address <> '')")).rowCount).toBe(0);
    await run();
    expect(first(ollama.requests)).toHaveLength(5);
  });

  it('„Kein Spam“ und selbst Zurückgeholtes: Mail kommt zurück, Absender wird nie mehr aussortiert', async () => {
    const { ollama, imap, ada, ben, run, inbox, junk } = await setup();
    await ben.api.spam.saveSettings({ mode: 'move', ticketOnFailure: true });
    await run();
    imap.add(mail('a@eins.example', 'SPAM eins'));
    imap.add(mail('b@zwei.example', 'SPAM zwei'));
    await run();
    const eins = (await ada.api.spam.status()).items.find((x) => x.subject === 'SPAM eins')!;
    await expect(ben.api.spam.restore(eins.id)).rejects.toMatchObject({ code: 'not_found' });
    await ada.api.spam.restore(eins.id);
    expect((await ada.api.spam.status()).allowed.map((x) => x.value)).toEqual(['a@eins.example']);
    // im Mailprogramm von Hand zurückgeholt
    imap.box.messages.push({ ...imap.box.folders.Spam.pop()!, uid: imap.box.nextUid++ });
    imap.add(mail('a@eins.example', 'SPAM drei'));
    imap.add(mail('b@zwei.example', 'SPAM vier'));
    await run();
    expect([inbox(), junk()]).toEqual([['SPAM eins', 'SPAM zwei', 'SPAM drei', 'SPAM vier'], []]);
    expect((await ada.api.spam.status()).items.map((x) => x.action)).toEqual(['restored', 'restored']);
    const n = first(ollama.requests).length;
    imap.add(mail('b@zwei.example', 'SPAM fuenf'));
    await run();
    expect(first(ollama.requests)).toHaveLength(n);
  });

  it('ein Treffer zählt erst nach der zweiten Prüfung; bestätigt sie ihn nicht, bleibt die Mail im Posteingang', async () => {
    const { ollama, imap, ada, ben, run, inbox, junk } = await setup();
    await ben.api.spam.saveSettings({ mode: 'move', ticketOnFailure: true });
    await run();
    imap.add(mail('code@dienst.example', 'PHISH ZWEIFEL', '', 'https://x.example/a'));
    imap.add(mail('a@eins.example', 'SPAM eins'));
    imap.add(mail('neu@firma.example', 'Anfrage'));
    await run();
    expect([inbox(), junk()]).toEqual([['PHISH ZWEIFEL', 'Anfrage'], ['SPAM eins']]);
    expect(ollama.requests).toHaveLength(5);
    expect((await ada.api.spam.status()).items).toMatchObject([{ subject: 'SPAM eins', reason: 'Zweimal geprüft.' }]);
  });

  it('Spam-Ordner und „Gesendet“ unter „INBOX.“ ohne Kennzeichen des Servers werden gefunden', async () => {
    const { imap, ada, ben, run, inbox, junk } = await setup({ prefix: true });
    await ben.api.spam.saveSettings({ mode: 'move', ticketOnFailure: true });
    await run();
    imap.box.folders.Gesendet.push({ uid: 900, seen: true, raw: Buffer.from('To: kunde@bekannt.example\r\nSubject: x\r\n\r\n') });
    imap.add(mail('a@eins.example', 'SPAM eins'));
    imap.add(mail('kunde@bekannt.example', 'SPAM vom Kunden'));
    await run();
    expect([inbox(), junk()]).toEqual([['SPAM vom Kunden'], ['SPAM eins']]);
    const [item] = (await ada.api.spam.status()).items;
    await ada.api.spam.restore(item!.id);
    expect([inbox(), junk()]).toEqual([['SPAM vom Kunden', 'SPAM eins'], []]);
  });

  it('Beobachten verschiebt nichts und sieht die letzten Mails an; kleines Modell darf nicht aussortieren', async () => {
    const { imap, ada, ben, run, inbox } = await setup({ model: 'qwen2.5:1.5b' });
    imap.add(mail('a@eins.example', 'SPAM eins'));
    await expect(ben.api.spam.saveSettings({ mode: 'move', ticketOnFailure: true })).rejects.toMatchObject({ code: 'validation' });
    await expect(ada.api.spam.saveSettings({ mode: 'observe', ticketOnFailure: true })).rejects.toMatchObject({ code: 'forbidden' });
    await ben.api.spam.saveSettings({ mode: 'observe', ticketOnFailure: true });
    await run();
    expect(inbox()).toEqual(['SPAM eins']);
    expect((await ada.api.spam.status()).items).toMatchObject([{ subject: 'SPAM eins', verdict: 'spam', action: 'none' }]);
  });

  it('Fehler: ohne KI, bei KI-Ausfall und ohne Spam-Ordner bleibt jede Mail im Posteingang', async () => {
    const { ollama, imap, ada, ben, run, inbox } = await setup({ junk: false });
    await ben.api.spam.saveSettings({ mode: 'move', ticketOnFailure: true });
    await run();
    imap.add(mail('a@eins.example', 'SPAM eins'));
    ollama.chatStatus = 500;
    for (let i = 0; i < 4; i++) await run();
    expect(first(ollama.requests)).toHaveLength(3); // drei Versuche, dann weiter
    ollama.chatStatus = 200;
    imap.add(mail('b@zwei.example', 'SPAM zwei'));
    await run();
    expect(inbox()).toEqual(['SPAM eins', 'SPAM zwei']);
    const s = await ada.api.spam.status();
    expect(s.mailbox.error).toContain('Kein Spam-Ordner');
    expect(s.items).toMatchObject([{ subject: 'SPAM zwei', action: 'none' }]);
  });

  it('Sperrliste: ohne KI wirksam, nur Administration, eigene Adressen geschützt, Übergabe an Stalwart', async () => {
    const { srv, imap, ada, ben, run, inbox, junk } = await setup({ model: null });
    await expect(ben.api.spam.saveSettings({ mode: 'observe', ticketOnFailure: true })).rejects.toMatchObject({ code: 'validation' });
    await expect(ada.api.spam.block('werbung.example')).rejects.toMatchObject({ code: 'forbidden' });
    for (const v of ['kmu.example', 'ada@kmu.example', 'example', 'x y']) await expect(ben.api.spam.block(v)).rejects.toMatchObject({ code: 'validation' });

    const file = join(tmpdir(), `cmx-prov-${process.pid}.json`);
    await writeFile(file, JSON.stringify({ url: 'http://stalwart:8080', user: 'admin@kmu.example', password: 'Verwaltung-12345', domain: 'kmu.example', imapHost: 'mail.kmu.example', webmailUrl: 'https://webmail.kmu.example' }));
    closers.push(() => rm(file, { force: true }));
    srv.config.mailProvisionFile = file;
    const stalwart = { script: { match: {}, else: 'false' } as { match: Record<string, unknown>; else: string }, contents: '', reloads: 0 };
    provisionHooks.fetch = (async (_url: string, init: RequestInit) => {
      const [m, a] = JSON.parse(init.body as string).methodCalls[0] as [string, any];
      let out: Record<string, unknown> = {};
      if (m === 'x:MtaStageData/get') out = { list: [{ script: stalwart.script }] };
      else if (m === 'x:SieveSystemScript/get') out = { list: stalwart.contents ? [{ id: 's1', name: 'cmx-sperrliste' }] : [] };
      else if (m === 'x:SieveSystemScript/set') stalwart.contents = (a.create?.s ?? a.update.s1).contents;
      else if (m === 'x:MtaStageData/set') stalwart.script = a.update.singleton.script;
      else if (m === 'x:Action/set') stalwart.reloads++;
      return new Response(JSON.stringify({ methodResponses: [[m, out, '0']] }));
    }) as unknown as typeof fetch;

    await ben.api.spam.block('*@Werbung.example');
    let s = await ben.api.spam.overview();
    expect(s).toMatchObject({ server: 'active', blocked: [{ value: 'werbung.example' }] });
    await expect(ben.api.spam.block('werbung.example')).rejects.toMatchObject({ code: 'validation' });
    expect(stalwart.contents).toContain('"werbung.example"');
    expect(JSON.stringify(stalwart.script)).toContain('cmx-sperrliste');
    await run();
    expect(stalwart.reloads).toBe(1); // unverändert: nicht noch einmal
    imap.add(mail('News <a@mail.werbung.example>', 'Aktion'));
    imap.add(mail('b@andere.example', 'SPAM normal'));
    await run();
    expect([inbox(), junk()]).toEqual([['SPAM normal'], ['Aktion']]);
    expect((await ada.api.spam.status()).items).toMatchObject([{ verdict: 'blocked', action: 'moved' }]);
    await expect(ada.api.spam.removeSender(s.blocked[0]!.id)).rejects.toMatchObject({ code: 'forbidden' });
    await ben.api.spam.removeSender(s.blocked[0]!.id);
    expect(stalwart.script).toEqual({ match: {}, else: 'false' });
    // fremdes Skript in Stalwart wird nicht überschrieben
    stalwart.script = { match: {}, else: "'eigenes'" };
    await ben.api.spam.block('werbung.example');
    s = await ben.api.spam.overview();
    expect(s).toMatchObject({ server: 'error' });
    expect(stalwart.script.else).toBe("'eigenes'");
  });

  it('Kundenpostfach: Zugang geprüft und verschlüsselt, Ergebnisse, „Kein Spam“, Bericht', async () => {
    const { srv, ada, ben } = await setup();
    const box = await fakeImap(key, cert, { user: 'info@kunde.example', password: 'Kunde-Geheim-1', junk: true });
    closers.push(() => box.close());
    const kunde = (await srv.db.query("INSERT INTO contact (id, kind, display_name, company_name) VALUES (gen_random_uuid(), 'organization', 'Bäckerei Muster', 'Bäckerei Muster') RETURNING id::text")).rows[0].id as string;
    const input = { contactId: kunde, imapHost: 'localhost', imapPort: box.port, imapTls: 'imaps' as const, username: 'info@kunde.example', folder: 'INBOX', active: true, expectedVersion: 0 };
    await expect(ada.api.spam.saveMailbox(null, { ...input, password: 'Kunde-Geheim-1' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(ben.api.spam.saveMailbox(null, { ...input, password: 'falsch' })).rejects.toMatchObject({ code: 'validation', message: expect.stringContaining('Verbindung fehlgeschlagen') });
    await expect(ben.api.spam.saveMailbox(null, input)).rejects.toMatchObject({ code: 'validation' });
    expect((await ben.api.spam.overview()).mailboxes.filter((m) => !m.own)).toEqual([]);
    const { id } = await ben.api.spam.saveMailbox(null, { ...input, password: 'Kunde-Geheim-1' });
    await expect(ben.api.spam.saveMailbox(null, { ...input, password: 'Kunde-Geheim-1' })).rejects.toMatchObject({ code: 'validation' });
    const raw = (await srv.db.query('SELECT password FROM spam_mailbox WHERE id = $1', [id])).rows[0].password as Buffer;
    expect(raw.toString('latin1')).not.toContain('Kunde-Geheim');
    // das gespeicherte Kennwort geht nicht an einen anderen Server
    await expect(ben.api.spam.saveMailbox(id, { ...input, imapHost: 'fremd.example', expectedVersion: 1 })).rejects.toMatchObject({ code: 'validation', fieldErrors: [{ field: 'password' }] });

    await ben.api.spam.saveSettings({ mode: 'move', ticketOnFailure: true });
    const tick = async () => {
      await srv.db.query('UPDATE spam_mailbox SET next_at = now()');
      await runSpamTick(srv.db, srv.config);
    };
    await tick();
    box.add(mail('a@eins.example', 'SPAM eins'));
    box.add(mail('b@zwei.example', 'PHISH zwei', '', 'https://x.example/a'));
    box.add(mail('c@drei.example', 'Bestellung'));
    await tick();
    expect(box.box.messages).toHaveLength(1);
    let d = await ben.api.spam.mailbox(id);
    expect(d).toMatchObject({ own: false, name: 'Bäckerei Muster', checkedWeek: 3, spamWeek: 2, phishingWeek: 1, error: '' });
    expect(JSON.stringify(d)).not.toContain('Kunde-Geheim');
    const today = new Date().toISOString().slice(0, 10);
    const report = () => contactReportData(srv.db, srv.config, kunde, { start: '2020-01-01', end: '2999-01-01' });
    expect((await report()).mailscan).toMatchObject({ mailboxes: 1, checked: 3, spam: 1, phishing: 1, list: [{ from: 'b@zwei.example', subject: 'PHISH zwei' }] });
    expect(buildContactReportPdf(await report(), new Date(`${today}T12:00:00Z`)).length).toBeGreaterThan(1000);

    const eins = d.items.find((x) => x.subject === 'SPAM eins')!;
    await expect(ada.api.spam.restore(eins.id)).rejects.toMatchObject({ code: 'not_found' });
    await ben.api.spam.restore(eins.id);
    d = await ben.api.spam.mailbox(id);
    expect([box.box.messages.length, d.allowed.map((x) => x.value)]).toEqual([2, ['a@eins.example']]);
    await expect(ada.api.spam.removeSender(d.allowed[0]!.id)).rejects.toMatchObject({ code: 'forbidden' });
    // kein Ticket für Spam oder Phishing
    expect((await srv.db.query("SELECT 1 FROM ticket WHERE subject LIKE '[System]%'")).rowCount).toBe(0);
    await ben.api.spam.removeMailbox(id);
    expect((await srv.db.query('SELECT 1 FROM spam_check')).rowCount).toBe(0);
  });

  it('Ticket erst nach einer Stunde Ausfall, einmal, und Entstörung; abschaltbar', async () => {
    const { srv, ben } = await setup();
    const box = await fakeImap(key, cert, { user: 'info@kunde.example', password: 'Alt-Geheim-1', junk: true });
    closers.push(() => box.close());
    const input = { contactId: null, imapHost: 'localhost', imapPort: box.port, imapTls: 'imaps' as const, username: 'info@kunde.example', folder: 'INBOX', active: true };
    const { id } = await ben.api.spam.saveMailbox(null, { ...input, password: 'Alt-Geheim-1', expectedVersion: 0 });
    await ben.api.spam.saveSettings({ mode: 'move', ticketOnFailure: false });
    const tick = async (since?: string) => {
      await srv.db.query(`UPDATE spam_mailbox SET next_at = now()${since ? `, failed_since = now() - interval '${since}'` : ''} WHERE id = $1`, [id]);
      await runSpamTick(srv.db, srv.config);
    };
    const tickets = async () => (await srv.db.query("SELECT subject, description FROM ticket WHERE subject LIKE '[System]%'")).rows;
    await tick();
    box.box.password = 'Neu-Geheim-2';
    await tick();
    expect((await ben.api.spam.mailbox(id)).error).toContain('Postfach nicht erreichbar');
    await tick('2 hours');
    expect(await tickets()).toEqual([]); // abgeschaltet
    await ben.api.spam.saveSettings({ mode: 'move', ticketOnFailure: true });
    await tick('50 minutes');
    expect(await tickets()).toEqual([]);
    await tick('61 minutes');
    await tick();
    const t = await tickets();
    expect(t).toHaveLength(1);
    expect(t[0].subject).toBe('[System] MailScan: info@kunde.example nicht erreichbar');
    expect(t[0].description).not.toContain('Geheim');
    // neues Kennwort eingetragen: wird wieder geprüft, Vorfall entstört
    await ben.api.spam.saveMailbox(id, { ...input, password: 'Neu-Geheim-2', expectedVersion: 1 });
    await tick();
    expect((await ben.api.spam.mailbox(id)).error).toBe('');
    expect((await srv.db.query("SELECT state FROM alarm_incident WHERE incident_key = $1", [`mailscan:${id}`])).rows).toEqual([{ state: 'resolved' }]);
    expect(await tickets()).toHaveLength(1);
  });
});
