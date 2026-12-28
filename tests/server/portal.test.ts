import { emptyContactInput, type CmxApi, type CommunicationChannel, type Contact, type ContactInput, type Receipt } from '@cmx/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PORTAL_COOKIE, portalHooks, resetPortalLimits } from '../../apps/server/src/routes/portal';
import { Client, startServer, type TestServer } from './helpers';

/** Kundenportal (Regel 152): Trennung der Kunden, Anmeldelinks, Missbrauch der Mail-Anforderung */
const PORTAL = 'https://portal.example.test';
let mails: { to: string; subject: string; text: string }[] = [];
beforeEach(() => {
  mails = [];
  resetPortalLimits();
  portalHooks.transport = async (_cfg, m) => (mails.push({ to: String(m!.to), subject: m!.subject, text: m!.text }), { messageId: '', response: '' }) as never;
});
afterEach(() => {
  portalHooks.transport = undefined;
});

const mail = (value: string, portal = true): CommunicationChannel => ({ id: crypto.randomUUID(), type: 'email', value, isDefault: false, label: 'Geschäftlich', portal });
const firm = (companyName: string, o: Partial<ContactInput> = {}): ContactInput => ({ ...emptyContactInput(null, 'organization'), companyName, ...o });
const person = (channels: CommunicationChannel[]) => ({ id: crypto.randomUUID(), isDefault: true, salutationId: null, firstName: 'Petra', lastName: 'Muster', jobTitle: '', department: '', role: '', greeting: '', birthday: null, label: '', channels });
const change = async (api: CmxApi, id: string, f: (c: Contact) => Partial<ContactInput>) => {
  const c = await api.contacts.get(id);
  const { id: _i, version, createdAt: _a, updatedAt: _b, ...data } = c as Contact & Record<string, unknown>;
  return api.contacts.save({ id, expectedVersion: version, data: { ...(data as unknown as ContactInput), ...f(c) } });
};
async function invoice(api: CmxApi, contactId: string, price: number, o: Record<string, unknown> = {}): Promise<Receipt> {
  const base = await api.receipts.get('00000000-0005-4000-8000-000000000002');
  const { id: _i, version: _v, ...rest } = base;
  const position = { ...base.positions.find((p) => p.articleId)!, id: crypto.randomUUID(), quantity: 1, unitPrice: price, discountPercent: 0, discountAmount: null, vatPercent: 0, timeEntryId: null, taskId: null };
  return api.receipts.save({ data: { ...rest, contactId, area: 'sales', type: 'invoice', origin: 'created', status: 'sent', number: '', subject: 'Wartung', billingAddressId: null, projectId: null, currency: 'CHF', vatIncluded: false, manualAmount: null, partialPayments: [], fileIds: [], notes: [], receiptDate: '2026-03-10', dueDate: '2026-04-09', servicePeriod: '2026-03', serviceFrom: null, serviceTo: null, filingYear: null, positions: [position], ...o } as never });
}

/** Gast am Portal: eigene Cookies, gesendet wird wie von einem Browser-Formular */
class Guest {
  c: Client;
  constructor(readonly s: TestServer) {
    this.c = new Client(s.url, PORTAL);
  }
  get = (path: string) => this.c.fetch(`${this.s.url}/api/v1/portal${path}`, { redirect: 'manual' });
  text = async (path: string) => (await this.get(path)).text();
  post = (path: string, body: Record<string, string> = {}, headers: Record<string, string> = {}) =>
    this.c.fetch(`${this.s.url}/api/v1/portal${path}`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(body).toString() });
  ask = async (email: string) => {
    const r = await this.post('/anmelden', { email });
    const body = await r.text();
    await portalHooks.idle();
    return { status: r.status, body };
  };
  login = async (email: string) => {
    await this.ask(email);
    return this.post(`/anmelden/${link(mails.at(-1)!.text)}`);
  };
}
const link = (text: string) => /https:\/\/portal\.example\.test\/anmelden\/([0-9a-f-]{36})\n/.exec(text)![1]!;

