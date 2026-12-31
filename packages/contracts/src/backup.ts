/**
 * Kopia-Sicherung wie Altversion (docs/backup/architecture.md, CMX One → Backup): verschlüsselte Sicherungen auf
 * dem eigenen S3-Speicher. Die App verwaltet Einstellungen und Aufträge; ein eigener Sicherungsdienst (Container
 * „backup“ mit Kopia und pg_dump) führt sie aus. Zugangsdaten nur serverseitig, verschlüsselt mit dem Instanzschlüssel.
 */
import { regionTimeZone } from './region';
import type { FieldError, Id, IsoDateTime } from './common';

export type BackupRetention = 'protected' | 'keep_all' | 'standard';
export const BACKUP_RETENTION_TEXT: Record<BackupRetention, string> = {
  protected: '30 Tage und 12 Monatsstände (empfohlen)',
  keep_all: 'Alle Sicherungen behalten (kein automatisches Löschen)',
  standard: 'Kopia-Standard: 10 letzte, 14 tägliche, 8 wöchentliche, 12 monatliche, 3 jährliche',
};
/** Kopia-Aufbewahrungsregeln je Einstellung */
export const KOPIA_RETENTION_ARGS: Record<BackupRetention, string[]> = {
  protected: ['--keep-latest', '1', '--keep-hourly', '0', '--keep-daily', '30', '--keep-weekly', '0', '--keep-monthly', '12', '--keep-annual', '0'],
  keep_all: ['--keep-latest', '1000000', '--keep-hourly', '0', '--keep-daily', '0', '--keep-weekly', '0', '--keep-monthly', '0', '--keep-annual', '0'],
  standard: ['--keep-latest', '10', '--keep-hourly', '0', '--keep-daily', '14', '--keep-weekly', '8', '--keep-monthly', '12', '--keep-annual', '3'],
};

/**
 * Löschsperre (Object Lock, Modus COMPLIANCE; Regel 183): So lange kann niemand eine Sicherung löschen oder ändern, auch nicht
 * mit den Zugangsdaten dieses Servers. Jede Sicherung verlängert die Sperre aller noch gebrauchten Stände.
 */
export const BACKUP_LOCK_DAYS = 30;
/** Prüfung samt Probe des Zurückspielens: von selbst so oft; danach gilt sie als überfällig (Alarmregel S7) */
export const BACKUP_VERIFY_DAYS = 7;
export const BACKUP_VERIFY_STALE_DAYS = 10;

export interface BackupSettings {
  /** S3-Endpunkt ohne Schema, z. B. s3.example.ch oder s3.example.ch:9000 (immer https) */
  endpoint: string;
  region: string;
  bucket: string;
  /** Präfix im Bucket, z. B. cmx-one/ */
  prefix: string;
  accessKeyId: string;
  secretKeyConfigured: boolean;
  /** Kopia-Repository-Passwort hinterlegt (ohne dieses Passwort sind Sicherungen nicht lesbar) */
  passwordConfigured: boolean;
  scheduleEnabled: boolean;
  /** HH:MM, Ortszeit der Installation */
  scheduleTime: string;
  retention: BackupRetention;
  /** Sicherungen im Speicher gegen Löschen sperren (Object Lock) */
  objectLock: boolean;
  /** Repository wurde erfolgreich verbunden bzw. angelegt */
  connected: boolean;
  version: number;
}

export interface BackupSettingsInput {
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  accessKeyId: string;
  /** neu; leer/fehlend = bisheriger bleibt */
  secretKey?: string;
  /** neu; leer/fehlend = bisheriges bleibt. Nach dem ersten Verbinden nicht mehr änderbar. */
  repositoryPassword?: string;
  scheduleEnabled: boolean;
  scheduleTime: string;
  retention: BackupRetention;
  objectLock: boolean;
  expectedVersion: number;
}

export type BackupJobKind = 'connect' | 'backup' | 'verify';
export type BackupJobState = 'queued' | 'running' | 'succeeded' | 'failed';
export const BACKUP_JOB_KIND_TEXT: Record<BackupJobKind, string> = { connect: 'Repository verbinden/erstellen', backup: 'Sicherung', verify: 'Prüfung' };
export const BACKUP_JOB_STATE_TEXT: Record<BackupJobState, string> = { queued: 'Eingeplant', running: 'Läuft', succeeded: 'Erfolgreich', failed: 'Fehlgeschlagen' };

