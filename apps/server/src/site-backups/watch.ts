/**
 * Backup-Überwachung der Hosting-Server (Reiny 20.12.2026): CMX liest stündlich je bereitem Hosting-Server den Stand der
 * täglichen Website-Sicherungen (/srv/cmx/bin/cmx-backup --status über das CMX-Termix-Plugin, Auftrag „backups“) und
 * meldet je Website ein System-Ticket, wenn die jüngste Sicherung älter als 26 h ist, fehlt oder der letzte Lauf
 * fehlschlug (Alarmregel S3). Ist sie wieder in Ordnung, wird der Vorfall entstört. Eine fehlgeschlagene Abfrage
 * (Server nicht erreichbar) gibt kein Ticket – dafür sind Beszel, Wazuh und der Sicherheitsstatus da.
 */
import { backupStamp, siteBackupState, type ServerSiteBackups, type SiteBackup } from '@cmx/contracts';
import { KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import { withTx, type Db } from '../db/pool';
import { isRecord } from '../engine/values';
import { alreadyReported } from '../platform/auto-entry';
import { alarmIntake } from '../routes/alarms';
import { hostingFile, parseLines } from '../routes/hosting';
import { termixHostId } from '../routes/terminal';
import { withTermix, type TermixConfig } from '../termix/client';
import { reasonText } from '../wordpress/remote';

const PLUGIN = '/plugin-api/cmx-one';
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
/** Abstand der Abfragen je Server */
export const SITE_BACKUP_CHECK_MINUTES = 60;

/** Testersatz */
export const siteBackupHooks: { now?: () => number } = {};
const now = () => (siteBackupHooks.now ?? Date.now)();

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const txt = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max) : '');
const int = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : 0);

export async function pluginCall<R>(cfg: TermixConfig, path: string, body: Record<string, unknown>, timeoutMs: number): Promise<R> {
  try {
    return await withTermix(cfg, (api) => api<R>('POST', `${PLUGIN}${path}`, { installation: cfg.installation, ...body }, timeoutMs));
  } catch (e) {
    const reason = (e as { reason?: string }).reason;
    throw Object.assign(new Error(reason === 'upload_failed' ? 'cmx-backup konnte nicht übertragen werden.' : reasonText(e)), { reason });
  }
}

interface ParsedSite {
  domain: string;
  type: 'wordpress' | 'astro';
  count: number;
  latestAt: string | null;
  bytes: number | null;
  since: string | null;
  lastRunAt: string | null;
  lastOk: boolean | null;
  lastError: string | null;
}

/** Antwort von cmx-backup --status prüfen (nur bekannte Felder, Domains nach Muster) */
export function parseBackupStatus(res: Record<string, unknown>): { cron: boolean | null; sites: ParsedSite[] } {
  const sites: ParsedSite[] = [];
  for (const x of Array.isArray(res.sites) ? res.sites.slice(0, 500) : []) {
    if (!isRecord(x)) continue;
    const domain = String(x.domain ?? '').toLowerCase();
    if (!DOMAIN_RE.test(domain) || domain.length > 253) continue;
    const last = isRecord(x.last) ? x.last : null;
    const since = typeof x.since === 'number' && x.since > 0 ? new Date(x.since * 1000).toISOString() : null;
    sites.push({
      domain,
      type: x.type === 'wordpress' ? 'wordpress' : 'astro',
      count: int(x.count),
      latestAt: backupStamp(x.latest),
      bytes: typeof x.bytes === 'number' && x.bytes > 0 ? Math.round(x.bytes) : null,
      since,
      lastRunAt: last ? backupStamp(last.at) : null,
      lastOk: last && typeof last.ok === 'boolean' ? last.ok : null,
      lastError: last ? txt(last.error, 200) || null : null,
    });
  }
  return { cron: typeof res.cron === 'boolean' ? res.cron : null, sites };
}

export interface ServerRow {
  id: string;
  name: string;
  hostname: string;
  ip_address: string | null;
  ssh_port: number;
  ssh_user: string;
  access_fingerprint: string;
}

