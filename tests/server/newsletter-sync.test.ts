import { afterEach, describe, expect, it } from 'vitest';
import type { Contact } from '@cmx/contracts';
import { listmonkClient, listmonkHooks } from '../../apps/server/src/newsletter/listmonk';
import { cleanNewsletterSamples, runNewsletterSync } from '../../apps/server/src/newsletter/sync';
import { Client, startServer } from './helpers';

type Row = Record<string, unknown> & { id: number };
const T0 = '2026-12-20T08:00:00.000Z';
const later = () => new Date(Date.now() + 60_000).toISOString();

/** Nachgestelltes Listmonk mit genau den Beispieldaten, die `listmonk --install` (6.2.0) anlegt */
function fakeListmonk(opts: { samples?: boolean } = {}) {
  const at = { created_at: T0, updated_at: T0 };
  const list = (id: number, name: string, type: string, optin: string, tags: string[] = []): Row => ({ id, name, type, optin, status: 'active', tags, description: '', ...at });
  const on = (l: Row, status = 'unconfirmed', when = T0) => ({ id: l.id, name: l.name, subscription_status: status, subscription_created_at: when, subscription_updated_at: when });
  const db = { subscribers: [] as Row[], lists: [] as Row[], campaigns: [] as Row[], templates: [] as Row[] };
  if (opts.samples) {
    const [a, b] = [list(1, 'Default list', 'private', 'single', ['test']), list(2, 'Opt-in list', 'public', 'double', ['test'])];
    db.lists.push(a, b);
    db.subscribers.push(
      { id: 1, email: 'john@example.com', name: 'John Doe', status: 'enabled', attribs: { type: 'known', good: true, city: 'Bengaluru' }, lists: [on(a)], ...at },
      { id: 2, email: 'anon@example.com', name: 'Anon Doe', status: 'enabled', attribs: { type: 'unknown', good: true, city: 'Bengaluru' }, lists: [on(b)], ...at },
    );
    db.campaigns.push({ id: 1, name: 'Test campaign', subject: 'Welcome to listmonk', from_email: 'No Reply <noreply@yoursite.com>', status: 'draft', sent: 0, started_at: null, send_at: null, tags: ['test-campaign'], lists: [{ id: 1, name: 'Default list' }], template_id: 1, ...at });
    db.templates.push(
      { id: 1, name: 'Default campaign template', type: 'campaign', is_default: true, ...at },
      { id: 2, name: 'Default archive template', type: 'campaign', is_default: false, ...at },
      { id: 3, name: 'Sample transactional template', type: 'tx', is_default: false, ...at },
      { id: 4, name: 'Sample visual template', type: 'campaign_visual', is_default: false, ...at },
    );
  }
  listmonkHooks.fetch = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const [, , what, id] = u.pathname.split('/') as [string, string, keyof typeof db, string | undefined];
    let data: unknown = true;
    if (init.method === 'DELETE') db[what] = db[what].filter((x) => x.id !== Number(id));
    else if (init.method === 'PATCH') Object.assign(db.subscribers.find((x) => x.id === Number(id))!, JSON.parse(String(init.body)));
    else if (what === 'templates') data = db.templates;
    else {
      const inList = /list_id = (\d+)/.exec(u.searchParams.get('query') ?? '');
      const rows = inList ? db.subscribers.filter((s) => (s.lists as Row[]).some((l) => l.id === Number(inList[1]))) : db[what];
      data = { results: rows, total: rows.length };
    }
    return new Response(JSON.stringify({ data }), { status: 200 });
  }) as unknown as typeof fetch;
  const names = () => Object.fromEntries(Object.entries(db).map(([k, v]) => [k, v.map((x) => x.name)]));
  return { db, list, on, names, client: listmonkClient({ url: 'http://listmonk.test', user: 'cmx', token: 'x' } as never) };
}

async function setup(samples = false) {
  const s = await startServer();
  const c = new Client(s.url);
  await c.login();
  const lm = fakeListmonk({ samples });
  const logs: string[] = [];
  const sync = async () => {
    const r = await runNewsletterSync(s.db, lm.client, (m) => logs.push(m));
    expect(logs).toEqual([]);
    return r;
  };
  const byMail = async (email: string) =>
    (await s.db.query("SELECT c.id, c.version FROM contact c JOIN contact_person p ON p.contact_id = c.id JOIN communication_channel ch ON ch.contact_person_id = p.id WHERE ch.value = $1 AND c.deleted_at IS NULL", [email])).rows as { id: string; version: number }[];
  return { s, api: c.api(), lm, sync, byMail, clean: () => cleanNewsletterSamples(s.db, lm.client) };
}
/** so wie CMX bis 1.0.71: Beispiel-Abonnenten werden zu Kontakten (Name kurz verändert, damit der Abgleich sie nicht erkennt) */
async function importSamples(x: Awaited<ReturnType<typeof setup>>) {
  const names = x.lm.db.subscribers.map((s) => s.name);
  x.lm.db.subscribers.forEach((s) => (s.attribs = { ...(s.attribs as object), tmp: 1 }));
  expect((await x.sync()).created).toBe(2);
  x.lm.db.subscribers.forEach((s, i) => {
    const { tmp: _t, ...a } = s.attribs as Record<string, unknown>;
    Object.assign(s, { attribs: a, name: names[i] });
  });
}

afterEach(() => {
  delete listmonkHooks.fetch;
});

