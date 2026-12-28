/** Kachel „Besucher“ (Regel 153): Zahlen lesen darf, wer Instanzen sieht; ein- und ausschalten nur die Administration */
import { ApiError } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { loadStats, saveStats } from '../websites/stats';
import type { HostingOps } from './hosting';

export function registerWebsiteStatsRoutes(r: Router, { db, config }: AppDeps, hosting: HostingOps): void {
  const idOf = (id: string | undefined) => {
    if (!id || !UUID_RE.test(id)) throw new ApiError('not_found', 'Website nicht gefunden.');
    return id;
  };
  r.get('/api/v1/websites/:id/stats', async (req) => {
    requirePerm(actorOf(req), 'instances.read');
    return loadStats(db, config, idOf(req.params.id));
  });
  r.put('/api/v1/websites/:id/stats', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'instances.write');
    if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
    const id = idOf(req.params.id);
    const b = await req.body();
    if (!isRecord(b) || typeof b.enabled !== 'boolean') throw new ApiError('validation', 'Erwartet { enabled }.');
    return saveStats(db, config, hosting, actor, id, b.enabled);
  });
}
