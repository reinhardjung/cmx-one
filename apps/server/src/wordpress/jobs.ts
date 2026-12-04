/**
 * 7.3 WordPress-Aufträge (Altversion WordPressJobs): eingeplant nach Freigabe in CMX, ausgeführt vom Worker über das
 * CMX-Termix-Plugin mit dem CMX-Zugang des Servers. Höchstens ein ändernder Auftrag je Instanz; Lease abgelaufen =
 * „Ergebnis unklar“ (nie still wiederholt). Nach jeder Änderung werden die Messwerte neu abgerufen.
 */
import { WP_BACKUP_FIRST, type WpJobAction } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { connect as tlsConnect } from 'node:tls';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import { syncServer } from '../routes/terminal';
import { withTermix } from '../termix/client';
import { backupStamp, parseStatus, stampDate } from './parse';

const PLUGIN = '/plugin-api/cmx-one';
const LEASE_SECONDS = 660;
/** Messwerte automatisch alle 6 Stunden */
const REFRESH_MS = 6 * 3600_000;
const hex32 = (uuid: string) => uuid.replace(/-/g, '').toLowerCase();

/** Testersatz für die HTTP-/TLS-Messung der Website */
export const wpHooks: { probe?: (domain: string) => Promise<{ httpStatus: number | null; responseMs: number | null; sslValidUntil: string | null }> } = {};

async function probeSite(domain: string): Promise<{ httpStatus: number | null; responseMs: number | null; sslValidUntil: string | null }> {
  if (wpHooks.probe) return wpHooks.probe(domain);
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain)) return { httpStatus: null, responseMs: null, sslValidUntil: null };
  const t0 = Date.now();
  let httpStatus: number | null = 0;
  try {
    const r = await fetch(`https://${domain}/`, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(10_000) });
    httpStatus = r.status;
    await r.body?.cancel();
  } catch {
    httpStatus = 0;
  }
  const responseMs = httpStatus ? Date.now() - t0 : null;
  const sslValidUntil = await new Promise<string | null>((resolve) => {
    const s = tlsConnect({ host: domain, port: 443, servername: domain, rejectUnauthorized: false, timeout: 8_000 }, () => {
      const c = s.getPeerCertificate();
      s.end();
      const d = c?.valid_to ? new Date(c.valid_to) : null;
      resolve(d && Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null);
    });
    s.on('error', () => resolve(null));
    s.on('timeout', () => (s.destroy(), resolve(null)));
  });
  return { httpStatus, responseMs, sslValidUntil };
}

export async function enqueueWpJob(q: Queryable, instanceId: string, action: WpJobAction, extra: { slug?: string | null; slugs?: string | null; stamp?: string | null; scope?: string | null; intentHash?: Buffer | null; requestKey?: string | null; actorId?: string | null } = {}): Promise<string> {
  const id = randomUUID();
  await q.query(
    `INSERT INTO wp_job (id, instance_id, action, slug, slugs, stamp, scope, state, intent_hash, request_key, actor_id) VALUES ($1, $2, $3, $4, $5, $6, $7, 'queued', $8, $9, $10)`,
    [id, instanceId, action, extra.slug ?? null, extra.slugs ?? null, extra.stamp ?? null, extra.scope ?? null, extra.intentHash ?? null, extra.requestKey ?? null, extra.actorId ?? null],
  );
  return id;
}

interface JobRow {
  id: string;
  instance_id: string;
  action: WpJobAction;
  slug: string | null;
  slugs: string | null;
  stamp: string | null;
  scope: string | null;
}

async function fail(db: Db, job: JobRow, error: string, statusError = false) {
  await db.query("UPDATE wp_job SET state = 'failed', error = $2, finished_at = now(), lease_until = NULL WHERE id = $1 AND state = 'running'", [job.id, error]);
  if (statusError) await recordStatusError(db, job.instance_id, error);
}

async function recordStatusError(q: Queryable, instanceId: string, error: string) {
  const upd = await q.query('UPDATE wp_status SET error = $2, error_at = now() WHERE instance_id = $1', [instanceId, error]);
  if (!upd.rowCount) await q.query('INSERT INTO wp_status_error (instance_id, error) VALUES ($1, $2) ON CONFLICT (instance_id) DO UPDATE SET error = $2, error_at = now()', [instanceId, error]);
}

const REASON: Record<string, string> = {
  access_not_configured: 'CMX-Zugang ist für diesen Server nicht eingerichtet.',
  access_denied: 'Der Server lehnt den CMX-Schlüssel ab.',
  host_key_changed: 'Der Host-Schlüssel des Servers hat sich geändert. Bitte den Zugang neu prüfen.',
  host_key_unconfirmed: 'Der Host-Schlüssel ist nicht bestätigt. Bitte „Zugang prüfen“ am Server ausführen.',
  timeout: 'Zeitüberschreitung auf dem Server.',
  unreachable: 'Server nicht erreichbar.',
  wordpress_busy: 'Auf dieser Instanz läuft bereits ein Auftrag.',
  invalid_path: 'Ungültiger Installationspfad.',
};

