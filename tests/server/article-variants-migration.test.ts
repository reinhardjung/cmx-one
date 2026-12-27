import { randomBytes, randomUUID } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ZipEntry } from '@cmx/contracts';
import pg from 'pg';
import { expect, it } from 'vitest';
import { upgradeEntries } from '../../apps/server/src/data-upgrade';
import { migrate } from '../../apps/server/src/db/migrate';
import { createPool } from '../../apps/server/src/db/pool';
import { ADMIN_URL, dbUrl } from './env';

/** Regel 147 (27.12.2026, Migration 0168): Stückliste an der Variante, feste Nummern; Preise und Belege bleiben */
const DIR = fileURLToPath(new URL('../../apps/server/migrations/', import.meta.url));
type Row = Record<string, unknown>;

const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n)).toISOString();
let minute = 0;
const articles: Row[] = [];
const variants: Row[] = [];
const parts: Row[] = [];
const add = (title: string, over: Row, vs: Row[]) => {
  const id = randomUUID();
  articles.push({ id, title, number: '', kind: 'product', currency: 'CHF', active: true, archived: false, deleted_at: null, parts_price: 'calculated', created_at: at(++minute), ...over });
  const made = vs.map((v, position) => ({ id: randomUUID(), article_id: id, position, is_default: position === 0, name: '', number: '', status: 'available', purchase_price: null, effort: null, sales_price: null, cost_price: null, ...v }));
  variants.push(...made);
  return { id, v: made.map((v) => v.id as string) };
};
const list = (owner: string, ...ps: [string, string | null, number][]) => ps.forEach(([part, variant, quantity], position) => parts.push({ id: randomUUID(), article_id: owner, position, part_article_id: part, part_variant_id: variant, quantity }));

