import { ApiError, DEFAULT_ADDRESS_BOOK_ID, emptyContactInput, writeZip, type NetscanInput } from '@cmx/contracts';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { KeyRing } from '../../apps/server/src/auth/keys';
import { runDeliveryTick } from '../../apps/server/src/mail/delivery';
import { senderHooks } from '../../apps/server/src/mail/senders';
import type { MailMessage } from '../../apps/server/src/mail/smtp';
import { netscanHooks } from '../../apps/server/src/netscan/create';
import { runNetscanTick } from '../../apps/server/src/netscan/requests';
import { versionenHooks } from '../../apps/server/src/netscan/versionen';
import { startFakeSmsly } from './fake-smsly';
import { Client, ORIGIN, startServer } from './helpers';

/** Netzscan mit Link (28.12.2026, Regel 150): verschicken, starten, hochladen, Bericht, Rechnung, Ergebnis-Link, Fehler */
const INVENTUR = readFileSync(resolve(__dirname, '../fixtures/netscan-inventur.json'));
const ARTICLE = '00000000-0004-4000-8000-000000000001';
const SIGNATURE = 'M10 10L20 20L30 15L40 30L50 20L60 40';
const uuidOf = (url: string) => url.split('/').pop()!;

afterEach(() => {
  netscanHooks.pdf = undefined;
  versionenHooks.lade = undefined;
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
  senderHooks.transport = async (_c, m) => void mails.push(m);
  netscanHooks.pdf = async () => Buffer.from('%PDF-1.4 bericht');
  versionenHooks.lade = async () => [];
  const sms = await startFakeSmsly();
  const s = await startServer({ maxUploadBytes: 60 * 1024 * 1024, smslyUrl: sms.url });
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  await api.sms.saveSettings({ sender: 'CMXOne', apiKey: sms.key, expectedVersion: 0 });
  const base = emptyContactInput(null, 'organization', DEFAULT_ADDRESS_BOOK_ID);
  const contact = await api.contacts.save({ data: { ...base, companyName: 'Geheim & <b>Co</b> AG', displayName: 'Geheim & <b>Co</b> AG' } });
  const ch = (type: string, value: string) => s.db.query('INSERT INTO contact_channel (id, contact_id, position, type, value, is_default) VALUES (gen_random_uuid(), $1, $4, $2, $3, true)', [contact.id, type, value, type === 'email' ? 0 : 1]);
  await ch('email', 'info@kunde.example');
  await ch('mobile', '+41791234567');
  const uid = (await s.db.query("SELECT id::text FROM app_user WHERE role = 'admin' AND active ORDER BY created_at LIMIT 1")).rows[0].id as string;
  const mailbox = () => api.mail.saveSettings({ smtpHost: 'smtp.example.ch', smtpPort: 587, smtpTls: 'starttls', fromAddress: 'it@example.ch', fromName: 'IT Muster', smtpUser: 'it', password: 'x-Geheim-1', timezone: 'Europe/Zurich', expectedVersion: 0 });
  const article = (await s.db.query('SELECT id::text FROM article_variant WHERE article_id = $1 ORDER BY position LIMIT 1', [ARTICLE])).rows[0].id as string;
  const make = (o: Partial<NetscanInput> = {}) => api.netscans.save({ data: { contactId: contact.id, articleId: null, variantId: null, autoInvoice: false, responsibleUserId: uid, notes: [], ...o } });
  const tick = () => runNetscanTick(s.db, s.config);
  // wie curl beim Kunden: ohne Cookie und ohne Origin
  const pub = (method: string, path: string, body?: BodyInit, headers: Record<string, string> = {}) => fetch(`${s.url}${path}`, { method, body, headers });
  const sign = (url: string, body: unknown = { signer: 'Mia Muster', signature: SIGNATURE, scope: 'once' }) => pub('POST', `/netscan/${uuidOf(url)}/unterschrift`, JSON.stringify(body));
  /** Skript beim Kunden: unterschreiben (gilt für den ganzen Netzscan), starten und hochladen */
  const start = async (url: string) => (await sign(url), await pub('POST', `/netscan/${uuidOf(url)}/start`)).text();
  const zip = async (data: Uint8Array = new Uint8Array(INVENTUR)) => Buffer.from(await writeZip([{ name: '261228-1000/inventur.json', data }]));
  const upload = async (url: string, key: string, body?: Buffer) => pub('POST', `/netscan/${uuidOf(url)}/ergebnis`, new Uint8Array(body ?? (await zip())), { Authorization: `Bearer ${key}` });
  return { s, c, api, sms, mails, contact, uid, article, mailbox, make, tick, pub, sign, start, upload, zip };
}

describe('Netzscan mit Link', () => {
  it('fragt mit Dauer-Einverständnis nicht mehr nach der Unterschrift, bis es widerrufen ist', async () => {
    const x = await setup();
    const urlOf = async () => {
      const n = await x.make();
      return { id: n.id, url: (await x.api.netscans.status(n.id)).url! };
    };
    const one = await urlOf();
    // keine Vorgabe: ohne Wahl keine Unterschrift
    expect((await x.sign(one.url, { signer: 'Mia Muster', signature: SIGNATURE })).status).toBe(422);
    expect((await x.sign(one.url, { signer: 'Mia Muster', signature: SIGNATURE, scope: 'always' })).status).toBe(200);
    const two = await urlOf();
    const page = await (await x.pub('GET', `/netscan/${uuidOf(two.url)}`)).text();
    expect(page).toContain('/start)');
    expect(page).toContain('nur für dasselbe Netzwerk wie damals');
    const c = (await x.api.netscans.status(two.id)).consent;
    expect(c).toMatchObject({ scope: 'always', signer: 'Mia Muster' });
    // erster Scan legt das Netz fest, ein anderes Netz fällt im Verlauf auf
    expect((await x.upload(one.url, await (await x.pub('POST', `/netscan/${uuidOf(one.url)}/start`)).text())).status).toBe(200);
    await x.tick();
    const other = JSON.parse(INVENTUR.toString('utf8'));
    other.netz.cidr = '10.9.8.0/24';
    for (const g of other.geraete) if (g.ist_router) g.mac = 'aa:bb:cc:dd:ee:ff';
    const key = await (await x.pub('POST', `/netscan/${uuidOf(two.url)}/start`)).text();
    expect((await x.upload(two.url, key, await x.zip(new TextEncoder().encode(JSON.stringify(other))))).status).toBe(200);
    await x.tick();
    expect((await x.api.netscans.status(one.id)).log.map((l) => l.text).join()).not.toMatch(/anderes Netzwerk/);
    expect((await x.api.netscans.status(two.id)).log.map((l) => l.text).join()).toMatch(/anderes Netzwerk/);
    await x.api.scanConsents.revoke(c.id!);
    const three = await urlOf();
    expect(await (await x.pub('GET', `/netscan/${uuidOf(three.url)}/skript`)).text()).toMatch(/unterschreiben/);
    expect(await code(x.api.scanConsents.revoke(c.id!))).toMatch(/^not_found/);
  });

  it('gibt Anleitung, Skript und Start erst nach der Unterschrift des Kunden frei und legt den Nachweis ab', async () => {
    const x = await setup();
    const n = await x.make();
    const url = (await x.api.netscans.status(n.id)).url!;
    const path = `/netscan/${uuidOf(url)}`;
    const before = await (await x.pub('GET', path)).text();
    expect(before).toContain('Unterschrift');
    expect(before).not.toMatch(/curl|Geheim/);
    for (const p of ['/start', '/skript']) expect(await (await x.pub('GET', path + p)).text()).toMatch(/^echo "[^"]*unterschreiben/);
    expect((await x.pub('POST', `${path}/start`)).status).toBe(410);
    expect((await x.sign(url, { signer: ' ', signature: SIGNATURE, scope: 'once' })).status).toBe(422);
    expect((await x.api.netscans.status(n.id)).consent).toEqual({ id: null, scope: null, required: true, signer: '', signedAt: null, file: null });

    expect((await x.sign(url)).status).toBe(200);
    expect((await x.sign(url)).status).toBe(410);
    expect(await (await x.pub('GET', path)).text()).toContain('/start)');
    await x.tick();
    const st = await x.api.netscans.status(n.id);
    expect(st.consent).toMatchObject({ required: true, scope: 'once', signer: 'Mia Muster', signedAt: expect.any(String), file: { name: expect.stringMatching(/^Einverständnis NetScan .*\.pdf$/) } });
    expect(st.log[0]!.text).toBe('Einverständnis unterschrieben von Mia Muster');
    // ein neuer Link braucht keine zweite Unterschrift, ein anderer Kunde schon
    const next = (await x.api.netscans.newLink(n.id)).url!;
    expect(await (await x.pub('GET', `/netscan/${uuidOf(next)}`)).text()).toContain('/start)');
    const cur = await x.api.netscans.get(n.id);
    await x.api.netscans.save({ id: n.id, expectedVersion: cur.version, data: { contactId: '00000000-0003-4000-8000-000000000065', articleId: null, variantId: null, autoInvoice: false, responsibleUserId: x.uid, notes: [] } });
    expect(await (await x.pub('GET', `/netscan/${uuidOf(next)}/skript`)).text()).toMatch(/unterschreiben/);
    expect((await x.api.netscans.status(n.id)).consent.signedAt).toBeNull();
    // «nur dieser Scan» gilt nicht für den nächsten
    expect((await x.api.netscans.status((await x.make()).id)).consent.signedAt).toBeNull();
    // eigene Firma: kein Einverständnis
    await x.s.db.query('UPDATE contact SET is_own_company = false WHERE is_own_company');
    await x.s.db.query("UPDATE contact SET is_own_company = true WHERE id = '00000000-0003-4000-8000-000000000065'");
    expect((await x.api.netscans.status(n.id)).consent.required).toBe(false);
    expect((await x.pub('POST', `/netscan/${uuidOf(next)}/start`)).status).toBe(200);
  });

  it('verschickt nur an Adressen des Kontakts, startet einmal, nimmt genau ein Ergebnis an und erstellt den Bericht', async () => {
    const x = await setup();
    const n = await x.make();
    expect(n).toMatchObject({ state: 'new', customer: 'Geheim & <b>Co</b> AG' });
    let st = await x.api.netscans.status(n.id);
    const url = st.url!;
    expect(url).toMatch(new RegExp(`^${ORIGIN}/netscan/[0-9a-f-]{36}$`));
    expect(await x.api.netscans.targets(x.contact.id)).toEqual({ emails: [{ value: 'info@kunde.example', name: '' }], mobiles: [{ value: '+41791234567', name: '' }], invoice: true });

    // Personen der Organisation (Atelier Nord → Alex Sommer) gehören dazu, eine Festnetznummer ist keine Handynummer
    expect(await x.api.netscans.targets('00000000-0003-4000-8000-000000000065')).toMatchObject({ emails: [{ value: 'alex@atelier.example.invalid', name: 'Alex Sommer' }], mobiles: [], invoice: false });
    expect(await code(x.api.netscans.send(n.id, 'email', 'info@kunde.example'))).toMatch(/^unavailable/);
    await x.mailbox();
    expect(await code(x.api.netscans.send(n.id, 'email', 'boese@fremd.example'))).toMatch(/^validation/);
    expect(await code(x.api.netscans.send(n.id, 'sms', '+41790000000'))).toMatch(/^validation/);
    expect(x.mails).toHaveLength(0);
    st = await x.api.netscans.send(n.id, 'email', 'info@kunde.example');
    expect(st.state).toBe('running');
    expect(x.mails[0]).toMatchObject({ to: 'info@kunde.example' });
    expect(x.mails[0]!.text).toContain(url);
    st = await x.api.netscans.send(n.id, 'sms', '+41791234567');
    expect(x.sms.sent[0]!.message).toContain(url);
    st = await x.api.netscans.send(n.id, 'copy');
    expect(st.log.map((l) => [l.text, l.link])).toEqual([['Link kopiert', url], ['Link per SMS an +41791234567 verschickt', url], ['Link per E-Mail an info@kunde.example verschickt', url]]);

    expect((await x.sign(url)).status).toBe(200);
    // öffentliche Wege: kein Kundenname, Seite öffnen verbraucht nichts
    for (const p of ['', '/start', '/skript']) {
      const r = await x.pub('GET', `/netscan/${uuidOf(url)}${p}`);
      expect(r.status).toBe(200);
      expect(r.headers.get('x-robots-tag')).toContain('noindex');
      const t = await r.text();
      expect(t).not.toMatch(/Geheim|kunde\.example/);
      expect(t).toContain(url);
    }
    // ohne Start kein Schlüssel, kein Hochladen
    expect((await x.upload(url, 'a'.repeat(64))).status).toBe(403);
    const key = await x.start(url);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect((await x.s.db.query('SELECT upload_key_hash FROM net_scan_request WHERE id = $1', [n.id])).rows[0].upload_key_hash.toString('hex')).not.toBe(key);
    const min = (await x.s.db.query('SELECT round(extract(epoch FROM upload_expires_at - now()) / 60)::int AS m FROM net_scan_request WHERE id = $1', [n.id])).rows[0].m;
    expect(min).toBe(60);
    // Link verbraucht
    expect((await x.pub('POST', `/netscan/${uuidOf(url)}/start`)).status).toBe(410);
    expect((await x.pub('GET', `/netscan/${uuidOf(url)}`)).status).toBe(404);
    expect(await (await x.pub('GET', `/netscan/${uuidOf(url)}/start`)).text()).toContain('gilt nicht mehr');
    expect((await x.api.netscans.status(n.id)).url).toBeNull();
    expect(await code(x.api.netscans.send(n.id, 'copy'))).toMatch(/^conflict/);

    expect((await x.upload(url, 'b'.repeat(64))).status).toBe(403);
    expect((await x.upload(url, key, Buffer.from('quatsch'))).status).toBe(422);
    expect((await x.upload(url, key)).status).toBe(200);
    // Wiederholung nach Verbindungsabbruch: ok, aber kein zweites Ergebnis
    expect((await x.upload(url, key)).status).toBe(200);
    await x.tick();
    await x.tick();
    st = await x.api.netscans.status(n.id);
    expect(st).toMatchObject({ state: 'done', open: false, receipt: null, ticket: null });
    expect(st.log[0]!.text).toBe('Bericht erstellt: 20 Geräte, 13 Hinweise');
    expect((await x.s.db.query('SELECT count(*)::int AS n FROM net_scan')).rows[0].n).toBe(1);
    expect((await x.api.netscans.get(n.id)).state).toBe('done');
    expect(await code(x.api.netscans.newLink(n.id))).toMatch(/^conflict/);

    // Bericht: Business, Tag NetScan, nach Kunde filterbar
    const files = await x.api.files.list({ page: 1, pageSize: 50, filters: { linked: 'Geheim', tags: 'NetScan' } });
    expect(files.items.map((f) => [f.id, f.area])).toEqual([[st.report!.id, 'business']]);

    // Duplikat: nur Kontakt und Artikel, eigener Link
    const d = await x.api.netscans.duplicate(n.id);
    expect(d).toMatchObject({ contactId: x.contact.id, state: 'new', autoInvoice: false, finishedAt: null });
    const ds = await x.api.netscans.status(d.id);
    expect(ds).toMatchObject({ log: [], report: null, receipt: null });
    expect(ds.url).not.toBe(url);
  });

  it('Fristen: nie gestartet = abgelaufen ohne Ticket, nach dem Start eine Stunde, danach fehlerhaft mit einem Ticket; neuer Link sperrt den alten', async () => {
    const x = await setup();
    const a = await x.make();
    const url = (await x.api.netscans.send(a.id, 'copy')).url!;
    await x.s.db.query("UPDATE net_scan_request SET link_expires_at = now() - interval '1 minute' WHERE id = $1", [a.id]);
    expect((await x.pub('POST', `/netscan/${uuidOf(url)}/start`)).status).toBe(410);
    await x.tick();
    expect(await x.api.netscans.status(a.id)).toMatchObject({ state: 'expired', url: null, ticket: null, open: true });

    const next = (await x.api.netscans.newLink(a.id)).url!;
    expect(next).not.toBe(url);
    const key = await x.start(next);
    await x.s.db.query("UPDATE net_scan_request SET upload_expires_at = now() - interval '1 second' WHERE id = $1", [a.id]);
    expect((await x.upload(next, key)).status).toBe(403);
    await x.tick();
    let st = await x.api.netscans.status(a.id);
    expect(st.state).toBe('failed');
    expect(st.log[0]!.text).toContain('innert einer Stunde');
    const t = await x.api.tickets.get(st.ticket!.id);
    expect(JSON.stringify(t)).toContain('innert einer Stunde');
    // zweiter Fehler: kein zweites Ticket
    const third = (await x.api.netscans.newLink(a.id)).url!;
    const k3 = await x.start(third);
    await x.s.db.query("UPDATE net_scan_request SET upload_expires_at = now() - interval '1 second' WHERE id = $1", [a.id]);
    await x.tick();
    expect((await x.api.netscans.status(a.id)).ticket!.id).toBe(st.ticket!.id);
    // Schlüssel des alten Links nach einem neuen Link
    await x.api.netscans.newLink(a.id);
    expect((await x.upload(third, k3)).status).toBe(403);
    // Rückfall: ZIP von Hand
    st = await x.api.netscans.upload(a.id, new File([new Uint8Array(await x.zip())], 'x.zip'));
    await x.tick();
    expect((await x.api.netscans.status(a.id)).state).toBe('done');
  });

  it('Rechnung von Hand mit Ergebnis-Link: 14 Tage, Aufrufe im Verlauf ohne IP, danach nicht mehr abrufbar', async () => {
    const x = await setup();
    const n = await x.make({ articleId: ARTICLE, variantId: x.article });
    expect(await code(x.api.netscans.createReceipt(n.id))).toMatch(/^validation/);
    const url = (await x.api.netscans.send(n.id, 'copy')).url!;
    await x.upload(url, await x.start(url));
    await x.tick();
    const r = await x.api.netscans.createReceipt(n.id);
    expect(await code(x.api.netscans.createReceipt(n.id))).toMatch(/^conflict/);
    const receipt = await x.api.receipts.get(r.id);
    expect(receipt).toMatchObject({ status: 'draft', type: 'invoice', contactId: x.contact.id });
    expect(receipt.positions[0]).toMatchObject({ articleId: ARTICLE, variantId: x.article, quantity: 1 });
    const token = /netscan\/ergebnis\/([0-9a-f-]{36})/.exec(receipt.positions[0]!.note)![1]!;
    expect(receipt.positions[0]!.note).toMatch(/Abrufbar bis \d\d\.\d\d\.\d{4}/);
    const page = await x.pub('GET', `/netscan/ergebnis/${token}`);
    expect(page.status).toBe(200);
    expect(await page.text()).not.toContain('Geheim');
    const pdf = await x.pub('GET', `/netscan/ergebnis/${token}/pdf`);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(await pdf.text()).toBe('%PDF-1.4 bericht');
    await x.pub('GET', `/netscan/ergebnis/${token}/pdf`);
    const st = await x.api.netscans.status(n.id);
    expect(st.receipt!.id).toBe(r.id);
    expect(st.log.slice(0, 2).map((l) => l.text)).toEqual(['Ergebnis heruntergeladen (PDF)', 'Ergebnis geöffnet']);
    expect(JSON.stringify((await x.s.db.query('SELECT * FROM net_scan_event')).rows)).not.toContain('127.0.0.1');
    const days = (await x.s.db.query('SELECT round(extract(epoch FROM result_expires_at - now()) / 86400)::int AS d FROM net_scan_request WHERE id = $1', [n.id])).rows[0].d;
    expect([14, 15]).toContain(days);
    await x.s.db.query("UPDATE net_scan_request SET result_expires_at = now() - interval '1 second' WHERE id = $1", [n.id]);
    expect((await x.pub('GET', `/netscan/ergebnis/${token}`)).status).toBe(404);
    expect((await x.pub('GET', `/netscan/ergebnis/${token}/pdf`)).status).toBe(404);
    // Der Link des Skripts führt nie zum Ergebnis
    expect((await x.pub('GET', `/netscan/ergebnis/${uuidOf(url)}`)).status).toBe(404);
  });

  it('Rechnung automatisch: verschickt nach dem Bericht; ohne Postfach Entwurf und Ticket; unvollständiger Scan ohne Rechnung', async () => {
    const x = await setup();
    expect(await code(x.make({ autoInvoice: true }))).toContain('autoInvoice');
    const auto = { articleId: ARTICLE, variantId: x.article, autoInvoice: true };
    const scan = async (id: string, body?: Buffer) => {
      const url = (await x.api.netscans.send(id, 'copy')).url!;
      expect((await x.upload(url, await x.start(url), body)).status).toBe(200);
      await x.tick();
      return x.api.netscans.status(id);
    };
    const a = await x.make(auto);
    let st = await scan(a.id);
    expect(st.state).toBe('failed');
    expect(st.report).not.toBeNull();
    expect((await x.api.receipts.get(st.receipt!.id)).status).toBe('draft');
    expect(st.ticket).not.toBeNull();

    await x.mailbox();
    // Betrag 0 (kostenlos) wird genauso verschickt
    await x.s.db.query('UPDATE article_variant SET sales_price = 0 WHERE id = $1', [x.article]);
    const b = await x.make(auto);
    st = await scan(b.id);
    expect(st).toMatchObject({ state: 'done', ticket: null });
    expect((await x.api.receipts.get(st.receipt!.id)).status).toBe('sent');
    // 9-Uhr-Regel (Regel 151): vor 9:00 wartet die E-Mail bis 9:00, sonst geht sie sofort
    const due = (await x.s.db.query("SELECT to_char(available_at AT TIME ZONE 'Europe/Zurich', 'HH24:MI') AS at, available_at <= now() AS sofort FROM receipt_delivery WHERE receipt_id = $1", [st.receipt!.id])).rows[0];
    expect(due.sofort ? due.at >= '09:00' : due.at === '09:00').toBe(true);
    const sent: MailMessage[] = [];
    await runDeliveryTick(x.s.db, new KeyRing(x.s.config.instanceKey), { now: new Date(Date.now() + 12 * 3_600_000), storageDir: x.s.config.storageDir, config: x.s.config, transport: async (_c, m) => (sent.push(m!), { messageId: 'x', response: '250 ok' }) });
    expect(sent.map((m) => m.to)).toEqual(['info@kunde.example']);
    await x.tick();
    expect((await x.api.netscans.status(b.id)).log[0]!.text).toBe('Rechnung per E-Mail an info@kunde.example verschickt');

    const leer = await x.zip(new TextEncoder().encode(JSON.stringify({ ...JSON.parse(INVENTUR.toString()), geraete: [] })));
    st = await scan((await x.make(auto)).id, leer);
    expect(st).toMatchObject({ state: 'failed', receipt: null });
    expect(st.log[0]!.text).toContain('Scan unvollständig');
    expect(st.ticket).not.toBeNull();
  });

  it('Bericht scheitert: Status, Verlauf, Ticket; Grenzen beim Entpacken; nur Administration', async () => {
    const x = await setup();
    netscanHooks.pdf = async () => {
      throw new ApiError('unavailable', 'PDF kann nicht erstellt werden.');
    };
    const n = await x.make();
    const url = (await x.api.netscans.send(n.id, 'copy')).url!;
    const key = await x.start(url);
    // Zip-Bombe: 40 MB Nullen
    expect((await x.upload(url, key, await x.zip(new Uint8Array(40 * 1024 * 1024)))).status).toBeGreaterThanOrEqual(400);
    expect((await x.upload(url, key)).status).toBe(200);
    await x.tick();
    const st = await x.api.netscans.status(n.id);
    expect(st).toMatchObject({ state: 'failed', open: true, report: null });
    expect(st.log[0]!.text).toContain('Bericht nicht erstellt: PDF kann nicht erstellt werden');
    expect(st.ticket).not.toBeNull();

    for (const role of ['member', 'readonly'] as const) {
      const m = new Client(x.s.url);
      await m.login(role);
      const api = m.api();
      expect((await api.netscans.list({ page: 1, pageSize: 10 })).items).toEqual([]);
      expect(await code(api.netscans.get(n.id))).not.toBe('ok');
      expect(await code(api.netscans.status(n.id))).toMatch(/^forbidden/);
      expect(await code(api.netscans.targets(x.contact.id))).toMatch(/^forbidden/);
      expect(await code(api.netscans.newLink(n.id))).toMatch(/^forbidden/);
      expect(await code(api.netscans.save({ data: { contactId: x.contact.id, articleId: null, variantId: null, autoInvoice: false, responsibleUserId: null, notes: [] } }))).toMatch(/^forbidden/);
    }
    expect((await x.pub('GET', '/netscan/../api/v1/netscans')).status).toBe(401);
    expect((await x.pub('GET', `/netscan/${crypto.randomUUID()}`)).status).toBe(404);
  });

  it('zeigt in der Liste Kontakt und Artikel mit Nummer, Name und Variante; beide filtern, sortieren und durchsuchen sie', async () => {
    const x = await setup();
    const one = (await x.s.db.query('SELECT a.title, v.id::text, v.number FROM article a JOIN article_variant v ON v.article_id = a.id WHERE a.id = $1 ORDER BY v.position LIMIT 1', [ARTICLE])).rows[0];
    await x.make();
    const billed = await x.make({ articleId: ARTICLE, variantId: one.id });
    const list = async (filters: Record<string, string>, search = '') => (await x.api.netscans.list({ page: 1, pageSize: 10, filters, search, sort: { field: 'article', direction: 'asc' } })).items.map((n) => n.id);
    const label = `${one.number} · ${one.title}`;
    expect(billed.article).toBe(label);
    expect(await list({ article: label })).toEqual([billed.id]);
    expect(await list({ article: one.number })).toEqual([billed.id]);
    expect(await list({}, one.title)).toEqual([billed.id]);
    expect(await list({ customer: 'Geheim' })).toHaveLength(2);
    expect(await list({ customer: 'Andere' })).toEqual([]);
    // zweite Variante: Die Bezeichnung steht dabei
    const second = (await x.s.db.query("INSERT INTO article_variant (id, article_id, position, is_default, number, name, status) VALUES (gen_random_uuid(), $1, 9, false, 'X-2', 'Gross', 'available') RETURNING id::text", [ARTICLE])).rows[0].id;
    expect((await x.make({ articleId: ARTICLE, variantId: second })).article).toBe(`X-2 · ${one.title} · Gross`);
  });
});
