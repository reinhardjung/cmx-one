/**
 * E2E gegen das echte Backend (isoliert, synthetische Daten):
 * Vorlage cmx_e2e_template = Migrationen + Seed; Arbeitsdatenbank cmx_e2e wird je Test aus der Vorlage neu erzeugt
 * (tests/e2e/helpers.ts). Startet anschliessend den Server im Entwicklungsmodus.
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import pg from 'pg';

const BASE = (process.env.CMX_TEST_PG_URL ?? 'postgres://cmx@127.0.0.1:55432').replace(/\/$/, '');
const env = {
  ...process.env,
  NODE_ENV: 'development',
  CMX_PORT: '8180',
  CMX_PUBLIC_ORIGIN: 'http://localhost:5174',
  // Schaufenster auf derselben Adresse (/shop); ohne sie lässt sich die Terminwahl dort nicht einbetten (Regel 190)
  CMX_SHOP_ORIGIN: 'http://localhost:5174',
  CMX_DEV_LOGIN: '1',
  CMX_COOKIE_SECURE: 'false',
  CMX_STORAGE_DIR: 'var/e2e-storage',
  // zufälliger Instanzschlüssel je Lauf (Tresor/Zugangsdaten), nie gespeichert
  CMX_INSTANCE_KEY: randomBytes(32).toString('base64'),
  // Tests sprechen nie mit externen Diensten: Wetter/Ortssuche auf eine unerreichbare lokale Adresse
  CMX_WEATHER_URL: 'http://127.0.0.1:9',
  CMX_GEOCODING_URL: 'http://127.0.0.1:9',
  CMX_ADDRESS_SOURCE_URL: 'http://127.0.0.1:9/addresses.zip',
  CMX_MAP_TILE_URL: 'http://127.0.0.1:9/{z}/{x}/{y}.jpeg',
  // 1.12 Stalwart-Abgleich: lokaler CardDAV-Ersatz im Test (http), kein Hintergrundlauf neben „Jetzt abgleichen“
  CMX_DAV_ALLOW_HTTP: '1',
  CMX_CARDDAV_WORKER: '0',
  // Phase 6 Kalender-Abgleich (CalDAV): ebenfalls nur über „Jetzt abgleichen“
  CMX_CALDAV_WORKER: '0',
  // 1.13 MiroTalk: unerreichbare lokale Adresse (der eingebettete Raum lädt nie einen externen Dienst)
  CMX_MEET_URL: 'http://127.0.0.1:9',
  // 1.14 KI: unerreichbares lokales Ollama (kein Modell, kein externer Dienst) – zeigt den ehrlichen Fehlerweg
  CMX_AI_URL: 'http://127.0.0.1:9',
  CMX_AI_MODEL: 'qwen2.5:1.5b',
  CMX_AI_MODEL_DIGEST: '0'.repeat(64),
  // 8.5 SMS: unerreichbare lokale SMSly-Adresse (nie ein echter Versand) – zeigt den ehrlichen Weg „Status unklar“
  CMX_SMSLY_URL: 'http://127.0.0.1:9/api/v1',
  // 6.4 Texterkennung: Ersatzwerkzeuge statt Poppler/Tesseract (deterministisch, keine Abhängigkeit vom Testrechner)
  CMX_OCR_BIN_DIR: resolve('tests/server/fake-ocr'),
  CMX_NVD: '0',
};
const admin = new pg.Client({ connectionString: `${BASE}/postgres` });
await admin.connect();
for (const db of ['cmx_e2e', 'cmx_e2e_template']) await admin.query(`DROP DATABASE IF EXISTS ${db} WITH (FORCE)`);
await admin.query('CREATE DATABASE cmx_e2e_template');
for (const [script, args] of [['apps/server/dist/main.js', ['migrate']], ['apps/server/dist/dev-seed.js', []]]) {
  const r = spawnSync('node', [script, ...args], { env: { ...env, CMX_DATABASE_URL: `${BASE}/cmx_e2e_template` }, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
await admin.query('CREATE DATABASE cmx_e2e TEMPLATE cmx_e2e_template');
await admin.end();
const srv = spawn('node', ['apps/server/dist/main.js'], { env: { ...env, CMX_DATABASE_URL: `${BASE}/cmx_e2e` }, stdio: 'inherit' });
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => srv.kill(sig));
srv.on('exit', (c) => process.exit(c ?? 0));