/** Stand eines Hosting-Servers abfragen, speichern und Alarme auswerten */
export async function checkServerBackups(db: Db, config: ServerConfig, serverId: string): Promise<void> {
  const cfg = config.termix;
  if (!cfg?.credentialId || !cfg.publicKey) return;
  const s = (await db.query('SELECT id, name, hostname, host(ip_address) AS ip_address, ssh_port, ssh_user, access_fingerprint FROM server WHERE id = $1 AND deleted_at IS NULL', [serverId])).rows[0] as ServerRow | undefined;
  if (!s?.access_fingerprint) return;
  let parsed: ReturnType<typeof parseBackupStatus>;
  try {
    const hostId = await termixHostId(db, cfg, s);
    // cmx-backup vorher übertragen: der Server nutzt immer den Stand dieser CMX-Version
    await pluginCall(cfg, '/hosting/upload', { host_id: hostId, fingerprint: s.access_fingerprint, file: 'cmx-backup', content: hostingFile('cmx-backup').toString('base64') }, 60_000);
    const out = await pluginCall<{ exit_code: number; stdout: string; stderr: string }>(cfg, '/hosting/job', { host_id: hostId, fingerprint: s.access_fingerprint, action: 'backups' }, 120_000);
    const res = parseLines(out.stdout).result;
    if (!res || res.ok !== true) throw new Error(txt(res?.error, 300) || txt(out.stderr || out.stdout, 300) || 'Keine Antwort von cmx-backup.');
    parsed = parseBackupStatus(res);
  } catch (e) {
    await db.query(
      `INSERT INTO site_backup_check (server_id, error, error_at) VALUES ($1, $2, now())
       ON CONFLICT (server_id) DO UPDATE SET error = $2, error_at = now()`,
      [s.id, txt((e as Error).message, 500) || 'Abfrage fehlgeschlagen.'],
    );
    return;
  }
  await withTx(db, async (tx) => {
    await tx.query(
      `INSERT INTO site_backup_check (server_id, checked_at, error, error_at, cron) VALUES ($1, now(), NULL, NULL, $2)
       ON CONFLICT (server_id) DO UPDATE SET checked_at = now(), error = NULL, error_at = NULL, cron = $2`,
      [s.id, parsed.cron],
    );
    await tx.query('DELETE FROM site_backup WHERE server_id = $1 AND NOT (domain = ANY($2::text[]))', [s.id, parsed.sites.map((x) => x.domain)]);
    for (const x of parsed.sites)
      await tx.query(
        `INSERT INTO site_backup (server_id, domain, type, count, latest_at, bytes, since, last_run_at, last_ok, last_error)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (server_id, domain) DO UPDATE SET type = $3, count = $4, latest_at = $5, bytes = $6, since = $7, last_run_at = $8, last_ok = $9, last_error = $10`,
        [s.id, x.domain, x.type, x.count, x.latestAt, x.bytes, x.since, x.lastRunAt, x.lastOk, x.lastError],
      );
  });
  await evaluateSiteBackupAlarms(db, config, s.id);
}

/** gespeicherter Stand eines Servers (ohne Abfrage) */
export async function serverSiteBackups(db: Db, serverId: string): Promise<ServerSiteBackups> {
  const c = (await db.query('SELECT checked_at, error, cron FROM site_backup_check WHERE server_id = $1', [serverId])).rows[0];
  return { serverId, checkedAt: iso(c?.checked_at), error: (c?.error as string | null) ?? null, cron: (c?.cron as boolean | null) ?? null, sites: await siteBackups(db, serverId) };
}

/** alle Websites (oder die eines Servers) mit Ampel; schlechteste zuerst */
export async function siteBackups(db: Db, serverId?: string): Promise<SiteBackup[]> {
  const rows = (
    await db.query(
      `SELECT b.*, s.name AS server_name, i.id AS instance_id, i.name AS instance_name, c.saved_stamp, c.tries, c.error AS store_error, c.domain IS NOT NULL AS stored
       FROM site_backup b JOIN server s ON s.id = b.server_id AND s.deleted_at IS NULL
       LEFT JOIN LATERAL (SELECT id, name FROM instance WHERE server_id = b.server_id AND deleted_at IS NULL AND lower(domain) = b.domain ORDER BY created_at LIMIT 1) i ON true
       LEFT JOIN site_copy c ON c.domain = b.domain AND c.server_id = b.server_id AND EXISTS (SELECT 1 FROM backup_settings WHERE connected)
       WHERE ($1::uuid IS NULL OR b.server_id = $1)
       ORDER BY b.domain`,
      [serverId ?? null],
    )
  ).rows;
  const t = now();
  const rank = { critical: 0, warning: 1, ok: 2 } as const;
  return rows
    .map((r): SiteBackup => {
      const base = { latestAt: iso(r.latest_at), lastOk: r.last_ok as boolean | null, lastError: r.last_error as string | null };
      const st = siteBackupState({ ...base, since: iso(r.since), store: r.stored ? { savedAt: iso(r.saved_stamp), tries: r.tries, error: r.store_error } : null }, t);
      return {
        domain: r.domain,
        type: r.type,
        serverId: r.server_id,
        serverName: r.server_name,
        instanceId: r.instance_id ?? null,
        instanceName: r.instance_name ?? null,
        count: r.count,
        bytes: r.bytes == null ? null : Number(r.bytes),
        lastRunAt: iso(r.last_run_at),
        ...base,
        ...st,
      };
    })
    .sort((a, b) => rank[a.health] - rank[b.health] || a.domain.localeCompare(b.domain));
}

