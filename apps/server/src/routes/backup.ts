/**
 * Kopia-Sicherung – App-Seite (Altversion: Portal-Backup-API mit festen Aktionen): Einstellungen, Aufträge, Übersicht.
 * Ausgeführt wird ausschliesslich im Sicherungsdienst (Container „backup“). Browser übermitteln nie Pfade oder Befehle.
 */
import {
  ApiError,
  backupEndpoint,
  backupReady,
  backupSettingsIssues,
  type BackupJob,
  type BackupJobKind,
  type BackupOverview,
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
import type { Router } from '../http/http';

export const SECRET_AAD = ['backup_settings', 'secret_key', '1'] as const;
export const PASSWORD_AAD = ['backup_settings', 'repo_password', '1'] as const;
const SOURCE_TEXT: Record<string, string> = { database: 'Datenbank', storage: 'Dateiablage', 'pocket-id': 'Pocket ID', rustdesk: 'RustDesk' };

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
  retention: 'keep_all' | 'standard';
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
  const snaps = (await db.query('SELECT * FROM backup_snapshot ORDER BY created_at DESC, source LIMIT 200')).rows;
  const last = (await db.query("SELECT finished_at FROM backup_job WHERE kind = 'backup' AND state = 'succeeded' ORDER BY finished_at DESC LIMIT 1")).rows[0];
  const worker = (await db.query('SELECT seen_at FROM backup_worker WHERE id = 1')).rows[0];
  return {
    repository: s.bucket ? `s3://${s.bucket}/${s.prefix}${s.endpoint ? ` · ${s.endpoint}` : ''}` : '',
    lastRunAt: last ? new Date(last.finished_at).toISOString() : null,
    snapshots: snaps.map((x) => ({ id: x.id, at: new Date(x.created_at).toISOString(), sizeBytes: Number(x.size_bytes), source: SOURCE_TEXT[x.source] ?? x.source, status: 'ok' as const, runId: x.job_id, files: x.files })),
    configured: s.connected,
    workerSeenAt: worker ? new Date(worker.seen_at).toISOString() : null,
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

export function registerBackupRoutes(r: Router, { db }: AppDeps): void {
  r.get('/api/v1/backup', async (req) => {
    requirePerm(actorOf(req), 'backup.read');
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
      expectedVersion: Number(b.expectedVersion),
    };
    return withTx(db, async (tx) => {
      const cur = (await tx.query('SELECT * FROM backup_settings WHERE id = 1 FOR UPDATE')).rows[0] as SettingsRow;
      if (cur.version !== input.expectedVersion) throw new ApiError('conflict', 'Die Sicherungseinstellungen wurden inzwischen geändert. Bitte neu laden.');
      const errs = backupSettingsIssues(input, { connected: cur.connected, passwordConfigured: !!cur.repo_password });
      if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
      // Nach dem Verbinden bestimmen Endpunkt, Bucket und Präfix das Repository – Änderung nur mit erneutem Verbinden
      const endpoint = backupEndpoint(input.endpoint)!;
      const moved = cur.connected && (endpoint !== cur.endpoint || input.bucket !== cur.bucket || input.prefix !== cur.prefix);
      if ((input.secretKey || input.repositoryPassword) && !req.keys.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
      const secret = input.secretKey ? encField(req.keys.sharedKey(), ...SECRET_AAD, input.secretKey) : cur.secret_key;
      const password = input.repositoryPassword ? encField(req.keys.sharedKey(), ...PASSWORD_AAD, input.repositoryPassword) : cur.repo_password;
      const row = (
        await tx.query(
          `UPDATE backup_settings SET endpoint = $1, region = $2, bucket = $3, prefix = $4, access_key_id = $5, secret_key = $6, repo_password = $7,
             schedule_enabled = $8, schedule_time = $9, retention = $10, connected = connected AND NOT $11, version = version + 1, updated_at = now(), updated_by = $12
           WHERE id = 1 RETURNING *`,
          [endpoint, input.region, input.bucket, input.prefix, input.accessKeyId, secret, password, input.scheduleEnabled, input.scheduleTime, input.retention, moved, actor.user.id],
        )
      ).rows[0] as SettingsRow;
      await audit(tx, actor, 'backup', '00000000-0000-0000-0000-000000000003', 'update', `Sicherungseinstellungen gespeichert${input.secretKey ? ' (neuer S3-Schlüssel)' : ''}${input.repositoryPassword ? ' (Repository-Passwort gesetzt)' : ''}${moved ? ' – Repository neu verbinden' : ''}`);
      return settingsDto(row);
    });
  });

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
    });
  enqueue('backup', 'Sicherung');
  enqueue('connect', 'Repository verbinden/erstellen');
  enqueue('verify', 'Prüfung');
}
