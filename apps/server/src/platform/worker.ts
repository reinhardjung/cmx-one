/**
 * 7.2 Plattform-Worker im App-Prozess (wie Altversion „executor“): arbeitet eingeplante Prüfaufträge ab, meldet ein
 * Lebenszeichen und setzt Aufträge mit abgelaufener Lease auf „Ergebnis unklar“ (nie stillschweigend wiederholt).
 */
import { randomUUID } from 'node:crypto';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import { installationServices, type CheckResult } from './services';

const LEASE_SECONDS = 60;

/** Dienste aus der Konfiguration übernehmen; nicht mehr eingerichtete werden deaktiviert (Verlauf bleibt) */
export async function syncServices(db: Db, config: ServerConfig): Promise<number> {
  const defs = installationServices(config, db);
  return withTx(db, async (tx) => {
    let changed = 0;
    for (const d of defs) {
      const r = await tx.query(
        `INSERT INTO platform_service (id, key, name, endpoint) VALUES ($1, $2, $3, $4)
         ON CONFLICT (key) DO UPDATE SET name = $3, endpoint = $4, enabled = true,
           version = platform_service.version + CASE WHEN platform_service.name = $3 AND platform_service.endpoint = $4 AND platform_service.enabled THEN 0 ELSE 1 END
         RETURNING (xmax = 0) AS inserted, version`,
        [randomUUID(), d.key, d.name, d.endpoint],
      );
      if (r.rows[0]?.inserted) changed++;
    }
    const keys = defs.map((d) => d.key);
    const off = await tx.query('UPDATE platform_service SET enabled = false, version = version + 1 WHERE enabled AND NOT (key = ANY($1::text[]))', [keys]);
    return changed + (off.rowCount ?? 0);
  });
}

export async function platformHeartbeat(q: Queryable): Promise<void> {
  await q.query('INSERT INTO platform_worker (id, seen_at) VALUES (1, now()) ON CONFLICT (id) DO UPDATE SET seen_at = now()');
}

/** einen Auftrag abarbeiten; false = nichts zu tun */
export async function platformTick(db: Db, config: ServerConfig, log: (m: string) => void = () => undefined): Promise<boolean> {
  await platformHeartbeat(db);
  await db.query("UPDATE platform_action SET state = 'unknown_result', result_code = 'lease_expired', finished_at = now(), lease_until = NULL WHERE state = 'running' AND lease_until < now()");
  const job = (
    await db.query(
      `UPDATE platform_action SET state = 'running', started_at = now(), lease_until = now() + make_interval(secs => $1)
       WHERE id = (SELECT id FROM platform_action WHERE state = 'queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING id, service_id`,
      [LEASE_SECONDS],
    )
  ).rows[0] as { id: string; service_id: string } | undefined;
  if (!job) return false;
  const svc = (await db.query('SELECT key, enabled FROM platform_service WHERE id = $1', [job.service_id])).rows[0];
  const def = svc?.enabled ? installationServices(config, db).find((d) => d.key === svc.key) : undefined;
  if (!def) {
    await db.query("UPDATE platform_action SET state = 'failed', result_code = 'not_configured', finished_at = now(), lease_until = NULL WHERE id = $1 AND state = 'running'", [job.id]);
    return true;
  }
  let result: CheckResult;
  try {
    result = await def.check();
  } catch {
    result = { state: 'unknown', version: null, code: 'unreachable' };
  }
  await withTx(db, async (tx) => {
    const done = await tx.query("UPDATE platform_action SET state = 'succeeded', result_code = $2, finished_at = now(), lease_until = NULL WHERE id = $1 AND state = 'running'", [job.id, result.code]);
    // nur ein bestätigter Auftrag schreibt den Dienstzustand
    if (done.rowCount) await tx.query('UPDATE platform_service SET state = $2, observed_version = $3, result_code = $4, checked_at = now() WHERE id = $1', [job.service_id, result.state, result.version, result.code]);
  });
  log(`[platform] ${def.key}: ${result.state} (${result.code})`);
  return true;
}

export function startPlatformWorker(db: Db, config: ServerConfig, log: (m: string) => void): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const loop = async () => {
    try {
      // alle wartenden Aufträge nacheinander, dann kurz ruhen
      for (let i = 0; i < 50 && !stopped && (await platformTick(db, config, log)); i++);
    } catch (e) {
      log(`[platform] Fehler: ${(e as Error).message}`);
    }
    if (!stopped) timer = setTimeout(() => void loop(), 2_000);
  };
  // beim Start die Dienste der Installation übernehmen (wie „Dienste aus der Installation übernehmen“)
  void syncServices(db, config).catch((e) => log(`[platform] Abgleich: ${(e as Error).message}`)).finally(() => void loop());
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