it('Migration und ältere Datensicherung: Aufbau, Stücklisten und Nummern ziehen um, Preise und Belege bleiben gleich', async () => {
  const kabel = add('Kabel', { number: 'K-1' }, [{ number: 'K-1', sales_price: 8, purchase_price: 3.5 }]);
  const ohne = add('Ohne Variante', { number: 'O-1', active: false }, []);
  const leer = add('Ohne alles', { archived: true }, []);
  const paket = add('Paket', { number: 'P-1' }, [{ number: 'P-1', sales_price: 16, purchase_price: 7 }]);
  const drei = add('T-Shirt', { number: 'T', parts_price: 'fixed' }, [{ name: 'S', number: 'T-ROT', is_default: false, sales_price: 20 }, { name: 'M', is_default: false, sales_price: 21 }, { name: 'L', number: 'T-02', is_default: false, sales_price: 22 }]);
  const korb = add('Im Papierkorb', { deleted_at: at(1), number: 'X' }, [{ number: 'X-9', sales_price: 5 }]);
  const doppelt = add('Kabel (Kopie)', { number: 'k-1' }, [{ number: 'k-1', sales_price: 9 }]);
  const belegt = add('Trägt 10001', { number: '10001' }, [{ number: '10001' }]);
  list(paket.id, [kabel.id, null, 2]);
  list(drei.id, [kabel.id, kabel.v[0]!, 1], [ohne.id, null, 3]);
  const receipt = randomUUID();
  const position = (n: number, article: string | null, variant: string | null) => ({ id: randomUUID(), receipt_id: receipt, position: n, kind: article ? 'article' : 'section', title: `Zeile ${n}`, article_id: article, variant_id: variant, quantity: 2, unit_price: 5 });
  const positions: Row[] = [position(0, kabel.id, kabel.v[0]!), position(1, drei.id, null), position(2, drei.id, drei.v[2]!), position(3, ohne.id, null), position(4, korb.id, korb.v[0]!), position(5, null, null)];

  const name = `cmx_t_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  const old = await mkdtemp(join(tmpdir(), 'cmx-mig-'));
  const db = createPool(dbUrl(name), 2);
  const rows = async (sql: string) => (await db.query(sql)).rows as Row[];
  const insert = async (table: string, data: Row[]) => {
    const cols = Object.keys(data[0]!).join(', ');
    await db.query(`INSERT INTO ${table} (${cols}) SELECT ${cols} FROM json_populate_recordset(null::${table}, $1::json)`, [JSON.stringify(data)]);
  };
  try {
    for (const f of await readdir(DIR)) if (Number(f.slice(0, 4)) < 168) await cp(join(DIR, f), join(old, f));
    await migrate(db, old);
    await insert('article', articles);
    await insert('article_variant', variants);
    await insert('article_part', parts);
    await db.query("INSERT INTO receipt (id, subject, number, type, status, area, origin, currency, receipt_date, payment_status) VALUES ($1, 'Alt', 'RE-1', 'invoice', 'sent', 'sales', 'created', 'CHF', '2026-12-01', 'open')", [receipt]);
    await insert('receipt_position', positions);
    // die Sicherung so, wie sie eine Version davor geschrieben hätte
    const dump: ZipEntry[] = [];
    for (const t of ['article', 'article_variant', 'article_part', 'receipt_position']) dump.push({ name: `data/${t}.json`, data: new TextEncoder().encode(JSON.stringify((await rows(`SELECT row_to_json(x) AS r FROM ${t} x`)).map((x) => x.r))) });
    const PRICES = 'SELECT id::text, purchase_price, effort, sales_price, cost_price FROM article_variant WHERE id = ANY(ARRAY(SELECT id FROM article_variant ORDER BY id)) ORDER BY id';
    const RECEIPTS = 'SELECT id::text, position, title, article_id::text, variant_id::text, quantity, unit_price, discount_percent, vat_percent, unit_id FROM receipt_position ORDER BY position';
    const before = { prices: await rows(PRICES), receipts: await rows(RECEIPTS) };

    await migrate(db, DIR);

    const known = new Set(variants.map((v) => v.id));
    expect((await rows(PRICES)).filter((v) => known.has(v.id))).toEqual(before.prices);
    expect(await rows(RECEIPTS)).toEqual(before.receipts);
    expect((await rows('SELECT article_number FROM receipt_position ORDER BY position')).map((r) => r.article_number)).toEqual(['K-1', 'T-ROT', 'T-02', 'O-1', 'X-9', null]);
    const SHAPE = `SELECT a.title, a.structure, a.number, array_agg(v.number ORDER BY v.position) AS numbers, array_agg(v.is_default ORDER BY v.position) AS std, array_agg(v.status ORDER BY v.position) AS status, array_agg(DISTINCT v.parts_price) AS price FROM article a JOIN article_variant v ON v.article_id = a.id GROUP BY a.id ORDER BY a.created_at`;
    const shape = (await rows(SHAPE)).map((r) => [r.title, r.structure, r.number, (r.numbers as string[]).join(' ')]);
    expect(shape).toEqual([
      ['Kabel', 'variants', 'K-1', 'K-1'],
      ['Ohne Variante', 'variants', 'O-1', 'O-1'],
      ['Ohne alles', 'variants', '10002', '10002'],
      ['Paket', 'parts', 'P-1', 'P-1'],
      ['T-Shirt', 'variants', 'T', 'T-ROT T-03 T-02'],
      ['Im Papierkorb', 'variants', 'X-9', 'X-9'],
      ['Kabel (Kopie)', 'variants', 'k-1', 'k-1'],
      ['Trägt 10001', 'variants', '10001', '10001'],
    ]);
    const extra = await rows(`SELECT a.title, v.is_default, v.status FROM article_variant v JOIN article a ON a.id = v.article_id WHERE a.title LIKE 'Ohne%' ORDER BY a.created_at`);
    expect(extra).toEqual([{ title: 'Ohne Variante', is_default: true, status: 'discontinued' }, { title: 'Ohne alles', is_default: true, status: 'available' }]);
    expect((await rows(`SELECT name FROM article_variant WHERE article_id = '${drei.id}' AND is_default`)).map((r) => r.name)).toEqual(['S']);
    // jede Variante hat ihre eigene Kopie; Komponenten zeigen auf die Standardvariante
    const PARTS = `SELECT a.title, v.name, v.parts_price, p.position, b.title AS part, w.is_default AS std, p.quantity::float AS quantity FROM article_part p JOIN article_variant v ON v.id = p.variant_id JOIN article a ON a.id = v.article_id JOIN article b ON b.id = p.part_article_id JOIN article_variant w ON w.id = p.part_variant_id AND w.article_id = b.id ORDER BY a.title, v.position, p.position`;
    const moved = await rows(PARTS);
    expect(moved.map((r) => [r.title, r.name, r.parts_price, r.part, r.std, r.quantity].join('|'))).toEqual(['Paket||calculated|Kabel|true|2', ...['S', 'M', 'L'].flatMap((n) => [`T-Shirt|${n}|fixed|Kabel|true|1`, `T-Shirt|${n}|fixed|Ohne Variante|true|3`])]);
    expect((await rows('SELECT count(DISTINCT id)::int AS n FROM article_part'))[0]!.n).toBe(7);
    // Doppelte stehen im Protokoll beider Artikel und werden nicht umnummeriert
    const log = await rows("SELECT entity_id::text AS id, summary FROM audit_log WHERE summary LIKE 'Artikelnummer%' ORDER BY summary");
    expect(log.map((r) => r.id).sort()).toEqual([kabel.id, doppelt.id].sort());
    expect(log[0]!.summary).toContain('«Kabel (Kopie)»');
    expect((await rows("SELECT count(*)::int AS n FROM article_number WHERE number_key IN ('x', 'x-9', '10001')"))[0]!.n).toBe(5);
    expect([leer.id, belegt.id].length).toBe(2);

    // System → Daten: die Sicherung aus der Zeit davor ergibt dasselbe
    const upgraded = await upgradeEntries(db, dump, 'replace');
    const up = (t: string) => JSON.parse(new TextDecoder().decode(upgraded.find((e) => e.name === `data/${t}.json`)!.data)) as Row[];
    const numbers = new Map(up('article').map((a) => [a.title, [a.structure, a.number, up('article_variant').filter((v) => v.article_id === a.id).sort((x, y) => Number(x.position) - Number(y.position)).map((v) => v.number).join(' ')]]));
    expect(shape.map(([t]) => [t, ...numbers.get(t)!])).toEqual(shape);
    expect(up('receipt_position').sort((x, y) => Number(x.position) - Number(y.position)).map((r) => r.article_number ?? null)).toEqual(['K-1', 'T-ROT', 'T-02', 'O-1', 'X-9', null]);
    expect(up('article_part')).toHaveLength(7);
    expect(up('article_part').every((p) => p.variant_id && p.part_variant_id && !('article_id' in p))).toBe(true);
    // eine neue Sicherung bleibt unberührt
    expect(await upgradeEntries(db, upgraded, 'replace')).toEqual(upgraded);
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
    await rm(old, { recursive: true, force: true });
  }
});
