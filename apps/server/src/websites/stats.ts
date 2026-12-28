/**
 * Besucher zählen je Website (Regel 153, Reiny 28.12.2026): Schalter in der Kachel „Besucher“, am Anfang aus. CMX legt
 * die Website in Umami an und baut das Zählskript auf dem Hosting-Server ein (cmx-instance stats): bei Astro in die
 * Seiten der Live-Fassung, bei WordPress ohne Plugin. Nur für Websites, die CMX One hostet. Beim Ausschalten bleiben die
 * bisherigen Zahlen in Umami.
 */
import { ApiError, WEBSITE_STATS_DAYS, type WebsiteStats, type WebsiteStatsNumbers } from '@cmx/contracts';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import type { Actor } from '../engine/types';
import type { HostingOps } from '../routes/hosting';
import { formKindOf } from './forms';
import { UmamiClient, umamiErrorText } from './umami';

interface Row {
  enabled: boolean;
  umami_website_id: string | null;
  hosted: boolean;
  live: boolean;
}
/** gehostet = auf einem bereiten Hosting-Server angelegt; live = ohne Temp-Domain oder schon auf Live übernommen */
async function rowOf(q: Queryable, instanceId: string): Promise<Row> {
  return (
    await q.query(
      `SELECT coalesce(x.enabled, false) AS enabled, x.umami_website_id,
              EXISTS (SELECT 1 FROM server_hosting h WHERE h.server_id = i.server_id AND h.state = 'ready')
                AND EXISTS (SELECT 1 FROM hosting_run c WHERE c.instance_id = i.id AND c.server_id = i.server_id AND c.kind = 'create' AND c.state = 'ok'
                      AND NOT EXISTS (SELECT 1 FROM hosting_run r WHERE r.instance_id = i.id AND r.server_id = i.server_id AND r.kind = 'remove' AND r.state = 'ok' AND r.started_at > c.started_at)) AS hosted,
              st.instance_id IS NULL OR st.live_at IS NOT NULL AS live
         FROM instance i LEFT JOIN website_stats x ON x.instance_id = i.id LEFT JOIN instance_stage st ON st.instance_id = i.id
        WHERE i.id = $1 AND i.deleted_at IS NULL`,
      [instanceId],
    )
  ).rows[0];
}

export async function loadStats(db: Db, config: ServerConfig, instanceId: string): Promise<WebsiteStats> {
  await formKindOf(db, instanceId);
  const r = await rowOf(db, instanceId);
  const out: WebsiteStats = { available: !!config.umami && r.hosted, enabled: r.enabled, live: r.live, numbers: null, error: null };
  if (!config.umami || !out.available || !r.enabled || !r.umami_website_id) return out;
  const to = new Date();
  try {
    out.numbers = await new UmamiClient(config.umami).numbers(r.umami_website_id, new Date(to.getTime() - WEBSITE_STATS_DAYS * 86_400_000), to);
  } catch (e) {
    out.error = umamiErrorText(e);
  }
  return out;
}

export async function saveStats(db: Db, config: ServerConfig, hosting: HostingOps, actor: Actor, instanceId: string, enabled: boolean): Promise<WebsiteStats> {
  const site = await formKindOf(db, instanceId);
  const r = await rowOf(db, instanceId);
  if (!config.umami) throw new ApiError('unavailable', 'Die Besucherstatistik ist auf diesem Server nicht eingerichtet.');
  if (!r.hosted) throw new ApiError('validation', 'Besucher zählen geht nur bei Websites, die CMX One hostet.');
  let id = r.umami_website_id;
  if (enabled) {
    const umami = new UmamiClient(config.umami);
    try {
      if (!id || !(await umami.hasWebsite(id))) id = await umami.createWebsite(site.name || site.domain, site.domain);
    } catch (e) {
      throw new ApiError('unavailable', umamiErrorText(e));
    }
    // Kennung gleich merken: klappt der Einbau nicht, entsteht beim nächsten Versuch kein zweiter Eintrag
    await db.query('INSERT INTO website_stats (instance_id, umami_website_id) VALUES ($1, $2) ON CONFLICT (instance_id) DO UPDATE SET umami_website_id = $2, updated_at = now()', [instanceId, id]);
  }
  await hosting.stats(instanceId, enabled && id ? { script: `${config.umami.publicOrigin}/script.js`, website: id } : null);
  await withTx(db, async (tx) => {
    await tx.query('UPDATE website_stats SET enabled = $2, enabled_at = CASE WHEN $2 AND NOT enabled THEN now() ELSE enabled_at END, updated_at = now() WHERE instance_id = $1', [instanceId, enabled]);
    if (enabled !== r.enabled) await audit(tx, actor, 'instance', instanceId, 'update', enabled ? 'Besucher zählen eingeschaltet' : 'Besucher zählen ausgeschaltet');
  });
  return loadStats(db, config, instanceId);
}

/** Kundenbericht: Zahlen je Instanz, die zählt; „error“ = Umami antwortet gerade nicht */
export async function statsForReport(config: Pick<ServerConfig, 'umami'>, websiteId: string | null, from: Date, to: Date): Promise<WebsiteStatsNumbers | 'error' | null> {
  if (!config.umami || !websiteId) return null;
  return new UmamiClient(config.umami).numbers(websiteId, from, to).catch(() => 'error' as const);
}
