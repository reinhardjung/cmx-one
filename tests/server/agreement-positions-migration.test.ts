import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readZip, writeZip } from '@cmx/contracts';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { migrate } from '../../apps/server/src/db/migrate';
import { createPool } from '../../apps/server/src/db/pool';
import { ADMIN_URL, dbUrl } from './env';
import { Client, startServer } from './helpers';

/** Mehrere Artikel je Vertrag (22.12.2026): bestehende Verträge und ältere Datensicherungen verlustfrei übernehmen. */
const DIR = fileURLToPath(new URL('../../apps/server/migrations/', import.meta.url));
const id = (n: number) => `00000000-00aa-4000-8000-${String(n).padStart(12, '0')}`;

describe('Migration 0128', () => {
  it('jeder Vertrag bekommt genau eine Position mit unveränderten Werten, nächste Rechnung bleibt', async () => {
    const name = `cmx_t_${randomBytes(6).toString('hex')}`;
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${name}`);
    const old = await mkdtemp(join(tmpdir(), 'cmx-mig-'));
    const db = createPool(dbUrl(name), 2);
    try {
      for (const f of await readdir(DIR)) if (Number(f.slice(0, 4)) < 128) await cp(join(DIR, f), join(old, f));
      await migrate(db, old);
      await db.query("INSERT INTO article (id, title, kind, billing, billing_unit, currency) VALUES ($1, 'Support vor Ort', 'service', 'effort', 'hour', 'CHF')", [id(1)]);
      await db.query(
        `INSERT INTO agreement (id, title, article_id, quantity, monthly_price, interval, free_months, vat_percent, start_date, next_invoice_date, deleted_at) VALUES
          ($1, 'Betreuung', $4, 2.5, 99.95, 'month', 0, 2.6, '2026-01-01', '2027-02-01', NULL),
          ($2, 'Ohne Artikel', NULL, 1, 10, 'year', 1, NULL, '2026-03-01', '2027-03-01', NULL),
          ($3, 'Im Papierkorb', $4, 1, 20, 'month', 0, NULL, '2026-03-01', NULL, now())`,
        [id(11), id(12), id(13), id(1)],
      );
      await migrate(db, DIR);
      const rows = (await db.query('SELECT p.agreement_id::text AS a, p.position, p.title, p.article_id::text AS art, p.quantity::float8 AS q, p.monthly_price::float8 AS m, p.vat_percent::float8 AS v, g.next_invoice_date::text AS n, g.version FROM agreement_position p JOIN agreement g ON g.id = p.agreement_id ORDER BY 1')).rows;
      expect(rows).toEqual([
        { a: id(11), position: 0, title: 'Betreuung', art: id(1), q: 2.5, m: 99.95, v: 2.6, n: '2027-02-01', version: 1 },
        { a: id(12), position: 0, title: 'Ohne Artikel', art: null, q: 1, m: 10, v: null, n: '2027-03-01', version: 1 },
        { a: id(13), position: 0, title: 'Im Papierkorb', art: id(1), q: 1, m: 20, v: null, n: null, version: 1 },
      ]);
    } finally {
      await db.end();
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
      await rm(old, { recursive: true, force: true });
    }
  });
});

describe('Datensicherung (System → Daten)', () => {
  const setup = async () => {
    const s = await startServer({ maxUploadBytes: 50 * 1024 * 1024 });
    const c = new Client(s.url);
    await c.login('admin');
    const zip = async () => readZip(new Uint8Array(await (await c.req('GET', '/api/v1/system/data/export')).arrayBuffer()));
    const load = async (entries: Awaited<ReturnType<typeof zip>>, mode: string) => {
      const r = await c.fetch(`${s.url}/api/v1/system/data/import?mode=${mode}`, { method: 'POST', headers: { 'Content-Type': 'application/zip', 'X-CSRF-Token': c.csrf() }, body: Buffer.from(await writeZip(entries)) });
      expect(r.status, await r.clone().text()).toBe(200);
      return r.json();
    };
    const positions = async () => (await s.db.query('SELECT agreement_id::text AS a, title, article_id::text AS art, quantity::float8 AS q, monthly_price::float8 AS m FROM agreement_position ORDER BY agreement_id, position')).rows;
    return { s, c, zip, load, positions };
  };
  /** Export im Format vor 0128: Artikel, Menge und Preis direkt am Vertrag, keine Positionstabelle */
  const legacy = (entries: { name: string; data: Uint8Array }[]) => {
    const json = (n: string) => JSON.parse(new TextDecoder().decode(entries.find((e) => e.name === n)!.data)) as Record<string, unknown>[];
    const pos = json('data/agreement_position.json');
    const ag = json('data/agreement.json').map((a) => {
      const p = pos.find((x) => x.agreement_id === a.id)!;
      return { ...a, article_id: p.article_id, quantity: p.quantity, monthly_price: p.monthly_price, vat_percent: p.vat_percent };
    });
    return entries.filter((e) => e.name !== 'data/agreement_position.json').map((e) => (e.name === 'data/agreement.json' ? { ...e, data: new TextEncoder().encode(JSON.stringify(ag)) } : e));
  };

  it('ältere Sicherung einspielen: Verträge behalten Artikel, Menge und Preis', async () => {
    const { s, zip, load, positions } = await setup();
    const before = await positions();
    expect(before).toHaveLength(1);
    const entries = legacy(await zip());
    await s.db.query('DELETE FROM agreement');
    await load(entries, 'merge');
    expect(await positions()).toEqual(before);
  });

  it('Ergänzen: ein bestehender Vertrag bekommt keine seither entfernten Artikel zurück', async () => {
    const { s, zip, load, positions } = await setup();
    const entries = await zip();
    await s.db.query("UPDATE agreement_position SET id = gen_random_uuid(), title = 'Neu', monthly_price = 77");
    const now = await positions();
    await load(entries, 'merge');
    await load(legacy(entries), 'merge');
    expect(await positions()).toEqual(now);
  });
});
