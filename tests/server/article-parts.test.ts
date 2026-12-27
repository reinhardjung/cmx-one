import { randomUUID } from 'node:crypto';
import { readZip, recordsToTables, tablesToRecords, toCsv, type AgreementInput, type Article } from '@cmx/contracts';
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
  const create = (title: string, over: Partial<Article>) => api.articles.save({ data: { ...base, title, number: '', variants: [{ ...base.variants[0]!, id: randomUUID(), number: '', salesPrice: 100 }], ...over } as never });
  const part = await create('Router', { kind: 'product', billing: 'once', billingUnit: null });
  const set = await create('Netz-Abo', { billing: 'subscription', billingUnit: 'month', parts: [{ id: randomUUID(), articleId: part.id, variantId: null, quantity: 2 }] });
  return { s, api, part, set };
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
    expect((await api.articles.get(set.id)).parts).toEqual(set.parts);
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
});
