/** Website exportieren und auf einem anderen CMX One importieren (Regel 134) */
import type { Id } from './common';

export const SITE_FILE_EXT = '.cmxsite';
export const SITE_PASSWORD_MIN = 12;

export interface SiteExport {
  id: Id;
  state: 'running' | 'ready' | 'failed';
  /** was gerade läuft, für die Anzeige */
  step: string;
  error: string | null;
  fileName: string;
  bytes: number;
  /** danach wird die Datei auf dem Server gelöscht */
  expiresAt: string;
}
export interface SiteImportInput {
  password: string;
  serverId: Id;
}
export const sitePasswordIssue = (password: string): string | null =>
  password.length < SITE_PASSWORD_MIN ? `Mindestens ${SITE_PASSWORD_MIN} Zeichen.` : password.length > 200 ? 'Höchstens 200 Zeichen.' : null;