async function setup() {
  const s = await startServer({ portalOrigin: PORTAL });
  const c = new Client(s.url);
  await c.login('admin');
  const api = c.api();
  await api.senders.save(null, { name: 'Büro', fromName: 'Büro', fromAddress: 'info@example.ch', smtpHost: 'smtp.example.invalid', smtpPort: 587, smtpTls: 'starttls', smtpUser: 'info', password: 'x', expectedVersion: 0 } as never);
  const a = await api.contacts.save({ data: firm('Alpha AG', { persons: [person([mail('Petra@Alpha.example'), mail('ohne@alpha.example', false)])] }) });
  const b = await api.contacts.save({ data: firm('Beta GmbH', { channels: [mail('info@beta.example')] }) });
  const ra = await invoice(api, a.id, 111);
  const rb = await invoice(api, b.id, 222);
  return { s, api, a, b, ra, rb };
}

describe('Kundenportal: Anmeldung', () => {
  it('unbekannte, nicht freigeschaltete und bekannte Adresse: genau dieselbe Antwort, E-Mail nur an die freigeschaltete', async () => {
    const { s } = await setup();
    const g = new Guest(s);
    const answers = [];
    for (const e of ['niemand@fremd.example', 'ohne@alpha.example', ' PETRA@alpha.example ']) answers.push(await g.ask(e));
    expect(answers[0]!.status).toBe(200);
    expect(answers[1]).toEqual(answers[0]);
    expect(answers[2]).toEqual(answers[0]);
    expect(mails.map((m) => m.to)).toEqual(['petra@alpha.example']);
    expect(await g.ask('kein-at')).toMatchObject({ status: 422 });
    expect(await g.ask('a@b.ch\nBcc: x@y.ch')).toMatchObject({ status: 422 });
    expect(mails).toHaveLength(1);
  });

  it('Link: jedes Mal neu, Öffnen verbraucht ihn nicht, einlösen genau einmal, danach 30 Tage angemeldet', async () => {
    const { s, ra } = await setup();
    const g = new Guest(s);
    await g.ask('petra@alpha.example');
    await g.ask('petra@alpha.example');
    const [t1, t2] = mails.map((m) => link(m.text));
    expect(t1).not.toBe(t2);
    // Virenscanner und Vorschau öffnen den Link: noch keine Anmeldung, der Link bleibt gültig
    for (let i = 0; i < 3; i++) expect((await new Guest(s).get(`/anmelden/${t2}`)).status).toBe(200);
    const res = await g.post(`/anmelden/${t2}`);
    expect(res.status).toBe(303);
    const set = res.headers.get('set-cookie')!;
    expect(set).toMatch(/^cmx_portal=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=2592000/);
    expect(await g.text('/')).toContain(ra.number);
    // zweites Einlösen und der ältere Link: aus
    for (const t of [t1, t2]) {
      const other = new Guest(s);
      expect((await other.post(`/anmelden/${t}`)).status, t).toBe(410);
      expect(other.c.jar.has(PORTAL_COOKIE)).toBe(false);
    }
    // gleichzeitig eingelöst: nur einer gewinnt
    await g.ask('petra@alpha.example');
    const t3 = link(mails.at(-1)!.text);
    const both = await Promise.all([1, 2, 3, 4].map(() => new Guest(s).post(`/anmelden/${t3}`)));
    expect(both.map((r) => r.status).sort()).toEqual([303, 410, 410, 410]);
    // in der Datenbank stehen nur Prüfsummen
    const db = JSON.stringify((await s.db.query("SELECT encode(hash, 'escape') AS h, email FROM portal_session")).rows);
    expect(db).not.toContain(g.c.jar.get(PORTAL_COOKIE)!);
  });

  it('abgelaufener Link, abgelaufene Sitzung, erfundener Link und Abmelden', async () => {
    const { s, ra } = await setup();
    const g = new Guest(s);
    await g.ask('petra@alpha.example');
    const left = (await s.db.query('SELECT extract(epoch FROM expires_at - now())::int AS s FROM portal_token')).rows[0].s;
    expect(left).toBeGreaterThan(29 * 60 - 5);
    expect(left).toBeLessThanOrEqual(30 * 60);
    await s.db.query("UPDATE portal_token SET expires_at = now() - interval '1 second'");
    expect((await g.post(`/anmelden/${link(mails[0]!.text)}`)).status).toBe(410);
    expect((await g.post(`/anmelden/${crypto.randomUUID()}`)).status).toBe(410);
    expect((await g.post('/anmelden/quatsch')).status).toBe(410);

    await g.login('petra@alpha.example');
    expect(await g.text('/')).toContain(ra.number);
    await s.db.query("UPDATE portal_session SET expires_at = now() - interval '1 second'");
    expect(await g.text('/')).not.toContain(ra.number);

    await g.login('petra@alpha.example');
    const old = g.c.jar.get(PORTAL_COOKIE)!;
    await g.post('/abmelden');
    expect(g.c.jar.has(PORTAL_COOKIE)).toBe(false);
    g.c.jar.set(PORTAL_COOKIE, old);
    expect(await g.text('/')).not.toContain(ra.number);
    expect((await g.get(`/rechnung/${ra.id}`)).status).toBe(303);
  });

  it('Missbrauch: Bremse je Postfach und je Verbindung, fremde Herkunft abgelehnt', async () => {
    const { s } = await setup();
    const g = new Guest(s);
    const first = await g.ask('petra@alpha.example');
    for (let i = 0; i < 5; i++) expect(await g.ask('petra@alpha.example')).toEqual(first); // verrät die Bremse nicht
    expect(mails).toHaveLength(3);
    const st = [];
    for (let i = 0; i < 6; i++) st.push((await g.ask(`x${i}@fremd.example`)).status);
    expect(st).toEqual([200, 200, 200, 200, 429, 429]);
    resetPortalLimits();
    const codes = [];
    for (let i = 0; i < 31; i++) codes.push((await g.post(`/anmelden/${crypto.randomUUID()}`)).status);
    expect(codes.slice(0, 30).every((c) => c === 410)).toBe(true);
    expect(codes[30]).toBe(429);

    resetPortalLimits();
    mails = [];
    const evil = new Client(s.url, 'https://boese.example');
    const r = await evil.fetch(`${s.url}/api/v1/portal/anmelden`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'email=petra%40alpha.example' });
    expect(r.status).toBe(403);
    await portalHooks.idle();
    expect(mails).toHaveLength(0);
    // zu grosse Anfrage
    expect((await g.post('/anmelden', { email: 'a'.repeat(20_000) })).status).not.toBe(200);
  });

  it('speichert keine IP-Adresse; ohne Versandkonto erfährt es die Administration, der Gast nicht', async () => {
    const { s } = await setup();
    const cols = (await s.db.query("SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_name LIKE 'portal\\_%'")).rows;
    expect(cols.map((c) => c.column_name).sort()).toEqual(['created_at', 'created_at', 'email', 'email', 'expires_at', 'expires_at', 'hash', 'hash']);
    const g = new Guest(s);
    const ok = await g.ask('petra@alpha.example');
    portalHooks.transport = async () => {
      throw new Error('SMTP nicht erreichbar');
    };
    expect(await g.ask('petra@alpha.example')).toEqual(ok);
    expect((await s.db.query("SELECT count(*)::int AS n FROM notification WHERE title LIKE 'Kundenportal%'")).rows[0].n).toBeGreaterThan(0);
  });
});

