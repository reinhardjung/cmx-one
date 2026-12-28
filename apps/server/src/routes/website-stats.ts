/** Kachel „Besucher“ (Regel 153): Zahlen des Zeitraums; der Link nach Umami nur für Personen, die das Tool öffnen dürfen (Regel 97) */
import { ApiError, TOOL_GROUPS } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import { UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { isStatsPeriod, loadStats, loadVisitors } from '../websites/stats';

export function registerWebsiteStatsRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/websites/:id/stats', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'instances.read');
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Website nicht gefunden.');
    const period = req.query.get('period') ?? '30d';
    if (!isStatsPeriod(period)) throw new ApiError('validation', 'Unbekannter Zeitraum.');
    const groups = (await db.query('SELECT oidc_groups FROM app_user WHERE id = $1', [actor.user.id])).rows[0]?.oidc_groups ?? [];
    return loadStats(db, config, id, period, actor.user.role === 'admin' || groups.includes(TOOL_GROUPS.visitors));
  });

  /** alle Websites eines Servers oder eines Kunden zusammen */
  r.get('/api/v1/website-visitors', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'instances.read');
    const server = req.query.get('server');
    const id = server ?? req.query.get('contact') ?? '';
    requirePerm(actor, server ? 'servers.read' : 'contacts.read');
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
    const period = req.query.get('period') ?? '30d';
    if (!isStatsPeriod(period)) throw new ApiError('validation', 'Unbekannter Zeitraum.');
    return loadVisitors(db, config, server ? { serverId: id } : { contactId: id }, period);
  });
}
