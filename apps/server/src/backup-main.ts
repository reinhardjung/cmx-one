/**
 * Kopia-Sicherungsdienst (Container „backup“): `node dist/backup-worker.js` arbeitet Aufträge ab;
 * `… runs` listet die Sicherungsläufe im Repository; `… restore <lauf|latest>` stellt Datenbank, Dateiablage,
 * Pocket ID und RustDesk-Schlüssel wieder her (nur über deploy/cmx.sh kopia-restore, App gestoppt).
 */
import { KeyRing } from './auth/keys';
import { backupTick, listRuns, releaseOrphans, restoreRun, type BackupEnv } from './backup/worker';
import { ConfigError, loadConfig } from './config';
import { createPool } from './db/pool';

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (e) {
    if (e instanceof ConfigError) {
      console.error(`[config] ${e.message}`);
      process.exit(2);
    }
    throw e;
  }
  const db = createPool(config.databaseUrl, 3);
  const keys = new KeyRing(config.instanceKey);
  const e = process.env;
  const env: BackupEnv = {
    kopiaBin: e.CMX_KOPIA_BIN ?? '/usr/local/bin/kopia',
    stateDir: e.CMX_BACKUP_STATE_DIR ?? '/backup',
    storageDir: e.CMX_BACKUP_STORAGE_DIR ?? '/data/storage',
    pocketIdDir: e.CMX_BACKUP_POCKETID_DIR ?? '/data/pocketid',
    rustdeskDir: e.CMX_BACKUP_RUSTDESK_DIR ?? '/data/rustdesk',
    servicesDir: e.CMX_BACKUP_SERVICES_DIR ?? '/data/services',
    sitesDir: config.sitesDir,
    instanceKey: config.instanceKey,
    pointInTime: e.CMX_BACKUP_POINT_IN_TIME || null,
    databaseUrl: config.databaseUrl,
    allowHttp: e.CMX_BACKUP_ALLOW_HTTP === '1',
    log: (m) => console.log(m),
  };
  if (env.allowHttp) console.warn('[warn] CMX_BACKUP_ALLOW_HTTP=1 – S3 ohne TLS, nur für lokale Abnahmen.');
  if (env.pointInTime && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})$/.test(env.pointInTime)) throw new Error('Stand als Zeitpunkt angeben, z. B. 2026-12-31T02:30:00+01:00.');
  const cmd = process.argv[2];
  if (cmd === 'runs') {
    for (const r of await listRuns(env, db, keys)) console.log(`${r.run}  ${r.at}  ${r.sources.join(', ')}`);
    await db.end();
    return;
  }
  if (cmd === 'restore') {
    const which = process.argv[3] ?? '';
    if (!/^(latest|[0-9a-f-]{36})$/.test(which)) throw new Error('Lauf-ID oder „latest“ angeben.');
    await restoreRun({ ...env, pocketIdTarget: e.CMX_BACKUP_POCKETID_DIR ?? '/data/pocketid', servicesTarget: e.CMX_BACKUP_SERVICES_RESTORE_DIR ?? '/data/services-restore' }, db, keys, which, (m) => console.log(m));
    await db.end();
    return;
  }
  console.log(`[backup] Sicherungsdienst gestartet (${env.kopiaBin})`);
  let stop = false;
  let started = false;
  for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => (stop = true));
  while (!stop) {
    try {
      if (!started) await releaseOrphans(db);
      started = true;
      while (!stop && (await backupTick(env, db, keys)));
    } catch (err) {
      console.error(`[backup] ${(err as Error).message}`);
    }
    for (let i = 0; i < 15 && !stop; i++) await new Promise((r) => setTimeout(r, 1000));
  }
  await db.end();
}

main().catch((err) => {
  console.error(`[fatal] ${(err as Error).message}`);
  process.exit(1);
});
