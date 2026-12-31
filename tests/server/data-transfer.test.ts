import { DATA_GROUPS, emptyContactInput, parseCsv, readZip, receiptTotals, writeZip, type ContactInput, type ZipEntry } from '@cmx/contracts';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Db } from '../../apps/server/src/db/pool';
import { fillEmptyTables, UMLAUTS } from './fill-tables';
import { Client, startServer, type TestServer } from './helpers';

/**
 * System → Daten (Regel 40): echter Rundlauf über alle Tabellen. Jede Tabelle des Schemas erhält mindestens eine Zeile
 * (fill-tables.ts) – auch künftige. Hat eine neue Tabelle Muster, die sich nicht ableiten lassen, dort einen Wert ergänzen.
 */
const CONFIRM = 'ALLES LÖSCHEN';
const DEFAULT_BOOK = '00000000-0000-4000-8000-0000000ab001';
/** Vorgaben, die beim Löschen stehen bleiben */
const SETTINGS = ['lookup_value', 'ticket_sla_time', 'sla_calendar', 'ai_employee', 'ai_employee_group', 'shop_settings', 'receipt_print_type', 'receipt_mail_template', 'receipt_mail_settings', 'address_book'];
/** wp_visual: CHECK „{0,300}“ ist in PostgreSQL ungültig, jede Zeile wird abgelehnt (gemeldet 22.12.2026) */
const UNFILLABLE = ['wp_visual'];

const enc = new TextEncoder();
const dec = new TextDecoder();
const zipFile = (d: Uint8Array | Blob) => new File([d as BlobPart], 'daten.zip', { type: 'application/zip' });

/** Inhalt jeder Tabelle, zeilenweise als Text (ohne Reihenfolge); Protokoll und Sitzungen ändern sich laufend, Laufzeitdaten (RUNTIME) kommen nicht mit */
async function snapshot(db: Db): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  const tables = (await db.query(`SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`)).rows;
  for (const { t } of tables) if (!['audit_log', 'user_session', 'dav_lock', 'site_transfer', 'file_view', 'site_restore', 'virus_scan'].includes(t)) out[t] = (await db.query(`SELECT cmx_row::text AS v FROM "${t}" cmx_row ORDER BY 1`)).rows.map((r) => r.v as string);
  return out;
}

async function boot(): Promise<{ s: TestServer; c: Client; api: ReturnType<Client['api']> }> {
  const s = await startServer({ maxUploadBytes: 20 * 1024 * 1024 });
  const c = new Client(s.url);
  await c.login('admin');
  return { s, c, api: c.api() };
}

const person = (firstName: string, lastName: string): ContactInput => ({
  ...emptyContactInput(null, 'person', DEFAULT_BOOK),
  firstName,
  lastName,
  persons: [{ id: crypto.randomUUID(), isDefault: true, salutationId: null, firstName, lastName, jobTitle: '', department: '', role: '', greeting: '', birthday: null, label: '', channels: [] }],
});
const ticket = (subject: string) => ({ subject, description: '', status: 'open', statusId: null, priority: 'normal', contactId: null, projectId: null, fileIds: [], responsibleUserId: null, timeSpentMinutes: 0 }) as never;

const edit = async (blob: Blob, fn: (e: ZipEntry[]) => ZipEntry[]) => zipFile(await writeZip(fn(await readZip(new Uint8Array(await blob.arrayBuffer())))));

