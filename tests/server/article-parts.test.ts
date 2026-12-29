import { randomUUID } from 'node:crypto';
import { newArticleVariant, readZip, recordsToTables, tablesToRecords, toCsv, type AgreementInput, type Article, type ArticleVariant } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

/** Stücklisten (Regel 147): Wege, die nur der Server kennt – Verträge, Export und Import. */
const CONTACT = '00000000-0003-4000-8000-000000000001';
const SUPPORT = '00000000-0004-4000-8000-000000000002';

async function setup() {
  const s = await startServer({ maxUploadBytes: 20 * 1024 * 1024 });
  const c = new Client(s.url);
  await c.login('admin');
  const api = c.api();
  const { id: _i, version: _v, ...base } = await api.articles.get(SUPPORT);
  const create = (title: string, over: Partial<Article>, variant: Partial<ArticleVariant> = {}) => api.articles.save({ data: { ...base, title, number: '', structure: 'variants', variants: [newArticleVariant(randomUUID(), { salesPrice: 100, ...variant })], ...over } });
  const part = await create('Router', { kind: 'product', billing: 'once', billingUnit: null });
  const set = await create('Netz-Abo', { billing: 'subscription', billingUnit: 'month', structure: 'parts' }, { parts: [{ id: randomUUID(), articleId: part.id, variantId: part.variants[0]!.id, quantity: 2 }] });
  return { s, api, part, set, create };
}

describe('Stücklisten auf dem Server', () => {
  it('Rechnung aus einem Vertrag bringt die Teile des Artikels mit, der Vertragspreis bleibt', async () => {
    const { api, set } = await setup();
    const data: AgreementInput = { title: 'Netz', contactId: CONTACT, positions: [{ id: randomUUID(), title: 'Netz', articleId: set.id, quantity: 1, monthlyPrice: 69, vatPercent: null }], interval: 'month', freeMonths: 0, discountPercent: 0, startDate: '2027-01-01', noticeMonths: 0, cancelledOn: null, endDate: null, nextInvoiceDate: '2027-01-01', autoInvoice: true, autoSend: false, paymentDays: 30, notes: [], responsibleUserId: null };
    const r = await api.agreements.invoiceNow((await api.agreements.save({ data })).id);
    expect(r.positions[0]).toMatchObject({ unitPrice: 69, showParts: false, parts: [{ title: 'Router', quantity: 2, salesPrice: 100 }] });
  });

  it('Datensicherung einer Liste: Stückliste kommt zurück, auch wenn der Artikel vor seinem Teil steht', async () => {
    const { s, api, part, set } = await setup();
    const tables = new Map(recordsToTables('articles', JSON.parse(JSON.stringify([set, part]))).map((t) => [t.name, toCsv(t.header, t.rows)]));
    const records = tablesToRecords('articles', (name) => tables.get(name) ?? null);
    await s.db.query('DELETE FROM article WHERE id = $1', [set.id]);
    await s.db.query('DELETE FROM article WHERE id = $1', [part.id]);
    expect(await api.portability.importRecords('articles', records as never, 'overwrite')).toMatchObject({ created: 2, errors: [] });
    expect((await api.articles.get(set.id)).variants).toEqual(set.variants);
  });

  it('System → Daten «Ergänzen»: entfernte Teile bestehender Artikel und Belege tauchen nicht wieder auf', async () => {
    const { s, api, set } = await setup();
    const tpl = (await api.receipts.list({ page: 1, pageSize: 1 })).items[0]!;
    const { id, version, ...data } = await api.receipts.get(tpl.id);
    const position = { id: randomUUID(), kind: 'article' as const, title: '', articleId: set.id, variantId: null, serverId: null, quantity: 1, unitPrice: 200, discountPercent: null, vatPercent: 8.1, note: '' };
    const saved = await api.receipts.save({ id, expectedVersion: version, data: { ...data, positions: [...data.positions, position] } });
    expect(saved.positions.at(-1)!.parts).toHaveLength(1);
    const { blob } = await api.systemData.exportZip();
    expect((await readZip(new Uint8Array(await blob.arrayBuffer()))).map((e) => e.name)).toEqual(expect.arrayContaining(['data/article_part.json', 'data/receipt_position_part.json']));
    await s.db.query('DELETE FROM article_part');
    await s.db.query('DELETE FROM receipt_position_part');
    expect(await api.systemData.importZip(new File([blob], 'daten.zip', { type: 'application/zip' }), 'merge')).toMatchObject({ errors: [] });
    expect((await s.db.query('SELECT (SELECT count(*) FROM article_part)::int AS a, (SELECT count(*) FROM receipt_position_part)::int AS p')).rows[0]).toEqual({ a: 0, p: 0 });
    // fehlt der Beleg, kommt er samt Teilen zurück
    await s.db.query('DELETE FROM receipt_position WHERE receipt_id = $1', [id]);
    await api.systemData.importZip(new File([blob], 'daten.zip', { type: 'application/zip' }), 'merge');
    expect((await api.receipts.get(id)).positions.at(-1)!.parts).toMatchObject([{ title: 'Router', quantity: 2 }]);
  });

  it('Kreise auch bei gleichzeitigem Speichern: genau eine der beiden Stücklisten kommt durch, Nummern bleiben eindeutig', async () => {
    const { api, create } = await setup();
    const [a, b] = await Promise.all([create('A', {}), create('B', {})]);
    expect(a!.number).not.toBe(b!.number);
    const put = (x: Article, y: Article) => {
      const { id, version, ...data } = x;
      return api.articles.save({ id, expectedVersion: version, data: { ...data, variants: [{ ...x.variants[0]!, parts: [{ id: randomUUID(), articleId: y.id, variantId: y.variants[0]!.id, quantity: 1 }] }] } });
    };
    const results = await Promise.allSettled([put(a!, b!), put(b!, a!)]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'validation' });
  });

  it('endgültig gelöscht: die Nummer bleibt vergeben', async () => {
    const { s, api, create } = await setup();
    const a = await create('Weg', {});
    await api.articles.remove(a.id);
    await s.db.query('DELETE FROM article WHERE id = $1', [a.id]);
    const next = await create('Neu', {});
    expect(Number(next.number)).toBe(Number(a.number) + 1);
    await expect(create('Gleich', { number: a.number }, { number: a.number })).rejects.toMatchObject({ fieldErrors: [{ message: expect.stringContaining('war schon vergeben') }] });
  });

  it('Titelfilter findet auch Bezeichnungen der Varianten, sortiert wird nur nach dem Titel (Regel 167)', async () => {
    const { api, create } = await setup();
    const v = (name: string) => newArticleVariant(randomUUID(), { name, salesPrice: 1, isDefault: name === 'zulu' });
    await create('Doppelt', { variants: [v('zulu'), v('hosttech')] });
    await create('Doppelt B', { variants: [v('zulu'), v('alpha')] });
    await create('Einzeln', { variants: [newArticleVariant(randomUUID(), { name: 'hosttech', salesPrice: 1 })] });
    const titles = async (title: string) => (await api.articles.list({ page: 1, pageSize: 50, filters: { title }, sort: { field: 'title', direction: 'asc' } })).items.map((a) => a.title);
    expect(await titles('HOSTTECH')).toEqual(['Doppelt']);
    expect(await titles('zulu')).toEqual(['Doppelt', 'Doppelt B']);
  });
});
