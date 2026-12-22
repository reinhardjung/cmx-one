import * as fx from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { listAll } from '../../apps/web/src/modules/shared/DataBackup';
import { parseCsv, readZip, recordsToTables, tablesToRecords, toCsv, writeZip } from '@cmx/contracts';

/** G37: Export → Import muss verlustfrei sein (Datensicherung). */
const sets = { contacts: fx.contacts, articles: fx.articles, receipts: fx.receipts, projects: fx.projects, tasks: fx.tasks, tickets: fx.tickets, servers: fx.servers, instances: fx.instances, snippets: fx.snippets, inventory: fx.inventory, devices: fx.devices, bankAccounts: fx.bankAccounts } as const;

describe('Datensicherung als ZIP mit Tabellen', () => {
  it.each(Object.entries(sets))('%s: Datensätze → Tabellen → ZIP → Tabellen → Datensätze ist verlustfrei', async (name, records) => {
    const recs = JSON.parse(JSON.stringify(records)) as Record<string, unknown>[];
    const tables = recordsToTables(name, recs as never);
    const zip = await writeZip(tables.map((t) => ({ name: `${t.name}.csv`, data: new TextEncoder().encode(toCsv(t.header, t.rows)) })));
    const entries = await readZip(zip);
    const files = new Map(entries.map((e) => [e.name, new TextDecoder().decode(e.data)]));
    const back = tablesToRecords(name, (n) => files.get(`${n}.csv`) ?? null);
    expect(back).toEqual(recs);
  });
  it('Kontakte: Unterobjekte landen in eigenen Tabellen', () => {
    const names = recordsToTables('contacts', JSON.parse(JSON.stringify(fx.contacts))).map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(['contacts', 'contacts.addresses', 'contacts.persons']));
  });
  it('CSV: Anführungszeichen, Semikolon, Zeilenumbruch und Umlaute', () => {
    const csv = toCsv(['a', 'b'], [['x;y', 'Zeile 1\nZeile 2 „Ä“ "q"']]);
    expect(parseCsv(csv)).toEqual([['a', 'b'], ['x;y', 'Zeile 1\nZeile 2 „Ä“ "q"']]);
  });
  it('ZIP: Prüfsumme schützt vor beschädigten Daten', async () => {
    const zip = await writeZip([{ name: 'a.txt', data: new TextEncoder().encode('x'.repeat(500)) }]);
    zip[60] ^= 0xff;
    await expect(readZip(zip)).rejects.toThrow();
  });
  it('ZIP: mehr als 65 535 Einträge gehen nicht verloren (ZIP64)', async () => {
    const zip = await writeZip(Array.from({ length: 70_000 }, (_, i) => ({ name: `f/${i}`, data: new Uint8Array([i & 255]) })));
    const back = await readZip(zip);
    expect(back.length).toBe(70_000);
    expect(back.at(-1)).toEqual({ name: 'f/69999', data: new Uint8Array([69_999 & 255]) });
  });
  it('Export je Liste holt alle Seiten (Server liefert höchstens 1000 je Anfrage)', async () => {
    const all = Array.from({ length: 2345 }, (_, i) => ({ id: String(i) }));
    const svc = { list: async (q: { page: number; pageSize: number }) => ({ items: all.slice((q.page - 1) * Math.min(1000, q.pageSize), q.page * Math.min(1000, q.pageSize)), total: all.length, page: q.page, pageSize: Math.min(1000, q.pageSize) }) };
    expect(await listAll(svc, { includeArchived: true })).toEqual(all);
  });
});
