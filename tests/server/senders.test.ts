import { afterEach, describe, expect, it } from 'vitest';
import { NO_SYSTEM_MAILBOX, SENDER_PLACE, type SenderAccountInput, type SenderChoice } from '@cmx/contracts';
import { KeyRing } from '../../apps/server/src/auth/keys';
import { runDeliveryTick } from '../../apps/server/src/mail/delivery';
import { senderHooks, shopAccount, shopMailbox, systemMailbox } from '../../apps/server/src/mail/senders';
import { listmonkHooks } from '../../apps/server/src/newsletter/listmonk';
import { Client, startServer } from './helpers';

/** Regel 146: E-Mail-Absender – Konten, Standard, Wahl je Zweck, Newsletter nur über Amazon SES */
type Row = Record<string, unknown>;
afterEach(() => {
  delete senderHooks.transport;
  delete listmonkHooks.fetch;
});

const account = (o: Partial<SenderAccountInput> = {}): SenderAccountInput => ({ label: '', fromAddress: 'berichte@example.ch', fromName: 'Muster AG', smtpHost: 'smtp.example.ch', smtpPort: 587, smtpTls: 'starttls', smtpUser: 'berichte', password: 'Geheim-1', expectedVersion: 0, ...o });
const SES = { label: 'Newsletter', fromAddress: 'news@example.ch', fromName: 'Muster <News>', smtpHost: 'email-smtp.eu-central-1.amazonaws.com', smtpUser: 'AKIA1', password: 'Ses-Geheim' };
const NONE: SenderChoice = { standard: null, reports: null, alarms: null, shop: null, newsletter: null };

/** Listmonk 6.2: maskiert Passwörter, behält sie nur bei leerem Wert und gleicher uuid, stellt dem Namen „email-“ voran */
function fakeListmonk(smtp: Row[], from: string) {
  const st = { settings: { 'app.from_email': from, 'security.oidc': { client_secret: 'oidc-geheim' }, smtp } as Row, running: 0, puts: 0 };
  const mask = (v: unknown, k = ''): unknown => (Array.isArray(v) ? v.map((x) => mask(x)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([n, x]) => [n, mask(x, n)])) : /password|secret/.test(k) && typeof v === 'string' ? '•'.repeat(v.length) : v);
  listmonkHooks.fetch = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    if (u.pathname === '/api/campaigns') return new Response(JSON.stringify({ data: { results: [], total: st.running } }));
    if (init.method === 'PUT') {
      const next = JSON.parse(String(init.body)) as Row;
      const old = st.settings.smtp as Row[];
      next.smtp = (next.smtp as Row[]).map((b, i) => ({ ...b, uuid: b.uuid || `neu-${st.puts}-${i}`, name: b.name && !String(b.name).startsWith('email-') ? `email-${String(b.name).toLowerCase().replace(/[^a-z0-9]+/g, '-')}` : b.name, password: b.password || (old.find((o) => o.uuid === b.uuid)?.password ?? '') }));
      if (!(next.smtp as Row[]).some((b) => b.enabled)) return new Response('{}', { status: 400 });
      const oidc = next['security.oidc'] as Row;
      oidc.client_secret ||= (st.settings['security.oidc'] as Row).client_secret;
      st.settings = next;
      st.puts++;
      return new Response(JSON.stringify({ data: true }));
    }
    return new Response(JSON.stringify({ data: mask(st.settings) }));
  }) as unknown as typeof fetch;
  return { st, smtp: () => st.settings.smtp as Row[] };
}

async function setup(listmonk = false) {
  const s = await startServer(listmonk ? { listmonk: { url: 'http://listmonk.test', user: 'cmx', token: 'x', publicUrl: 'https://news.example.ch' } as never } : {});
  const c = new Client(s.url);
  await c.login();
  return { s, c, api: c.api(), keys: new KeyRing(s.config.instanceKey) };
}