/** System-Tickets (Regel S3): ein Vorfall je Website; entstört, sobald sie wieder gesichert ist oder vom Server verschwand */
export async function evaluateSiteBackupAlarms(db: Db, config: ServerConfig, serverId: string): Promise<void> {
  const sites = await siteBackups(db, serverId);
  const prefix = `sitebackup:${serverId}:`;
  const incidents = new Map(
    (await db.query("SELECT i.incident_key, i.state, t.status AS t_status, t.deleted_at AS t_deleted FROM alarm_incident i LEFT JOIN ticket t ON t.id = i.ticket_id WHERE i.source = 'system' AND i.incident_key LIKE $1", [`${prefix}%`])).rows.map((r) => [
      r.incident_key as string,
      r as { state: string; t_status: string | null; t_deleted: string | null },
    ]),
  );
  const intake = alarmIntake(db, config);
  const keys = new KeyRing(config.instanceKey);
  const stamp = now();
  const bad = new Set<string>();
  for (const x of sites) {
    if (x.health === 'ok') continue;
    const key = prefix + x.domain;
    bad.add(key);
    const inc = incidents.get(key);
    // läuft bereits ein gemeldeter Vorfall (Ticket offen oder gelöscht): nichts Neues melden
    if (alreadyReported(inc)) continue;
    const link = x.instanceId ? `${config.publicOrigin}/#/instances/${x.instanceId}?module=server` : `${config.publicOrigin}/#/servers/${serverId}?module=server`;
    await intake(
      'system',
      {
        schema: 1,
        event_id: `${key}:firing:${stamp}`,
        incident_key: key,
        resource: x.domain,
        summary: `Website-Sicherung: ${x.text} (${x.domain})`,
        message: [
          `Die tägliche Sicherung der Website ${x.domain} auf dem Server „${x.serverName}“ ist nicht in Ordnung: ${x.text}.`,
          `Jüngste Sicherung: ${x.latestAt ?? 'keine'} (UTC), aufbewahrt: ${x.count}.`,
          x.lastRunAt ? `Letzter Lauf: ${x.lastRunAt} (UTC), ${x.lastOk === false ? 'fehlgeschlagen' : 'erfolgreich'}.` : '',
          `Gesichert wird täglich um 03:17 mit /srv/cmx/bin/cmx-backup --all nach /srv/cmx/backups/${x.domain}/ (Protokoll: /var/log/cmx-backup.log). Danach holt CMX One die Sicherung ab und legt sie in den Speicher unter System → Backup.`,
          '',
          `In CMX: ${link}`,
        ]
          .filter((l) => l !== '')
          .join('\n'),
        state: 'firing',
        severity: 'warning',
        channels: ['email'],
      },
      keys,
    ).catch(() => undefined);
  }
  for (const [key, inc] of incidents) {
    if (inc.state !== 'firing' || bad.has(key)) continue;
    const domain = key.slice(prefix.length);
    const gone = !sites.some((x) => x.domain === domain);
    const message = gone ? `Die Website ${domain} ist nicht mehr auf dem Server.` : `Die Website ${domain} ist wieder aktuell gesichert.`;
    await intake(
      'system',
      { schema: 1, event_id: `${key}:resolved:${stamp}`, incident_key: key, resource: domain, summary: `Website-Sicherung wieder in Ordnung (${domain})`, message, state: 'resolved', severity: 'info', channels: [] },
      keys,
    ).catch(() => undefined);
  }
}

/** fällige Hosting-Server abfragen (bereit, Host-Schlüssel bestätigt, letzte Abfrage älter als eine Stunde) */
export async function siteBackupTick(db: Db, config: ServerConfig, log: (m: string) => void): Promise<number> {
  if (!config.termix?.credentialId) return 0;
  const due = (
    await db.query(
      `SELECT s.id FROM server s JOIN server_hosting h ON h.server_id = s.id AND h.state = 'ready'
       LEFT JOIN site_backup_check c ON c.server_id = s.id
       WHERE s.deleted_at IS NULL AND s.access_fingerprint IS NOT NULL
         AND coalesce(greatest(c.checked_at, c.error_at), 'epoch') < now() - make_interval(mins => $1)
       ORDER BY s.created_at LIMIT 20`,
      [SITE_BACKUP_CHECK_MINUTES - 5],
    )
  ).rows;
  for (const s of due) await checkServerBackups(db, config, s.id).catch((e) => log(`[sicherungen] ${s.id}: ${(e as Error).message}`));
  return due.length;
}
