// Testlabor: Benutzereinstellungen eintragen, die sonst in der Oberfläche gesetzt werden (Backup/Kopia, Kalender- und
// Adressbuch-Abgleich mit Stalwart). Läuft im App-Container (node --input-type=module < settings.mjs), Geheimnisse
// kommen aus deploy/secrets/lab.env über Umgebungsvariablen und werden wie in den Routen verschlüsselt
// (AES-256-GCM mit dem gemeinsamen Feldschlüssel, AAD Tabelle:Spalte:Zeile). Nur lokal, nie auf dem VPS.
import pg from 'pg';
import fs from 'node:fs';
import crypto from 'node:crypto';

const { LAB_S3_SECRET_KEY: S3, LAB_KOPIA_PASSWORD: KP, LAB_MAIL_PASSWORD: MP } = process.env;
if (!S3 || !KP || !MP) throw new Error('Labor-Zugangsdaten fehlen');
const ik = Buffer.from(fs.readFileSync('/run/secrets/instance_key', 'utf8').trim(), 'base64');
const shared = Buffer.from(crypto.hkdfSync('sha256', ik, Buffer.alloc(0), 'cmx:shared-field', 32));
const seal = (v, aad) => {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', shared, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(v, 'utf8'), c.final()]);
  return Buffer.concat([Buffer.from([1]), iv, c.getAuthTag(), ct]);
};
const db = new pg.Client({ connectionString: fs.readFileSync('/run/secrets/database_url', 'utf8').trim() });
await db.connect();
const u = (await db.query("SELECT id, display_name FROM app_user WHERE role = 'admin' AND active ORDER BY (email ILIKE '%reinhard%') DESC, created_at LIMIT 1")).rows[0];
if (!u) throw new Error('kein aktiver Administrator');

// Backup (Kopia) auf den Labor-S3, danach „Repository verbinden/erstellen“
await db.query(
  `UPDATE backup_settings SET endpoint = 's3:8333', region = '', bucket = 'cmx-backup', prefix = 'cmx/', access_key_id = 'cmxlab',
     secret_key = $1, repo_password = $2, connected = false, version = version + 1, updated_at = now(), updated_by = $3 WHERE id = 1`,
  [seal(S3, 'backup_settings:secret_key:1'), seal(KP, 'backup_settings:repo_password:1'), u.id],
);
await db.query("INSERT INTO backup_job (id, kind, state, requested_by) SELECT gen_random_uuid(), 'connect', 'queued', $1 WHERE NOT EXISTS (SELECT 1 FROM backup_job WHERE state IN ('queued','running'))", [u.id]);

// Kalender-Abgleich mit dem Stalwart-Konto reinhard
await db.query(
  `INSERT INTO calendar_sync (user_id, enabled, url, username, password) VALUES ($1, true, $2, 'reinhard', $3)
   ON CONFLICT (user_id) DO UPDATE SET enabled = true, url = EXCLUDED.url, username = EXCLUDED.username, password = EXCLUDED.password,
     state = 'never', last_error = '', updated_at = now()`,
  [u.id, 'https://mail.cmx.local/dav/cal/reinhard/default/', seal(MP, `calendar_sync:password:${u.id}`)],
);

// Eigenes privates Adressbuch „Testlabor“ mit Abgleich (berührt die übrigen Adressbücher nicht)
let book = (await db.query("SELECT id FROM address_book WHERE kind = 'private' AND owner_user_id = $1 AND name = 'Testlabor'", [u.id])).rows[0];
if (!book) {
  book = { id: crypto.randomUUID() };
  await db.query("INSERT INTO address_book (id, name, kind, owner_user_id) VALUES ($1, 'Testlabor', 'private', $2)", [book.id, u.id]);
}
await db.query(
  `INSERT INTO address_book_sync (book_id, enabled, url, username, password, run_as) VALUES ($1, true, $2, 'reinhard', $3, $4)
   ON CONFLICT (book_id) DO UPDATE SET enabled = true, url = EXCLUDED.url, username = EXCLUDED.username, password = EXCLUDED.password,
     run_as = EXCLUDED.run_as, state = 'never', last_error = '', updated_at = now()`,
  [book.id, 'https://mail.cmx.local/dav/card/reinhard/default/', seal(MP, `address_book_sync:password:${book.id}`), u.id],
);
console.log(`✓ Einstellungen für ${u.display_name}: Backup (S3 Labor), Kalender und Adressbuch „Testlabor“ mit Stalwart`);
await db.end();
