import type { Note } from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

/** Regel 176: Alle Module wie Kontakte (Migration 0190) */
const note = (text: string): Note => ({ id: crypto.randomUUID(), subjectId: null, date: '2026-12-30', time: '09:00', text });

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const strip = ({ id, version, createdAt, updatedAt, ...rest }: any) => rest;

/** Transaktion auf dem ersten Bankkonto (die Beispieldaten enthalten keine) */
const TX = { bookingDate: '2026-11-20', amount: 250, currency: 'CHF', counterparty: 'Original AG', reference: '', receiptId: null, externalRef: '', camtImportId: null, reversalOfId: null, allocations: [] };

describe('Alle Module wie Kontakte (Regel 176)', () => {
  it('Interne Notizen bei Bankkonto, Transaktion, Arbeitszeit und Snippet; Duplikat ohne Notizen; endgültiges Löschen räumt auf', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const account = (await api.bankAccounts.list({ page: 1, pageSize: 1 })).items[0]!;
    await api.transactions.save({ data: { ...TX, bankAccountId: account.id } });
    await api.transactions.save({ data: { ...TX, bankAccountId: null } });
    for (const key of ['bankAccounts', 'transactions', 'timeEntries', 'snippets'] as const) {
      const svc = api[key] as unknown as typeof api.snippets;
      const first = (await svc.list({ page: 1, pageSize: 1 })).items[0]!;
      const old = await svc.get(first.id);
      const saved = await svc.save({ id: old.id, data: { ...strip(old), notes: [note(`Notiz ${key}`)] }, expectedVersion: old.version } as never);
      expect((saved as { notes?: Note[] }).notes, key).toMatchObject([{ text: `Notiz ${key}` }]);
      expect(((await svc.get(old.id)) as { notes?: Note[] }).notes, key).toHaveLength(1);
    }
    const sn = (await api.snippets.list({ page: 1, pageSize: 50 })).items;
    const withNote = (await Promise.all(sn.map((x) => api.snippets.get(x.id)))).find((x) => x.notes?.length)!;
    const tx = (await api.transactions.list({ page: 1, pageSize: 50 })).items;
    const booked = (await Promise.all(tx.map((x) => api.transactions.get(x.id)))).find((x) => x.notes?.length)!;
    expect((await api.transactions.get((await api.transactions.duplicate(booked.id)).id)).notes ?? []).toEqual([]);
    await s.db.query('DELETE FROM snippet WHERE id = $1', [withNote.id]);
    expect((await s.db.query('SELECT count(*)::int AS n FROM note WHERE owner_id = $1', [withNote.id])).rows[0].n).toBe(0);
  });

  it('Zuständig bei Bankkonto, Set und Wissen; Filter der Bankkonten, Transaktionen und Übergaben', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const account = (await api.bankAccounts.list({ page: 1, pageSize: 1 })).items[0]!;
    await api.transactions.save({ data: { ...TX, bankAccountId: account.id } });
    await api.transactions.save({ data: { ...TX, bankAccountId: null } });
    const me = (await api.auth.session())!.user.id;
    for (const key of ['bankAccounts', 'devices', 'knowledge'] as const) {
      const svc = api[key] as unknown as typeof api.bankAccounts;
      const old = await svc.get((await svc.list({ page: 1, pageSize: 1 })).items[0]!.id);
      await svc.save({ id: old.id, data: { ...strip(old), responsibleUserId: me }, expectedVersion: old.version } as never);
      expect((await svc.get(old.id)).responsibleUserId, key).toBe(me);
    }
    const q = (filters: Record<string, string>) => ({ page: 1, pageSize: 200, filters });
    const all = (await api.bankAccounts.list(q({}))).items;
    const qr = (await api.bankAccounts.list(q({ kind: 'qr' }))).items;
    const sepa = (await api.bankAccounts.list(q({ kind: 'sepa' }))).items;
    expect(qr.length).toBeGreaterThan(0);
    expect(sepa.length).toBeGreaterThan(0);
    expect(qr.length + sepa.length).toBeLessThanOrEqual(all.length);
    for (const b of qr) expect(sepa.map((x) => x.id)).not.toContain(b.id);
    expect((await api.transactions.list(q({ bankAccount: account.label }))).total).toBe(1);
    expect((await api.transactions.list(q({ receipt: 'gibt-es-nicht' }))).total).toBe(0);
    expect((await api.handovers.list(q({ contact: 'gibt-es-nicht' }))).total).toBe(0);
  });

  it('Transaktion von Hand braucht einen Betrag, alte Einträge ohne Betrag bleiben speicherbar (Regel 178)', async () => {
    const s = await startServer();
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    await expect(api.transactions.save({ data: { ...TX, amount: 0, bankAccountId: null } })).rejects.toMatchObject({ fieldErrors: [{ field: 'amount', message: 'Betrag fehlt.' }] });
    const tx = await api.transactions.save({ data: { ...TX, bankAccountId: null } });
    await s.db.query('UPDATE payment_transaction SET amount = 0 WHERE id = $1', [tx.id]);
    const old = await api.transactions.get(tx.id);
    expect(await api.transactions.save({ id: old.id, expectedVersion: old.version, data: { ...strip(old), counterparty: 'Neu' } })).toMatchObject({ amount: 0, counterparty: 'Neu' });
  });
});
