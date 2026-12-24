/** Aktuelle Warnungen des BACS (Regel 126): Kachel auf der Startseite, für alle angemeldeten Benutzer nur lesend. */
import { actorOf, type AppDeps } from '../app';
import type { Router } from '../http/http';
import { currentNotices } from '../notices';

export function registerSecurityNoticeRoutes(r: Router, { db }: AppDeps): void {
  r.get('/api/v1/security-notices', async (req) => {
    actorOf(req);
    return currentNotices(db);
  });
}
