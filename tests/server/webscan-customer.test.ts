import { ApiError, DEFAULT_ADDRESS_BOOK_ID, emptyContactInput, type WebscanInput } from '@cmx/contracts';
import { writeFile } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { senderHooks } from '../../apps/server/src/mail/senders';
import type { MailMessage } from '../../apps/server/src/mail/smtp';
import { KeyRing } from '../../apps/server/src/auth/keys';
import { netscanHooks } from '../../apps/server/src/netscan/create';
import { runConsentTick } from '../../apps/server/src/scan-consent';
import { remoteHooks } from '../../apps/server/src/webscan/remote';
import { resumeWebscans, webscanHooks } from '../../apps/server/src/webscan/run';
import { startFakeScanner, type FakeScanner } from './fake-scanner';
import { startFakeSmsly } from './fake-smsly';
import { Client, startServer } from './helpers';

/** WebScan für Kunden (28.12.2026, Regel 123): Kunde, Einverständnis, Vergleich, Bericht senden und verrechnen */
const ARTICLE = '00000000-0004-4000-8000-000000000001';
const SIGNATURE = 'M10 10L20 20L30 15L40 30L50 20L60 40';

let scanner: FakeScanner | null = null;
/** wartet auch auf Scans, die erst nach einem anderen starten */
async function idle() {
  for (let d: unknown; d !== webscanHooks.done; ) await (d = webscanHooks.done);
}
afterEach(async () => {
  await idle();
  await scanner?.fake.close();
  scanner = null;
  remoteHooks.pollMs = 3000;
  webscanHooks.run = undefined;
  webscanHooks.done = undefined;
  netscanHooks.pdf = undefined;
  delete senderHooks.transport;
});

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiError) return `${e.code}: ${e.message} ${e.fieldErrors.map((f) => f.field).join()}`;
    throw e;
  }
  return 'ok';
};