export interface BackupJob {
  id: Id;
  kind: BackupJobKind;
  state: BackupJobState;
  /** automatisch nach Zeitplan */
  scheduled: boolean;
  createdAt: IsoDateTime;
  startedAt: IsoDateTime | null;
  finishedAt: IsoDateTime | null;
  message: string | null;
  error: string | null;
  requestedByName: string;
}

const HOST_RE = /^(?=.{1,253}(:|$))([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(:\d{1,5})?$/i;
/** Endpunkt normalisieren: https:// und abschliessender Schrägstrich werden entfernt; http ist nicht erlaubt */
export function backupEndpoint(raw: string): string | null {
  const v = raw.trim().replace(/^https:\/\//i, '').replace(/\/+$/, '');
  if (!v) return '';
  if (/^[a-z]+:\/\//i.test(v) || /[/@?#\s]/.test(v) || !HOST_RE.test(v)) return null;
  const port = Number(v.split(':')[1] ?? 443);
  return port >= 1 && port <= 65535 ? v.toLowerCase() : null;
}

export function backupSettingsIssues(i: BackupSettingsInput, current: Pick<BackupSettings, 'connected' | 'passwordConfigured'>): FieldError[] {
  const e: FieldError[] = [];
  if (backupEndpoint(i.endpoint) === null) e.push({ field: 'endpoint', message: 'S3-Endpunkt als Hostname (optional mit Port), nur https, z. B. s3.example.ch.' });
  if (i.region && !/^[a-z0-9-]{1,40}$/.test(i.region)) e.push({ field: 'region', message: 'Ungültige Region.' });
  if (i.bucket && !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(i.bucket)) e.push({ field: 'bucket', message: 'Bucket-Name: 3–63 Zeichen, Kleinbuchstaben, Ziffern, Punkt, Bindestrich.' });
  if (i.prefix && (!/^[A-Za-z0-9._/-]{1,200}$/.test(i.prefix) || i.prefix.startsWith('/') || i.prefix.includes('..'))) e.push({ field: 'prefix', message: 'Präfix: Buchstaben, Ziffern, . _ - /, ohne führenden Schrägstrich.' });
  if (i.accessKeyId && !/^[\x21-\x7e]{3,200}$/.test(i.accessKeyId)) e.push({ field: 'accessKeyId', message: 'Ungültige Access Key ID.' });
  if (i.secretKey && !/^[\x21-\x7e]{8,400}$/.test(i.secretKey)) e.push({ field: 'secretKey', message: 'Ungültiger Secret Access Key.' });
  if (i.repositoryPassword !== undefined && i.repositoryPassword !== '') {
    if (current.connected) e.push({ field: 'repositoryPassword', message: 'Das Repository-Passwort kann nach dem Verbinden nicht mehr geändert werden.' });
    else if (i.repositoryPassword.length < 12 || i.repositoryPassword.length > 200) e.push({ field: 'repositoryPassword', message: 'Repository-Passwort: 12–200 Zeichen.' });
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(i.scheduleTime)) e.push({ field: 'scheduleTime', message: 'Uhrzeit als HH:MM.' });
  if (!(i.retention in KOPIA_RETENTION_ARGS)) e.push({ field: 'retention', message: 'Ungültige Aufbewahrung.' });
  return e;
}

/** Alle Angaben für ein S3-Repository vorhanden */
/** Präfix als Ordner: Ohne Schrägstrich am Schluss lägen die Dateien neben dem Ordner statt darin. Ein schon verbundenes bleibt unverändert. */
export const backupPrefix = (prefix: string, current: string) => {
  const p = prefix.trim();
  return !p || p === current || p.endsWith('/') ? p : `${p}/`;
};
/**
 * Ordner der Websites, neben dem von CMX One (Regel 186): cmx-one/ → sites/. Ältere Verbindungen ohne Ordner nehmen «websites/»:
 * Kopia legt seine Dateien dort direkt in den Bucket, und Namen mit «s» am Anfang gehören dann ihm.
 */
export const sitesPrefix = (prefix: string) => (prefix ? `${prefix.replace(/[^/]*\/?$/, '')}sites/` : 'websites/');
/** Vorschlag für den Bucket: die Adresse von CMX One (Reiny, 31.12.2026) */
export const backupBucketFor = (host: string) => (/^(?=.{3,63}$)[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(host) ? host : '');
export const backupReady = (s: Pick<BackupSettings, 'endpoint' | 'bucket' | 'accessKeyId' | 'secretKeyConfigured' | 'passwordConfigured'>) =>
  !!(s.endpoint && s.bucket && s.accessKeyId && s.secretKeyConfigured && s.passwordConfigured);

/** Lokales Datum und Minuten seit Mitternacht in der Ortszeit der Installation */
function zurich(d: Date): { day: string; minutes: number } {
  const p = new Intl.DateTimeFormat('sv-SE', { timeZone: regionTimeZone(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  const [day, hm] = p.split(' ');
  const [h, m] = hm!.split(':').map(Number);
  return { day: day!, minutes: h! * 60 + m! };
}

/** Zeitplan fällig: Uhrzeit heute (Zürich) erreicht und heute noch keine geplante Sicherung angelegt */
export function backupScheduleDue(now: Date, time: string, lastScheduledAt: Date | null): boolean {
  const [h, m] = time.split(':').map(Number);
  const cur = zurich(now);
  if (cur.minutes < h! * 60 + m!) return false;
  return !lastScheduledAt || zurich(lastScheduledAt).day !== cur.day;
}

/** Ausgaben von Werkzeugen für die Anzeige: begrenzt, ohne Zugangsdaten-ähnliche Werte */
export function backupSafeError(text: string, secrets: string[] = []): string {
  let t = text.slice(0, 2000);
  for (const s of secrets) if (s && s.length >= 4) t = t.split(s).join('***');
  return t
    .replace(/(password|secret|access[-_ ]?key|token)(\s*[:=]\s*)\S+/gi, '$1$2***')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

/* ------------------------------------------------------------------------------------------- Websites (Regel 186) */
export interface SiteBackupStand {
  /** Snapshot, wie bei backup.browse */
  id: string;
  at: IsoDateTime;
  sizeBytes: number;
  files: number;
}
export type SiteRestoreState = 'queued' | 'packing' | 'packed' | 'running' | 'succeeded' | 'failed';
/** eine Website mit allen Ständen im Speicher */
export interface SiteInStore {
  domain: string;
  type: 'wordpress' | 'astro';
  /** Instanz mit dieser Domain auf einem Website-Server; null = nur noch in der Sicherung */
  instanceId: Id | null;
  /** neuster zuerst; leer = noch nichts im Speicher */
  stands: SiteBackupStand[];
  /** letzter Versuch gescheitert */
  error: string | null;
  /** letztes Zurücksetzen */
  restore: { state: SiteRestoreState; error: string | null; at: IsoDateTime } | null;
}
export const siteRestoreActive = (s: SiteInStore) => !!s.restore && !['succeeded', 'failed'].includes(s.restore.state);

/* ------------------------------------------------------------------------------- G01 einzelne Dateien aus einer Sicherung */
/**
 * Durchsuchen und Herunterladen (nur Administration) über Aufträge an den Sicherungsdienst. Der Browser nennt nie
 * Pfade: er wählt Einträge aus einer zuvor vom Dienst gelieferten Auflistung (Auftrags-ID + Name).
 */
export type BackupRequestState = 'queued' | 'running' | 'succeeded' | 'failed';
export interface BackupEntry {
  name: string;
  kind: 'dir' | 'file';
  sizeBytes: number;
  modifiedAt: IsoDateTime | null;
}
export interface BackupBrowse {
  id: Id;
  snapshotId: string;
  /** Pfad als Namen ab der Wurzel des Snapshots (Anzeige) */
  path: string[];
  state: BackupRequestState;
  error: string | null;
  entries: BackupEntry[];
}
export interface BackupExtract {
  id: Id;
  name: string;
  state: BackupRequestState;
  error: string | null;
  sizeBytes: number | null;
}
/** Höchstgrösse einer einzeln herunterladbaren Datei (grössere: vollständige Wiederherstellung über cmx.sh) */
export const BACKUP_EXTRACT_MAX_BYTES = 50 * 1024 * 1024;
/** Eintragsname aus einer Auflistung: keine Pfadtrenner, keine Steuerzeichen, nicht „.“/„..“ */
export const isBackupEntryName = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 255 && v !== '.' && v !== '..' && !/[/\\\u0000-\u001f]/.test(v);
