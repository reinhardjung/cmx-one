/**
 * Kopia-Sicherung – App-Seite (Altversion: Portal-Backup-API mit festen Aktionen): Einstellungen, Aufträge, Übersicht.
 * Ausgeführt wird ausschliesslich im Sicherungsdienst (Container „backup“). Browser übermitteln nie Pfade oder Befehle.
 */
import {
  ApiError,
  backupEndpoint,
  backupPrefix,
  backupReady,
  backupSettingsIssues,
  BACKUP_EXTRACT_MAX_BYTES,
  isBackupEntryName,
  type BackupBrowse,
  type BackupExtract,
  type BackupJob,
  type BackupJobKind,
  type BackupOverview,
  type BackupRetention,
  type BackupSettings,
  type BackupSettingsInput,
} from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { encField } from '../auth/keys';
import { withTx, type Db, type Queryable } from '../db/pool';
import { requirePerm } from '../engine/repo';
import { isRecord } from '../engine/values';
import { RawResponse, type Router } from '../http/http';
import { sitesInStore, startSiteRestore } from '../site-backups/store';
import { hostingOps } from './hosting';

export const SECRET_AAD = ['backup_settings', 'secret_key', '1'] as const;
export const PASSWORD_AAD = ['backup_settings', 'repo_password', '1'] as const;
const SOURCE_TEXT: Record<string, string> = { database: 'Datenbank', storage: 'Dateiablage', 'pocket-id': 'Pocket ID', rustdesk: 'RustDesk', services: 'Zusatzdienste' };

export interface SettingsRow {
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  access_key_id: string;
  secret_key: Buffer | null;
  repo_password: Buffer | null;
  schedule_enabled: boolean;
  schedule_time: string;
  retention: BackupRetention;
  object_lock: boolean;
  lock_proved_at: Date | null;
  connected: boolean;
  version: number;
}
export const loadBackupSettings = async (q: Queryable) => (await q.query('SELECT * FROM backup_settings WHERE id = 1')).rows[0] as SettingsRow;
const settingsDto = (r: SettingsRow): BackupSettings => ({
  endpoint: r.endpoint,
  region: r.region,
  bucket: r.bucket,
  prefix: r.prefix,
  accessKeyId: r.access_key_id,
  secretKeyConfigured: !!r.secret_key,
  passwordConfigured: !!r.repo_password,
  scheduleEnabled: r.schedule_enabled,
  scheduleTime: r.schedule_time,
  retention: r.retention,
  objectLock: r.object_lock,
  connected: r.connected,
  version: r.version,
});

/** Auftrag einplanen; höchstens einer gleichzeitig (eindeutiger Index) */
export async function enqueueBackupJob(q: Queryable, kind: BackupJobKind, userId: string | null, scheduled = false): Promise<string> {
  const id = randomUUID();
  try {
    await q.query("INSERT INTO backup_job (id, kind, state, scheduled, requested_by) VALUES ($1, $2, 'queued', $3, $4)", [id, kind, scheduled, userId]);
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw new ApiError('conflict', 'Es läuft bereits ein Sicherungsauftrag. Bitte warten, bis er abgeschlossen ist.');
    throw e;
  }
  return id;
}

