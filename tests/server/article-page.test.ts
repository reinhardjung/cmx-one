import type { Article, ArticleInput, CmxApi } from '@cmx/contracts';
import { sid } from '@cmx/fixtures';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { helpStamp, resetArticlePageLimits } from '../../apps/server/src/routes/article-pages';
import { Client, ORIGIN, startServer, type TestServer } from './helpers';

/** Kundenseite und QR-Aufkleber zu Artikeln und Geräten (Regel 148) */
const PDF = (n: string) => new File([`%PDF-1.4 ${n}`], n, { type: 'application/pdf' });
/** wie Kunden: ohne Anmeldung */
const open = (s: TestServer, path: string, init?: RequestInit) => fetch(`${s.url}${path}`, { redirect: 'manual', ...init });
const post = (s: TestServer, path: string, f: Record<string, string>, headers: Record<string, string> = {}) =>
  open(s, path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: ORIGIN, ...headers }, body: new URLSearchParams(f).toString() });
const cookies = (c: Client) => [...c.jar].map(([k, v]) => `${k}=${v}`).join('; ');
const old = () => helpStamp(Date.now() - 10_000);
const HELP = { name: 'Berta Beispiel', email: 'berta@kunde.example', phone: '044 555 01 02', message: 'Das WLAN geht nicht.', _falle: '' };

async function edit(api: CmxApi, id: string, o: Partial<ArticleInput>): Promise<Article> {
  const { id: _i, version, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...rest } = await api.articles.get(id);
  return api.articles.save({ id, expectedVersion: version, data: { ...rest, ...o } as ArticleInput });
}
async function setup() {
  const s = await startServer();
  const c = new Client(s.url);
  await c.login();
  const api = c.api();
  const manual = await api.files.upload(PDF('Handbuch.pdf'), {});
  const bill = await api.files.upload(PDF('Einkaufsrechnung.pdf'), {});
  const base = await api.articles.get(sid(6, 1)).catch(() => null);
  // eigener Artikel: Auf einem Beleg wäre die Nummer gesperrt (Regel 147)
  const id = (await api.articles.duplicate(base?.id ?? (await api.articles.list({ page: 1, pageSize: 1 })).items[0]!.id)).id;
  const a = await edit(api, id, {
    title: 'Router <Office>', number: 'A-210', description: '<p>Mit WLAN</p>',
    variants: [{ ...(await api.articles.get(id)).variants[0]!, isDefault: true, number: 'A-210', purchasePrice: 111.11, salesPrice: 333.33 }],
    suppliers: [{ id: crypto.randomUUID(), supplierContactId: null, supplierArticleNumber: 'LIEF-99', supplierPrice: 77.77, source: 'https://lieferant.example', leadTimeDays: null, stock: null, note: 'geheim' }],
    notes: [{ id: crypto.randomUUID(), subjectId: null, date: '2026-12-27', time: '', text: 'Interne Notiz' }],
    fileIds: [manual.id, bill.id], publicFileIds: [manual.id],
    links: [
      { id: crypto.randomUUID(), title: 'Hilfe des Herstellers', url: 'https://hersteller.example/hilfe', public: true },
      { id: crypto.randomUUID(), title: 'Nur intern', url: 'https://intern.example/x', public: false },
    ],
  });
  const codes = await api.articlePages.codes([id]);
  return { s, c, api, id, a, manual, bill, codes };
}
beforeEach(() => resetArticlePageLimits());
afterEach(() => vi.unstubAllEnvs());

