/**
 * Bereich „Monitoring“: Übersicht aller eingebundenen Dienste und CMX-eigene Detailansicht je Dienst.
 * Lesen mit Server-Leserecht; die Daten kommen nur lesend von den Diensten (monitoring/overview.ts).
 * Eigener Pfad /api/v1/monitor/…, weil POST /api/v1/monitoring/:source der Alarm-Eingang ist.
 */
import { ApiError, isMonitorSource, type MonitorDetail, type MonitorOverview } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import type { Router } from '../http/http';
import { monitorDetail, monitorOverview } from '../monitoring/overview';
import { withPatchServers } from '../monitoring/patch-hosts';

export function registerMonitorRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/monitor/overview', async (req): Promise<MonitorOverview> => {
    requirePerm(actorOf(req), 'servers.read');
    return monitorOverview(db, config);
  });
  r.get('/api/v1/monitor/sources/:key', async (req): Promise<MonitorDetail> => {
    requirePerm(actorOf(req), 'servers.read');
    const key = String(req.params.key ?? '');
    if (!isMonitorSource(key)) throw new ApiError('not_found', 'Unbekannte Quelle.');
    const d = await monitorDetail(db, config, key);
    return key === 'patchmon' ? withPatchServers(db, config, d) : d;
  });
}