export async function backupOverview(db: Db): Promise<BackupOverview> {
  const s = await loadBackupSettings(db);
  const jobs = (
    await db.query(`SELECT j.*, coalesce(u.display_name, CASE WHEN j.scheduled THEN 'Zeitplan' ELSE 'System' END) AS by_name FROM backup_job j LEFT JOIN app_user u ON u.id = j.requested_by ORDER BY j.created_at DESC LIMIT 20`)
  ).rows;
  const snaps = (await db.query("SELECT * FROM backup_snapshot WHERE source <> 'website' ORDER BY created_at DESC, source LIMIT 200")).rows;
  const last = (await db.query("SELECT finished_at FROM backup_job WHERE kind = 'backup' AND state = 'succeeded' ORDER BY finished_at DESC LIMIT 1")).rows[0];
  const verified = (await db.query("SELECT finished_at FROM backup_job WHERE kind = 'verify' AND state = 'succeeded' ORDER BY finished_at DESC LIMIT 1")).rows[0];
  const worker = (await db.query('SELECT seen_at FROM backup_worker WHERE id = 1')).rows[0];
  return {
    repository: s.bucket ? `s3://${s.bucket}/${s.prefix}${s.endpoint ? ` · ${s.endpoint}` : ''}` : '',
    lastRunAt: last ? new Date(last.finished_at).toISOString() : null,
    snapshots: snaps.map((x) => ({ id: x.id, at: new Date(x.created_at).toISOString(), sizeBytes: Number(x.size_bytes), source: SOURCE_TEXT[x.source] ?? x.source, status: 'ok' as const, runId: x.job_id, files: x.files })),
    configured: s.connected,
    workerSeenAt: worker ? new Date(worker.seen_at).toISOString() : null,
    sites: await sitesInStore(db),
    lock: { enabled: s.object_lock, provedAt: s.lock_proved_at ? new Date(s.lock_proved_at).toISOString() : null },
    verifiedAt: verified ? new Date(verified.finished_at).toISOString() : null,
    schedule: s.schedule_enabled ? `täglich ${s.schedule_time} Uhr` : 'aus',
    jobs: jobs.map(
      (j): BackupJob => ({
        id: j.id,
        kind: j.kind,
        state: j.state,
        scheduled: j.scheduled,
        createdAt: new Date(j.created_at).toISOString(),
        startedAt: j.started_at ? new Date(j.started_at).toISOString() : null,
        finishedAt: j.finished_at ? new Date(j.finished_at).toISOString() : null,
        message: j.message,
        error: j.error,
        requestedByName: j.by_name,
      }),
    ),
  };
}

