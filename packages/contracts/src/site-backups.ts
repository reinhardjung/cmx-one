/**
 * Backup-Überwachung der Hosting-Server (Reiny 20.12.2026): Stand der täglichen Website-Sicherungen (cmx-backup --all,
 * /srv/cmx/backups/<domain>/) je Instanz. CMX liest ihn stündlich über den CMX-Zugang; älter als
 * SITE_BACKUP_STALE_HOURS, fehlend oder fehlgeschlagen → System-Ticket (Alarmregel S3).
 */
import { SITE_BACKUP_CRITICAL_HOURS, SITE_BACKUP_STALE_HOURS, SITE_STORE_STALE_HOURS } from './alert-rules';

export type SiteBackupHealth = 'ok' | 'warning' | 'critical';

export interface SiteBackup {
  domain: string;
  type: 'wordpress' | 'astro';
  serverId: string;
  serverName: string;
  /** passende Instanz in CMX (gleiche Domain auf diesem Server), sonst null */
  instanceId: string | null;
  instanceName: string | null;
  /** Anzahl der aufbewahrten täglichen Sicherungen */
  count: number;
  latestAt: string | null;
  /** Grösse der jüngsten Sicherung */
  bytes: number | null;
  /** letzter Lauf von cmx-backup (auch wenn er fehlschlug) */
  lastRunAt: string | null;
  lastOk: boolean | null;
  lastError: string | null;
  health: SiteBackupHealth;
  /** kurze Aussage, z. B. „Gesichert vor 7 h“ */
  text: string;
}

export interface ServerSiteBackups {
  serverId: string;
  /** letzte erfolgreiche Abfrage */
  checkedAt: string | null;
  /** Fehler der letzten Abfrage (Server nicht erreichbar …), sonst null */
  error: string | null;
  /** täglicher Lauf eingerichtet (/etc/cron.d/cmx-backup) */
  cron: boolean | null;
  sites: SiteBackup[];
}

/** Ampel und Aussage einer Website; `since` = seit wann die Instanz auf dem Server besteht */
export function siteBackupState(
  s: { latestAt: string | null; lastOk: boolean | null; lastError: string | null; since: string | null; store?: { savedAt: string | null; tries: number; error: string | null } | null },
  now: number,
): { health: SiteBackupHealth; text: string } {
  if (s.lastOk === false) return { health: 'critical', text: `Letzte Sicherung fehlgeschlagen${s.lastError ? `: ${s.lastError}` : ''}` };
  if (!s.latestAt) {
    const age = s.since ? (now - Date.parse(s.since)) / 3600_000 : Infinity;
    return age > SITE_BACKUP_STALE_HOURS ? { health: 'critical', text: 'Noch nie gesichert' } : { health: 'ok', text: 'Neu, erste Sicherung folgt' };
  }
  const h = Math.max(0, (now - Date.parse(s.latestAt)) / 3600_000);
  // Regel 186: auf dem Website-Server gesichert, aber nicht im Speicher ausserhalb (nach dem ersten Mal mit zwei Tagen Geduld)
  const st = s.store;
  const lag = st?.savedAt ? (now - Date.parse(st.savedAt)) / 3600_000 : 0;
  if (h <= SITE_BACKUP_STALE_HOURS && st && (st.savedAt ? lag > SITE_STORE_STALE_HOURS : st.tries >= 3))
    return { health: 'warning', text: `${st.savedAt ? `Seit ${Math.round(lag / 24)} Tagen nicht` : 'Noch nie'} in den Speicher gelegt${st.error ? `: ${st.error}` : ''}` };
  const text = h < 1 ? 'Gesichert vor < 1 h' : `Gesichert vor ${Math.round(h)} h`;
  return { health: h > SITE_BACKUP_CRITICAL_HOURS ? 'critical' : h > SITE_BACKUP_STALE_HOURS ? 'warning' : 'ok', text };
}

/** UTC-Zeitstempel aus cmx-backup (JJJJMMTThhmmss) → ISO, sonst null */
export function backupStamp(v: unknown): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(v ?? ''));
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z` : null;
}