describe('Regel 146: E-Mail-Absender', () => {
  it('bestehendes Postfach der Administration bleibt der Standard; eigene Konten gelten je Zweck', async () => {
    const { s, api, keys } = await setup();
    expect(await systemMailbox(s.db, keys, 'reports')).toBeNull();
    expect(NO_SYSTEM_MAILBOX).toContain(SENDER_PLACE);
    await api.mail.saveSettings({ smtpHost: 'smtp.alt.ch', smtpPort: 587, smtpTls: 'starttls', fromAddress: 'chefin@example.ch', fromName: 'Chefin', smtpUser: 'chefin', password: 'Alt-1', timezone: 'Europe/Zurich', expectedVersion: 0 });
    let o = await api.senders.overview();
    expect(o).toMatchObject({ accounts: [], personal: { address: 'chefin@example.ch' }, choice: NONE, from: { standard: 'chefin@example.ch', reports: 'chefin@example.ch', alarms: 'chefin@example.ch', shop: 'chefin@example.ch' }, newsletter: { state: 'none' } });
    const a = await api.senders.save(null, account());
    expect(a).toMatchObject({ label: 'berichte@example.ch', passwordConfigured: true, version: 1 });
    // ein neues Konto ändert von selbst nichts, solange es schon einen Standard gibt
    expect((await systemMailbox(s.db, keys, 'reports'))!.cfg).toMatchObject({ host: 'smtp.alt.ch', password: 'Alt-1' });
    o = await api.senders.overview();
    o = await api.senders.choose({ ...NONE, reports: a.id, expectedVersion: o.version });
    expect(o.from).toMatchObject({ reports: 'berichte@example.ch', alarms: 'chefin@example.ch' });
    expect(await systemMailbox(s.db, keys, 'reports')).toEqual({ cfg: { host: 'smtp.example.ch', port: 587, tls: 'starttls', user: 'berichte', password: 'Geheim-1' }, from: { address: 'berichte@example.ch', name: 'Muster AG' } });
    expect((await systemMailbox(s.db, keys, 'alarms'))!.from.address).toBe('chefin@example.ch');
    // gewählt = nicht entfernbar
    await expect(api.senders.remove(a.id)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('Berichte') });
    await api.senders.choose({ ...NONE, expectedVersion: o.version });
    await api.senders.remove(a.id);
    expect((await api.senders.overview()).accounts).toEqual([]);
  });

  it('ohne Postfach wird das erste Konto der Standard; Passwort verschlüsselt und nie an einen anderen Server; Testmail mit den Eingaben', async () => {
    const { s, api, keys } = await setup();
    const a = await api.senders.save(null, account());
    expect((await api.senders.overview()).choice.standard).toBe(a.id);
    expect((await systemMailbox(s.db, keys, 'alarms'))!.from.address).toBe('berichte@example.ch');
    expect((await api.alarms.settings()).mailSenderName).toBe('berichte@example.ch');
    const raw = (await s.db.query('SELECT smtp_password FROM sender_account')).rows[0].smtp_password as Buffer;
    expect(raw.toString('latin1')).not.toContain('Geheim-1');
    const sent: { host: string; password: string; to: string }[] = [];
    senderHooks.transport = async (cfg, msg) => void sent.push({ host: cfg.host, password: cfg.password, to: String(msg.to) });
    const { sentTo } = await api.senders.test(a.id, account({ password: undefined, fromName: 'Neu', expectedVersion: 1 }));
    await api.senders.test(null, account({ smtpHost: 'smtp.neu.ch', password: 'Neu-1' }));
    expect(sent).toEqual([{ host: 'smtp.example.ch', password: 'Geheim-1', to: sentTo }, { host: 'smtp.neu.ch', password: 'Neu-1', to: sentTo }]);
    await expect(api.senders.test(a.id, account({ smtpHost: 'boese.example', password: undefined, expectedVersion: 1 }))).rejects.toMatchObject({ code: 'validation' });
    await expect(api.senders.save(a.id, account({ smtpHost: 'boese.example', password: undefined, expectedVersion: 1 }))).rejects.toMatchObject({ code: 'validation' });
    senderHooks.transport = async () => Promise.reject(new Error('535 Anmeldung abgelehnt'));
    await expect(api.senders.test(a.id, account({ expectedVersion: 1 }))).rejects.toMatchObject({ message: expect.stringContaining('535') });
    const m = new Client(s.url);
    await m.login('member');
    await expect(m.api().senders.overview()).rejects.toMatchObject({ code: 'forbidden' });
    await expect(m.api().senders.test(null, account())).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('Online-Shop: Postfach der gewählten Person, sonst Standard, sonst eigenes Konto auch für die Rechnung', async () => {
    const { s, api, keys } = await setup();
    const uid = (await s.db.query("SELECT id::text FROM app_user WHERE role = 'admin' ORDER BY created_at LIMIT 1")).rows[0].id as string;
    const std = await api.senders.save(null, account());
    expect((await shopAccount(s.db, uid))!.id).toBe(std.id);
    await api.mail.saveSettings({ smtpHost: 'smtp.alt.ch', smtpPort: 587, smtpTls: 'starttls', fromAddress: 'chefin@example.ch', fromName: '', smtpUser: '', timezone: 'Europe/Zurich', expectedVersion: 0 });
    expect(await shopAccount(s.db, uid)).toBeNull();
    expect((await shopMailbox(s.db, keys, uid))!.from.address).toBe('chefin@example.ch');
    const shop = await api.senders.save(null, account({ fromAddress: 'shop@example.ch', smtpUser: 'shop', password: 'Shop-1' }));
    const o = await api.senders.overview();
    await api.senders.choose({ ...o.choice, shop: shop.id, expectedVersion: o.version });
    expect((await shopMailbox(s.db, keys, uid))!.cfg.password).toBe('Shop-1');
    // Versandauftrag einer Bestellung geht vom Konto des Shops aus, nicht vom Postfach der Person
    const r = (await s.db.query('SELECT id::text, version FROM receipt WHERE deleted_at IS NULL AND NOT archived LIMIT 1')).rows[0];
    await s.db.query(
      `INSERT INTO receipt_delivery (id, user_id, receipt_id, receipt_version, request_id, fingerprint, settings_version, recipient, subject, body, pdf_name, pdf_bytes, pdf_sha256, message_id, available_at, sender_account_id)
       VALUES (gen_random_uuid(), $1, $2, $3, 'shop:test-1', repeat('a', 64), 1, 'kunde@example.ch', 'Rechnung', 'Text', 'r.pdf', 'x', repeat('a', 64), '<a@b>', now(), $4)`,
      [uid, r.id, r.version, shop.id],
    );
    const sent: string[] = [];
    const res = await runDeliveryTick(s.db, keys, { now: new Date(Date.now() + 1000), transport: async (cfg, msg) => (sent.push(`${cfg.user}:${cfg.password} ${msg.from.address}`), { messageId: '', response: '' }) });
    expect(res.accepted).toBe(1);
    expect(sent).toEqual(['shop:Shop-1 shop@example.ch']);
  });

  it('Newsletter: nur Amazon SES; Übergabe an Listmonk ohne andere Zugänge zu verlieren; danach gilt wieder die Einrichtung vom Server', async () => {
    const { api } = await setup(true);
    const lm = fakeListmonk([{ name: 'email-amazon-ses', uuid: 'u1', enabled: true, host: 'email-smtp.eu-central-1.amazonaws.com', username: 'AKIA0', password: 'alt', hello_hostname: 'news.example.ch' }], 'Newsletter <newsletter@example.ch>');
    const std = await api.senders.save(null, account());
    let o = await api.senders.overview();
    expect(o.newsletter).toEqual({ state: 'on', from: 'Newsletter <newsletter@example.ch>', existing: true });
    // nie der Standard, nie der eigene Mailserver
    await expect(api.senders.choose({ ...o.choice, newsletter: std.id, expectedVersion: o.version })).rejects.toMatchObject({ code: 'validation', message: expect.stringContaining('Amazon SES') });
    expect(lm.st.puts).toBe(0);
    const ses = await api.senders.save(null, account(SES));
    lm.st.running = 1;
    await expect(api.senders.choose({ ...o.choice, newsletter: ses.id, expectedVersion: o.version })).rejects.toMatchObject({ code: 'conflict' });
    expect((await api.senders.overview()).choice.newsletter).toBeNull();
    lm.st.running = 0;
    o = await api.senders.choose({ ...o.choice, newsletter: ses.id, expectedVersion: o.version });
    expect(o.newsletter).toMatchObject({ state: 'on', existing: true });
    expect(lm.smtp().map((b) => [b.name, b.enabled, b.username, b.password])).toEqual([['email-cmx-absender', true, 'AKIA1', 'Ses-Geheim'], ['email-amazon-ses', false, 'AKIA0', 'alt']]);
    expect(lm.st.settings).toMatchObject({ 'app.from_email': 'Muster News <news@example.ch>', 'security.oidc': { client_secret: 'oidc-geheim' } });
    // Änderung am gewählten Konto geht gleich mit; ein anderer Server als SES nicht
    await api.senders.save(ses.id, account({ ...SES, fromName: 'Muster', password: undefined, expectedVersion: 1 }));
    expect(lm.st.settings['app.from_email']).toBe('Muster <news@example.ch>');
    expect(lm.smtp()).toHaveLength(2);
    await expect(api.senders.save(ses.id, account({ ...SES, smtpHost: 'mail.example.ch', expectedVersion: 2 }))).rejects.toMatchObject({ code: 'validation' });
    o = await api.senders.choose({ ...o.choice, newsletter: null, expectedVersion: o.version });
    expect(o.newsletter).toEqual({ state: 'on', from: 'Newsletter <newsletter@example.ch>', existing: true });
    expect(lm.smtp().map((b) => [b.name, b.enabled, b.password])).toEqual([['email-amazon-ses', true, 'alt']]);
  });

  it('Newsletter ohne Konto bei Amazon SES bleibt aus, auch wenn in Listmonk noch der eigene Mailserver steht', async () => {
    const { api } = await setup(true);
    const lm = fakeListmonk([{ name: '', uuid: 'u1', enabled: true, host: 'mail.example.ch', username: 'newsletter', password: 'alt' }], 'Newsletter <newsletter@example.ch>');
    expect((await api.senders.overview()).newsletter).toMatchObject({ state: 'off', existing: false });
    const ses = await api.senders.save(null, account(SES));
    let o = await api.senders.overview();
    o = await api.senders.choose({ ...o.choice, newsletter: ses.id, expectedVersion: o.version });
    o = await api.senders.choose({ ...o.choice, newsletter: null, expectedVersion: o.version });
    expect(o.newsletter.state).toBe('off');
    expect(lm.smtp().filter((b) => b.enabled).map((b) => b.host)).toEqual(['ses-nicht-eingerichtet.invalid']);
  });
});