export function registerBackupRoutes(r: Router, deps: AppDeps): void {
  const { db, config } = deps;
  r.get('/api/v1/backup', async (req) => {
    requirePerm(actorOf(req), 'backup.read');
    if (actorOf(req).user.role !== 'admin') throw new ApiError('forbidden', 'Die Sicherung sehen nur Administratoren.');
    return backupOverview(db);
  });

  r.get('/api/v1/backup/settings', async (req) => {
    requirePerm(actorOf(req), 'backup.manage');
    return settingsDto(await loadBackupSettings(db));
  });

  r.put('/api/v1/backup/settings', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'backup.manage');
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Erwartet Sicherungseinstellungen.');
    const input: BackupSettingsInput = {
      endpoint: String(b.endpoint ?? ''),
      region: String(b.region ?? '').trim(),
      bucket: String(b.bucket ?? '').trim(),
      prefix: String(b.prefix ?? '').trim(),
      accessKeyId: String(b.accessKeyId ?? '').trim(),
      secretKey: typeof b.secretKey === 'string' ? b.secretKey.trim() : undefined,
      repositoryPassword: typeof b.repositoryPassword === 'string' ? b.repositoryPassword : undefined,
      scheduleEnabled: b.scheduleEnabled === true,
      scheduleTime: String(b.scheduleTime ?? ''),
      retention: b.retention as BackupSettingsInput['retention'],
      objectLock: b.objectLock !== false,
      expectedVersion: Number(b.expectedVersion),
    };
    return withTx(db, async (tx) => {
      const cur = (await tx.query('SELECT * FROM backup_settings WHERE id = 1 FOR UPDATE')).rows[0] as SettingsRow;
      if (cur.version !== input.expectedVersion) throw new ApiError('conflict', 'Die Sicherungseinstellungen wurden inzwischen geändert. Bitte neu laden.');
      input.prefix = backupPrefix(input.prefix, cur.prefix);
      const errs = backupSettingsIssues(input, { connected: cur.connected, passwordConfigured: !!cur.repo_password });
      if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
      // Nach dem Verbinden bestimmen Endpunkt, Bucket und Präfix das Repository – Änderung nur mit erneutem Verbinden
      const endpoint = backupEndpoint(input.endpoint)!;
      const moved = cur.connected && (endpoint !== cur.endpoint || input.bucket !== cur.bucket || input.prefix !== cur.prefix || input.objectLock !== cur.object_lock);
      if ((input.secretKey || input.repositoryPassword) && !req.keys.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
      const secret = input.secretKey ? encField(req.keys.sharedKey(), ...SECRET_AAD, input.secretKey) : cur.secret_key;
      const password = input.repositoryPassword ? encField(req.keys.sharedKey(), ...PASSWORD_AAD, input.repositoryPassword) : cur.repo_password;
      const row = (
        await tx.query(
          `UPDATE backup_settings SET endpoint = $1, region = $2, bucket = $3, prefix = $4, access_key_id = $5, secret_key = $6, repo_password = $7,
             schedule_enabled = $8, schedule_time = $9, retention = $10, object_lock = $13, lock_proved_at = CASE WHEN $11 THEN NULL ELSE lock_proved_at END,
             connected = connected AND NOT $11, version = version + 1, updated_at = now(), updated_by = $12
           WHERE id = 1 RETURNING *`,
          [endpoint, input.region, input.bucket, input.prefix, input.accessKeyId, secret, password, input.scheduleEnabled, input.scheduleTime, input.retention, moved, actor.user.id, input.objectLock],
        )
      ).rows[0] as SettingsRow;
      await audit(tx, actor, 'backup', '00000000-0000-0000-0000-000000000003', 'update', `Sicherungseinstellungen gespeichert${input.secretKey ? ' (neuer S3-Schlüssel)' : ''}${input.repositoryPassword ? ' (Repository-Passwort gesetzt)' : ''}${moved ? ' – Repository neu verbinden' : ''}`);
      return settingsDto(row);
    });
  }, { stepUp: true });

  const enqueue = (kind: BackupJobKind, text: string) =>
    r.post(`/api/v1/backup/${kind === 'backup' ? 'run' : kind}`, async (req) => {
      const actor = actorOf(req);
      requirePerm(actor, 'backup.manage');
      const s = await loadBackupSettings(db);
      if (!backupReady(settingsDto(s))) throw new ApiError('validation', 'Zuerst S3-Endpunkt, Bucket, Zugangsschlüssel und Repository-Passwort speichern.');
      if (kind !== 'connect' && !s.connected) throw new ApiError('validation', 'Zuerst das Repository verbinden.');
      const id = await enqueueBackupJob(db, kind, actor.user.id);
      await audit(db, actor, 'backup', id, 'create', `${text} eingeplant`);
      return backupOverview(db);
    }, { stepUp: kind === 'connect' });
  enqueue('backup', 'Sicherung');
  enqueue('connect', 'Repository verbinden/erstellen');
  enqueue('verify', 'Prüfung');

  /* ---------------------------------------------------------------- Websites (Regel 186) */
  r.post('/api/v1/backup/sites/restore', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    // KI-Zugang und KI-Assistent rufen ohne Browsersitzung auf: dort nie zurücksetzen
    if (!req.sessionId) throw new ApiError('forbidden', 'Zurücksetzen bestätigt nur ein Mensch in CMX One.');
    const b = await req.body();
    if (!isRecord(b) || typeof b.snapshotId !== 'string') throw new ApiError('validation', 'Erwartet einen Stand.');
    await startSiteRestore(db, config, hostingOps(deps), actor, b.snapshotId);
    return backupOverview(db);
  }, { stepUp: true });

  /* ---------------------------------------------------------------- G01 einzelne Dateien aus einer Sicherung */
  // Nur Administration (settings.manage; Mitglieder haben backup.manage). Der Browser nennt nur Snapshot bzw. Auftrag + Eintragsname aus einer Auflistung.
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const reqId = (v: unknown) => {
    if (typeof v !== 'string' || !UUID.test(v)) throw new ApiError('not_found', 'Auftrag nicht gefunden.');
    return v.toLowerCase();
  };
  /** eigener Auftrag (nur wer ihn angelegt hat, sieht Inhalte) */
  const ownRequest = async (id: string, userId: string, kind: 'browse' | 'extract') => {
    const row = (await db.query('SELECT * FROM backup_request WHERE id = $1 AND kind = $2 AND requested_by = $3', [id, kind, userId])).rows[0];
    if (!row) throw new ApiError('not_found', 'Auftrag nicht gefunden oder abgelaufen.');
    return row;
  };
  const browseDto = async (row: Record<string, unknown>): Promise<BackupBrowse> => ({
    id: row.id as string,
    snapshotId: row.snapshot_id as string,
    path: (row.path as string[]) ?? [],
    state: row.state as BackupBrowse['state'],
    error: (row.error as string | null) ?? null,
    entries:
      row.state === 'succeeded'
        ? (await db.query('SELECT name, kind, size_bytes, modified_at FROM backup_request_entry WHERE request_id = $1 ORDER BY position', [row.id])).rows.map((e) => ({ name: e.name, kind: e.kind, sizeBytes: Number(e.size_bytes), modifiedAt: e.modified_at ? new Date(e.modified_at).toISOString() : null }))
        : [],
  });
  const extractDto = (row: Record<string, unknown>): BackupExtract => ({ id: row.id as string, name: (row.entry_name as string) ?? '', state: row.state as BackupExtract['state'], error: (row.error as string | null) ?? null, sizeBytes: row.size_bytes == null ? null : Number(row.size_bytes) });
  /** Eintrag aus einer eigenen, erfolgreichen Auflistung */
  const entryOf = async (b: Record<string, unknown>, userId: string) => {
    const parent = await ownRequest(reqId(b.requestId), userId, 'browse');
    if (parent.state !== 'succeeded') throw new ApiError('validation', 'Die Auflistung ist noch nicht fertig.');
    if (!isBackupEntryName(b.name)) throw new ApiError('validation', 'Ungültiger Eintrag.');
    const entry = (await db.query('SELECT * FROM backup_request_entry WHERE request_id = $1 AND name = $2', [parent.id, b.name])).rows[0];
    if (!entry) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
    return { parent, entry };
  };

  r.post('/api/v1/backup/browse', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Erwartet einen Snapshot.');
    let snapshotId = typeof b.snapshotId === 'string' ? b.snapshotId : '';
    let objectId: string | null = null;
    let path: string[] = [];
    if (isRecord(b.from)) {
      const { parent, entry } = await entryOf(b.from, actor.user.id);
      if (entry.kind !== 'dir') throw new ApiError('validation', 'Nur Ordner lassen sich öffnen.');
      snapshotId = parent.snapshot_id;
      objectId = entry.object_id;
      path = [...(parent.path ?? []), entry.name];
    }
    if (!(await db.query('SELECT 1 FROM backup_snapshot WHERE id = $1', [snapshotId])).rowCount) throw new ApiError('not_found', 'Snapshot nicht gefunden.');
    const id = randomUUID();
    const row = (await db.query("INSERT INTO backup_request (id, kind, state, snapshot_id, object_id, path, requested_by) VALUES ($1, 'browse', 'queued', $2, $3, $4, $5) RETURNING *", [id, snapshotId, objectId, path, actor.user.id])).rows[0];
    return browseDto(row);
  }, { stepUp: true });
  r.get('/api/v1/backup/browse/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    return browseDto(await ownRequest(reqId(req.params.id), actor.user.id, 'browse'));
  });
  r.post('/api/v1/backup/extract', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Erwartet einen Eintrag.');
    const { parent, entry } = await entryOf(b, actor.user.id);
    if (entry.kind !== 'file') throw new ApiError('validation', 'Nur Dateien lassen sich herunterladen.');
    if (Number(entry.size_bytes) > BACKUP_EXTRACT_MAX_BYTES) throw new ApiError('validation', `Die Datei ist grösser als ${BACKUP_EXTRACT_MAX_BYTES / 1024 / 1024} MB – bitte vollständig wiederherstellen (cmx.sh kopia-restore).`);
    const id = randomUUID();
    const row = (await db.query("INSERT INTO backup_request (id, kind, state, snapshot_id, parent_id, entry_name, object_id, path, requested_by) VALUES ($1, 'extract', 'queued', $2, $3, $4, $5, $6, $7) RETURNING *", [id, parent.snapshot_id, parent.id, entry.name, entry.object_id, [...(parent.path ?? []), entry.name], actor.user.id])).rows[0];
    await audit(db, actor, 'backup', id, 'export', `Datei „${[...(parent.path ?? []), entry.name].join('/')}“ aus Sicherung ${parent.snapshot_id} angefordert`);
    return extractDto(row);
  }, { stepUp: true });
  r.get('/api/v1/backup/extract/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    return extractDto(await ownRequest(reqId(req.params.id), actor.user.id, 'extract'));
  });
  r.get('/api/v1/backup/extract/:id/download', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const row = await ownRequest(reqId(req.params.id), actor.user.id, 'extract');
    if (row.state !== 'succeeded' || !row.content) throw new ApiError('validation', 'Die Datei ist noch nicht bereit.');
    await audit(db, actor, 'backup', row.id, 'export', `Datei „${(row.path as string[]).join('/')}“ aus Sicherung heruntergeladen`);
    return new RawResponse(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(row.entry_name)}`, 'Cache-Control': 'private, no-store', 'Content-Length': String(row.content.length), 'X-Content-Type-Options': 'nosniff' }, row.content);
  });
}
