/** NUR Entwicklung/Test: `node dist/dev-seed.js` migriert und lädt synthetische Daten in eine leere Datenbank. */
import { fileURLToPath } from 'node:url';
import { migrate } from '../db/migrate';
import { createPool } from '../db/pool';
import { seedReadyTemplates } from '../routes/display-tiles';
import { seedDatabase } from './seed';

const url = process.env.CMX_DATABASE_URL;
if (!url) {
  console.error('CMX_DATABASE_URL fehlt.');
  process.exit(2);
}
const db = createPool(url, 2);
migrate(db, process.env.CMX_MIGRATIONS_DIR ?? fileURLToPath(new URL('../migrations/', import.meta.url)))
  .then(() => seedDatabase(db))
  .then(async (r) => (await seedReadyTemplates(db), r))
  .then((r) => console.log(`[seed] ${r.contacts} Kontakte und zugehörige Testdaten geladen.`))
  .catch((e) => {
    console.error(`[seed] ${(e as Error).message}`);
    process.exitCode = 1;
  })
  .finally(() => void db.end());
