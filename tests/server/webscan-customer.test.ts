import { ApiError, DEFAULT_ADDRESS_BOOK_ID, emptyContactInput, type WebscanInput } from '@cmx/contracts';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { senderHooks } from '../../apps/server/src/mail/senders';
import type { MailMessage } from '../../apps/server/src/mail/smtp';
import { netscanHooks } from '../../apps/server/src/netscan/create';
import { runConsentTick } from '../../apps/server/src/scan-consent';
import { webscanHooks } from '../../apps/server/src/webscan/run';
import { startFakeSmsly } from './fake-smsly';
import { Client, startServer } from './helpers';

/** WebScan für Kunden (28.12.2026, Regel 123): Kunde, Einverständnis, Vergleich, Bericht senden und verrechnen */
const ARTICLE = '00000000-0004-4000-8000-000000000001';
const SIGNATURE = 'M10 10L20 20L30 15L40 30L50 20L60 40';

afterEach(async () => {
  await webscanHooks.done;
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
    await writeFile(join(args.find((a) => a.startsWith('--ausgabe='))!.slice(10), 'cmx-webscan-x.zip'), 'PK-lokal');
    return { code: 0, stdout: '', stderr: '' };
  };
  const sms = await startFakeSmsly();
  const s = await startServer({ smslyUrl: sms.url });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  await api.sms.saveSettings({ sender: 'CMXOne', apiKey: sms.key, expectedVersion: 0 });
  const customer = async (name: string) => {
    const r = await api.contacts.save({ data: { ...emptyContactInput(null, 'organization', DEFAULT_ADDRESS_BOOK_ID), companyName: name, displayName: name } });
    await s.db.query("INSERT INTO contact_channel (id, contact_id, position, type, value, is_default) VALUES (gen_random_uuid(), $1, 0, 'email', 'info@kunde.example', true), (gen_random_uuid(), $1, 1, 'mobile', '+41791234567', true)", [r.id]);
    return r;
  };
  const contact = await customer('Kunde & <b>Co</b> AG');
  const mailbox = () => api.mail.saveSettings({ smtpHost: 'smtp.example.ch', smtpPort: 587, smtpTls: 'starttls', fromAddress: 'it@example.ch', fromName: 'IT Muster', smtpUser: 'it', password: 'x-Geheim-1', timezone: 'Europe/Zurich', expectedVersion: 0 });
  const input = (o: Partial<WebscanInput> = {}): WebscanInput => ({ name: '', contactId: contact.id, targetServerId: null, serverId: null, targets: [], domains: ['muster.ch'], ...o });
  const pub = (method: string, url: string, body?: unknown) => fetch(`${s.url}${new URL(url).pathname}`, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const sign = (url: string, body: unknown = { signer: 'Mia Muster', signature: SIGNATURE, scope: 'once' }) => pub('POST', `${url}/unterschrift`, body);
  /** Einverständnis holen, unterschreiben, scannen */
  const scan = async (x: WebscanInput, confirmed: string[] = []) => {
    expect((await sign((await api.webscan.createConsent({ ...x, confirmed })).url!)).status).toBe(200);
    await api.webscan.start({ ...x, confirmed });
    await webscanHooks.done;
    return (await api.webscan.overview()).runs[0]!;
  };
  return { s, api, sms, mails, calls, pdfs, net, contact, customer, mailbox, input, pub, sign, scan };
}

describe('WebScan für Kunden', () => {
  it('startet erst, wenn der Kunde genau diese Adressen und Domains unterschrieben hat', async () => {
    const x = await setup();
    const input = x.input({ targets: ['anschluss.muster.ch'] });
    const checked = await x.api.webscan.check(input);
    expect(checked).toMatchObject({ consentNeeded: true, consent: null });
    const go = { ...input, confirmed: ['203.0.113.10'] };
    expect(await code(x.api.webscan.start(go))).toMatch(/^validation: .*Einverständnis/);
    const k = await x.api.webscan.createConsent(go);
    expect(k).toMatchObject({ customer: 'Kunde & <b>Co</b> AG', signedAt: null, targets: ['anschluss.muster.ch'], domains: ['muster.ch'], url: expect.stringMatching(/\/netscan\/[0-9a-f-]{36}$/) });
    // derselbe Auftrag bekommt keinen zweiten Link
    expect((await x.api.webscan.createConsent(go)).id).toBe(k.id);
    const page = await (await x.pub('GET', k.url!)).text();
    expect(page).toContain('anschluss.muster.ch (203.0.113.10)');
    expect(page).toContain('muster.ch');
    expect(page).not.toMatch(/Kunde &|curl/);
    // Der Link für die Unterschrift liefert kein Skript
    expect(await (await x.pub('GET', `${k.url}/skript`)).text()).not.toContain('nmap');
    expect(await code(x.api.webscan.start(go))).toMatch(/^validation/);

    for (const bad of [{ signer: 'Mia', signature: SIGNATURE }, { signer: 'Mia', signature: SIGNATURE, scope: 'x' }, { signer: '', signature: SIGNATURE, scope: 'once' }, { signer: 'Mia', signature: '', scope: 'once' }, { signer: 'Mia', signature: 'M1 1L2 2', scope: 'once' }, { signer: 'Mia', signature: '"/><script>', scope: 'once' }, { signer: 'x'.repeat(121), signature: SIGNATURE, scope: 'once' }]) expect((await x.sign(k.url!, bad)).status, JSON.stringify(bad)).toBe(422);
    expect((await x.sign(k.url!)).status).toBe(200);
    expect(await (await x.pub('GET', k.url!)).text()).toContain('Mia Muster');
    // nicht nochmals unterschreiben
    expect((await x.sign(k.url!, { signer: 'Jemand', signature: SIGNATURE, scope: 'once' })).status).toBe(410);

    expect((await x.api.webscan.check(input)).consent).toMatchObject({ id: k.id, signer: 'Mia Muster' });
    // andere Domain, andere Adresse, anderer Kunde: neues Einverständnis
    expect((await x.api.webscan.check({ ...input, domains: ['muster.ch', 'andere.ch'] })).consent).toBeNull();
    expect((await x.api.webscan.check({ ...input, contactId: (await x.customer('Andere AG')).id })).consent).toBeNull();
    x.net.ip = '203.0.113.99';
    expect(await code(x.api.webscan.start({ ...go, confirmed: ['203.0.113.99'] }))).toMatch(/Einverständnis/);
    x.net.ip = '203.0.113.10';

    // Nachweis als PDF, nur beim Scan und nicht am Kontakt
    await runConsentTick(x.s.db, x.s.config);
    expect(x.pdfs[0]).toContain('Mia Muster');
    expect(x.pdfs[0]).toContain(SIGNATURE);
    expect(x.pdfs[0]).toContain('Kunde &amp; &lt;b&gt;Co&lt;/b&gt; AG');
    await x.api.webscan.start(go);
    await webscanHooks.done;
    const run = (await x.api.webscan.overview()).runs[0]!;
    expect(run).toMatchObject({ state: 'succeeded', name: 'Kunde & <b>Co</b> AG', contactId: x.contact.id, customer: 'Kunde & <b>Co</b> AG', consent: { signer: 'Mia Muster', signedAt: expect.any(String), file: { name: expect.stringMatching(/^Einverständnis WebScan .*\.pdf$/) } } });
    expect((await x.s.db.query("SELECT 1 FROM file_link WHERE entity_type = 'contact' AND entity_id = $1", [x.contact.id])).rowCount).toBe(0);
    // gescannt: steht nicht mehr unter den offenen Einverständnissen
    expect((await x.api.webscan.overview()).consents).toEqual([]);
    // «nur dieser Scan»: verbraucht, ausser der Scan blieb unvollständig; höchstens 30 Tage
    expect((await x.api.webscan.check(input)).consent).toBeNull();
    await x.s.db.query('UPDATE web_scan SET blocked = true');
    expect((await x.api.webscan.check(input)).consent).toMatchObject({ id: k.id });
    await x.s.db.query("UPDATE scan_consent SET signed_at = now() - interval '31 days'");
    expect((await x.api.webscan.check(input)).consent).toBeNull();
  });

  it('deckt mit Dauer-Einverständnis weitere Scans derselben Domains, informiert den Kunden vorher und lässt sich widerrufen', async () => {
    const x = await setup();
    await x.mailbox();
    const input = x.input({ domains: ['muster.ch', 'shop.muster.ch'] });
    const go = { ...input, confirmed: [] };
    const k = await x.api.webscan.createConsent(go);
    await x.sign(k.url!, { signer: 'Mia Muster', signature: SIGNATURE, scope: 'always' });
    await x.s.db.query("UPDATE scan_consent SET signed_at = now() - interval '400 days'");
    expect((await x.api.webscan.check(input)).consent).toMatchObject({ scope: 'always', notify: null });
    await x.api.webscan.start(go);
    await webscanHooks.done;
    expect(x.mails).toHaveLength(0);
    // ein Teil davon ist auch gedeckt, etwas Neues nicht
    expect((await x.api.webscan.check(x.input())).consent).toMatchObject({ id: k.id, notify: 'info@kunde.example' });
    expect((await x.api.webscan.check(x.input({ domains: ['neu.ch'] }))).consent).toBeNull();
    await x.api.webscan.start(go);
    await webscanHooks.done;
    expect(x.mails).toHaveLength(1);
    expect(x.mails[0]).toMatchObject({ to: 'info@kunde.example', text: expect.stringContaining('shop.muster.ch') });
    const o = await x.api.webscan.overview();
    expect(o.runs[0]!.log[0]!.text).toBe('Kunde per E-Mail an info@kunde.example über den Scan informiert');
    expect(o.consents.map((c) => [c.id, c.scope])).toEqual([[k.id, 'always']]);
    // Mailserver streikt: Der Scan läuft trotzdem, der Verlauf sagt es
    senderHooks.transport = async () => { throw new Error('weg'); };
    await x.api.webscan.start(go);
    await webscanHooks.done;
    expect((await x.api.webscan.overview()).runs[0]).toMatchObject({ state: 'succeeded', log: [{ text: expect.stringMatching(/nicht per E-Mail informiert/) }] });
    await x.api.scanConsents.revoke(k.id);
    expect(await code(x.api.webscan.start(go))).toMatch(/Einverständnis/);
    expect((await x.api.webscan.overview()).consents).toEqual([]);
    const m = new Client(x.s.url);
    await m.login('member');
    expect(await code(m.api().scanConsents.revoke(k.id))).toMatch(/^forbidden/);
  });

  it('braucht für die eigene Firma und ohne Kunde kein Einverständnis; ein abgelaufener Link gilt nicht', async () => {
    const x = await setup();
    expect(await x.api.webscan.check(x.input({ contactId: null }))).toMatchObject({ consentNeeded: false, consent: null });
    const k = await x.api.webscan.createConsent({ ...x.input(), confirmed: [] });
    await x.s.db.query("UPDATE scan_consent SET token_expires_at = now() - interval '1 minute'");
    expect((await x.pub('GET', k.url!)).status).toBe(404);
    expect((await x.sign(k.url!)).status).toBe(410);
    await x.s.db.query('UPDATE contact SET is_own_company = false WHERE is_own_company');
    await x.s.db.query('UPDATE contact SET is_own_company = true WHERE id = $1', [x.contact.id]);
    expect((await x.api.webscan.check(x.input())).consentNeeded).toBe(false);
    await x.api.webscan.start({ ...x.input(), confirmed: [] });
    await webscanHooks.done;
    expect((await x.api.webscan.overview()).runs[0]).toMatchObject({ state: 'succeeded', consent: null });
    expect(await code(x.api.webscan.check(x.input({ contactId: crypto.randomUUID() })))).toMatch(/^validation.*contactId/);
  });

  it('verschickt den Link für die Unterschrift nur an Adressen des Kontakts', async () => {
    const x = await setup();
    const k = await x.api.webscan.createConsent({ ...x.input(), confirmed: [] });
    expect(await code(x.api.webscan.sendConsent(k.id, 'email', 'info@kunde.example'))).toMatch(/^unavailable/);
    await x.mailbox();
    expect(await code(x.api.webscan.sendConsent(k.id, 'email', 'boese@fremd.example'))).toMatch(/^validation/);
    await x.api.webscan.sendConsent(k.id, 'email', 'info@kunde.example');
    await x.api.webscan.sendConsent(k.id, 'sms', '+41791234567');
    expect(x.mails.map((m) => m.to)).toEqual(['info@kunde.example']);
    expect(x.mails[0]!.text).toContain(k.url);
    expect(x.sms.sent[0]!.message).toContain(k.url);
  });

  it('vergleicht auch reine Domain-Scans mit dem letzten Scan desselben Kunden', async () => {
    const x = await setup();
    const before = () => x.calls.at(-1)!.some((a) => a.startsWith('--vorher='));
    await x.scan(x.input({ domains: ['muster.ch', 'shop.muster.ch'] }));
    expect(before()).toBe(false);
    // andere Domains: nicht vergleichbar
    await x.scan(x.input());
    expect(before()).toBe(false);
    // Reihenfolge und Name spielen beim gleichen Kunden keine Rolle
    await x.scan(x.input({ name: 'Webseiten', domains: ['shop.muster.ch', 'muster.ch'] }));
    expect(before()).toBe(true);
    // gleicher Name, anderer Kunde
    await x.scan(x.input({ contactId: (await x.customer('Kunde & <b>Co</b> AG')).id }));
    expect(before()).toBe(false);
  });

  it('schickt den Bericht als Link für 14 Tage und erstellt die Rechnung als Entwurf', async () => {
    const x = await setup();
    const run = await x.scan(x.input());
    expect(await code(x.api.webscan.send(run.id, 'email', 'info@kunde.example'))).toMatch(/^unavailable/);
    await x.mailbox();
    expect(await code(x.api.webscan.send(run.id, 'email', 'boese@fremd.example'))).toMatch(/^validation/);
    expect(x.mails).toHaveLength(0);
    const sent = await x.api.webscan.send(run.id, 'email', 'info@kunde.example');
    const url = /http\S+\/netscan\/ergebnis\/[0-9a-f-]{36}/.exec(x.mails[0]!.text)![0];
    expect(sent.log[0]!.text).toBe('Bericht per E-Mail an info@kunde.example verschickt');
    await x.api.webscan.send(run.id, 'sms', '+41791234567');
    expect(x.sms.sent[0]!.message).toContain(url);

    const page = await x.pub('GET', url);
    expect(page.status).toBe(200);
    expect(await page.text()).not.toMatch(/Kunde|muster\.ch/);
    expect(await (await x.pub('GET', `${url}/pdf`)).text()).toBe('%PDF-1.4 bericht');

    const variantId = (await x.s.db.query('SELECT id::text FROM article_variant WHERE article_id = $1 ORDER BY position LIMIT 1', [ARTICLE])).rows[0].id as string;
    expect(await code(x.api.webscan.createReceipt(run.id, { articleId: ARTICLE, variantId: crypto.randomUUID() }))).toMatch(/^validation/);
    const receipt = await x.api.webscan.createReceipt(run.id, { articleId: ARTICLE, variantId });
    const full = await x.api.receipts.get(receipt.id);
    expect(full).toMatchObject({ status: 'draft', contactId: x.contact.id });
    // derselbe Link wie in der E-Mail
    expect(JSON.stringify(full.positions[0]!.note)).toContain(url);
    expect(await code(x.api.webscan.createReceipt(run.id, { articleId: ARTICLE, variantId }))).toMatch(/^conflict/);
    const now = (await x.api.webscan.overview()).runs[0]!;
    expect(now).toMatchObject({ articleId: ARTICLE, variantId, receipt });
    expect(now.log.map((l) => l.text)).toEqual([`Rechnung ${receipt.number} als Entwurf erstellt`, 'Bericht heruntergeladen (PDF)', 'Bericht geöffnet', 'Bericht per SMS an +41791234567 verschickt', 'Bericht per E-Mail an info@kunde.example verschickt']);

    // abgelaufen: nie verlängert, auch nicht durch erneutes Senden
    await x.s.db.query("UPDATE web_scan SET result_expires_at = now() - interval '1 minute'");
    expect((await x.pub('GET', url)).status).toBe(404);
    expect(await code(x.api.webscan.send(run.id, 'email', 'info@kunde.example'))).toMatch(/^conflict/);
  });

  it('sendet und verrechnet nur fertige Scans mit Kunde und nur für die Administration', async () => {
    const x = await setup();
    await x.mailbox();
    await x.api.webscan.start({ ...x.input({ contactId: null, name: 'Eigenes' }), confirmed: [] });
    await webscanHooks.done;
    const run = (await x.api.webscan.overview()).runs[0]!;
    expect(await code(x.api.webscan.send(run.id, 'email', 'info@kunde.example'))).toMatch(/^validation/);
    expect(await code(x.api.webscan.createReceipt(run.id, { articleId: ARTICLE, variantId: ARTICLE }))).toMatch(/^validation/);
    const m = new Client(x.s.url);
    await m.login('member');
    const w = m.api().webscan;
    for (const call of [
      () => w.send(run.id, 'email', 'x'),
      () => w.createReceipt(run.id, { articleId: ARTICLE, variantId: ARTICLE }),
      () => w.createConsent({ ...x.input(), confirmed: [] }),
      () => w.sendConsent(run.id, 'email', 'x'),
    ])
      expect(await code(call())).toMatch(/^forbidden/);
  });
});
