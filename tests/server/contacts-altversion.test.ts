import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

/** Übernahmen aus CMX One (Altversion): Nachschlage-Standardwerte, Kanäle mit Art/Dienst, erweiterter Status. */
describe('Kontakte wie CMX One', () => {
  it('Standard-Nachschlagewerte der Altversion sind vorhanden', async () => {
    const s = await startServer();
    const r = await s.db.query("SELECT type, label FROM lookup_value WHERE type IN ('contact.salutation','contact.messenger','contact.social','contact.channelPurpose','article.unit') ORDER BY type, sort_order");
    const by = (t: string) => r.rows.filter((x) => x.type === t).map((x) => x.label);
    expect(by('contact.salutation')).toEqual(expect.arrayContaining(['Herr', 'Frau', 'Divers']));
    expect(by('contact.messenger')).toEqual(expect.arrayContaining(['WhatsApp', 'Signal', 'Telegram', 'Matrix', 'Skype']));
    expect(by('contact.social')).toEqual(expect.arrayContaining(['LinkedIn', 'X', 'Facebook', 'Instagram', 'Mastodon']));
    expect(by('contact.channelPurpose')).toEqual(expect.arrayContaining(['Geschäftlich', 'Privat', 'Sonstige']));
    expect(by('article.unit')).toEqual(expect.arrayContaining(['Stück', 'Monat', 'Jahr']));
  });

  it('Messenger/soziales Netzwerk mit Dienst und Status „Kontakt-Verbot“ werden gespeichert und gelistet', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const base = (await api.contacts.list({ page: 1, pageSize: 50, filters: { kind: 'person' } })).items[0]!;
    const { id, version, createdAt: _c, updatedAt: _u, ...rest } = base as unknown as Record<string, unknown> & { id: string; version: number };
    const persons = base.persons.map((p, i) =>
      i === 0
        ? {
            ...p,
            channels: [
              { id: crypto.randomUUID(), type: 'messenger' as const, value: '+41 79 000 00 00', isDefault: true, label: 'Signal' },
              { id: crypto.randomUUID(), type: 'social' as const, value: 'https://www.linkedin.com/in/mira', isDefault: true, label: 'LinkedIn' },
              { id: crypto.randomUUID(), type: 'email' as const, value: 'mira@example.invalid', isDefault: true, label: 'Privat' },
            ],
          }
        : p,
    );
    const draft = await api.contacts.save({ id, expectedVersion: version, data: { ...rest, status: 'blocked', persons } as never });
    const got = await api.contacts.get(draft.id);
    expect(got.status).toBe('blocked');
    expect(got.persons[0]!.channels.map((ch) => [ch.type, ch.label])).toEqual([['messenger', 'Signal'], ['social', 'LinkedIn'], ['email', 'Privat']]);
    const list = await api.contacts.list({ page: 1, pageSize: 10, filters: { status: 'Verbot' } });
    expect(list.items.map((x) => x.id)).toContain(draft.id);
  });

  it('Regel 141: Kurzinfo an Ansprechpartner und Adresse wird gespeichert und von der Suche gefunden', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const base = (await api.contacts.list({ page: 1, pageSize: 50, filters: { kind: 'person' } })).items[0]!;
    const { id, version, createdAt: _c, updatedAt: _u, ...rest } = base as unknown as Record<string, unknown> & { id: string; version: number };
    const persons = base.persons.map((p, i) => (i === 0 ? { ...p, label: 'Zugang Hintereingang' } : p));
    const addresses = [{ id: crypto.randomUUID(), kind: 'business' as const, isDelivery: false, street: 'Postgasse', houseNumber: '1', addition: '', poBox: '', postalCode: '8001', city: 'Zürich', countryCode: 'CH', region: '', label: 'Rampe Nord', latitude: null, longitude: null }];
    const saved = await api.contacts.save({ id, expectedVersion: version, data: { ...rest, persons, addresses } as never });
    const got = await api.contacts.get(id);
    expect([got.persons[0]!.label, got.addresses[0]!.label]).toEqual(['Zugang Hintereingang', 'Rampe Nord']);
    for (const search of ['hintereingang', 'rampe nord']) expect((await api.contacts.list({ page: 1, pageSize: 10, search })).items.map((x) => x.id)).toEqual([id]);
    // ältere Dateien und Schnittstellen kennen das Feld nicht: leer statt Fehler
    const old = persons.map(({ label: _l, ...p }) => p);
    await api.contacts.save({ id, expectedVersion: saved.version, data: { ...rest, persons: old, addresses } as never });
    expect((await api.contacts.get(id)).persons[0]!.label).toBe('');
  });
});

