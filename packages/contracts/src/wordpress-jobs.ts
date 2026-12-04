/**
 * 7.3 WordPress-Anbindung wie Altversion (CMX Server + Termix-Plugin, WP-CLI): CMX-Zugang je Server und freigegebene
 * WordPress-Aufträge. Vor ändernden Aufträgen sichert das Plugin Datenbank und wp-content auf dem Server.
 */
import type { Id, IsoDateTime } from './common';

export type WpJobAction =
  | 'status'
  | 'backup'
  | 'restore'
  | 'core.update'
  | 'updates'
  | 'checksums'
  | 'plugin.install'
  | 'plugin.activate'
  | 'plugin.deactivate'
  | 'plugin.update'
  | 'theme.install'
  | 'theme.activate'
  | 'theme.update';
export type WpJobState = 'queued' | 'running' | 'succeeded' | 'failed' | 'unknown_result' | 'cancelled';
export type WpRestoreScope = 'all' | 'files' | 'database';

export const WP_JOB_TEXT: Record<WpJobAction, string> = {
  status: 'Messwerte abrufen',
  backup: 'Sicherung erstellen',
  restore: 'Sicherung wiederherstellen',
  'core.update': 'WordPress aktualisieren',
  updates: 'Ausgewählte Updates einspielen',
  checksums: 'Prüfsummen prüfen',
  'plugin.install': 'Plugin installieren',
  'plugin.activate': 'Plugin aktivieren',
  'plugin.deactivate': 'Plugin deaktivieren',
  'plugin.update': 'Plugin aktualisieren',
  'theme.install': 'Theme installieren',
  'theme.activate': 'Theme aktivieren',
  'theme.update': 'Theme aktualisieren',
};
export const WP_JOB_STATE_TEXT: Record<WpJobState, string> = {
  queued: 'Eingeplant',
  running: 'Wird ausgeführt',
  succeeded: 'Erfolgreich',
  failed: 'Fehlgeschlagen',
  unknown_result: 'Ergebnis unklar',
  cancelled: 'Abgebrochen',
};
/** Aufträge mit automatischer Sicherung davor */
export const WP_BACKUP_FIRST: WpJobAction[] = ['restore', 'core.update', 'updates', 'plugin.install', 'plugin.update', 'theme.install', 'theme.update'];

export const WP_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,99}$/;
export const WP_STAMP_RE = /^\d{8}T\d{6}Z$/;
export const WP_UPDATE_ITEM_RE = /^(core|(plugin|theme):[a-z0-9][a-z0-9._-]{0,99})$/;

export interface WpJobInput {
  action: Exclude<WpJobAction, 'status'>;
  slug?: string;
  /** „core“, „plugin:<slug>“, „theme:<slug>“, höchstens 20 */
  slugs?: string[];
  stamp?: string;
  scope?: WpRestoreScope;
}

export interface WpIntent {
  intentHash: string;
  /** Wirkung in Worten */
  effects: string;
  /** auszuführende WP-CLI-Schritte (zur Prüfung angezeigt) */
  steps: string[];
  backupFirst: boolean;
}

export interface WpJob {
  id: Id;
  instanceId: Id;
  action: WpJobAction;
  label: string;
  state: WpJobState;
  exitCode: number | null;
  backupStamp: string | null;
  /** gekürzte Ausgabe (ohne Geheimnisse; WP-CLI-Ausgabe der Instanz) */
  output: string;
  error: string | null;
  actorName: string;
  createdAt: IsoDateTime;
  startedAt: IsoDateTime | null;
  finishedAt: IsoDateTime | null;
}

export interface ServerAccess {
  /** Termix mit CMX-Zugang eingerichtet */
  configured: boolean;
  publicKey: string;
  /** Befehl für den SSH-Benutzer des Servers */
  installCommand: string;
  sshUser: string;
  fingerprint: string | null;
  verifiedAt: IsoDateTime | null;
}

export type ServerAccessCheck = { state: 'verified'; access: ServerAccess } | { state: 'confirm'; fingerprint: string };

export interface WpBackup {
  stamp: string;
  createdAt: IsoDateTime;
}

export function wpJobIssues(i: WpJobInput): string | null {
  if (i.action.startsWith('plugin.') || i.action.startsWith('theme.')) return WP_SLUG_RE.test(i.slug ?? '') ? null : 'Gültigen Plugin-/Theme-Slug angeben (z. B. contact-form-7).';
  if (i.action === 'updates') {
    const l = i.slugs ?? [];
    if (!l.length || l.length > 20 || new Set(l).size !== l.length || l.some((x) => !WP_UPDATE_ITEM_RE.test(x))) return 'Ein bis 20 eindeutige Updates auswählen.';
  }
  if (i.action === 'restore' && (!WP_STAMP_RE.test(i.stamp ?? '') || !['all', 'files', 'database'].includes(i.scope ?? ''))) return 'Sicherung und Umfang auswählen.';
  return null;
}

/** WP-CLI-Schritte zur Prüfung vor der Freigabe (dieselben fest definierten Abläufe wie im CMX-Termix-Plugin) */
export function wpJobSteps(i: WpJobInput): string[] {
  const backup = WP_BACKUP_FIRST.includes(i.action) ? ['Sicherung: wp db export + wp-content → ~/cmx-backups/<Instanz>/<Zeit>'] : [];
  switch (i.action) {
    case 'backup':
      return ['wp db export (gzip) und wp-content (tar.gz) → ~/cmx-backups/<Instanz>/<Zeit>'];
    case 'restore':
      return [...backup, ...(i.scope !== 'files' ? [`wp db import ← Sicherung ${i.stamp}`] : []), ...(i.scope !== 'database' ? [`wp-content ersetzen ← Sicherung ${i.stamp}`] : [])];
    case 'checksums':
      return ['wp core verify-checksums', 'wp plugin verify-checksums <je Plugin> --strict'];
    case 'core.update':
      return [...backup, 'wp core update', 'wp core update-db'];
    case 'updates':
      return [...backup, ...(i.slugs ?? []).map((c) => (c === 'core' ? 'wp core update && wp core update-db' : `wp ${c.split(':')[0]} update ${c.split(':')[1]}`))];
    default: {
      const [kind, op] = i.action.split('.');
      return [...backup, `wp ${kind} ${op} ${i.slug}`];
    }
  }
}