describe('Kundenseite', () => {
  it('ist zuerst aus; eingeschaltet zeigt sie nur Freigegebenes, Dateien nur mit Häkchen', async () => {
    const { s, api, id, manual, bill, codes } = await setup();
    expect(codes).toEqual([{ id, code: 'A-210', url: `${ORIGIN}/artikel/A-210` }]);
    const off = await open(s, '/artikel/A-210');
    expect(off.status).toBe(404);
    const unknown = await open(s, '/artikel/A-211');
    expect(unknown.status).toBe(404);
    expect((await off.text()).replaceAll('A-210', 'x')).toBe((await unknown.text()).replaceAll('A-211', 'x'));
    expect((await open(s, `/artikel/A-210/datei/${manual.id}`)).status).toBe(404);

    await edit(api, id, { pageEnabled: true });
    const on = await open(s, '/artikel/a-210');
    expect(on.status).toBe(200);
    expect(on.headers.get('x-robots-tag')).toContain('noindex');
    expect(on.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(on.headers.get('referrer-policy')).toBe('same-origin'); // sonst scheitert „Hilfe anfordern“ im Browser
    expect(on.headers.get('set-cookie')).toBeNull();
    const html = await on.text();
    for (const x of ['Router &lt;Office&gt;', 'Artikel A-210', 'Mit WLAN', 'Handbuch', 'https://hersteller.example/hilfe', 'Hilfe anfordern', 'in CMX öffnen']) expect(html, x).toContain(x);
    for (const x of ['111.11', '333.33', '77.77', 'LIEF', 'lieferant', 'geheim', 'Interne', 'Einkaufsrechnung', 'intern.example', '<script', id]) expect(html, x).not.toContain(x);
    const f = await open(s, `/artikel/A-210/datei/${manual.id}`);
    expect([f.status, f.headers.get('content-type'), f.headers.get('x-content-type-options')]).toEqual([200, 'application/pdf', 'nosniff']);
    expect(f.headers.get('content-disposition')).toMatch(/^inline/);
    expect(await f.text()).toContain('Handbuch.pdf');
    expect((await open(s, `/artikel/A-210/datei/${bill.id}`)).status).toBe(404);

    // Datei vom Artikel entfernt: nicht mehr öffentlich, auch wenn das Häkchen noch mitkommt
    expect((await edit(api, id, { fileIds: [bill.id] })).publicFileIds).toEqual([]);
    expect((await open(s, `/artikel/A-210/datei/${manual.id}`)).status).toBe(404);
    // gelöschter Artikel
    await api.articles.remove(id, (await api.articles.get(id)).version);
    expect((await open(s, '/artikel/A-210')).status).toBe(404);
  });

  it('Angemeldete landen am Artikel, mit ?ansicht=kunde auf der Seite, auch wenn sie noch aus ist', async () => {
    const { s, c, id } = await setup();
    const cookie = { headers: { Cookie: cookies(c) } };
    const r = await open(s, '/artikel/A-210', cookie);
    expect([r.status, r.headers.get('location')]).toEqual([302, `/#/articles/${id}?module=business`]);
    const p = await open(s, '/artikel/A-210?ansicht=kunde', cookie);
    expect(p.status).toBe(200);
    expect(await p.text()).toContain('noch ausgeschaltet');
    expect((await open(s, '/artikel/A-210?ansicht=kunde')).status).toBe(404);
    // „Mitarbeitende“: ohne Anmeldung verrät die Antwort nicht, ob es die Nummer gibt; erst danach geht es zum Artikel
    const viaLogin = async (code: string) => {
      const l = (await open(s, `/artikel/${code}?cmx=1`)).headers.get('location')!;
      expect(l).toBe(`/auth/login?returnTo=${encodeURIComponent(`/artikel/${code}`)}`);
      return (await open(s, l)).headers.get('location');
    };
    expect(await viaLogin('A-210')).toBe(`/#/articles/${id}?module=business`);
    expect(await viaLogin('gibt-es-nicht')).toBe('/');
    expect((await open(s, '/artikel/A-210?cmx=1', cookie)).headers.get('location')).toBe(`/#/articles/${id}?module=business`);
  });

  it('gedruckte Codes bleiben beim Artikel: neue Nummer, gleiche Nummer, Duplikat', async () => {
    const { s, api, id, a } = await setup();
    await edit(api, id, { pageEnabled: true, variants: [{ ...a.variants[0]!, number: 'Neu/7 grün' }] });
    expect((await api.articlePages.codes([id]))[0]!.code).toBe('Neu-7-gruen');
    for (const x of ['A-210', 'Neu-7-gruen']) expect((await open(s, `/artikel/${x}`)).status, x).toBe(200);
    const dup = await api.articles.duplicate(id);
    expect(dup.pageEnabled).toBe(false);
    const other = await edit(api, dup.id, { pageEnabled: true, title: 'Anderer' });
    // gleiche Nummern gibt es nur noch aus der Zeit vor Regel 147
    await s.db.query("UPDATE article_variant SET number = 'a-210' WHERE article_id = $1", [other.id]);
    const [b] = await api.articlePages.codes([other.id]);
    expect(b!.code).toBe('a-210-2');
    expect(await (await open(s, '/artikel/a-210')).text()).toContain('Router');
    expect(await (await open(s, '/artikel/a-210-2')).text()).toContain('Anderer');
    expect((await api.articlePages.codes([other.id]))[0]!.code).toBe('a-210-2');
    // zweite Variante: Der gedruckte Code führt weiter zum selben Artikel
    const [mine] = await api.articlePages.codes([id]);
    const now = await api.articles.get(id);
    await edit(api, id, { variants: [{ ...now.variants[0]!, name: 'A' }, { ...now.variants[0]!, id: crypto.randomUUID(), name: 'B', number: '', isDefault: false }] });
    expect((await api.articles.get(id)).variants.map((v) => v.number)).toEqual(['Neu/7 grün-01', 'Neu/7 grün-02']);
    expect(await api.articlePages.codes([id])).toEqual([mine]);
    expect(await (await open(s, '/artikel/Neu-7-gruen')).text()).toContain('Router');
    await s.db.query("UPDATE article SET number = '' WHERE id = $1", [other.id]);
    await s.db.query("UPDATE article_variant SET number = '' WHERE article_id = $1", [other.id]);
    expect((await api.articlePages.codes([other.id]))[0]!.url).toBeNull();
    // ohne Anmeldung keine Codes
    expect((await open(s, '/api/v1/articles/page-codes', { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [id] }) })).status).toBe(401);
  });

  it('Links ohne http(s) werden abgewiesen; ältere Clients ohne „links“ löschen nichts', async () => {
    const { api, id, a } = await setup();
    await expect(edit(api, id, { links: [{ id: crypto.randomUUID(), title: 'x', url: 'javascript:alert(1)', public: true }] })).rejects.toMatchObject({ code: 'validation' });
    expect((await edit(api, id, { links: undefined })).links).toEqual(a.links);
  });

  it('viele Fehlversuche sperren die Adresse vorübergehend', async () => {
    const { s, api, id } = await setup();
    await edit(api, id, { pageEnabled: true });
    for (let i = 0; i < 60; i++) await open(s, `/artikel/raten-${i}`);
    expect((await open(s, '/artikel/A-210')).status).toBe(404);
  });
});