/** Newsletter-Abgleich (Regel 60): Selbstanmeldung wird Kontakt (Person mit E-Mail beim Ansprechpartner). */
describe('Newsletter-Abgleich', () => {
  const signUp = (x: Awaited<ReturnType<typeof setup>>, email = 'neu.abo@example.ch') => {
    const news = x.lm.list(7, 'News', 'public', 'double');
    x.lm.db.lists.push(news);
    const sub: Row = { id: 9, email, name: 'Erika Muster', status: 'enabled', attribs: {}, lists: [x.lm.on(news, 'confirmed')] };
    x.lm.db.subscribers.push(sub);
    return { sub, news };
  };

  it('legt für eine Selbstanmeldung eine Person an und verknüpft sie in Listmonk', async () => {
    const x = await setup();
    const { sub } = signUp(x);
    expect((await x.sync()).created).toBe(1);
    const id = (sub.attribs as { cmx_contact_id: string }).cmx_contact_id;
    const contact = (await x.api.contacts.get(id)) as Contact;
    expect(contact).toMatchObject({ kind: 'person', firstName: 'Erika', lastName: 'Muster', channels: [] });
    expect(contact.persons[0]?.channels[0]?.value).toBe('neu.abo@example.ch');
  });

  it('gelöschter Kontakt kommt nicht wieder, weder aus dem Papierkorb noch nach dem endgültigen Löschen; eine neue Anmeldung schon', async () => {
    const x = await setup();
    const { sub, news } = signUp(x);
    await x.sync();
    const [c] = await x.byMail('neu.abo@example.ch');
    await x.api.contacts.remove(c!.id, c!.version);
    expect((await x.sync()).created).toBe(0);
    // auch ohne Verknüpfung in Listmonk zählt die E-Mail des gelöschten Kontakts
    const linked = sub.attribs;
    sub.attribs = {};
    expect((await x.sync()).created).toBe(0);
    sub.attribs = linked;
    // endgültig gelöscht: es zählt der Löschvermerk im Protokoll
    await x.s.db.query('DELETE FROM contact WHERE id = $1', [c!.id]);
    expect((await x.sync()).created).toBe(0);
    expect(await x.byMail('neu.abo@example.ch')).toEqual([]);
    expect(x.lm.db.subscribers).toHaveLength(1); // der Abonnent selbst bleibt
    // meldet sich nach dem Löschen neu an
    sub.lists = [x.lm.on(news, 'confirmed', later())];
    expect((await x.sync()).created).toBe(1);
    expect(await x.byMail('neu.abo@example.ch')).toHaveLength(1);
  });
});

/** Regel 143 (Reiny 27.12.2026): «Warum werden immer die Kontakte Doe eingetragen?» */
describe('Beispieldaten von Listmonk', () => {
  const EMPTY = { subscribers: [], lists: [], campaigns: [], templates: ['Default campaign template', 'Default archive template'] };

  it('neue Installation: aus John Doe und Anon Doe werden nie Kontakte, die Beispieldaten verschwinden', async () => {
    const x = await setup(true);
    expect((await x.sync()).created).toBe(0);
    expect(await x.clean()).toHaveLength(7);
    expect(x.lm.names()).toEqual(EMPTY);
    expect(await x.clean()).toEqual([]);
  });

  it('bestehende Installation: die daraus entstandenen Kontakte kommen in den Papierkorb, auch wenn einer schon gelöscht war', async () => {
    const x = await setup(true);
    await importSamples(x);
    const [john] = await x.byMail('john@example.com');
    await x.api.contacts.remove(john!.id, john!.version);
    await x.clean();
    expect(x.lm.names()).toEqual(EMPTY);
    expect([...(await x.byMail('john@example.com')), ...(await x.byMail('anon@example.com'))]).toEqual([]);
    expect((await x.sync()).created).toBe(0);
  });

  it('Bearbeitetes und Benutztes bleibt', async () => {
    const x = await setup(true);
    await importSamples(x);
    const [john] = await x.byMail('john@example.com');
    const [anon] = await x.byMail('anon@example.com');
    await x.s.db.query('UPDATE contact SET version = version + 1 WHERE id = $1', [john!.id]); // bearbeitet
    await x.s.db.query("INSERT INTO ticket (id, subject, status, priority, contact_id) VALUES (gen_random_uuid(), 'Frage', 'open', 'normal', $1)", [anon!.id]); // benutzt
    x.lm.db.campaigns[0]!.subject = 'Unser erster Newsletter';
    x.lm.db.templates[3]!.updated_at = later();
    await x.clean();
    expect(await x.byMail('john@example.com')).toHaveLength(1);
    expect(await x.byMail('anon@example.com')).toHaveLength(1);
    expect(x.lm.names()).toEqual({ subscribers: ['John Doe', 'Anon Doe'], lists: ['Default list', 'Opt-in list'], campaigns: ['Test campaign'], templates: ['Default campaign template', 'Default archive template', 'Sample visual template'] });
  });

  it('eine Beispielliste mit echtem Empfänger bleibt, der Empfänger auch', async () => {
    const x = await setup(true);
    const l = x.lm.db.lists[1]!;
    x.lm.db.subscribers.push({ id: 5, email: 'echt@example.ch', name: 'Echte Person', status: 'enabled', attribs: {}, lists: [x.lm.on(l, 'unsubscribed')] });
    await x.clean();
    expect(x.lm.names()).toMatchObject({ subscribers: ['Echte Person'], lists: ['Opt-in list'] });
  });
});