describe('System → Daten: Export und Import', () => {
  it('Rundlauf: jede Tabelle und jede Datei kommt unverändert zurück, geschützte Tabellen bleiben', async () => {
    const { s, api } = await boot();
    const big = new Uint8Array(5 * 1024 * 1024).map((_, i) => (i * 31) % 251);
    const f = await api.files.upload(new File([big], 'Übersicht «Zürich» 😀.bin', { type: 'application/octet-stream' }), {});
    const v1 = await api.files.upload(new File(['Fassung eins'], 'Offerte Müller.txt', { type: 'text/plain' }), {});
    await api.files.replaceContent(v1.id, new File(['Fassung zwei ä'], 'x.txt'), v1.version);

    // SLA-Hinweis mit Bezug auf ein Ticket: geschützte Tabelle, die auf Arbeitsdaten zeigt (Abbruch seit Migration 0116)
    const tk = (await s.db.query('SELECT id FROM ticket LIMIT 1')).rows[0].id;
    await s.db.query("INSERT INTO notification (id, user_id, title, kind, ref_ticket_id) SELECT gen_random_uuid(), id, 'SLA', 'sla', $1 FROM app_user LIMIT 1", [tk]);
    const unfilled = await fillEmptyTables(s.db, new Set(['schema_migration', 'audit_log']));
    const exported = Object.keys((await api.systemData.summary()).counts);
    // Kachel „Datensätze“: jede gezählte Tabelle gibt es (sonst fiele sie nach einem Umbenennen still weg)
    expect(DATA_GROUPS.flatMap((g) => g.tables).filter((t) => !exported.includes(t))).toEqual([]);
    expect(Object.keys(unfilled).filter((t) => exported.includes(t) && !UNFILLABLE.includes(t)), JSON.stringify(unfilled)).toEqual([]);

    const before = await snapshot(s.db);
    expect(JSON.stringify(before)).toContain('Zürich «Ä Ö Ü ß é» 😀');
    expect(UMLAUTS).toContain('Zürich');
    const zip = await api.systemData.exportZip();
    const names = (await readZip(new Uint8Array(await zip.blob.arrayBuffer()))).map((e) => e.name);
    for (const t of ['app_user', 'vault_item', 'user_session', 'api_key', 'system_setting', 'mail_settings', 'audit_log', 'signing_certificate']) expect(names).not.toContain(`data/${t}.json`);

    // Ersetzen über den bestehenden Stand
    await api.systemData.importZip(zipFile(zip.blob), 'replace');
    expect(await snapshot(s.db)).toEqual(before);

    // Löschen (auch die Dateien im Speicher), dann einspielen
    await api.systemData.deleteAll(CONFIRM);
    const empty = await snapshot(s.db);
    for (const t of exported) if (!SETTINGS.includes(t)) expect(empty[t], t).toEqual([]);
    for (const t of Object.keys(before)) if (!exported.includes(t) && t !== 'notification') expect(empty[t], t).toEqual(before[t]);
    await rm(join(s.config.storageDir, 'objects'), { recursive: true, force: true });
    const r = await api.systemData.importZip(zipFile(zip.blob), 'replace');
    expect(r).toMatchObject({ errors: [], skippedTables: [] });
    const after = await snapshot(s.db);
    // der Hinweis zum gelöschten Ticket ist mit dem Ticket verschwunden (ON DELETE CASCADE)
    expect({ ...after, notification: null }).toEqual({ ...before, notification: null });
    expect(new Uint8Array(await (await api.files.content(f.id)).arrayBuffer())).toEqual(big);
    expect(await (await api.files.content(v1.id)).text()).toBe('Fassung zwei ä');
    expect(await (await api.files.revisionContent(v1.id, 1)).text()).toBe('Fassung eins');
  });

  it('Ordner CSV: lesbare Werte statt Schlüssel, keine Zugangsdaten, der Import beachtet ihn nicht', async () => {
    const { s, api } = await boot();
    await fillEmptyTables(s.db, new Set(['schema_migration', 'audit_log']));
    // fillEmptyTables füllt auch die Spalte des Papierkorbs
    for (const t of ['payment_transaction', 'agreement', 'inventory_item']) await s.db.query(`UPDATE ${t} SET deleted_at = NULL`);
    const mueller = person('Jürg', 'Müller');
    mueller.persons[0]!.channels = [{ id: crypto.randomUUID(), type: 'phone', value: '+41 44 123 45 67', isDefault: true, label: '' }];
    const c = await api.contacts.save({ data: mueller });
    await api.tickets.save({ data: { ...(ticket('=1+1; "Zitat"\nzweite Zeile') as object), contactId: c.id } as never });
    const gone = await api.tickets.save({ data: ticket('Im Papierkorb gelandet') });
    await s.db.query('UPDATE ticket SET deleted_at = now() WHERE id = $1', [gone.id]);
    const receipt = (await s.db.query("SELECT r.id, r.number FROM receipt r JOIN receipt_position p ON p.receipt_id = r.id AND p.kind = 'article' AND p.quantity > 0 AND p.unit_price > 0 WHERE r.deleted_at IS NULL AND r.number <> '' LIMIT 1")).rows[0];
    // geschütztes Zusatzfeld und normales Zusatzfeld
    const defs = (await s.db.query("INSERT INTO custom_field_definition (id, module, label, type, sort_order) VALUES (gen_random_uuid(), 'contacts', 'Türcode', 'secret', 98), (gen_random_uuid(), 'contacts', 'Lieblingsfarbe', 'text', 99) RETURNING id, type")).rows;
    await s.db.query("INSERT INTO custom_field_value (field_id, record_id, value_text) VALUES ($1, $2, 'Limette')", [defs.find((d) => d.type === 'text').id, c.id]);

    const zip = await api.systemData.exportZip();
    const all = await readZip(new Uint8Array(await zip.blob.arrayBuffer()));
    const csv = new Map(all.filter((e) => e.name.startsWith('CSV/') && e.name.endsWith('.csv')).map((e) => [e.name.slice(4, -4), dec.decode(e.data)]));
    expect(dec.decode(all.find((e) => e.name === 'CSV/LIESMICH.txt')!.data)).toContain('beachtet diese Dateien beim Import nicht');
    for (const n of ['Kontakte', 'Artikel', 'Belege', 'Belegpositionen', 'Zahlungen', 'Projekte', 'Aufgaben', 'Tickets', 'Zeiten', 'Verträge', 'Geräte', 'Server', 'Instanzen']) expect(parseCsv(csv.get(n)!).length, n).toBeGreaterThan(1);
    // Excel: Umlaute (BOM), jede Zeile gleich breit, nie ein Fehlerwert oder ein interner Schlüssel
    const raw = all.find((e) => e.name === 'CSV/Kontakte.csv')!.data;
    expect([...raw.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    for (const [n, text] of csv) {
      const rows = parseCsv(text);
      expect(rows.every((r) => r.length === rows[0]!.length), n).toBe(true);
      expect(new Set(rows[0]).size, n).toBe(rows[0]!.length);
      expect(text, n).not.toMatch(/undefined|\[object|NaN|Invalid/);
      if (n !== 'Dateien') expect(text, n).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/);
      expect(rows[0]!.join(' '), n).not.toMatch(/passwor|kennwort|geheim|schlüssel|token|zugang|türcode/i);
    }
    const table = (n: string) => {
      const [head, ...rows] = parseCsv(csv.get(n)!);
      return rows.map((r) => Object.fromEntries(head!.map((h, i) => [h, r[i]!])));
    };
    expect(table('Kontakte').find((x) => x.Nachname === 'Müller' && x.Vorname === 'Jürg')).toMatchObject({ Art: 'Person', Status: 'Aktiv', Telefon: '+41 44 123 45 67', Lieblingsfarbe: 'Limette' });
    expect(table('Tickets').filter((x) => x.Kontakt?.includes('Müller'))).toMatchObject([{ Betreff: expect.stringMatching(/^'=1\+1; "Zitat"/), Status: 'Offen', Priorität: 'Normal' }]);
    expect(csv.get('Tickets')).not.toContain('Im Papierkorb gelandet');
    // Beträge wie im Beleg selbst
    const totals = receiptTotals(await api.receipts.get(receipt.id as string));
    expect(table('Belege').find((x) => x.Nummer === receipt.number)).toMatchObject({ Netto: totals.net.toFixed(2), MWST: totals.vat.toFixed(2), Total: totals.gross.toFixed(2), Offen: totals.open.toFixed(2) });
    expect(table('Belegpositionen').some((x) => x.Beleg === receipt.number && Number(x.Betrag) > 0)).toBe(true);

    // geänderte CSV-Dateien ändern beim Import nichts
    const before = await snapshot(s.db);
    const changed = await edit(zip.blob, (es) => es.map((e) => (e.name === 'CSV/Kontakte.csv' ? { ...e, data: enc.encode('Name\r\nFalsch\r\n') } : e)));
    expect(await api.systemData.importZip(changed, 'replace')).toMatchObject({ errors: [], skippedTables: [] });
    expect(await snapshot(s.db)).toEqual(before);
  });

  it('nach „Alles löschen“ lässt sich weiterarbeiten: Vorgaben und Firmenadressbuch bleiben', async () => {
    const { s, api } = await boot();
    const lookups = (await s.db.query('SELECT count(*)::int AS n FROM lookup_value')).rows[0].n;
    await api.systemData.deleteAll(CONFIRM);
    expect((await s.db.query('SELECT count(*)::int AS n FROM lookup_value')).rows[0].n).toBe(lookups);
    expect((await s.db.query('SELECT id FROM address_book')).rows).toEqual([{ id: DEFAULT_BOOK }]);
    expect((await s.db.query('SELECT 1 FROM shop_settings')).rowCount).toBe(1);
    const c = await api.contacts.save({ data: person('Jürg', 'Müller') });
    expect((await api.contacts.get(c.id)).displayName).toContain('Müller');
    await api.tickets.save({ data: ticket('Erstes Ticket') });
  });

  it('leere andere Datenbank mit denselben Benutzern: laufende Nummern gehen nach dem Import weiter', async () => {
    const a = await boot();
    for (let i = 0; i < 12; i++) await a.api.tickets.save({ data: ticket(`Ticket ${i}`) });
    const last = (await a.s.db.query('SELECT max(number) AS n FROM ticket')).rows[0].n as string;
    const zip = await a.api.systemData.exportZip();
    const b = await boot();
    await b.api.systemData.deleteAll(CONFIRM);
    await b.api.systemData.importZip(zipFile(zip.blob), 'replace');
    const t = (await b.api.tickets.save({ data: ticket('Nach dem Import') })) as unknown as { number: string };
    expect(Number(t.number.replace(/\D/g, ''))).toBe(Number(last.replace(/\D/g, '')) + 1);
  });

  it('Export einer älteren Version: Vorgaben, die es dort noch nicht gab, bleiben stehen', async () => {
    const { s, api } = await boot();
    const zip = await api.systemData.exportZip();
    const old = await edit(zip.blob, (es) =>
      es
        .filter((e) => !['data/sla_calendar.json', 'data/shop_settings.json', 'data/ticket_sla_time.json', 'data/payrexx_gateway.json'].includes(e.name))
        .map((e) => {
          if (e.name === 'manifest.json') return { ...e, data: enc.encode(JSON.stringify({ ...JSON.parse(dec.decode(e.data)), migration: '0114_website_static_only.sql' })) };
          // Kurzinfo je Ansprechpartner (Migration 0166) fehlt in älteren Exporten
          if (e.name === 'data/contact_person.json') return { ...e, data: enc.encode(JSON.stringify((JSON.parse(dec.decode(e.data)) as Record<string, unknown>[]).map(({ label: _l, ...x }) => x))) };
          if (e.name === 'data/lookup_value.json') return { ...e, data: enc.encode(JSON.stringify((JSON.parse(dec.decode(e.data)) as { type: string }[]).filter((x) => !x.type.startsWith('sla.')))) };
          return e;
        }),
    );
    const before = await snapshot(s.db);
    await api.systemData.importZip(old, 'replace');
    expect(await snapshot(s.db)).toEqual(before);
  });

  it('Export vor Migration 0168: Stückliste am Artikel und Artikel ohne Variante lassen sich einspielen (Regel 147)', async () => {
    const { api } = await boot();
    const [part, owner, bare] = (await api.articles.list({ page: 1, pageSize: 3 })).items;
    const { id, version, ...data } = owner!;
    await api.articles.save({ id, expectedVersion: version, data: { ...data, structure: 'parts', variants: [{ ...owner!.variants[0]!, partsPrice: 'calculated', parts: [{ id: crypto.randomUUID(), articleId: part!.id, variantId: part!.variants[0]!.id, quantity: 3 }] }] } });
    const saved = await api.articles.get(owner!.id);
    const zip = await api.systemData.exportZip();
    type Row = Record<string, unknown>;
    const old = await edit(zip.blob, (es) => {
      const rows = (t: string) => JSON.parse(dec.decode(es.find((e) => e.name === `data/${t}.json`)!.data)) as Row[];
      const variants = rows('article_variant');
      const next: Record<string, Row[]> = {
        article: rows('article').map(({ structure: _s, ...a }) => ({ ...a, parts_price: 'calculated' })),
        article_variant: variants.filter((v) => v.article_id !== bare!.id).map(({ parts_price: _p, ...v }) => v),
        article_part: rows('article_part').map(({ variant_id, ...x }) => ({ ...x, article_id: variants.find((v) => v.id === variant_id)!.article_id, part_variant_id: null })),
        receipt_position: rows('receipt_position').map(({ article_number: _n, ...x }) => (x.variant_id && variants.find((v) => v.id === x.variant_id)?.article_id === bare!.id ? { ...x, variant_id: null } : x)),
        receipt_position_part: rows('receipt_position_part').map(({ parent_id: _p, ...x }) => x),
      };
      return es
        .filter((e) => e.name !== 'data/article_number.json')
        .map((e) => {
          if (e.name === 'manifest.json') return { ...e, data: enc.encode(JSON.stringify({ ...JSON.parse(dec.decode(e.data)), migration: '0167_article_page.sql' })) };
          const t = /^data\/(.+)\.json$/.exec(e.name)?.[1];
          return t && next[t] ? { ...e, data: enc.encode(JSON.stringify(next[t])) } : e;
        });
    });
    await api.systemData.importZip(old, 'replace');
    const back = await api.articles.get(owner!.id);
    expect(back.structure).toBe('parts');
    expect(back.number).toBe(saved.number);
    expect(back.variants[0]!.salesPrice).toBe(saved.variants[0]!.salesPrice);
    expect(back.variants[0]!.parts).toMatchObject([{ articleId: part!.id, variantId: part!.variants[0]!.id, quantity: 3 }]);
    const filled = await api.articles.get(bare!.id);
    expect(filled.variants).toHaveLength(1);
    expect(filled.variants[0]).toMatchObject({ isDefault: true, number: bare!.number });
  });

  it('Export einer neueren Version wird abgelehnt, statt unbekannte Felder still zu verlieren', async () => {
    const { s, api } = await boot();
    const zip = await api.systemData.exportZip();
    const newer = await edit(zip.blob, (es) => es.map((e) => (e.name === 'manifest.json' ? { ...e, data: enc.encode(JSON.stringify({ ...JSON.parse(dec.decode(e.data)), migration: '9999_spaeter.sql' })) } : e)));
    const before = await snapshot(s.db);
    await expect(api.systemData.importZip(newer, 'replace')).rejects.toMatchObject({ code: 'validation', message: expect.stringContaining('neueren Version') });
    expect(await snapshot(s.db)).toEqual(before);
  });

  it('Datei mit unbekannten Benutzern: verständliche Meldung, nichts geändert', async () => {
    const { s, api } = await boot();
    const zip = await api.systemData.exportZip();
    const admin = (await s.db.query("SELECT id::text FROM app_user WHERE role = 'admin' LIMIT 1")).rows[0].id as string;
    const foreign = await edit(zip.blob, (es) => es.map((e) => (e.name.startsWith('data/') ? { ...e, data: enc.encode(dec.decode(e.data).replaceAll(admin, 'aaaaaaaa-0000-4000-8000-000000000001')) } : e)));
    const before = await snapshot(s.db);
    await expect(api.systemData.importZip(foreign, 'replace')).rejects.toMatchObject({ code: 'validation', message: expect.stringContaining('Benutzer') });
    expect(await snapshot(s.db)).toEqual(before);
  });

  it('Ergänzen: eine unpassende Zeile verhindert nicht die übrigen Zeilen der Tabelle', async () => {
    const { s, api } = await boot();
    const zip = await api.systemData.exportZip();
    const all = Number((await s.db.query('SELECT count(*)::int AS n FROM address')).rows[0].n);
    const victim = (await s.db.query('SELECT contact_id::text AS id, count(*)::int AS n FROM address GROUP BY 1 ORDER BY 1 LIMIT 1')).rows[0] as { id: string; n: number };
    await api.systemData.deleteAll(CONFIRM);
    const broken = await edit(zip.blob, (es) => es.map((e) => (e.name === 'data/contact.json' ? { ...e, data: enc.encode(JSON.stringify((JSON.parse(dec.decode(e.data)) as { id: string }[]).filter((x) => x.id !== victim.id))) } : e)));
    const r = await api.systemData.importZip(broken, 'merge');
    expect(Number((await s.db.query('SELECT count(*)::int AS n FROM address')).rows[0].n)).toBe(all - victim.n);
    expect(r.errors.some((x) => x.startsWith(`address: ${victim.n} von ${all} Datensätzen übersprungen`))).toBe(true);
    // zweites Mal mit der vollständigen Datei: der Rest kommt dazu, nichts doppelt
    const again = await api.systemData.importZip(zipFile(zip.blob), 'merge');
    expect(again.errors).toEqual([]);
    expect(Number((await s.db.query('SELECT count(*)::int AS n FROM address')).rows[0].n)).toBe(all);
  });

  it('Ergänzen in den leeren Stand bringt alles zurück, auch Belegpositionen; vorhandene Belege bleiben unverändert', async () => {
    const { s, api } = await boot();
    await fillEmptyTables(s.db, new Set(['schema_migration', 'audit_log']));
    const before = await snapshot(s.db);
    const zip = await api.systemData.exportZip();
    await api.systemData.deleteAll(CONFIRM);
    expect(await api.systemData.importZip(zipFile(zip.blob), 'merge')).toMatchObject({ errors: [], skippedTables: [] });
    expect({ ...(await snapshot(s.db)), notification: null }).toEqual({ ...before, notification: null });
    // seit dem Export entfernte Position: Ergänzen darf den bestehenden Beleg nicht verändern, ein zweiter Lauf nichts verdoppeln
    await s.db.query('DELETE FROM receipt_position WHERE id = (SELECT id FROM receipt_position WHERE receipt_id = (SELECT receipt_id FROM receipt_position GROUP BY 1 HAVING count(*) > 1 LIMIT 1) ORDER BY position DESC LIMIT 1)');
    const edited = await snapshot(s.db);
    expect(edited.receipt_position!.length).toBe(before.receipt_position!.length - 1);
    expect(await api.systemData.importZip(zipFile(zip.blob), 'merge')).toMatchObject({ rows: 0, errors: [] });
    expect(await snapshot(s.db)).toEqual(edited);
  });

  it('Datensicherung je Liste (ZIP): endgültig gelöschte Datensätze behalten Nummer und Archivstand', async () => {
    const { s, api } = await boot();
    await s.db.query('UPDATE ticket SET archived = true');
    await s.db.query('UPDATE receipt SET archived = true WHERE id = (SELECT id FROM receipt LIMIT 1)');
    const all = { page: 1, pageSize: 1000, includeArchived: true };
    const pick = (xs: unknown[]) => (xs as { id: string; number: string; archived: boolean }[]).map((x) => [x.id, x.number, x.archived]).sort();
    const tickets = (await api.tickets.list(all)).items;
    const receipts = (await api.receipts.list(all)).items;
    await s.db.query('DELETE FROM time_entry'); // hält Tickets fest
    await s.db.query('DELETE FROM ticket');
    await s.db.query('DELETE FROM receipt');
    expect(await api.portability.importRecords('tickets', tickets as never, 'skip')).toMatchObject({ created: tickets.length, errors: [] });
    expect(await api.portability.importRecords('receipts', receipts as never, 'skip')).toMatchObject({ created: receipts.length, errors: [] });
    expect(pick((await api.tickets.list(all)).items)).toEqual(pick(tickets));
    expect(pick((await api.receipts.list(all)).items)).toEqual(pick(receipts));
    // vergebene Nummer: nie doppelt
    const twin = { ...tickets[0]!, id: crypto.randomUUID() };
    await api.portability.importRecords('tickets', [twin] as never, 'skip');
    expect((await s.db.query('SELECT count(*)::int AS n, count(DISTINCT number)::int AS d FROM ticket')).rows[0]).toEqual({ n: tickets.length + 1, d: tickets.length + 1 });
  });

  it('Datensicherung je Liste von einer anderen Installation: Auswahlwerte über den Namen zugeordnet, fehlende angelegt, keine Dubletten', async () => {
    const { api } = await boot();
    const all = { page: 1, pageSize: 1000, includeArchived: true };
    const articles = JSON.parse(JSON.stringify((await api.articles.list(all)).items)) as Record<string, unknown>[];
    const own = await api.lookups.all();
    const id = (type: string, label: string) => own.find((l) => l.type === type && l.label === label)!.id;
    const [f, fUnit, fNew, fSla, fBad] = Array.from({ length: 5 }, () => crypto.randomUUID());
    const base = { category: null, description: '', parentId: null, slaTimes: null };
    const times = [['low', 900, 9000], ['normal', 400, 4000], ['high', 200, 2000], ['urgent', 30, 300]].map(([priority, responseMinutes, resolveMinutes]) => ({ priority, responseMinutes, resolveMinutes }));
    const lookups = [
      { ...base, id: f, type: 'article.category', label: ' support ', category: 'service' },
      { ...base, id: fUnit, type: 'article.unit', label: 'Monat' },
      { ...base, id: fNew, type: 'article.category', label: 'Nur drüben', category: 'service' },
      { ...base, id: fSla, type: 'ticket.slaLevel', label: 'Anwesen', slaTimes: times },
      { ...base, id: fBad, type: 'article.category', label: 'Bleibt weg' },
    ] as never[];
    const make = (title: string, categoryIds: unknown[], more = {}) => {
      const a = structuredClone(articles[0]!);
      const v = { ...(a.variants as Record<string, unknown>[])[0]!, id: crypto.randomUUID(), unitId: fUnit, number: '' };
      return { ...a, id: crypto.randomUUID(), title, number: '', kind: 'service', categoryIds, slaLevelId: fSla, variants: [v], suppliers: [], fileIds: [], notes: [], ...more };
    };
    const recs = [make('Fremd 1', [f, fNew]), make('Fremd 2', [fNew])];

    // ohne lookups.csv (ältere Datei): wie bisher abgelehnt
    const old = await api.portability.importRecords('articles', recs, 'skip');
    expect(old).toMatchObject({ created: 0 });
    expect(old.errors[0]).toContain('Ungültiger Auswahlwert');
    // scheiternder Datensatz hinterlässt keinen neuen Auswahlwert
    expect((await api.portability.importRecords('articles', [make('', [fBad])], 'skip', lookups)).errors).toHaveLength(1);
    expect((await api.lookups.all()).some((l) => l.label === 'Bleibt weg')).toBe(false);

    expect(await api.portability.importRecords('articles', recs, 'skip', lookups)).toMatchObject({ created: 2, errors: [] });
    const now = await api.lookups.all();
    expect(now.length).toBe(own.length + 2);
    const added = now.find((l) => l.label === 'Nur drüben')!;
    const sla = now.find((l) => l.type === 'ticket.slaLevel' && l.label === 'Anwesen')!;
    expect(added.category).toBe('service');
    const a = await api.articles.get(recs[0]!.id as string);
    expect([...a.categoryIds].sort()).toEqual([id('article.category', 'Support'), added.id].sort());
    expect(a).toMatchObject({ slaLevelId: sla.id });
    expect(a.variants[0]!.unitId).toBe(id('article.unit', 'Monat'));
    expect((await api.slaTimes.list()).find((x) => x.levelId === sla.id)!.times).toEqual(expect.arrayContaining(times));

    // zweiter Lauf, auch überschreibend: nichts verdoppelt
    expect(await api.portability.importRecords('articles', recs, 'overwrite', lookups)).toMatchObject({ created: 0, updated: 2, errors: [] });
    expect((await api.lookups.all()).length).toBe(now.length);
  });
});