describe('Kundenportal: Trennung der Kunden', () => {
  it('jeder sieht nur die eigenen Rechnungen, auch mit bekannter Kennung der fremden', async () => {
    const { s, a, b, ra, rb } = await setup();
    const g = new Guest(s);
    await g.login('petra@alpha.example');
    const list = await g.text('/');
    expect(list).toContain('Alpha AG');
    expect(list).toContain(ra.number);
    expect(list).toContain('CHF 111.00');
    for (const x of [rb.number, 'Beta', '222.00', rb.id, 'info@beta']) expect(list, x).not.toContain(x);
    for (const p of [`/rechnung/${rb.id}`, `/rechnung/${rb.id}/pdf`, `/firma/${b.id}`, `/rechnung/${crypto.randomUUID()}`, '/rechnung/x', '/firma/x']) {
      const r = await g.get(p);
      expect(r.status, p).toBe(404);
      const t = await r.text();
      for (const x of [rb.number, 'Beta']) expect(t, p).not.toContain(x);
    }
    const own = await g.get(`/rechnung/${ra.id}`);
    expect(own.status).toBe(200);
    expect(own.headers.get('content-type')).toBe('application/pdf');
    expect(own.headers.get('cache-control')).toContain('no-store');
    expect(own.headers.get('content-disposition')).toMatch(/^inline; .*\.pdf"$/);
    expect(Buffer.from(await own.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');
    expect((await g.get(`/rechnung/${ra.id}/pdf`)).headers.get('content-disposition')).toMatch(/^attachment; /);
    expect((await g.get(`/firma/${a.id}`)).status).toBe(200);
    // Aufrufe: Ansehen und Herunterladen der eigenen Rechnung, nur mit Datum und Uhrzeit; abgewiesene zählen nicht
    const views = (await s.db.query('SELECT * FROM receipt_view')).rows;
    expect(views.map((v) => v.receipt_id)).toEqual([ra.id, ra.id]);
    expect(Object.keys(views[0]).filter((k) => !['id', 'receipt_id', 'viewed_at'].includes(k))).toEqual([]);
    // ohne Anmeldung: nur die Anmeldeseite
    const anon = new Guest(s);
    for (const p of [`/rechnung/${ra.id}`, `/rechnung/${ra.id}/pdf`, `/firma/${a.id}`]) expect((await anon.get(p)).status, p).toBe(303);
    expect(await anon.text('/')).not.toContain(ra.number);
  });

  it('Portal-Anmeldung öffnet CMX One nicht und umgekehrt', async () => {
    const { s, ra } = await setup();
    const g = new Guest(s);
    await g.login('petra@alpha.example');
    for (const p of ['/api/v1/contacts', '/api/v1/receipts', `/api/v1/receipts/${ra.id}`]) expect((await g.c.fetch(`${s.url}${p}`)).status, p).toBe(401);
    const staff = new Client(s.url);
    await staff.login('admin');
    expect((await staff.fetch(`${s.url}/api/v1/portal/rechnung/${ra.id}`, { redirect: 'manual' })).status).toBe(303);
  });

  it('nicht sichtbar: Entwurf, storniert, Einkauf, andere Belegart, gelöscht, noch eingeplanter Versand', async () => {
    const { s, api, a, ra } = await setup();
    const hidden = {
      entwurf: await invoice(api, a.id, 1, { status: 'draft' }),
      storniert: await invoice(api, a.id, 2),
      offerte: await invoice(api, a.id, 3, { type: 'quote' }),
      einkauf: await invoice(api, a.id, 4, { area: 'purchase', origin: 'received', status: 'accepted' }),
      geloescht: await invoice(api, a.id, 5),
      geplant: await invoice(api, a.id, 6),
    };
    await s.db.query("UPDATE receipt SET status = 'cancelled' WHERE id = $1", [hidden.storniert.id]);
    await s.db.query('UPDATE receipt SET deleted_at = now() WHERE id = $1', [hidden.geloescht.id]);
    const uid = (await s.db.query("SELECT id::text FROM app_user WHERE role = 'admin' LIMIT 1")).rows[0].id;
    await s.db.query(
      `INSERT INTO receipt_delivery (id, user_id, receipt_id, receipt_version, request_id, fingerprint, settings_version, recipient, subject, body, pdf_name, pdf_bytes, pdf_sha256, message_id, available_at)
       VALUES (gen_random_uuid(), $1, $2, 1, 'portal:1', repeat('a', 64), 1, 'kunde@example.ch', 'Rechnung', 'Text', 'r.pdf', 'x', repeat('a', 64), '<a@b>', now() + interval '1 day')`,
      [uid, hidden.geplant.id],
    );
    const g = new Guest(s);
    await g.login('petra@alpha.example');
    const list = await g.text('/');
    expect(list.match(/class="no"/g)).toHaveLength(1);
    expect(list).toContain(ra.id);
    for (const [k, r] of Object.entries(hidden)) {
      expect(list, k).not.toContain(r.id);
      expect((await g.get(`/rechnung/${r.id}`)).status, k).toBe(404);
    }
    // nach dem Versand erscheint die eingeplante
    await s.db.query("UPDATE receipt_delivery SET state = 'accepted'");
    expect(await g.text('/')).toContain(hidden.geplant.id);
  });

  it('Ausschalten, Adresse ändern oder Kontakt löschen beendet den Zugang sofort; alte Links und Sitzungen bleiben tot', async () => {
    const { s, api, a, ra } = await setup();
    const g = new Guest(s);
    const off = (portal: boolean, value?: string) => change(api, a.id, (c) => ({ persons: c.persons.map((p) => ({ ...p, channels: p.channels.map((ch, i) => (i === 0 ? { ...ch, portal, value: value ?? ch.value } : ch)) })) }));
    await g.login('petra@alpha.example');
    await g.ask('petra@alpha.example');
    const open = link(mails.at(-1)!.text);
    await off(false);
    expect((await g.get(`/rechnung/${ra.id}`)).status).toBe(303);
    expect(await g.text('/')).not.toContain(ra.number);
    expect((await new Guest(s).post(`/anmelden/${open}`)).status).toBe(410);
    await off(true);
    expect(await g.text('/')).not.toContain(ra.number); // die alte Sitzung lebt nicht wieder auf

    resetPortalLimits();
    await g.login('petra@alpha.example');
    expect(await g.text('/')).toContain(ra.number);
    await off(true, 'neu@alpha.example');
    expect((await g.get(`/rechnung/${ra.id}`)).status).toBe(303);

    resetPortalLimits();
    await g.login('neu@alpha.example');
    expect(await g.text('/')).toContain(ra.number);
    await api.contacts.remove(a.id, (await api.contacts.get(a.id)).version);
    expect((await g.get(`/rechnung/${ra.id}`)).status).toBe(303);
  });

  it('eine Adresse bei zwei Firmen: Firma wählen, je nur deren Rechnungen; eine davon entzogen', async () => {
    const { s, api, a, b, ra, rb } = await setup();
    await change(api, b.id, (c) => ({ channels: [...c.channels, mail('petra@alpha.example')] }));
    const g = new Guest(s);
    await g.login('petra@alpha.example');
    const choose = await g.text('/');
    for (const x of ['Alpha AG', 'Beta GmbH', `/firma/${a.id}`, `/firma/${b.id}`]) expect(choose, x).toContain(x);
    for (const x of [ra.number, rb.number]) expect(choose, x).not.toContain(x);
    const only = await g.text(`/firma/${b.id}`);
    expect(only).toContain(rb.id);
    expect(only).not.toContain(ra.id);
    await change(api, b.id, (c) => ({ channels: c.channels.map((ch) => ({ ...ch, portal: false })) }));
    expect((await g.get(`/firma/${b.id}`)).status).toBe(404);
    expect((await g.get(`/rechnung/${rb.id}`)).status).toBe(404);
    expect(await g.text('/')).toContain(ra.id);
  });

  it('Kontakt: nur ausgefüllte E-Mail-Adressen, Kopie ohne Zugang, eigene Firma nie', async () => {
    const { s, api, a } = await setup();
    const c = await api.contacts.save({ data: firm('Gamma', { channels: [{ ...mail('044 555 01 02'), type: 'phone' }, mail(''), { ...mail('alt@gamma.example'), portal: undefined }] }) });
    expect(c.channels.map((x) => x.portal)).toEqual([false, false, false]);
    const copy = await api.contacts.duplicate(a.id);
    expect([...copy.channels, ...copy.persons.flatMap((p) => p.channels)].some((x) => x.portal)).toBe(false);
    await s.db.query("UPDATE contact SET is_own_company = false; ");
    await s.db.query('UPDATE contact SET is_own_company = true WHERE id = $1', [a.id]);
    await new Guest(s).ask('petra@alpha.example');
    expect(mails).toHaveLength(0);
  });

  it('Namen aus dem Kontakt landen nicht als HTML auf der Seite', async () => {
    const { s, api, a } = await setup();
    await change(api, a.id, () => ({ companyName: '<img src=x onerror=alert(1)>' }));
    const g = new Guest(s);
    await g.login('petra@alpha.example');
    const r = await g.get('/');
    expect(r.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(await r.text()).not.toContain('<img src=x');
  });
});
