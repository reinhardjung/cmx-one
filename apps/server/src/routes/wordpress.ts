/**
 * Shop → Home: WordPress-Instanzen mit Kennzahlen. Die Messwerte (WP-CLI auf dem Server) folgen mit der
 * WordPress-Anbindung (7.3, SSH-Ausführung nach Sicherheitskonzept G31); bis dahin liefert der Server die Instanzen
 * ehrlich ohne Messwerte (site = null) statt erfundener Zahlen.
 */
import type { WpSite } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import type { Router } from '../http/http';

export function registerWordPressRoutes(r: Router, { db }: AppDeps): void {
  r.get('/api/v1/wordpress/sites', async (req): Promise<WpSite[]> => {
    const actor = actorOf(req);
    requirePerm(actor, 'instances.read');
    const rows = (
      await db.query(
        `SELECT i.id::text, i.name, i.domain, i.status, i.server_id::text, coalesce(s.name, '') AS server_name, i.contact_id::text
           FROM instance i LEFT JOIN server s ON s.id = i.server_id AND s.deleted_at IS NULL
          WHERE i.deleted_at IS NULL AND NOT i.archived AND i.application ~* '^\\s*wordpress\\M'
          ORDER BY i.name, i.id`,
      )
    ).rows;
    return rows.map((x) => ({ instanceId: x.id, name: x.name, domain: x.domain, status: x.status, serverId: x.server_id, serverName: x.server_name, contactId: x.contact_id, site: null, error: null }));
  });
}
