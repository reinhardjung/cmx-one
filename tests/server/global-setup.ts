import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { migrate } from '../../apps/server/src/db/migrate';
import { createPool } from '../../apps/server/src/db/pool';
import { seedDatabase } from '../../apps/server/src/dev/seed';
import { ADMIN_URL, dbUrl, TEMPLATE } from './env';

/** Erzeugt die Vorlagen-Datenbank: Migrationen + synthetische Daten. */
export default async function setup() {
  const admin = new pg.Client({ connectionString: ADMIN_URL });
  try {
    await admin.connect();
  } catch (e) {
    throw new Error(`PostgreSQL für Tests nicht erreichbar (${ADMIN_URL}). Bitte "scripts/dev-db.sh up" ausführen. ${(e as Error).message}`);
  }
  // Übrig gebliebene Test-Datenbanken früherer Läufe entfernen
  const old = await admin.query("SELECT datname FROM pg_database WHERE datname LIKE 'cmx_t_%'");
  for (const r of old.rows) await admin.query(`DROP DATABASE IF EXISTS "${r.datname}" WITH (FORCE)`);
  await admin.query(`DROP DATABASE IF EXISTS ${TEMPLATE} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${TEMPLATE}`);
  const db = createPool(dbUrl(TEMPLATE), 2);
  await migrate(db, fileURLToPath(new URL('../../apps/server/migrations/', import.meta.url)));
  await seedDatabase(db, { env: 'test' });
  await db.end();
  await admin.end();
}
