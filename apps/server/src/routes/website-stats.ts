/** Kachel „Besucher“ (Regel 153): Zahlen des Zeitraums; der Link nach Umami nur für Personen, die das Tool öffnen dürfen (Regel 97) */
import { ApiError, TOOL_GROUPS } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import { UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { isStatsPeriod, loadStats, loadVisitors } from '../websites/stats';

export function registerWebsiteStatsRoutes(r: Router, { db, config }: AppDeps): void {
  const toolAccess = async (user: { id: string; role: string }) => {
    if (user.role === 'admin') return true;
    const groups = (await db.query('SELECT oidc_groups FROM app_user WHERE id = $1', [user.id])).rows[0]?.oidc_groups ?? [];
    return groups.includes(TOOL_GROUPS.visitors);
  };
  r.get('/api/v1/websites/:id/stats', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'instances.read');
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Website nicht gefunden.');
    const period = req.query.get('period') ?? '30d';
    if (!isStatsPeriod(period)) throw new ApiError('validation', 'Unbekannter Zeitraum.');
    return loadStats(db, config, id, period, await toolAccess(actor.user));
  });

  /** alle Websites zusammen (Bereich Monitor), die eines Servers oder die eines Kunden */
  r.get('/api/v1/website-visitors', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'instances.read');
    const server = req.query.get('server');
    const contact = req.query.get('contact');
    requirePerm(actor, contact && !server ? 'contacts.read' : 'servers.read');
    const id = server ?? contact;
    if (id !== null && !UUID_RE.test(id)) throw new ApiError('not_found', 'Eintrag nicht gefunden.');
    const period = req.query.get('period') ?? '30d';
    if (!isStatsPeriod(period)) throw new ApiError('validation', 'Unbekannter Zeitraum.');
    return loadVisitors(db, config, server ? { serverId: server } : contact ? { contactId: contact } : { all: true }, period, await toolAccess(actor.user));
  });
}