describe('Hilfe anfordern', () => {
  it('ohne Team und Guard gibt es keine Tickets: kein Knopf, kein Formular (Regel 136)', async () => {
    const { s, api, id } = await setup();
    await edit(api, id, { pageEnabled: true });
    vi.stubEnv('CMX_PACKAGES', 'kern business');
    expect(await (await open(s, '/artikel/A-210')).text()).not.toContain('Hilfe anfordern');
    expect((await open(s, '/artikel/A-210/hilfe')).status).toBe(404);
    expect((await post(s, '/artikel/A-210/hilfe', { ...HELP, _t: old() })).status).toBe(404);
    expect((await s.db.query("SELECT count(*)::int AS n FROM ticket WHERE subject LIKE 'Hilfe zu %'")).rows[0].n).toBe(0);
    vi.stubEnv('CMX_PACKAGES', 'kern business team');
    expect(await (await open(s, '/artikel/A-210')).text()).toContain('Hilfe anfordern');
  });

  it('legt ein Ticket mit Artikel, Kontakt und Zuständigem an und meldet es', async () => {
    const { s, api, id } = await setup();
    await edit(api, id, { pageEnabled: true });
    expect(await (await open(s, '/artikel/A-210/hilfe')).text()).toContain('Worum geht es?');
    const r = await post(s, '/artikel/A-210/hilfe', { ...HELP, message: '<p>Zeile 1\r\nZeile 2', _t: old() });
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('deine Anfrage ist angekommen');
    const t = (await s.db.query("SELECT t.*, l.normalized AS grp FROM ticket t LEFT JOIN lookup_value l ON l.id = t.group_id WHERE subject LIKE 'Hilfe zu %'")).rows;
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ subject: 'Hilfe zu Router <Office> (A-210)', grp: 'support', contact_id: null });
    for (const x of ['Zeile 1', 'Berta Beispiel', 'berta@kunde.example', '044 555 01 02', id]) expect(t[0].description, x).toContain(x);
    // Text bleibt Text, auch wenn er wie HTML beginnt
    expect(t[0].description).toContain('&lt;p&gt;Zeile 1');
    expect((await s.db.query('SELECT count(*)::int AS n FROM notification WHERE title LIKE $1', [`%${t[0].number}%`])).rows[0].n).toBeGreaterThan(0);
  });

  it('Spam und Unvollständiges legen nichts an; Grenze je IP', async () => {
    const { s, api, id } = await setup();
    const n = async () => (await s.db.query("SELECT count(*)::int AS n FROM ticket WHERE subject LIKE 'Hilfe zu %'")).rows[0].n;
    expect((await post(s, '/artikel/A-210/hilfe', { ...HELP, _t: old() })).status).toBe(404); // Seite aus
    await edit(api, id, { pageEnabled: true });
    const P = '/artikel/A-210/hilfe';
    expect((await post(s, P, { ...HELP, _t: old() }, { Origin: 'https://fremd.example' })).status).toBe(403);
    expect((await post(s, P, { ...HELP, _falle: 'x', _t: old() })).status).toBe(200);
    expect((await post(s, P, { ...HELP, _t: helpStamp() })).status).toBe(200); // zu schnell
    const forged = await post(s, P, { ...HELP, _t: `${Date.now() - 10_000}.${'A'.repeat(43)}` });
    expect(forged.status).toBe(422);
    expect(await forged.text()).toContain('Das WLAN geht nicht.'); // Eingaben bleiben
    for (const bad of [{ email: 'x' }, { name: ' ' }, { message: '' }]) expect((await post(s, P, { ...HELP, ...bad, _t: old() })).status).toBe(422);
    expect(await n()).toBe(0);
    for (let i = 0; i < 5; i++) expect((await post(s, P, { ...HELP, _t: old() })).status).toBe(200);
    expect((await post(s, P, { ...HELP, _t: old() })).status).toBe(429);
    expect(await n()).toBe(5);
  });
});

