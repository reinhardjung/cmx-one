/**
 * Entwicklung: Server-Bundle im Watch-Modus bauen und bei jeder Änderung neu starten.
 * Standardwerte zielen auf die lokale Entwicklungsdatenbank (scripts/dev-db.sh) – nie produktiv verwenden.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('../apps/server/', import.meta.url));
// Lokaler Entwicklungs-Instanzschlüssel (Tresor/Zugangsdaten): einmalig erzeugt, nur in var/ (nicht im Repository)
const keyFile = fileURLToPath(new URL('../var/dev-instance.key', import.meta.url));
if (!existsSync(keyFile)) {
  mkdirSync(fileURLToPath(new URL('../var/', import.meta.url)), { recursive: true });
  writeFileSync(keyFile, randomBytes(32).toString('base64'), { mode: 0o600 });
}
const env = {
  NODE_ENV: 'development',
  CMX_DATABASE_URL: 'postgres://cmx@127.0.0.1:55432/cmx_dev',
  CMX_DEV_LOGIN: '1',
  CMX_COOKIE_SECURE: 'false',
  CMX_INSTANCE_KEY: readFileSync(keyFile, 'utf8').trim(),
  CMX_STORAGE_DIR: fileURLToPath(new URL('../var/storage', import.meta.url)),
  ...process.env,
};
let child = null;
const restart = () => {
  if (child) child.kill('SIGTERM');
  child = spawn('node', ['--enable-source-maps', 'dist/main.js'], { cwd: root, env, stdio: 'inherit' });
};
const watcher = await build({ root, configFile: `${root}vite.config.ts`, logLevel: 'warn', build: { watch: {} } });
watcher.on('event', (e) => {
  if (e.code === 'END') restart();
  if (e.code === 'ERROR') console.error('[dev-server] Build-Fehler:', e.error?.message);
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => (child?.kill(sig), watcher.close(), process.exit(0)));