/** einen Auftrag abarbeiten; false = nichts zu tun */
export async function wordpressTick(db: Db, config: ServerConfig, log: (m: string) => void = () => undefined): Promise<boolean> {
  await db.query("UPDATE wp_job SET state = 'unknown_result', error = 'Der Worker hat das Ergebnis nicht bestätigt.', finished_at = now(), lease_until = NULL WHERE state = 'running' AND lease_until < now()");
  const job = (
    await db.query<JobRow>(
      `UPDATE wp_job SET state = 'running', started_at = now(), lease_until = now() + make_interval(secs => $1)
       WHERE id = (SELECT id FROM wp_job WHERE state = 'queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING id, instance_id, action, slug, slugs, stamp, scope`,
      [LEASE_SECONDS],
    )
  ).rows[0];
  if (!job) return false;
  const cfg = config.termix;
  const target = (
    await db.query(
      `SELECT i.id, i.domain, i.install_path, s.id AS server_id, s.name, s.hostname, host(s.ip_address) AS ip_address, s.ssh_port, s.ssh_user, s.access_fingerprint, s.access_verified_at
         FROM instance i LEFT JOIN server s ON s.id = i.server_id AND s.deleted_at IS NULL WHERE i.id = $1 AND i.deleted_at IS NULL`,
      [job.instance_id],
    )
  ).rows[0];
  if (!cfg?.credentialId) {
    await fail(db, job, 'Termix mit CMX-Zugang ist nicht eingerichtet (deploy/cmx.sh termix-setup).', job.action === 'status');
    return true;
  }
  if (!target?.server_id) {
    await fail(db, job, 'Der Instanz ist kein Server zugeordnet.', job.action === 'status');
    return true;
  }
  if (!target.install_path) {
    await fail(db, job, 'Installationspfad der Instanz fehlt.', job.action === 'status');
    return true;
  }
  if (!target.access_verified_at) {
    await fail(db, job, 'CMX-Zugang des Servers ist noch nicht geprüft.', job.action === 'status');
    return true;
  }
  const stamp = job.action === 'status' ? undefined : backupStamp();
  let result: { exit_code: number | null; timed_out: boolean; stdout: string; stderr: string };
  try {
    const hostId = await syncServer(db, cfg, { id: target.server_id, name: target.name, hostname: target.hostname, ip_address: target.ip_address, ssh_port: target.ssh_port, ssh_user: target.ssh_user });
    result = await withTermix(cfg, (api) =>
      api<typeof result>(
        'POST',
        `${PLUGIN}/wordpress/run`,
        {
          installation: cfg.installation,
          host_id: hostId,
          fingerprint: target.access_fingerprint ?? null,
          instance: hex32(job.instance_id),
          path: target.install_path,
          action: job.action,
          ...(job.slug ? { slug: job.slug } : {}),
          ...(job.slugs ? { slugs: job.slugs } : {}),
          ...(job.stamp ? { stamp: job.stamp } : {}),
          ...(job.scope ? { scope: job.scope } : {}),
          ...(stamp ? { backup_stamp: stamp } : {}),
        },
        (job.action === 'status' ? 90 : 600) * 1000,
      ),
    );
  } catch (e) {
    const reason = (e as { reason?: string }).reason ?? '';
    await fail(db, job, REASON[reason] ?? (e as Error).message, job.action === 'status');
    log(`[wordpress] ${job.action} ${job.instance_id}: ${reason || (e as Error).message}`);
    return true;
  }
  const output = `${result.stdout}${result.stderr ? `\n${result.stderr}` : ''}`;
  if (job.action === 'status') {
    if (result.exit_code !== 0 && !result.stdout.includes('@@CMX:version')) {
      await fail(db, job, result.exit_code === 126 ? 'WP-CLI ist auf dem Server nicht installiert.' : result.exit_code === 125 ? 'Installationspfad nicht gefunden.' : `WP-CLI-Abfrage fehlgeschlagen (Code ${result.exit_code ?? 'unbekannt'}).`, true);
      return true;
    }
    try {
      const st = parseStatus(result.stdout, target.install_path);
      const probe = await probeSite(String(target.domain ?? '').trim().toLowerCase());
      await withTx(db, async (tx) => {
        await tx.query(
          `INSERT INTO wp_status (instance_id, checked_at, wp_version, wp_update, php_version, db_version, php_errors_24h, php_fatal_24h, ssl_valid_until, http_status, response_ms, debug_display, auto_updates, admin_users, disk_bytes, error, error_at)
           VALUES ($1, now(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NULL, NULL)
           ON CONFLICT (instance_id) DO UPDATE SET checked_at = now(), wp_version = $2, wp_update = $3, php_version = $4, db_version = $5, php_errors_24h = $6, php_fatal_24h = $7,
             ssl_valid_until = $8, http_status = $9, response_ms = $10, debug_display = $11, auto_updates = $12, admin_users = $13, disk_bytes = $14, error = NULL, error_at = NULL`,
          [job.instance_id, st.wpVersion, st.wpUpdate, st.phpVersion, st.dbVersion, st.errors.length, st.errors.filter((x) => x.level === 'fatal').length, probe.sslValidUntil, probe.httpStatus, probe.responseMs, st.debugDisplay, st.autoUpdates, st.adminUsers, st.diskBytes],
        );
        await tx.query('DELETE FROM wp_status_error WHERE instance_id = $1', [job.instance_id]);
        await tx.query('DELETE FROM wp_component WHERE instance_id = $1', [job.instance_id]);
        for (const [kind, list] of [['plugin', st.plugins], ['theme', st.themes]] as const)
          for (const c of list) await tx.query('INSERT INTO wp_component (instance_id, kind, slug, name, version, active, update_version) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING', [job.instance_id, kind, c.slug, c.name, c.version, c.active, c.updateVersion]);
        await tx.query('DELETE FROM wp_php_error WHERE instance_id = $1', [job.instance_id]);
        for (const x of st.errors.slice(-20)) await tx.query('INSERT INTO wp_php_error (instance_id, at, level, message, source) VALUES ($1, $2, $3, $4, $5)', [job.instance_id, x.at, x.level, x.message, x.source]);
        await tx.query('DELETE FROM wp_backup WHERE instance_id = $1 AND NOT (stamp = ANY($2::text[]))', [job.instance_id, st.backups]);
        for (const b of st.backups) await tx.query('INSERT INTO wp_backup (instance_id, stamp, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [job.instance_id, b, stampDate(b)]);
        await tx.query("UPDATE wp_job SET state = 'succeeded', exit_code = $2, output = '', finished_at = now(), lease_until = NULL WHERE id = $1 AND state = 'running'", [job.id, result.exit_code]);
      });
    } catch (e) {
      await fail(db, job, (e as Error).message, true);
    }
    return true;
  }
  const ok = result.exit_code === 0 && !result.timed_out;
  const made = /CMX_BACKUP:(\d{8}T\d{6}Z)/.exec(result.stdout)?.[1] ?? null;
  await withTx(db, async (tx) => {
    if (made) await tx.query('INSERT INTO wp_backup (instance_id, stamp, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [job.instance_id, made, stampDate(made)]);
    await tx.query(
      `UPDATE wp_job SET state = $2, exit_code = $3, backup_stamp = $4, output = $5, error = $6, finished_at = now(), lease_until = NULL WHERE id = $1 AND state = 'running'`,
      [
        job.id,
        result.timed_out ? 'unknown_result' : ok ? 'succeeded' : 'failed',
        result.exit_code,
        made,
        output.slice(-65_536),
        ok ? null : result.timed_out ? 'Zeitüberschreitung – Ergebnis auf dem Server prüfen.' : WP_BACKUP_FIRST.includes(job.action) && !made ? 'Sicherung vor der Änderung fehlgeschlagen – nichts geändert.' : `Fehlgeschlagen (Code ${result.exit_code ?? 'unbekannt'}).`,
      ],
    );
    // Messwerte nach der Änderung neu abrufen
    if (job.action !== 'backup') await enqueueWpJob(tx, job.instance_id, 'status');
  });
  log(`[wordpress] ${job.action} ${job.instance_id}: ${ok ? 'ok' : 'Fehler'}`);
  return true;
}

/** Messwerte regelmässig abrufen: Instanzen mit geprüftem CMX-Zugang, Installationspfad und alter/fehlender Messung */
export async function scheduleWpRefresh(db: Db): Promise<number> {
  const due = (
    await db.query(
      `SELECT i.id FROM instance i JOIN server s ON s.id = i.server_id AND s.deleted_at IS NULL AND s.access_verified_at IS NOT NULL
         LEFT JOIN wp_status w ON w.instance_id = i.id
        WHERE i.deleted_at IS NULL AND NOT i.archived AND i.install_path <> '' AND i.application ~* '^\\s*wordpress\\M'
          AND (w.checked_at IS NULL OR w.checked_at < now() - make_interval(secs => $1))
          AND NOT EXISTS (SELECT 1 FROM wp_job j WHERE j.instance_id = i.id AND j.action = 'status' AND (j.state IN ('queued','running') OR j.created_at > now() - interval '1 hour'))
        LIMIT 20`,
      [REFRESH_MS / 1000],
    )
  ).rows;
  for (const r of due) await enqueueWpJob(db, r.id, 'status');
  return due.length;
}

export function startWordPressWorker(db: Db, config: ServerConfig, log: (m: string) => void): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let lastSchedule = 0;
  const loop = async () => {
    try {
      if (config.termix?.credentialId && Date.now() - lastSchedule > 10 * 60_000) {
        lastSchedule = Date.now();
        await scheduleWpRefresh(db);
      }
      for (let i = 0; i < 20 && !stopped && (await wordpressTick(db, config, log)); i++);
    } catch (e) {
      log(`[wordpress] Fehler: ${(e as Error).message}`);
    }
    if (!stopped) timer = setTimeout(() => void loop(), 3_000);
  };
  void loop();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