async function setup() {
  const mails: MailMessage[] = [];
  const calls: string[][] = [];
  const pdfs: string[] = [];
  const net = { ip: '203.0.113.10' };
  senderHooks.transport = async (_c, m) => void mails.push(m);
  netscanHooks.pdf = async (html) => (pdfs.push(html), Buffer.from('%PDF-1.4 bericht'));
  webscanHooks.run = async (script, args) => {
    calls.push([script, ...args]);
    if (args.includes('--nur-ziel')) return { code: 0, stderr: '', stdout: JSON.stringify({ eigene_ip: '198.51.100.7', ziele: args.some((a) => a.startsWith('--ziel=')) ? [{ ip: net.ip, ptr: '', halter: 'Provider AG', land: 'CH' }] : [] }) };
    if (script === 'webscan_doku.py') {
      await writeFile(args.find((a) => a.startsWith('--html='))!.slice(7), '<html></html>');
      return { code: 0, stderr: '', stdout: JSON.stringify({ name: 'x', ports: 0, hinweise: 3, dringend: 1, gesperrt: false }) };
    }
    throw new Error(`lokaler Aufruf: ${script}`);
  };
  const sms = await startFakeSmsly();
  remoteHooks.pollMs = 5;
  scanner = await startFakeScanner();
  const s = await startServer({ smslyUrl: sms.url, termix: scanner.termix, trustProxy: true });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  await api.sms.saveSettings({ sender: 'CMXOne', apiKey: sms.key, expectedVersion: 0 });
  await scanner.add(s, api);
  const customer = async (name: string) => {
    const r = await api.contacts.save({ data: { ...emptyContactInput(null, 'organization', DEFAULT_ADDRESS_BOOK_ID), companyName: name, displayName: name } });
    await s.db.query("INSERT INTO contact_channel (id, contact_id, position, type, value, is_default) VALUES (gen_random_uuid(), $1, 0, 'email', 'info@kunde.example', true), (gen_random_uuid(), $1, 1, 'mobile', '+41791234567', true)", [r.id]);
    return r;
  };
  const contact = await customer('Kunde & <b>Co</b> AG');
  const mailbox = () => api.mail.saveSettings({ smtpHost: 'smtp.example.ch', smtpPort: 587, smtpTls: 'starttls', fromAddress: 'it@example.ch', fromName: 'IT Muster', smtpUser: 'it', password: 'x-Geheim-1', timezone: 'Europe/Zurich', expectedVersion: 0 });
  const input = (o: Partial<WebscanInput> = {}): WebscanInput => ({ contactId: contact.id, targetServerId: null, targets: '', domains: 'muster.ch', articleId: null, variantId: null, responsibleUserId: null, notes: [], ...o });
  /** anlegen und Adressen prüfen */
  const check = async (o: Partial<WebscanInput> = {}) => {
    const { id } = await api.webscans.save({ data: input(o) });
    return { id, ...(await api.webscans.check(id)) };
  };
  const start = async (id: string) => {
    await api.webscans.start(id);
    await idle();
    return api.webscans.status(id);
  };
  const pub = (method: string, url: string, body?: unknown) => fetch(`${s.url}${new URL(url).pathname}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const sign = (url: string, body: unknown = { signer: 'Mia Muster', signature: SIGNATURE, scope: 'once' }) => pub('POST', `${url}/unterschrift`, body);
  /** Einverständnis holen, unterschreiben, scannen */
  const scan = async (o: Partial<WebscanInput> = {}) => {
    const k = await check(o);
    expect((await sign(k.consent!.url!)).status).toBe(200);
    return { id: k.id, ...(await start(k.id)) };
  };
  return { s, api, sms, mails, calls, pdfs, net, contact, customer, mailbox, input, pub, sign, check, start, scan };
}

describe('WebScan für Kunden', () => {
  it('startet erst, wenn der Kunde genau diese Adressen und Domains unterschrieben hat', async () => {
    const x = await setup();
    const order = { targets: 'anschluss.muster.ch' };
    const w = await x.check(order);
    const k = w.consent!;
    expect(w).toMatchObject({ consentNeeded: true, checked: [{ ip: '203.0.113.10' }], consent: { signedAt: null, url: expect.stringMatching(/\/netscan\/[0-9a-f-]{36}$/) } });
    expect(await code(x.api.webscans.start(w.id))).toMatch(/^validation: .*Einverständnis/);
    // derselbe Auftrag bekommt keinen zweiten Link
    expect((await x.api.webscans.check(w.id)).consent!.id).toBe(k.id);
    const page = await (await x.pub('GET', k.url!)).text();
    expect(page).toContain('anschluss.muster.ch (203.0.113.10)');
    expect(page).toContain('muster.ch');
    expect(page).not.toMatch(/Kunde &|curl/);
    // Der Link für die Unterschrift liefert kein Skript
    expect(await (await x.pub('GET', `${k.url}/skript`)).text()).not.toContain('nmap');

    for (const bad of [{ signer: 'Mia', signature: SIGNATURE }, { signer: 'Mia', signature: SIGNATURE, scope: 'x' }, { signer: '', signature: SIGNATURE, scope: 'once' }, { signer: 'Mia', signature: '', scope: 'once' }, { signer: 'Mia', signature: 'M1 1L2 2', scope: 'once' }, { signer: 'Mia', signature: '"/><script>', scope: 'once' }, { signer: 'x'.repeat(121), signature: SIGNATURE, scope: 'once' }]) expect((await x.sign(k.url!, bad)).status, JSON.stringify(bad)).toBe(422);
    expect((await x.sign(k.url!)).status).toBe(200);
    expect(await (await x.pub('GET', k.url!)).text()).toContain('Mia Muster');
    // nicht nochmals unterschreiben
    expect((await x.sign(k.url!, { signer: 'Jemand', signature: SIGNATURE, scope: 'once' })).status).toBe(410);
    expect(await x.api.webscans.status(w.id)).toMatchObject({ consent: { id: k.id, signer: 'Mia Muster', url: null }, log: [{ text: 'Einverständnis unterschrieben von Mia Muster' }] });

    // andere Domain, anderer Kunde, andere Adresse: neues Einverständnis
    for (const o of [{ ...order, domains: 'muster.ch, andere.ch' }, { ...order, contactId: (await x.customer('Andere AG')).id }]) expect((await x.check(o)).consent).toMatchObject({ signedAt: null });
    x.net.ip = '203.0.113.99';
    expect(await code(x.api.webscans.start(w.id))).toMatch(/hat sich seit der Prüfung geändert/);
    expect((await x.api.webscans.check(w.id)).consent!.signedAt).toBeNull();
    expect(await code(x.api.webscans.start(w.id))).toMatch(/Einverständnis/);
    x.net.ip = '203.0.113.10';
    expect((await x.api.webscans.check(w.id)).consent!.id).toBe(k.id);

    // Nachweis als PDF, nur beim Scan und nicht am Kontakt
    await runConsentTick(x.s.db, x.s.config);
    expect(x.pdfs[0]).toContain('Mia Muster');
    expect(x.pdfs[0]).toContain(SIGNATURE);
    expect(x.pdfs[0]).toContain('Kunde &amp; &lt;b&gt;Co&lt;/b&gt; AG');
    expect(await x.start(w.id)).toMatchObject({ state: 'done', consent: { signer: 'Mia Muster', signedAt: expect.any(String), file: { name: expect.stringMatching(/^Einverständnis WebScan .*\.pdf$/) } } });
    expect(await x.api.webscans.get(w.id)).toMatchObject({ customer: 'Kunde & <b>Co</b> AG', contactId: x.contact.id });
    expect((await x.s.db.query("SELECT 1 FROM file_link WHERE entity_type = 'contact' AND entity_id = $1", [x.contact.id])).rowCount).toBe(0);
    // «nur dieser Scan»: verbraucht, ausser der Scan blieb unvollständig; höchstens 30 Tage
    const next = await x.check(order);
    expect(next.consent!.signedAt).toBeNull();
    await x.s.db.query("UPDATE web_scan SET blocked = true WHERE state = 'done'");
    expect((await x.api.webscans.status(next.id)).consent).toMatchObject({ id: k.id });
    // ein laufender Scan braucht es schon
    await x.s.db.query("UPDATE web_scan SET state = 'running' WHERE id = $1", [w.id]);
    expect((await x.api.webscans.status(next.id)).consent!.signedAt).toBeNull();
    await x.s.db.query("UPDATE web_scan SET state = 'done' WHERE id = $1", [w.id]);
    await x.s.db.query("UPDATE scan_consent SET signed_at = now() - interval '31 days' WHERE signed_at IS NOT NULL");
    expect((await x.api.webscans.status(next.id)).consent!.signedAt).toBeNull();
  });

  it('deckt mit Dauer-Einverständnis weitere Scans derselben Domains, informiert den Kunden vorher und lässt sich widerrufen', async () => {
    const x = await setup();
    await x.mailbox();
    const order = { domains: 'muster.ch, shop.muster.ch' };
    const w = await x.check(order);
    const k = w.consent!;
    await x.sign(k.url!, { signer: 'Mia Muster', signature: SIGNATURE, scope: 'always' });
    await x.s.db.query("UPDATE scan_consent SET signed_at = now() - interval '400 days'");
    expect((await x.api.webscans.status(w.id)).consent).toMatchObject({ scope: 'always', notify: null });
    await x.start(w.id);
    expect(x.mails).toHaveLength(0);
    // ein Teil davon ist auch gedeckt, etwas Neues nicht
    expect((await x.check()).consent).toMatchObject({ id: k.id, notify: 'info@kunde.example' });
    expect((await x.check({ domains: 'neu.ch' })).consent!.signedAt).toBeNull();
    const second = await x.start((await x.check(order)).id);
    expect(x.mails).toHaveLength(1);
    expect(x.mails[0]).toMatchObject({ to: 'info@kunde.example', text: expect.stringContaining('shop.muster.ch') });
    expect(second.log[1]!.text).toBe('Kunde per E-Mail an info@kunde.example über den Scan informiert');
    // Mailserver streikt: Der Scan läuft trotzdem, der Verlauf sagt es
    senderHooks.transport = async () => { throw new Error('weg'); };
    const third = await x.start((await x.check(order)).id);
    expect(third.state).toBe('done');
    expect(third.log[1]!.text).toMatch(/nicht per E-Mail informiert/);
    // widerrufen, auch noch während ein Scan wartet
    const waits = await x.check(order);
    const last = await x.check(order);
    await x.api.scanConsents.revoke(k.id);
    expect(await code(x.api.webscans.start(last.id))).toMatch(/Einverständnis/);
    await x.s.db.query("UPDATE web_scan SET state = 'waiting', queued_at = now(), consent_id = $2 WHERE id = $1", [waits.id, k.id]);
    await resumeWebscans(x.s.db, new KeyRing(x.s.config.instanceKey), x.s.config);
    await idle();
    expect(await x.api.webscans.status(waits.id)).toMatchObject({ state: 'failed', error: 'Das Einverständnis des Kunden wurde widerrufen.' });
    const m = new Client(x.s.url);
    await m.login('member');
    expect(await code(m.api().scanConsents.revoke(k.id))).toMatch(/^forbidden/);
  });

  it('braucht für die eigene Firma kein Einverständnis; ein abgelaufener Link gilt nicht', async () => {
    const x = await setup();
    const w = await x.check();
    const url = w.consent!.url!;
    await x.s.db.query("UPDATE scan_consent SET token_expires_at = now() - interval '1 minute'");
    expect((await x.pub('GET', url)).status).toBe(404);
    expect((await x.sign(url)).status).toBe(410);
    expect((await x.api.webscans.status(w.id)).consent).toBeNull();
    // erneut prüfen ergibt einen neuen Link
    expect((await x.api.webscans.check(w.id)).consent!.url).not.toBe(url);
    await x.s.db.query('UPDATE contact SET is_own_company = false WHERE is_own_company');
    await x.s.db.query('UPDATE contact SET is_own_company = true WHERE id = $1', [x.contact.id]);
    const own = await x.check({ domains: 'eigene.ch' });
    expect(own).toMatchObject({ consentNeeded: false, consent: null });
    expect(await x.start(own.id)).toMatchObject({ state: 'done', consent: null });
  });

  it('verschickt den Link für die Unterschrift nur an Adressen des Kontakts', async () => {
    const x = await setup();
    const { id, consent } = await x.check();
    expect(await code(x.api.webscans.sendConsent(id, 'email', 'info@kunde.example'))).toMatch(/^unavailable/);
    await x.mailbox();
    expect(await code(x.api.webscans.sendConsent(id, 'email', 'boese@fremd.example'))).toMatch(/^validation/);
    await x.api.webscans.sendConsent(id, 'email', 'info@kunde.example');
    const now = await x.api.webscans.sendConsent(id, 'sms', '+41791234567');
    expect(now.log.map((l) => l.text)).toEqual(['Link für die Unterschrift per SMS an +41791234567 verschickt', 'Link für die Unterschrift per E-Mail an info@kunde.example verschickt']);
    expect(x.mails.map((m) => m.to)).toEqual(['info@kunde.example']);
    expect(x.mails[0]!.text).toContain(consent!.url);
    expect(x.sms.sent[0]!.message).toContain(consent!.url);
  });

  it('vergleicht auch reine Domain-Scans mit dem letzten Scan desselben Kunden', async () => {
    const x = await setup();
    const before = () => x.calls.at(-1)!.some((a) => a.startsWith('--vorher='));
    await x.scan({ domains: 'muster.ch, shop.muster.ch' });
    expect(before()).toBe(false);
    // andere Domains: nicht vergleichbar
    await x.scan();
    expect(before()).toBe(false);
    // Reihenfolge und Name spielen beim gleichen Kunden keine Rolle
    await x.scan({ domains: 'shop.muster.ch, muster.ch' });
    expect(before()).toBe(true);
    // gleicher Name, anderer Kunde
    await x.scan({ contactId: (await x.customer('Kunde & <b>Co</b> AG')).id });
    expect(before()).toBe(false);
  });

  it('schickt den Bericht als Link für 14 Tage und erstellt die Rechnung als Entwurf', async () => {
    const x = await setup();
    const variantId = (await x.s.db.query('SELECT id::text FROM article_variant WHERE article_id = $1 ORDER BY position LIMIT 1', [ARTICLE])).rows[0].id as string;
    const run = await x.scan();
    expect(await code(x.api.webscans.createReceipt(run.id))).toMatch(/^validation: .*Wird verrechnet mit/);
    const rec = await x.api.webscans.get(run.id);
    expect(await x.api.webscans.save({ id: run.id, expectedVersion: rec.version, data: { ...rec, articleId: ARTICLE, variantId } })).toMatchObject({ article: expect.stringContaining(' · ') });
    expect(await code(x.api.webscans.send(run.id, 'email', 'info@kunde.example'))).toMatch(/^unavailable/);
    await x.mailbox();
    expect(await code(x.api.webscans.send(run.id, 'email', 'boese@fremd.example'))).toMatch(/^validation/);
    expect(x.mails).toHaveLength(0);
    const sent = await x.api.webscans.send(run.id, 'email', 'info@kunde.example');
    const url = /http\S+\/netscan\/ergebnis\/[0-9a-f-]{36}/.exec(x.mails[0]!.text)![0];
    expect(sent.log[0]!.text).toBe('Bericht per E-Mail an info@kunde.example verschickt');
    await x.api.webscans.send(run.id, 'sms', '+41791234567');
    expect(x.sms.sent[0]!.message).toContain(url);

    const page = await x.pub('GET', url);
    expect(page.status).toBe(200);
    expect(await page.text()).not.toMatch(/Kunde|muster\.ch/);
    expect(await (await x.pub('GET', `${url}/pdf`)).text()).toBe('%PDF-1.4 bericht');

    const receipt = await x.api.webscans.createReceipt(run.id);
    const full = await x.api.receipts.get(receipt.id);
    expect(full).toMatchObject({ status: 'draft', contactId: x.contact.id });
    // derselbe Link wie in der E-Mail
    expect(JSON.stringify(full.positions[0]!.note)).toContain(url);
    expect(await code(x.api.webscans.createReceipt(run.id))).toMatch(/^conflict/);
    const now = await x.api.webscans.status(run.id);
    expect(now.receipt).toEqual(receipt);
    expect(now.log.slice(0, 5).map((l) => l.text)).toEqual([`Rechnung ${receipt.number} als Entwurf erstellt`, 'Bericht heruntergeladen (PDF)', 'Bericht geöffnet', 'Bericht per SMS an +41791234567 verschickt', 'Bericht per E-Mail an info@kunde.example verschickt']);

    // abgelaufen: nie verlängert, auch nicht durch erneutes Senden
    await x.s.db.query("UPDATE web_scan SET result_expires_at = now() - interval '1 minute'");
    expect((await x.pub('GET', url)).status).toBe(404);
    expect(await code(x.api.webscans.send(run.id, 'email', 'info@kunde.example'))).toMatch(/^conflict/);
  });

  it('sendet und verrechnet nur fertige Scans mit Kunde und nur für die Administration', async () => {
    const x = await setup();
    await x.mailbox();
    const run = await x.scan();
    const fresh = await x.check({ domains: 'neu.ch' });
    expect(await code(x.api.webscans.send(fresh.id, 'email', 'info@kunde.example'))).toMatch(/^validation/);
    // Scan ohne Kunde, wie er bis 1.0.80 möglich war: bleibt mit seinem Namen und lässt sich später zuordnen
    await x.s.db.query("UPDATE web_scan SET contact_id = NULL, name = 'Susi' WHERE id = $1", [run.id]);
    expect(await code(x.api.webscans.send(run.id, 'email', 'info@kunde.example'))).toMatch(/^validation/);
    expect(await code(x.api.webscans.createReceipt(run.id))).toMatch(/^validation/);
    const old = await x.api.webscans.get(run.id);
    expect(old).toMatchObject({ customer: 'Susi', contactId: null });
    const mine = await x.api.webscans.save({ id: run.id, expectedVersion: old.version, data: { ...old, contactId: x.contact.id } });
    expect(mine.customer).toBe('Kunde & <b>Co</b> AG');
    await x.api.webscans.send(run.id, 'email', 'info@kunde.example');
    const m = new Client(x.s.url);
    await m.login('member');
    const w = m.api().webscans;
    for (const call of [() => w.send(run.id, 'email', 'x'), () => w.createReceipt(run.id), () => w.check(run.id), () => w.sendConsent(run.id, 'email', 'x')]) expect(await code(call())).toMatch(/^forbidden/);
  });

  it('schlägt die IP vor, von der aus der Kunde den Link geöffnet hat, ohne das Einverständnis zu ändern', async () => {
    const x = await setup();
    const w = await x.check();
    const k = w.consent!;
    const path = new URL(k.url!).pathname;
    const opened = (ip: string, headers: Record<string, string> = {}) => fetch(`${x.s.url}${path}/offen`, { method: 'POST', headers: { 'x-forwarded-for': ip, ...headers } });
    const seen = async () => (await x.api.webscans.status(w.id)).consent!.seenIp;
    // die Seite sagt es und meldet sich selbst; reines Abrufen (Linkprüfer) zählt nicht
    const page = await (await x.pub('GET', k.url!)).text();
    expect(page).toMatch(/id="ip"[^>]*>[^<]*7 Tage/);
    expect(await seen()).toBeNull();
    for (const ip of ['192.168.1.20', '100.100.1.2', '10.0.0.1']) await opened(ip);
    // eigene Benutzer, die den Link ansehen, zählen nicht
    await opened('203.0.113.77', { cookie: 'cmx_session=x' });
    expect(await seen()).toBeNull();
    expect((await opened('203.0.113.50')).status).toBe(200);
    expect(await seen()).toBe('203.0.113.50');
    // nur ein Vorschlag: Unterschrieben und gescannt wird, was im Link steht
    expect(await (await x.pub('GET', k.url!)).text()).not.toContain('203.0.113.50');
    await x.sign(k.url!);
    x.net.ip = '203.0.113.50';
    const rec = await x.api.webscans.get(w.id);
    await x.api.webscans.save({ id: w.id, expectedVersion: rec.version, data: { ...rec, targets: '203.0.113.50' } });
    const wider = await x.api.webscans.check(w.id);
    expect(wider.consent!.signedAt).toBeNull();
    expect(await code(x.api.webscans.start(w.id))).toMatch(/Einverständnis/);
    // nach der Unterschrift merkt sich CMX nichts mehr
    await opened('203.0.113.60');
    expect((await x.s.db.query('SELECT seen_ip FROM scan_consent WHERE id = $1', [k.id])).rows[0].seen_ip).toBe('203.0.113.50');
    // steht die Adresse schon im Auftrag, gibt es nichts vorzuschlagen
    await fetch(`${x.s.url}${new URL(wider.consent!.url!).pathname}/offen`, { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.50' } });
    expect(await seen()).toBeNull();
    // nach 7 Tagen gelöscht
    await x.s.db.query("UPDATE scan_consent SET seen_at = now() - interval '8 days'");
    await runConsentTick(x.s.db, x.s.config);
    expect((await x.s.db.query('SELECT 1 FROM scan_consent WHERE seen_ip IS NOT NULL OR seen_at IS NOT NULL')).rowCount).toBe(0);
  });
});
