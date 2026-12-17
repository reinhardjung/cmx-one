import { ORG, sid, USER_KIM } from '@cmx/fixtures';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { migrate } from '../../apps/server/src/db/migrate';
import { Client, freshDb, startServer } from './helpers';

const MIGRATIONS = fileURLToPath(new URL('../../apps/server/migrations/', import.meta.url));

describe('Schema und Migrationen', () => {
  it('keine json/jsonb-Spalten im Schema (ADR-04)', async () => {
    const { db } = await freshDb();
    const r = await db.query("SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND data_type IN ('json','jsonb')");
    expect(r.rows).toEqual([]);
  });
  it('Migrationen sind idempotent', async () => {
    const { db } = await freshDb();
    const r = await migrate(db, MIGRATIONS);
    expect(r.applied).toEqual([]);
    expect(r.skipped).toBeGreaterThanOrEqual(2);
  });
  it('nachträglich veränderte Migration wird erkannt und abgewiesen', async () => {
    const { db } = await freshDb();
    const dir = await mkdtemp(join(tmpdir(), 'cmx-mig-'));
    await cp(MIGRATIONS, dir, { recursive: true });
    const f = join(dir, '0002_integrity.sql');
    await writeFile(f, `${await readFile(f, 'utf8')}\n-- verändert\n`);
    await expect(migrate(db, dir)).rejects.toThrow(/Prüfsumme/);
  });
});

describe('Datenbank-Integrität (unabhängig von der Anwendung)', () => {
  it('Audit-Log ist unveränderlich', async () => {
    const { db } = await freshDb();
    await expect(db.query("UPDATE audit_log SET summary = 'x'")).rejects.toThrow(/unveränderlich/);
    await expect(db.query('DELETE FROM audit_log')).rejects.toThrow(/unveränderlich/);
  });
  it('R05: höchstens ein aktiver Belegaussteller', async () => {
    const { db } = await freshDb();
    await expect(db.query('UPDATE contact SET is_own_company = true WHERE id = $1', [ORG.bergwerk])).rejects.toMatchObject({ code: '23505' });
  });
  it('R06: Serverposition ohne Titel; MWST nur bei Beträgen', async () => {
    const { db } = await freshDb();
    await expect(db.query("UPDATE receipt_position SET title = 'X' WHERE kind = 'server'")).rejects.toMatchObject({ code: '23514' });
    await expect(db.query("UPDATE receipt_position SET vat_percent = 8.1 WHERE kind = 'section'")).rejects.toMatchObject({ code: '23514' });
  });
  it('R13: Nachschlagewert eindeutig je Typ und normalisierter Form', async () => {
    const { db } = await freshDb();
    await expect(db.query("INSERT INTO lookup_value (id, type, label, normalized) VALUES (gen_random_uuid(), 'contact.category', 'KUNDE', 'kunde')")).rejects.toMatchObject({ code: '23505' });
    await expect(db.query("INSERT INTO lookup_value (id, type, label, normalized) VALUES (gen_random_uuid(), 'system.role', 'x', 'x')")).rejects.toMatchObject({ code: '23514' });
  });
  it('polymorphe Bezüge (Notiz, Dateibezug) müssen existieren', async () => {
    const { db } = await freshDb();
    await expect(db.query("INSERT INTO note (id, owner_type, owner_id, noted_on) VALUES (gen_random_uuid(), 'contact', gen_random_uuid(), current_date)")).rejects.toMatchObject({ code: '23503' });
    await expect(db.query("INSERT INTO file_link (file_id, entity_type, entity_id) VALUES ($1, 'contact', gen_random_uuid())", [sid(11, 1)])).rejects.toMatchObject({ code: '23503' });
  });
  it('private SSH-Schlüssel per CHECK ausgeschlossen', async () => {
    const { db } = await freshDb();
    await expect(db.query("UPDATE ssh_public_key SET public_key = '-----BEGIN OPENSSH PRIVATE KEY-----'")).rejects.toMatchObject({ code: '23514' });
  });
});

