/**
 * Backup-Überwachung der Hosting-Server (20.12.2026): gespeicherter Stand der Website-Sicherungen je Server, nur lesen
 * (Recht servers.read). Abgefragt wird stündlich im Hintergrund (site-backups/watch.ts).
 */
import { ApiError, type ServerSiteBackups } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import { UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { serverSiteBackups } from '../site-backups/watch';

export function registerSiteBackupRoutes(r: Router, { db }: AppDeps): void {
  r.get('/api/v1/servers/:id/site-backups', async (req): Promise<ServerSiteBackups> => {
    requirePerm(actorOf(req), 'servers.read');
    const id = req.params.id ?? '';
    if (!UUID_RE.test(id) || !(await db.query('SELECT 1 FROM server WHERE id = $1 AND deleted_at IS NULL', [id])).rowCount) throw new ApiError('not_found', 'Server nicht gefunden.');
    return serverSiteBackups(db, id);
  });
}
