/** NUR Entwicklung/Test: `node dist/dev-seed.js` lädt synthetische Daten in eine leere Datenbank. */
import { createPool } from '../db/pool';
import { seedDatabase } from './seed';

const url = process.env.CMX_DATABASE_URL;
if (!url) {
  console.error('CMX_DATABASE_URL fehlt.');
  process.exit(2);
}
const db = createPool(url, 2);
seedDatabase(db)
  .then((r) => console.log(`[seed] ${r.contacts} Kontakte und zugehörige Testdaten geladen.`))
  .catch((e) => {
    console.error(`[seed] ${(e as Error).message}`);
    process.exitCode = 1;
  })
  .finally(() => void db.end());
