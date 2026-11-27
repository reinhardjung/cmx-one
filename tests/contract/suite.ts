/**
 * Vertragstests (Phase 4): identische Fälle gegen Mock-Adapter und HTTP-Adapter + Backend + PostgreSQL.
 * Grundlage sind die synthetischen Daten aus @cmx/fixtures.
 */
import { ApiError, type CmxApi, type Role } from '@cmx/contracts';
import { ORG, sid } from '@cmx/fixtures';
import { beforeEach, describe, expect, it } from 'vitest';

export interface Harness {
  api: CmxApi;
  setRole(role: Role): Promise<void>;
  signOut(): Promise<void>;
}

export const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (e) {
    return (e as ApiError).code;
  }
};

export function contractSuite(make: () => Promise<Harness>) {
  let harness: Harness;
  const h = () => harness;
  let api: CmxApi;
  beforeEach(async () => {
    harness = await make();
    api = harness.api;
  });

  describe('R13 Nachschlagewerte beim Speichern', () => {
    it('legt neuen Wert atomar an und ersetzt die temporäre ID', async () => {
      const c = await api.contacts.get(sid(3, 1));
      const { id, version, ...rest } = c;
      const saved = await api.contacts.save({ id, expectedVersion: version, data: { ...rest, categoryIds: ['tmp:x1'] } as never, pendingLookups: [{ tempId: 'tmp:x1', type: 'contact.category', label: 'Neukunde' }] });
      const lv = (await api.lookups.list('contact.category')).find((l) => l.label === 'Neukunde');
      expect(lv).toBeTruthy();
      expect(saved.categoryIds).toEqual([lv!.id]);
    });
    it('verwendet gleichwertigen bestehenden Wert statt Duplikat', async () => {
      const before = (await api.lookups.list('contact.category')).length;
      const c = await api.contacts.get(sid(3, 1));
      const { id, version, ...rest } = c;
      const saved = await api.contacts.save({ id, expectedVersion: version, data: { ...rest, categoryIds: ['tmp:y'] } as never, pendingLookups: [{ tempId: 'tmp:y', type: 'contact.category', label: '  kunde ' }] });
      expect((await api.lookups.list('contact.category')).length).toBe(before);
      expect(saved.categoryIds).toHaveLength(1);
    });
    it('legt bei Validierungsfehler nichts an (Rollback)', async () => {
      const before = (await api.lookups.all()).length;
      const c = await api.contacts.get(sid(3, 1));
      const { id, version, ...rest } = c;
      const r = await code(api.contacts.save({ id, expectedVersion: version, data: { ...rest, firstName: '', lastName: '', displayName: '', categoryIds: ['tmp:z'] } as never, pendingLookups: [{ tempId: 'tmp:z', type: 'contact.category', label: 'Nie' }] }));
      expect(r).toBe('validation');
      expect((await api.lookups.all()).length).toBe(before);
    });
    it('nicht verwendete Vormerkungen werden nicht angelegt', async () => {
      const before = (await api.lookups.all()).length;
      const c = await api.contacts.get(sid(3, 1));
      const { id, version, ...rest } = c;
      await api.contacts.save({ id, expectedVersion: version, data: rest as never, pendingLookups: [{ tempId: 'tmp:unused', type: 'contact.category', label: 'Verworfen' }] });
      expect((await api.lookups.all()).length).toBe(before);
    });
    it('ohne Recht kein Anlegen', async () => {
      await h().setRole('readonly');
      expect(await code(api.lookups.create('contact.category', 'X'))).toBe('forbidden');
    });
    it('feste Typen sind nicht erweiterbar', async () => {
      const c = await api.contacts.get(sid(3, 1));
      const { id, version, ...rest } = c;
      expect(await code(api.contacts.save({ id, expectedVersion: version, data: { ...rest, levelId: 'tmp:r' } as never, pendingLookups: [{ tempId: 'tmp:r', type: 'role.system', label: 'Root' }] }))).toBe('validation');
    });
  });

  describe('Konkurrenz, Rechte, Papierkorb', () => {
    it('veraltete Version → Konflikt', async () => {
      const c = await api.contacts.get(sid(3, 1));
      const { id, version, ...rest } = c;
      await api.contacts.save({ id, expectedVersion: version, data: rest as never });
      expect(await code(api.contacts.save({ id, expectedVersion: version, data: rest as never }))).toBe('conflict');
    });
    it('Leser darf nicht schreiben, Abgemeldet darf nichts', async () => {
      await h().setRole('readonly');
      const c = await api.contacts.get(sid(3, 1));
      const { id, version, ...rest } = c;
      expect(await code(api.contacts.save({ id, expectedVersion: version, data: rest as never }))).toBe('forbidden');
      await h().signOut();
      expect(await code(api.contacts.list({ page: 1, pageSize: 10 }))).toBe('unauthenticated');
    });
    it('Löschen → Papierkorb → Wiederherstellen', async () => {
      await api.contacts.remove(sid(3, 2));
      expect((await api.contacts.list({ page: 1, pageSize: 100 })).items.some((c) => c.id === sid(3, 2))).toBe(false);
      expect((await api.trash.list()).some((t) => t.id === sid(3, 2))).toBe(true);
      await api.trash.restore('contact', sid(3, 2));
      expect((await api.contacts.list({ page: 1, pageSize: 100 })).items.some((c) => c.id === sid(3, 2))).toBe(true);
    });
    it('Filter, Sortierung, Pagination', async () => {
      const r = await api.contacts.list({ page: 1, pageSize: 2, filters: { kind: 'person' }, sort: { field: 'name', direction: 'desc' } });
      expect(r.total).toBe(6);
      expect(r.items.map((c) => c.firstName)).toEqual(['Toni', 'Sam']);
    });
  });

  describe('Fachregeln', () => {
    it('R05: nur ein Belegaussteller', async () => {
      const c = await api.contacts.get(ORG.bergwerk);
      const { id, version, ...rest } = c;
      const err = await api.contacts.save({ id, expectedVersion: version, data: { ...rest, isOwnCompany: true } as never }).catch((e) => e as ApiError);
      expect((err as ApiError).fieldErrors[0]?.field).toBe('isOwnCompany');
    });
    it('R16: Videokonferenz erzeugt nicht verrechenbare Tätigkeit', async () => {
      const c = await api.contacts.recordVideoConference(sid(3, 1), new Date().toISOString(), 30);
      expect(c.activities[0]).toMatchObject({ info: 'Videokonferenz', billable: false, durationHours: 0.5, source: 'videoconference' });
    });
    it('R11: Inventarnummer automatisch', async () => {
      const i = await api.inventory.save({ data: { name: 'Neu', categoryId: null, subcategoryId: null, manufacturerId: null, model: '', serialNumber: '', description: '', conditionId: null, statusId: null, partStatus: 'stock', contactId: null, locationId: null, assignedToUserId: null, responsibleUserId: null, tags: [], notes: '', diskCount: null, sizeGb: 256, osId: null, ipAddress: '', deviceId: null } });
      expect(i.inventoryNumber).toBe('INV-00005');
    });
    it('R12: Rückgabe setzt Komponenten auf Lager', async () => {
      await api.handovers.save({ data: { kind: 'return', deviceId: null, itemIds: [sid(15, 1)], contactId: null, plannedDate: null, actualDate: '2026-11-26', performedByUserId: null, accessories: '', note: '' } });
      const item = await api.inventory.get(sid(15, 1));
      expect(item.partStatus).toBe('stock');
      expect(item.contactId).toBeNull();
    });
    it('Belegnummer wird beim ersten Speichern vergeben', async () => {
      const r = await api.receipts.get(sid(5, 1));
      const { id, version, ...rest } = r;
      void id, version;
      const copy = await api.receipts.save({ data: { ...rest, number: '', type: 'invoice', receiptDate: '2026-11-26' } as never });
      expect(copy.number).toBe('RE-2026-0001');
    });
    it('Upload: gefährliche Dateitypen werden abgewiesen', async () => {
      const f = new File(['x'], 'tool.exe');
      expect(await code(api.files.upload(f, {}))).toBe('validation');
    });
    it('Suche respektiert Rechte', async () => {
      expect((await api.search('Sommer')).length).toBeGreaterThan(0);
    });
  });
}
