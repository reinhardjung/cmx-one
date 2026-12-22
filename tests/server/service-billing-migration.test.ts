import { randomBytes } from 'node:crypto';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { expect, it } from 'vitest';
import { migrate } from '../../apps/server/src/db/migrate';
import { createPool } from '../../apps/server/src/db/pool';
import { ADMIN_URL, dbUrl } from './env';

/** Leistungen abrechnen (22.12.2026): bereits übernommene Arbeitszeit mit ihrer Belegposition verbinden. */
const DIR = fileURLToPath(new URL('../../apps/server/migrations/', import.meta.url));
const FILE = '0131_service_billing.sql';
const id = (n: number) => `00000000-00ab-4000-8000-${String(n).padStart(12, '0')}`;

it('Migration Leistungen: verbindet unveränderte Positionen, stornierte und gelöschte Belege geben die Zeit frei', async () => {
  const name = `cmx_t_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  const old = await mkdtemp(join(tmpdir(), 'cmx-mig-'));
  const db = createPool(dbUrl(name), 2);
  try {
    for (const f of await readdir(DIR)) if (f < FILE) await cp(join(DIR, f), join(old, f));
    await migrate(db, old);
    await db.query("INSERT INTO project (id, name, status) VALUES ($1, 'Website', 'planned')", [id(1)]);
    await db.query(
      `INSERT INTO receipt (id, area, type, subject, receipt_date, currency, payment_status, number, status, deleted_at)
       SELECT x.id::uuid, 'sales', 'invoice', x.number, '2026-12-05', 'CHF', 'not_recorded', x.number, x.status, x.deleted::timestamptz
         FROM (VALUES ($1, 'RE-1', 'draft', NULL), ($2, 'RE-2', 'cancelled', NULL), ($3, 'RE-3', 'draft', '2026-12-06')) x(id, number, status, deleted)`,
      [id(11), id(12), id(13)],
    );
    await db.query(
      `INSERT INTO time_entry (id, entry_date, minutes, description, billable, rate, project_id, receipt_id) VALUES
        ($1, '2026-12-01', 90, 'Konzept', true, 120, $6, $7), ($2, '2026-12-02', 90, 'Konzept', true, 120, $6, $7), ($3, '2026-12-03', 30, '', true, 120, $6, $7),
        ($4, '2026-12-03', 60, 'Storno', true, 120, $6, $8), ($5, '2026-12-03', 60, 'Weg', true, 120, $6, $9)`,
      [id(21), id(22), id(23), id(24), id(25), id(1), id(11), id(12), id(13)],
    );
    await db.query(
      `INSERT INTO receipt_position (id, receipt_id, position, kind, title, quantity, unit_price) VALUES
        ($1, $5, 0, 'article', 'Konzept', 1.5, 120), ($2, $5, 1, 'article', 'Konzept', 1.5, 120), ($3, $5, 2, 'article', 'Umbenannt', 0.5, 120), ($4, $6, 0, 'article', 'Storno', 1, 120)`,
      [id(31), id(32), id(33), id(34), id(11), id(12)],
    );
    await migrate(db, DIR);
    expect((await db.query('SELECT id::text, time_entry_id::text AS t FROM receipt_position ORDER BY id')).rows).toEqual([
      { id: id(31), t: id(21) }, { id: id(32), t: id(22) }, { id: id(33), t: null }, { id: id(34), t: id(24) },
    ]);
    expect((await db.query('SELECT id::text, receipt_id::text AS r FROM time_entry ORDER BY id')).rows.map((x) => x.r)).toEqual([id(11), id(11), id(11), null, null]);
    expect((await db.query('SELECT billing_mode, fixed_price FROM project')).rows).toEqual([{ billing_mode: 'effort', fixed_price: null }]);
  } finally {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.end();
    await rm(old, { recursive: true, force: true });
  }
});
