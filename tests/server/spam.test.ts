import { writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { aiQueue } from '../../apps/server/src/ai/queue';
import { ImapSession } from '../../apps/server/src/mail/imap';
import { provisionHooks } from '../../apps/server/src/mail/provision';
import { runSpamTick } from '../../apps/server/src/mail/spam';
import { dashboardHooks, resetDashboardCaches } from '../../apps/server/src/routes/dashboard-info';
import { fakeImap, testCert } from './fake-imap';
import { startFakeOllama } from './fake-ollama';
import { loginAs, setupOidc } from './oidc-helpers';

/** Spamfilter (Regel 124): Sperrliste, KI-Prüfung, „Kein Spam“, Rechte und Verhalten bei Fehlern. */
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

async function setup(opts: { model?: string | null; junk?: boolean } = {}) {
  const { srv, idp } = await setupOidc();
  const model = opts.model === undefined ? 'qwen2.5:7b' : opts.model;
  const ollama = await startFakeOllama(model ?? undefined);
  closers.push(() => ollama.close());
  if (model) srv.config.ai = { url: ollama.url, model, digest: ollama.digest, token: '' };
  // „SPAM“ und „PHISH“ im Betreff steuern das Urteil
  ollama.answer = (b) => {
    const text = (b.messages as { content: string }[])[1]!.content;
    return JSON.stringify({ reason: 'Klare Anzeichen.', kind: text.includes('PHISH') ? 'phishing' : text.includes('SPAM') ? 'spam' : 'normal', sure: !text.includes('UNSICHER') });
  };
  const imap = await fakeImap(key, cert, { user: 'ada@kmu.example', password: 'Post-Geheim-9', junk: opts.junk ?? true });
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

describe('Spamfilter', () => {
  it('sortiert nur neue, unbekannte und sicher erkannte Mails aus; ungelesen bleibt ungelesen', async () => {
    const { srv, ollama, imap, ada, ben, run, inbox, junk } = await setup();
    imap.add(mail('x@alt.example', 'SPAM von frueher'));
    await srv.db.query("INSERT INTO user_vip_mail (user_id, address, label, position) VALUES ($1, 'chef@vip.example', 'Chef', 0)", [ada.id]);
    imap.box.folders.Gesendet.push({ uid: 900, seen: true, raw: Buffer.from('To: kunde@bekannt.example\r\nSubject: x\r\n\r\n') });
    await ben.api.spam.saveMode('move');
    await run(); // setzt nur den Anfang
    expect(ollama.requests).toHaveLength(0);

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
    expect(ollama.requests).toHaveLength(5);
    expect(JSON.stringify(ollama.requests)).toContain('login.boese.example');
    expect(JSON.stringify(ollama.requests)).toContain('dmarc=fail');

    const s = await ada.api.spam.status();
    expect(s).toMatchObject({ mode: 'move', checkedWeek: 7, spamWeek: 3, blocked: [], mailbox: { configured: true, error: '' } });
    expect(s.items.map((x) => [x.verdict, x.action]).sort()).toEqual([['phishing', 'moved'], ['phishing', 'moved'], ['spam', 'moved']]);
    // andere sehen davon nichts, auch nicht die Administration
    expect((await ben.api.spam.status()).items).toEqual([]);
    // von unauffälligen Mails bleibt kein Betreff gespeichert
    expect((await srv.db.query("SELECT 1 FROM spam_check WHERE verdict = 'ok' AND (subject <> '' OR from_address <> '')")).rowCount).toBe(0);
    await run();
    expect(ollama.requests).toHaveLength(5);
  });

  it('„Kein Spam“ und selbst Zurückgeholtes: Mail kommt zurück, Absender wird nie mehr aussortiert', async () => {
    const { ollama, imap, ada, ben, run, inbox, junk } = await setup();
    await ben.api.spam.saveMode('move');
    await run();
    imap.add(mail('a@eins.example', 'SPAM eins'));
    imap.add(mail('b@zwei.example', 'SPAM zwei'));
    await run();
    const eins = (await ada.api.spam.status()).items.find((x) => x.subject === 'SPAM eins')!;
    await expect(ben.api.spam.restore(eins.id)).rejects.toMatchObject({ code: 'not_found' });
    const s = await ada.api.spam.restore(eins.id);
    expect(s.allowed.map((x) => x.value)).toEqual(['a@eins.example']);
    // im Mailprogramm von Hand zurückgeholt
    imap.box.messages.push({ ...imap.box.folders.Spam.pop()!, uid: imap.box.nextUid++ });
    imap.add(mail('a@eins.example', 'SPAM drei'));
    imap.add(mail('b@zwei.example', 'SPAM vier'));
    await run();
    expect([inbox(), junk()]).toEqual([['SPAM eins', 'SPAM zwei', 'SPAM drei', 'SPAM vier'], []]);
    expect((await ada.api.spam.status()).items.map((x) => x.action)).toEqual(['restored', 'restored']);
    const n = ollama.requests.length;
    imap.add(mail('b@zwei.example', 'SPAM fuenf'));
    await run();
    expect(ollama.requests).toHaveLength(n);
  });

  it('Beobachten verschiebt nichts und sieht die letzten Mails an; kleines Modell darf nicht aussortieren', async () => {
    const { imap, ada, ben, run, inbox } = await setup({ model: 'qwen2.5:1.5b' });
    imap.add(mail('a@eins.example', 'SPAM eins'));
    await expect(ben.api.spam.saveMode('move')).rejects.toMatchObject({ code: 'validation' });
    await expect(ada.api.spam.saveMode('observe')).rejects.toMatchObject({ code: 'forbidden' });
    await ben.api.spam.saveMode('observe');
    await run();
    expect(inbox()).toEqual(['SPAM eins']);
    expect((await ada.api.spam.status()).items).toMatchObject([{ subject: 'SPAM eins', verdict: 'spam', action: 'none' }]);
  });

  it('Fehler: ohne KI, bei KI-Ausfall und ohne Spam-Ordner bleibt jede Mail im Posteingang', async () => {
    const { ollama, imap, ada, ben, run, inbox } = await setup({ junk: false });
    await ben.api.spam.saveMode('move');
    await run();
    imap.add(mail('a@eins.example', 'SPAM eins'));
    ollama.chatStatus = 500;
    for (let i = 0; i < 4; i++) await run();
    expect(ollama.requests).toHaveLength(3); // drei Versuche, dann weiter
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
    await expect(ben.api.spam.saveMode('observe')).rejects.toMatchObject({ code: 'validation' });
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

    let s = await ben.api.spam.block('*@Werbung.example');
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
    expect((await ada.api.spam.status()).blocked).toEqual([]);
    await expect(ada.api.spam.removeSender(s.blocked[0]!.id)).rejects.toMatchObject({ code: 'forbidden' });
    s = await ben.api.spam.removeSender(s.blocked[0]!.id);
    expect(stalwart.script).toEqual({ match: {}, else: 'false' });
    // fremdes Skript in Stalwart wird nicht überschrieben
    stalwart.script = { match: {}, else: "'eigenes'" };
    s = await ben.api.spam.block('werbung.example');
    expect(s).toMatchObject({ server: 'error' });
    expect(stalwart.script.else).toBe("'eigenes'");
  });
});
