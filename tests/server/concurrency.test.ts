import { sid } from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

/** Konflikt- und Konkurrenztests: echte parallele Anfragen gegen PostgreSQL. */
describe('Optimistische Sperre', () => {
  it('PUT ohne If-Match wird abgewiesen', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const r = await c.req('PUT', `/api/v1/projects/${sid(6, 1)}`, { data: { name: 'x' } });
    expect(r.status).toBe(409);
  });
  it('gleichzeitige Änderungen mit gleicher Version: genau eine gewinnt', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const p = await api.projects.get(sid(6, 1));
    const { id, version, ...rest } = p;
    const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => api.projects.save({ id, expectedVersion: version, data: { ...rest, name: `Parallel ${i}` } as never })));
    const ok = results.filter((r) => r.status === 'fulfilled');
    const conflicts = results.filter((r) => r.status === 'rejected' && (r.reason as { code: string }).code === 'conflict');
    expect(ok).toHaveLength(1);
    expect(conflicts).toHaveLength(5);
    expect((await api.projects.get(id)).version).toBe(version + 1);
  });
  it('Löschen mit veralteter Version → Konflikt', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const p = await api.projects.get(sid(6, 2));
    const { id, version, ...rest } = p;
    await api.projects.save({ id, expectedVersion: version, data: rest as never });
    await expect(api.projects.remove(id, version)).rejects.toMatchObject({ code: 'conflict' });
  });
  it('Änderung an Datensatz im Papierkorb → not_found', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const p = await api.projects.get(sid(6, 2));
    await api.projects.remove(p.id);
    const { id, ...rest } = p;
    await expect(api.projects.save({ id, expectedVersion: p.version + 1, data: rest as never })).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('Konkurrenz', () => {
  it('R13: parallele Anlage desselben Nachschlagewerts → genau ein Wert, alle Datensätze verweisen darauf', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const ids = [sid(3, 1), sid(3, 2), sid(3, 3), sid(3, 4)];
    const recs = await Promise.all(ids.map((id) => api.contacts.get(id)));
    const saved = await Promise.all(
      recs.map(({ id, version, ...rest }, i) =>
        api.contacts.save({ id, expectedVersion: version, data: { ...rest, categoryIds: [`tmp:p${i}`] } as never, pendingLookups: [{ tempId: `tmp:p${i}`, type: 'contact.category', label: ` Parallel  Wert${i % 2 ? '' : ' '}` }] }),
      ),
    );
    const values = (await api.lookups.list('contact.category')).filter((l) => l.normalized === 'parallel wert');
    expect(values).toHaveLength(1);
    expect(new Set(saved.map((x) => x.categoryIds[0]))).toEqual(new Set([values[0]!.id]));
  });
  it('G18: parallele Belege erhalten eindeutige Nummern (Typkürzel + Zeitstempel, gleiche Sekunde → -2 …)', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const base = await api.receipts.get(sid(5, 2));
    const { id: _i, version: _v, ...rest } = base;
    const created = await Promise.all(Array.from({ length: 8 }, () => api.receipts.save({ data: { ...rest, number: '', type: 'invoice', receiptDate: '2026-11-27' } as never })));
    const numbers = created.map((r) => r.number);
    expect(new Set(numbers).size).toBe(8);
    for (const n of numbers) expect(n).toMatch(/^RE-\d{6}-\d{6}(-\d+)?$/);
  });
  it('R05: parallele Markierung als Belegaussteller → höchstens einer', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const own = (await api.contacts.list({ page: 1, pageSize: 100 })).items.find((x) => x.isOwnCompany)!;
    await api.contacts.save({ id: own.id, expectedVersion: own.version, data: { ...(({ id: _a, version: _b, ...r }) => r)(own), isOwnCompany: false } as never });
    const orgs = (await api.contacts.list({ page: 1, pageSize: 100, filters: { kind: 'organisation' } })).items.filter((x) => !x.isOwnCompany).slice(0, 3);
    const res = await Promise.allSettled(orgs.map(({ id, version, ...rest }) => api.contacts.save({ id, expectedVersion: version, data: { ...rest, isOwnCompany: true } as never })));
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const count = await s.db.query('SELECT count(*)::int AS n FROM contact WHERE is_own_company AND deleted_at IS NULL');
    expect(count.rows[0].n).toBe(1);
  });
  it('Transaktion: Fehler in Unterdatensatz rollt alles zurück (inkl. vorgemerkter Werte und Audit)', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const before = (await s.db.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n;
    const contact = await api.contacts.get(sid(3, 1));
    const { id, version, ...rest } = contact;
    const other = await api.contacts.get(sid(3, 2));
    // Adresse mit ID eines Unterdatensatzes, der nicht existiert, + ungültiger Beziehungsverweis (FK) → Rollback
    const r = api.contacts.save({
      id,
      expectedVersion: version,
      data: { ...rest, categoryIds: ['tmp:rb'], relations: [{ id: crypto.randomUUID(), relatedContactId: '00000000-0000-4000-8000-0000000000ff', relationTypeId: null, note: '' }] } as never,
      pendingLookups: [{ tempId: 'tmp:rb', type: 'contact.category', label: 'Rollback-Test' }],
    });
    await expect(r).rejects.toMatchObject({ code: 'conflict' });
    expect((await api.lookups.list('contact.category')).some((l) => l.label === 'Rollback-Test')).toBe(false);
    expect((await api.contacts.get(id)).version).toBe(version);
    expect((await s.db.query('SELECT count(*)::int AS n FROM audit_log')).rows[0].n).toBe(before);
    void other;
  });
});

describe('Regel 155: Zahlungsdatei', () => {
  it('gleichzeitig erstellt: die Rechnung steht nur in einer Datei; die Datenbank lässt keine zweite zu', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const { id, version, ...data } = await api.receipts.get(sid(5, 2));
    await api.receipts.save({ id, expectedVersion: version, data: { ...data, area: 'purchase', origin: 'received', status: 'accepted', paymentStatus: 'open', qrStandard: 'none' } });
    const details = { name: 'Muster', street: '', houseNumber: '', postalCode: '', town: 'Zürich', country: 'CH', iban: 'CH5604835012345678009', reference: '', message: '' };
    const day = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => api.paymentOrders.create({ bankAccountId: sid(8, 1), executionDate: day, items: [{ receiptId: id, amount: 765.35, details, confirmed: true }] })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected' && (r.reason as { code: string }).code === 'duplicate')).toHaveLength(5);
    expect(await api.paymentOrders.list()).toHaveLength(1);
    await expect(s.db.query('INSERT INTO payment_order_item (id, order_id, position, receipt_id, amount, currency, name, town, country, iban) SELECT gen_random_uuid(), order_id, 2, receipt_id, 1, currency, name, town, country, iban FROM payment_order_item')).rejects.toMatchObject({ code: '23505' });
  });
});
