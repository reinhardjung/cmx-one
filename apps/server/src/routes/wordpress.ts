/**
 * 7.3 WordPress wie Altversion (CMX Server + Termix-Plugin, WP-CLI): Shop → Home mit echten Messwerten, CMX-Zugang je
 * Server (Host-Schlüssel per SHA-256 bestätigt), freigegebene Aufträge (Vorschau mit WP-CLI-Schritten, Intent-Hash,
 * Anfrageschlüssel) mit Sicherung davor, Sicherungen und Wiederherstellung. Nur die Administration ändert.
 */
import {
  ApiError,
  WP_BACKUP_FIRST,
  WP_JOB_TEXT,
  wpJobIssues,
  wpJobSteps,
  type ServerAccess,
  type ServerAccessCheck,
  type WpBackup,
  type WpIntent,
  type WpJob,
  type WpJobAction,
  type WpJobInput,
  type WpSite,
} from '@cmx/contracts';
import { createHash } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Queryable } from '../db/pool';
import type { Actor } from '../engine/types';
import { requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { withTermix } from '../termix/client';
import { syncServer } from './terminal';
import { enqueueWpJob } from '../wordpress/jobs';

const PLUGIN = '/plugin-api/cmx-one';
const KEY_RE = /^[A-Za-z0-9-]{8,80}$/;
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest();

function requireAdmin(actor: Actor, perm: 'servers.write' | 'instances.write') {
  requirePerm(actor, perm);
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
}

const JOB_SELECT = 'SELECT j.*, coalesce(u.display_name, CASE WHEN j.actor_id IS NULL THEN \'System\' ELSE \'\' END) AS actor_name FROM wp_job j LEFT JOIN app_user u ON u.id = j.actor_id';
function jobDto(r: Record<string, unknown>): WpJob {
  const action = r.action as WpJobAction;
  const what = r.slug ? ` „${r.slug}“` : r.action === 'restore' ? ` ${r.stamp} (${r.scope === 'all' ? 'alles' : r.scope === 'files' ? 'Dateien' : 'Datenbank'})` : r.slugs ? ` (${String(r.slugs).split(',').length})` : '';
  return {
    id: r.id as string,
    instanceId: r.instance_id as string,
    action,
    label: WP_JOB_TEXT[action] + what,
    state: r.state as WpJob['state'],
    exitCode: (r.exit_code as number | null) ?? null,
    backupStamp: (r.backup_stamp as string | null) ?? null,
    output: r.output as string,
    error: (r.error as string | null) ?? null,
    actorName: r.actor_name as string,
    createdAt: iso(r.created_at)!,
    startedAt: iso(r.started_at),
    finishedAt: iso(r.finished_at),
  };
}

function parseInput(b: unknown): WpJobInput {
  if (!isRecord(b) || typeof b.action !== 'string' || !(b.action in WP_JOB_TEXT) || b.action === 'status') throw new ApiError('validation', 'Unbekannte WordPress-Aktion.');
  const i: WpJobInput = {
    action: b.action as WpJobInput['action'],
    ...(typeof b.slug === 'string' ? { slug: b.slug.trim().toLowerCase() } : {}),
    ...(Array.isArray(b.slugs) ? { slugs: b.slugs.map(String) } : {}),
    ...(typeof b.stamp === 'string' ? { stamp: b.stamp } : {}),
    ...(typeof b.scope === 'string' ? { scope: b.scope as WpJobInput['scope'] } : {}),
  };
  const err = wpJobIssues(i);
  if (err) throw new ApiError('validation', err);
  return i;
}

async function wpInstance(q: Queryable, id: string) {
  if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Instanz nicht gefunden.');
  const r = (
    await q.query(
      `SELECT i.id, i.name, i.domain, i.install_path, i.application, i.server_id, s.access_verified_at, s.access_fingerprint
         FROM instance i LEFT JOIN server s ON s.id = i.server_id AND s.deleted_at IS NULL WHERE i.id = $1 AND i.deleted_at IS NULL`,
      [id],
    )
  ).rows[0];
  if (!r || !/^\s*wordpress\b/i.test(r.application)) throw new ApiError('not_found', 'WordPress-Instanz nicht gefunden.');
  return r as { id: string; name: string; domain: string; install_path: string; server_id: string | null; access_verified_at: string | null; access_fingerprint: string | null };
}

const intentOf = (inst: { id: string; install_path: string; access_fingerprint: string | null }, i: WpJobInput) =>
  sha(JSON.stringify([inst.id, inst.install_path, inst.access_fingerprint, i.action, i.slug ?? null, i.slugs ?? null, i.stamp ?? null, i.scope ?? null]));

export function registerWordPressRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/wordpress/sites', async (req): Promise<WpSite[]> => {
    const actor = actorOf(req);
    requirePerm(actor, 'instances.read');
    const rows = (
      await db.query(
        `SELECT i.id::text, i.name, i.domain, i.status, i.server_id::text, coalesce(s.name, '') AS server_name, i.contact_id::text,
                w.*, w.error AS w_error, e.error AS e_error,
                (SELECT max(created_at) FROM wp_backup b WHERE b.instance_id = i.id) AS last_backup_at
           FROM instance i LEFT JOIN server s ON s.id = i.server_id AND s.deleted_at IS NULL
           LEFT JOIN wp_status w ON w.instance_id = i.id LEFT JOIN wp_status_error e ON e.instance_id = i.id
          WHERE i.deleted_at IS NULL AND NOT i.archived AND i.application ~* '^\\s*wordpress\\M'
          ORDER BY i.name, i.id`,
      )
    ).rows;
    const ids = rows.filter((x) => x.checked_at).map((x) => x.id);
    const comps = ids.length ? (await db.query('SELECT * FROM wp_component WHERE instance_id = ANY($1::uuid[]) ORDER BY lower(name)', [ids])).rows : [];
    const errs = ids.length ? (await db.query('SELECT * FROM wp_php_error WHERE instance_id = ANY($1::uuid[]) ORDER BY at DESC', [ids])).rows : [];
    return rows.map((x) => {
      const mine = (kind: string) => comps.filter((c) => c.instance_id === x.id && c.kind === kind).map((c) => ({ slug: c.slug, name: c.name, version: c.version, active: c.active, updateVersion: c.update_version }));
      return {
        instanceId: x.id,
        name: x.name,
        domain: x.domain,
        status: x.status,
        serverId: x.server_id,
        serverName: x.server_name,
        contactId: x.contact_id,
        site: x.checked_at
          ? {
              checkedAt: iso(x.checked_at)!,
              wpVersion: x.wp_version,
              wpUpdate: x.wp_update,
              phpVersion: x.php_version,
              dbVersion: x.db_version,
              plugins: mine('plugin'),
              themes: mine('theme'),
              phpErrors24h: x.php_errors_24h,
              phpFatal24h: x.php_fatal_24h,
              recentErrors: errs.filter((e) => e.instance_id === x.id).slice(0, 10).map((e) => ({ at: iso(e.at)!, level: e.level, message: e.message, source: e.source })),
              sslValidUntil: x.ssl_valid_until ? new Date(x.ssl_valid_until).toISOString().slice(0, 10) : null,
              httpStatus: x.http_status,
              responseMs: x.response_ms,
              lastBackupAt: iso(x.last_backup_at),
              debugDisplay: x.debug_display,
              autoUpdates: x.auto_updates,
              adminUsers: x.admin_users,
              diskBytes: x.disk_bytes === null ? null : Number(x.disk_bytes),
            }
          : null,
        error: x.w_error ?? x.e_error ?? null,
      };
    });
  });

  /* ------------------------------------------------------------ CMX-Zugang je Server */
  async function accessOf(serverId: string): Promise<ServerAccess> {
    const s = (await db.query('SELECT ssh_user, access_fingerprint, access_verified_at FROM server WHERE id = $1 AND deleted_at IS NULL', [serverId])).rows[0];
    if (!s) throw new ApiError('not_found', 'Server nicht gefunden.');
    const key = config.termix?.publicKey ?? '';
    return {
      configured: !!(config.termix?.credentialId && key),
      publicKey: key,
      installCommand: key ? `mkdir -p ~/.ssh && chmod 700 ~/.ssh && grep -qxF '${key}' ~/.ssh/authorized_keys 2>/dev/null || echo '${key}' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys` : '',
      sshUser: s.ssh_user,
      fingerprint: s.access_fingerprint,
      verifiedAt: iso(s.access_verified_at),
    };
  }

  r.get('/api/v1/servers/:id/cmx-access', async (req) => {
    requirePerm(actorOf(req), 'servers.read');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Server nicht gefunden.');
    return accessOf(req.params.id!);
  });

  r.post('/api/v1/servers/:id/cmx-access/verify', async (req): Promise<ServerAccessCheck> => {
    const actor = actorOf(req);
    requireAdmin(actor, 'servers.write');
    const c = config.termix;
    if (!c?.credentialId) throw new ApiError('unavailable', 'Termix mit CMX-Zugang ist nicht eingerichtet (deploy/cmx.sh termix-setup).');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Server nicht gefunden.');
    const b = await req.body();
    const expected = isRecord(b) && typeof b.fingerprint === 'string' ? b.fingerprint : null;
    if (expected !== null && !/^SHA256:[A-Za-z0-9+/]{43}$/.test(expected)) throw new ApiError('validation', 'Ungültiger Fingerabdruck.');
    const server = (await db.query('SELECT id, name, hostname, host(ip_address) AS ip_address, ssh_port, ssh_user, access_fingerprint FROM server WHERE id = $1 AND deleted_at IS NULL', [req.params.id])).rows[0];
    if (!server) throw new ApiError('not_found', 'Server nicht gefunden.');
    const hostId = await syncServer(db, c, server);
    let res: { state: 'verified' | 'confirm'; fingerprint: string | null };
    try {
      res = await withTermix(c, (api) => api('POST', `${PLUGIN}/access/verify`, { installation: c.installation, host_id: hostId, expected: expected ?? server.access_fingerprint ?? null }, 30_000));
    } catch (e) {
      const reason = (e as { reason?: string }).reason;
      const text: Record<string, string> = {
        access_denied: `Der Server lehnt den CMX-Schlüssel ab. Bitte den öffentlichen Schlüssel beim SSH-Benutzer „${server.ssh_user}“ eintragen.`,
        host_key_changed: 'Der Host-Schlüssel des Servers stimmt nicht mit dem bestätigten Fingerabdruck überein. Verbindung abgelehnt.',
        unreachable: 'Server nicht erreichbar.',
        timeout: 'Zeitüberschreitung beim Verbinden.',
      };
      if (reason && text[reason]) throw new ApiError(reason === 'host_key_changed' ? 'conflict' : 'validation', text[reason]);
      throw e;
    }
    if (res.state === 'confirm') {
      if (!res.fingerprint || !/^SHA256:[A-Za-z0-9+/]{43}$/.test(res.fingerprint)) throw new ApiError('unavailable', 'Termix lieferte keinen gültigen Fingerabdruck.');
      return { state: 'confirm', fingerprint: res.fingerprint };
    }
    const fp = res.fingerprint ?? expected ?? server.access_fingerprint ?? null;
    await db.query('UPDATE server SET access_fingerprint = $2, access_verified_at = now() WHERE id = $1', [server.id, fp]);
    await audit(db, actor, 'server', server.id, 'update', `CMX-Zugang geprüft${fp ? ` (Host-Schlüssel ${fp})` : ' (Host-Schlüssel in Termix bestätigt)'}`);
    return { state: 'verified', access: await accessOf(server.id) };
  });

  /* ------------------------------------------------------------ Aufträge */
  r.post('/api/v1/wordpress/sites/:id/refresh', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor, 'instances.write');
    const inst = await wpInstance(db, req.params.id!);
    if (!inst.access_verified_at) throw new ApiError('validation', 'Zuerst am Server den CMX-Zugang prüfen.');
    const open = (await db.query("SELECT id FROM wp_job WHERE instance_id = $1 AND action = 'status' AND state IN ('queued','running')", [inst.id])).rows[0];
    const id = open?.id ?? (await enqueueWpJob(db, inst.id, 'status', { actorId: actor.user.id }));
    return jobDto((await db.query(`${JOB_SELECT} WHERE j.id = $1`, [id])).rows[0]);
  });

  r.post('/api/v1/wordpress/sites/:id/preview', async (req): Promise<WpIntent> => {
    const actor = actorOf(req);
    requireAdmin(actor, 'instances.write');
    const inst = await wpInstance(db, req.params.id!);
    const i = parseInput(await req.body());
    if (!inst.access_verified_at) throw new ApiError('validation', 'Zuerst am Server den CMX-Zugang prüfen.');
    if (!inst.install_path) throw new ApiError('validation', 'Installationspfad der Instanz fehlt.');
    if (i.action === 'restore' && !(await db.query('SELECT 1 FROM wp_backup WHERE instance_id = $1 AND stamp = $2', [inst.id, i.stamp])).rowCount) throw new ApiError('validation', 'Diese Sicherung ist nicht (mehr) vorhanden.');
    const backupFirst = WP_BACKUP_FIRST.includes(i.action);
    return {
      intentHash: intentOf(inst, i).toString('hex'),
      backupFirst,
      steps: wpJobSteps(i),
      effects: `${WP_JOB_TEXT[i.action]} auf „${inst.name}“ (${inst.domain || inst.install_path}) über den CMX-Zugang des Servers.${backupFirst ? ' Vorher werden Datenbank und wp-content auf dem Server gesichert; schlägt die Sicherung fehl, wird nichts geändert.' : ''}`,
    };
  });

  r.post('/api/v1/wordpress/sites/:id/jobs', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor, 'instances.write');
    const b = await req.body();
    if (!isRecord(b) || typeof b.intentHash !== 'string' || typeof b.requestKey !== 'string' || !KEY_RE.test(b.requestKey)) throw new ApiError('validation', 'Erwartet { action, intentHash, requestKey }.');
    const i = parseInput(b);
    return withTx(db, async (tx) => {
      const prev = (await tx.query(`${JOB_SELECT} WHERE j.actor_id = $1 AND j.request_key = $2`, [actor.user.id, b.requestKey])).rows[0];
      if (prev) return jobDto(prev);
      const inst = await wpInstance(tx, req.params.id!);
      if (intentOf(inst, i).toString('hex') !== b.intentHash) throw new ApiError('conflict', 'Instanz oder Zugang haben sich geändert. Bitte die Vorschau neu öffnen.');
      if (!inst.access_verified_at) throw new ApiError('validation', 'Zuerst am Server den CMX-Zugang prüfen.');
      let id: string;
      try {
        id = await enqueueWpJob(tx, inst.id, i.action, { slug: i.slug ?? null, slugs: i.slugs?.join(',') ?? null, stamp: i.stamp ?? null, scope: i.scope ?? null, intentHash: intentOf(inst, i), requestKey: b.requestKey as string, actorId: actor.user.id });
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new ApiError('conflict', 'Auf dieser Instanz ist bereits ein Auftrag eingeplant oder in Ausführung.');
        throw e;
      }
      await audit(tx, actor, 'instance', inst.id, 'update', `WordPress: ${WP_JOB_TEXT[i.action]}${i.slug ? ` „${i.slug}“` : ''}${i.slugs ? ` (${i.slugs.join(', ')})` : ''}${i.stamp ? ` ${i.stamp}/${i.scope}` : ''} freigegeben`);
      return jobDto((await tx.query(`${JOB_SELECT} WHERE j.id = $1`, [id])).rows[0]);
    });
  });

  r.get('/api/v1/wordpress/sites/:id/jobs', async (req) => {
    requirePerm(actorOf(req), 'instances.read');
    const inst = await wpInstance(db, req.params.id!);
    // erfolgreiche Messwert-Abrufe nicht im Protokoll (stehen als „Stand“ an der Website)
    return (await db.query(`${JOB_SELECT} WHERE j.instance_id = $1 AND NOT (j.action = 'status' AND j.state = 'succeeded') ORDER BY j.created_at DESC LIMIT 20`, [inst.id])).rows.map(jobDto);
  });

  r.get('/api/v1/wordpress/jobs/:id', async (req) => {
    requirePerm(actorOf(req), 'instances.read');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Auftrag nicht gefunden.');
    const row = (await db.query(`${JOB_SELECT} WHERE j.id = $1`, [req.params.id])).rows[0];
    if (!row) throw new ApiError('not_found', 'Auftrag nicht gefunden.');
    return jobDto(row);
  });

  r.post('/api/v1/wordpress/jobs/:id/cancel', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor, 'instances.write');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Auftrag nicht gefunden.');
    const done = await db.query("UPDATE wp_job SET state = 'cancelled', finished_at = now() WHERE id = $1 AND state = 'queued'", [req.params.id]);
    if (!done.rowCount) throw new ApiError('conflict', 'Der Auftrag läuft bereits oder ist abgeschlossen.');
    return jobDto((await db.query(`${JOB_SELECT} WHERE j.id = $1`, [req.params.id])).rows[0]);
  });

  r.get('/api/v1/wordpress/sites/:id/backups', async (req): Promise<WpBackup[]> => {
    requirePerm(actorOf(req), 'instances.read');
    const inst = await wpInstance(db, req.params.id!);
    return (await db.query('SELECT stamp, created_at FROM wp_backup WHERE instance_id = $1 ORDER BY created_at DESC LIMIT 50', [inst.id])).rows.map((x) => ({ stamp: x.stamp, createdAt: iso(x.created_at)! }));
  });
}