describe('Gerät aus dem Inventar', () => {
  it('zeigt Seriennummer immer, Kauf und Garantie erst nach dem Verkauf, nie einen Namen', async () => {
    const { s, c, api, id } = await setup();
    const item = sid(15, 4);
    const i0 = await api.inventory.get(item);
    expect(i0.pageKey).toMatch(/^[0-9a-f]{12}$/);
    const P = `/geraet/${i0.inventoryNumber}-${i0.pageKey}`;
    // ohne Artikel wie bisher in den Scanner; falscher Schlüssel gibt nichts preis
    expect((await open(s, P)).headers.get('location')).toBe(`/#/inventory-scan?module=inventory&code=${i0.inventoryNumber}`);
    expect((await open(s, `/geraet/${i0.inventoryNumber}-000000000000`)).status).toBe(404);
    expect((await open(s, `/geraet/${i0.inventoryNumber}`)).status).toBe(404);
    const { id: _i, version, createdAt: _c, updatedAt: _u, createdBy: _cb, updatedBy: _ub, deletedAt: _d, archived: _a, ...rest } = i0;
    const saved = await api.inventory.save({ id: item, expectedVersion: version, data: { ...rest, partStatus: 'stock', articleId: id, serialNumber: 'R7-0076', warrantyUntil: '2028-12-15', purchaseDate: '2025-01-02', pageKey: 'ffffffffffff' } as never });
    expect(saved).toMatchObject({ articleId: id, pageKey: i0.pageKey });
    expect((await open(s, P)).status).toBe(404); // Kundenseite des Artikels aus
    await edit(api, id, { pageEnabled: true });
    let html = await (await open(s, P)).text();
    expect(html).toContain('R7-0076');
    expect(html).not.toContain('15.12.2028');
    await api.handovers.save({ data: { kind: 'sale', deviceId: null, itemIds: [item], contactId: sid(3, 1), userId: null, plannedDate: null, actualDate: '2026-12-15', performedByUserId: null, accessories: '', note: '' } });
    html = await (await open(s, P)).text();
    for (const x of ['Dein Gerät', 'R7-0076', '15.12.2026', '15.12.2028']) expect(html, x).toContain(x);
    const name = (await s.db.query('SELECT display_name FROM contact WHERE id = $1', [sid(3, 1)])).rows[0].display_name;
    for (const x of [name, '02.01.2025']) expect(html, x).not.toContain(x);
    expect((await open(s, P, { headers: { Cookie: cookies(c) } })).headers.get('location')).toContain('/#/inventory-scan');

    await post(s, `${P}/hilfe`, { ...HELP, _t: old() });
    const t = (await s.db.query("SELECT * FROM ticket WHERE subject LIKE 'Hilfe zu %'")).rows[0];
    expect(t.contact_id).toBe(sid(3, 1));
    expect(t.description).toContain('R7-0076');
  });
});