describe('Fachintegrität über die API', () => {
  it('verknüpfte Datensätze können nicht endgültig gelöscht werden (Papierkorb leeren)', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    await api.contacts.remove(ORG.atelier);
    await expect(api.trash.purge('contact', ORG.atelier)).rejects.toMatchObject({ code: 'conflict' });
    await api.trash.restore('contact', ORG.atelier);
  });
  it('endgültiges Löschen entfernt polymorphe Zeilen mit', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const a = await api.articles.get(sid(4, 2));
    const { id, version, ...rest } = a;
    await api.articles.save({ id, expectedVersion: version, data: { ...rest, notes: [{ id: crypto.randomUUID(), subjectId: null, date: '2026-11-27', time: '', text: 'Notiz' }] } as never });
    // Artikel ohne Belegbezug entfernen
    await s.db.query('DELETE FROM receipt_position WHERE article_id = $1', [id]);
    await api.articles.remove(id);
    await api.trash.purge('article', id);
    expect((await s.db.query("SELECT 1 FROM note WHERE owner_type = 'article' AND owner_id = $1", [id])).rowCount).toBe(0);
  });
  it('Lookup in Verwendung kann nicht gelöscht werden', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const kunde = (await api.lookups.list('contact.category')).find((l) => l.label === 'Kunde')!;
    await expect(api.lookups.remove(kunde.id)).rejects.toMatchObject({ code: 'conflict' });
  });
  it('Nachschlagewert des falschen Typs wird abgewiesen', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const brand = (await api.lookups.list('article.brand'))[0]!;
    const contact = await api.contacts.get(sid(3, 1));
    const { id, version, ...rest } = contact;
    await expect(api.contacts.save({ id, expectedVersion: version, data: { ...rest, categoryIds: [brand.id] } as never })).rejects.toMatchObject({ code: 'validation' });
  });
  it('Belegrechnungsadresse muss zum Kontakt gehören', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const r = await api.receipts.get(sid(5, 1));
    const other = await api.receipts.get(sid(5, 2));
    const { id, version, ...rest } = r;
    await expect(api.receipts.save({ id, expectedVersion: version, data: { ...rest, billingAddressId: other.billingAddressId } as never })).rejects.toMatchObject({ code: 'validation' });
  });
  it('Unterdatensätze behalten IDs (Verweise stabil), entfernte werden gelöscht', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const a = await api.articles.get(sid(4, 1));
    const { id, version, ...rest } = a;
    const v0 = a.variants[0]!;
    const saved = await api.articles.save({ id, expectedVersion: version, data: { ...rest, variants: [{ ...v0, name: 'Umbenannt' }] } as never });
    expect(saved.variants).toHaveLength(1);
    expect(saved.variants[0]!.id).toBe(v0.id);
    expect(saved.variants[0]!.name).toBe('Umbenannt');
  });
  it('Gerät synchronisiert Komponentenzuordnung; doppelte Zuordnung abgewiesen', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const dev = await api.devices.save({ data: { name: 'Neu', description: '', componentIds: [sid(15, 3)] } });
    expect((await api.inventory.get(sid(15, 3))).deviceId).toBe(dev.id);
    await expect(api.devices.save({ data: { name: 'Zweites', description: '', componentIds: [sid(15, 3)] } })).rejects.toMatchObject({ code: 'validation' });
    await api.devices.save({ id: dev.id, expectedVersion: dev.version, data: { name: 'Neu', description: '', componentIds: [] } });
    expect((await api.inventory.get(sid(15, 3))).deviceId).toBeNull();
  });
  it('O6: Ausgabe setzt verliehen; gestohlen und defekt bleiben', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    // Fixtures: 15/3 = Lager, 15/4 = defekt; 15/1 wird als gestohlen markiert
    const item = await api.inventory.get(sid(15, 1));
    const { id, version, inventoryNumber: _n, ...rest } = item;
    await api.inventory.save({ id, expectedVersion: version, data: { ...rest, partStatus: 'stolen' } as never });
    await api.handovers.save({ data: { kind: 'issue', deviceId: null, itemIds: [sid(15, 1), sid(15, 3), sid(15, 4)], contactId: sid(3, 1), userId: null, plannedDate: null, actualDate: '2026-11-27', performedByUserId: null, accessories: '', note: '' } });
    expect((await api.inventory.get(sid(15, 1))).partStatus).toBe('stolen');
    expect((await api.inventory.get(sid(15, 4))).partStatus).toBe('defective');
    const lent = await api.inventory.get(sid(15, 3));
    expect(lent.partStatus).toBe('lent');
    expect(lent.contactId).toBe(sid(3, 1));
    // Geplante Übergabe ohne tatsächliches Datum ändert nichts
    await api.handovers.save({ data: { kind: 'return', deviceId: null, itemIds: [sid(15, 3)], contactId: null, userId: null, plannedDate: '2026-12-01', actualDate: null, performedByUserId: null, accessories: '', note: '' } });
    expect((await api.inventory.get(sid(15, 3))).partStatus).toBe('lent');
  });
  it('Bereich Inventar: Set-Nummer, Ausgabe an Mitarbeiter, Verkauf und Rückgabe', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    // Sets erhalten eine fortlaufende Nummer (QR-Etikett); Format DV-JJ-NNNN (17.12.2026)
    const set = await api.devices.save({ data: { name: 'Arbeitsplatz Kim', description: '', componentIds: [sid(15, 3)] } });
    expect(set.setNumber).toMatch(new RegExp(`^DV-${String(new Date().getFullYear() % 100).padStart(2, '0')}-\\d{4}$`));
    expect(set.setNumber).not.toBe((await api.devices.get(sid(16, 1))).setNumber);
    // Ausgabe an Mitarbeiter ohne Kunde
    await api.handovers.save({ data: { kind: 'issue', deviceId: set.id, itemIds: [sid(15, 3)], contactId: null, userId: USER_KIM, plannedDate: null, actualDate: '2026-12-17', performedByUserId: null, accessories: '', note: '' } });
    let i = await api.inventory.get(sid(15, 3));
    expect(i.partStatus).toBe('lent');
    expect(i.assignedToUserId).toBe(USER_KIM);
    // Rückgabe leert Kunde und Mitarbeiter
    await api.handovers.save({ data: { kind: 'return', deviceId: null, itemIds: [sid(15, 3)], contactId: null, userId: null, plannedDate: null, actualDate: '2026-12-18', performedByUserId: null, accessories: '', note: '' } });
    i = await api.inventory.get(sid(15, 3));
    expect([i.partStatus, i.assignedToUserId, i.contactId]).toEqual(['stock', null, null]);
    // Verkauf braucht einen Kunden und setzt „verkauft“
    await expect(api.handovers.save({ data: { kind: 'sale', deviceId: null, itemIds: [sid(15, 3)], contactId: null, userId: null, plannedDate: null, actualDate: '2026-12-19', performedByUserId: null, accessories: '', note: '' } })).rejects.toMatchObject({ code: 'validation' });
    await api.handovers.save({ data: { kind: 'sale', deviceId: null, itemIds: [sid(15, 3)], contactId: sid(3, 1), userId: null, plannedDate: null, actualDate: '2026-12-19', performedByUserId: null, accessories: '', note: '' } });
    i = await api.inventory.get(sid(15, 3));
    expect([i.partStatus, i.contactId]).toEqual(['sold', sid(3, 1)]);
    // neue Status lassen sich speichern; „in Reparatur“ bleibt bei einer Ausgabe stehen
    const { id, version, inventoryNumber: _n, ...rest } = i;
    await api.inventory.save({ id, expectedVersion: version, data: { ...rest, partStatus: 'repair' } as never });
    await api.handovers.save({ data: { kind: 'issue', deviceId: null, itemIds: [sid(15, 3)], contactId: sid(3, 1), userId: null, plannedDate: null, actualDate: '2026-12-20', performedByUserId: null, accessories: '', note: '' } });
    expect((await api.inventory.get(sid(15, 3))).partStatus).toBe('repair');
  });
});