describe('Dubletten und Zusammenführen (Altversion)', () => {
  it('findet Dubletten, führt zusammen, hängt Verweise um und legt B in den Papierkorb', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const a = (await api.contacts.list({ page: 1, pageSize: 50, filters: { kind: 'person' } })).items[0]!;
    const b = await api.contacts.duplicate(a.id);
    const groups = await api.contacts.duplicates();
    const g = groups.find((x) => x.contacts.some((y) => y.id === a.id) && x.contacts.some((y) => y.id === b.id));
    expect(g).toBeTruthy();
    // Projekt auf B
    const proj = (await api.projects.list({ page: 1, pageSize: 1 })).items[0]!;
    const { id: pid, version: pv, createdAt: _pc, updatedAt: _pu, ...prest } = proj as unknown as Record<string, unknown> & { id: string; version: number };
    await api.projects.save({ id: pid, expectedVersion: pv, data: { ...prest, contactId: b.id } as never });
    // Zusammenführen: A bleibt, Kundennummer von B, Ansprechpartner beider
    const { id: _i, version, createdAt: _c, updatedAt: _u, ...data } = a as unknown as Record<string, unknown> & { version: number };
    const merged = await api.contacts.merge({
      keepId: a.id,
      expectedVersion: version,
      removeId: b.id,
      data: { ...data, customerNumber: 'K-MERGE', persons: [...a.persons, ...b.persons.map((p) => ({ ...p, isDefault: false }))] } as never,
    });
    expect(merged.customerNumber).toBe('K-MERGE');
    expect(merged.persons.length).toBe(a.persons.length + b.persons.length);
    expect(new Set(merged.persons.map((p) => p.id)).size).toBe(merged.persons.length);
    expect((await api.projects.get(pid)).contactId).toBe(a.id);
    expect((await api.contacts.get(b.id)).deletedAt).toBeTruthy();
    const trash = await api.trash.list();
    expect(trash.some((t) => t.id === b.id)).toBe(true);
    const audit = await s.db.query("SELECT summary FROM audit_log WHERE entity_id = $1 AND action = 'update' ORDER BY id DESC LIMIT 1", [a.id]);
    expect(audit.rows[0].summary).toMatch(/zusammengeführt/);
    // B bleibt wiederherstellbar mit eigenen Daten
    await api.trash.restore('contact', b.id);
    expect((await api.contacts.get(b.id)).persons.length).toBe(b.persons.length);
  });

  it('A und B müssen verschieden sein; ohne Löschrecht kein Zusammenführen', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const a = (await api.contacts.list({ page: 1, pageSize: 1 })).items[0]!;
    const { id: _i, version, createdAt: _c, updatedAt: _u, ...data } = a as unknown as Record<string, unknown> & { version: number };
    await expect(api.contacts.merge({ keepId: a.id, expectedVersion: version, removeId: a.id, data: data as never })).rejects.toThrow(/selbst/);
    const ro = new Client(s.url);
    await ro.login('readonly');
    await expect(ro.api().contacts.merge({ keepId: a.id, expectedVersion: version, removeId: crypto.randomUUID(), data: data as never })).rejects.toThrow();
  });
});

describe('Filter UND/ODER (Altversion)', () => {
  it('orFilters verknüpft Spaltenfilter mit ODER, übrige Filter bleiben UND', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const all = (await api.contacts.list({ page: 1, pageSize: 200 })).items;
    const [x, y] = all.filter((k) => k.kind === 'organization').slice(0, 2);
    const nx = x!.companyName || x!.displayName;
    const ny = y!.companyName || y!.displayName;
    const and = await api.contacts.list({ page: 1, pageSize: 200, filters: { name: nx, organization: ny } });
    const or = await api.contacts.list({ page: 1, pageSize: 200, filters: { name: nx, organization: ny }, orFilters: ['name', 'organization'] });
    expect(or.total).toBeGreaterThan(and.total);
    expect(or.items.map((i) => i.id)).toContain(x!.id);
    // Export mit demselben Filter liefert dieselben Kontakte
    const csv = await api.portability.exportCsv('contacts', { query: { filters: { name: nx, organization: ny }, orFilters: ['name', 'organization'] } });
    expect(csv.count).toBe(or.total);
    const orWithKind = await api.contacts.list({ page: 1, pageSize: 200, filters: { name: nx, organization: ny, kind: 'organisation' }, orFilters: ['name', 'organization'] });
    expect(orWithKind.items.every((i) => i.kind === 'organization')).toBe(true);
  });
});

describe('Zahlungen: Rückbuchung (Altversion)', () => {
  it('Rückbuchung braucht negative Belastung und vorhandene ursprüngliche Zahlung; Zustand filterbar', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const base = { bankAccountId: null, bookingDate: '2026-11-20', currency: 'CHF', reference: '', receiptId: null, externalRef: '', camtImportId: null, reversalOfId: null, allocations: [] };
    const orig = await api.transactions.save({ data: { ...base, amount: 250, counterparty: 'Original AG' } });
    await expect(api.transactions.save({ data: { ...base, amount: 250, counterparty: 'Falsch', reversalOfId: orig.id } })).rejects.toThrow();
    const rev = await api.transactions.save({ data: { ...base, amount: -250, counterparty: 'Storno AG', reversalOfId: orig.id } });
    expect(rev.reversalOfId).toBe(orig.id);
    const reversals = await api.transactions.list({ page: 1, pageSize: 50, filters: { state: 'Rückbuchung' } });
    expect(reversals.items.map((t) => t.id)).toEqual([rev.id]);
    const open = await api.transactions.list({ page: 1, pageSize: 50, filters: { state: 'Ungeklärt' } });
    expect(open.items.map((t) => t.id)).toContain(orig.id);
  });
});
