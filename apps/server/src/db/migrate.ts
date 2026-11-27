import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Db } from './pool';

/**
 * Reine SQL-Migrationen (`NNNN_name.sql`), vorwärts, je Datei eine Transaktion.
 * Bereits angewandte Dateien dürfen sich nicht ändern (Prüfsumme). Parallelstarts serialisiert ein Advisory Lock.
 * Keine automatische Löschung oder Übernahme produktiver Daten.
 */
const LOCK_KEY = 0x434d58; // "CMX"

export interface MigrationResult {
  applied: string[];
  skipped: number;
}

export async function migrate(db: Db, dir: string, log: (m: string) => void = () => undefined): Promise<MigrationResult> {
  const files = (await readdir(dir)).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort();
  const client = await db.connect();
  const applied: string[] = [];
  let skipped = 0;
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migration (
      version    int PRIMARY KEY,
      name       text NOT NULL,
      sha256     text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const done = new Map((await client.query<{ version: number; sha256: string; name: string }>('SELECT version, sha256, name FROM schema_migration')).rows.map((r) => [r.version, r]));
    for (const f of files) {
      const version = Number(f.slice(0, 4));
      const sql = await readFile(join(dir, f), 'utf8');
      const sum = createHash('sha256').update(sql).digest('hex');
      const prev = done.get(version);
      if (prev) {
        if (prev.sha256 !== sum) throw new Error(`Migration ${f} wurde nach dem Anwenden verändert (Prüfsumme weicht ab). Abbruch.`);
        skipped++;
        continue;
      }
      log(`Migration ${f} …`);
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migration (version, name, sha256) VALUES ($1, $2, $3)', [version, f, sum]);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${f} fehlgeschlagen: ${(e as Error).message}`);
      }
      applied.push(f);
    }
    return { applied, skipped };
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
    client.release();
  }
}
