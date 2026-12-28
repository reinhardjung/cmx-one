/**
 * Besucher je Website (Regel 153, Reiny 28.12.2026): CMX One zählt jede Website, die es hostet, von selbst. Eine
 * Hintergrundaufgabe legt sie in Umami an und hinterlegt das Zählskript auf dem Hosting-Server (cmx-instance stats): bei
 * Astro in den Seiten der Live-Fassung, bei WordPress ohne Plugin. Klappt es nicht, folgt nach einer Stunde der nächste Versuch.
 */
import { WEBSITE_STATS_PERIODS, regionTimeZone, type VisitorsOverview, type VisitorsScope, type WebsiteStats, type WebsiteStatsNumbers, type WebsiteStatsPeriod } from '@cmx/contracts';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import type { Db, Queryable } from '../db/pool';
import type { HostingOps } from '../routes/hosting';
import { formKindOf } from './forms';
import { UmamiClient, umamiErrorText } from './umami';

/** auf einem bereiten Hosting-Server angelegt und dort nicht wieder entfernt */
const HOSTED = `EXISTS (SELECT 1 FROM server_hosting h WHERE h.server_id = i.server_id AND h.state = 'ready')
  AND EXISTS (SELECT 1 FROM hosting_run c WHERE c.instance_id = i.id AND c.server_id = i.server_id AND c.kind = 'create' AND c.state = 'ok'
        AND NOT EXISTS (SELECT 1 FROM hosting_run r WHERE r.instance_id = i.id AND r.server_id = i.server_id AND r.kind = 'remove' AND r.state = 'ok' AND r.started_at > c.started_at))`;

export const isStatsPeriod = (v: unknown): v is WebsiteStatsPeriod => WEBSITE_STATS_PERIODS.some((p) => p.value === v);

/** Beginn und Ende (erster Moment von morgen) in der Zeitzone der Installation, immer inklusive heute */
export async function statsSpan(q: Queryable, period: WebsiteStatsPeriod, now = new Date()): Promise<{ from: Date; to: Date; slots: string[] }> {
  const back = { today: '0 days', '7d': '6 days', '14d': '13 days', '30d': '29 days', '3m': '3 months' }[period];
  const r = (
    await q.query(
      `SELECT (d - $3::interval) AT TIME ZONE $2 AS from, (d + interval '1 day') AT TIME ZONE $2 AS to,
              ARRAY(SELECT to_char(t, 'YYYY-MM-DD') FROM generate_series(d - $3::interval, d, '1 day') t ORDER BY t) AS days
         FROM (SELECT date_trunc('day', $1::timestamptz AT TIME ZONE $2) AS d) x`,
      [now, regionTimeZone(), back],
    )
  ).rows[0];
  return { from: new Date(r.from), to: new Date(r.to), slots: period === 'today' ? Array.from({ length: 24 }, (_, h) => String(h)) : r.days };
}

/** Seite einer Website in Umami mit genau diesem Zeitraum */
const umamiUrl = (origin: string, id: string, from: Date, to: Date) => `${origin}/websites/${id}?date=range:${from.getTime()}:${to.getTime() - 1}`;

/** toolAccess: darf die Person Umami öffnen (Regel 97)? Nur dann mit Link */
export async function loadStats(db: Db, config: ServerConfig, instanceId: string, period: WebsiteStatsPeriod, toolAccess: boolean): Promise<WebsiteStats> {
  await formKindOf(db, instanceId);
  const r = (
    await db.query(
      `SELECT coalesce(x.installed, false) AS installed, x.umami_website_id, x.error, ${HOSTED} AS hosted, st.instance_id IS NULL OR st.live_at IS NOT NULL AS live
         FROM instance i LEFT JOIN website_stats x ON x.instance_id = i.id LEFT JOIN instance_stage st ON st.instance_id = i.id
        WHERE i.id = $1`,
      [instanceId],
    )
  ).rows[0];
  const out: WebsiteStats = { available: !!config.umami && r.hosted, installed: r.installed, live: r.live, numbers: null, error: null, url: null };
  if (!config.umami || !out.available) return out;
  if (!r.installed) return { ...out, error: r.error };
  const { from, to, slots } = await statsSpan(db, period);
  if (toolAccess) out.url = umamiUrl(config.umami.publicOrigin, r.umami_website_id, from, to);
  try {
    out.numbers = await new UmamiClient(config.umami).detail(r.umami_website_id, from, to, regionTimeZone(), slots);
  } catch (e) {
    out.error = umamiErrorText(e);
  }
  return out;
}

/** Besucher aller gezählten Websites zusammen: alle, die eines Servers oder die eines Kunden; toolAccess wie bei loadStats */
export async function loadVisitors(db: Db, config: Pick<ServerConfig, 'umami'>, scope: VisitorsScope, period: WebsiteStatsPeriod, toolAccess = false): Promise<VisitorsOverview> {
  const out: VisitorsOverview = { available: false, visitors: 0, pageviews: 0, series: [], sites: [], error: null };
  if (!config.umami) return out;
  const [where, params] = 'serverId' in scope ? ['i.server_id = $1', [scope.serverId]] : 'contactId' in scope ? ['i.contact_id = $1', [scope.contactId]] : ['true', []];
  const sites = (
    await db.query(
      `SELECT i.id, i.name, i.domain, x.umami_website_id FROM instance i JOIN website_stats x ON x.instance_id = i.id AND x.installed
        WHERE ${where} AND i.deleted_at IS NULL AND NOT i.archived ORDER BY i.name`,
      params,
    )
  ).rows;
  if (!sites.length) return out;
  out.available = true;
  const { from, to, slots } = await statsSpan(db, period);
  const umami = new UmamiClient(config.umami);
  const sum = slots.map((at) => ({ at, visitors: 0, pageviews: 0 }));
  try {
    // in kleinen Gruppen, damit ein Server mit vielen Websites Umami nicht überrennt
    for (let i = 0; i < sites.length; i += 5) {
      const part = sites.slice(i, i + 5);
      const res = await Promise.all(part.map((x) => umami.traffic(x.umami_website_id, from, to, regionTimeZone(), slots)));
      res.forEach((r, k) => {
        out.sites.push({ instanceId: part[k]!.id, name: part[k]!.name, domain: part[k]!.domain, visitors: r.visitors, pageviews: r.pageviews, url: toolAccess ? umamiUrl(config.umami!.publicOrigin, part[k]!.umami_website_id, from, to) : null });
        out.visitors += r.visitors;
        out.pageviews += r.pageviews;
        r.series.forEach((p, n) => {
          sum[n]!.visitors += p.visitors;
          sum[n]!.pageviews += p.pageviews;
        });
      });
    }
  } catch (e) {
    // eine Teilsumme sähe wie das Ergebnis aus
    return { ...out, visitors: 0, pageviews: 0, sites: [], error: umamiErrorText(e) };
  }
  out.sites.sort((a, b) => b.visitors - a.visitors);
  return { ...out, series: sum };
}

/** eine Website in Umami anlegen, falls sie dort fehlt, und das Zählskript hinterlegen */
async function ensureStats(db: Db, config: ServerConfig, hosting: HostingOps, x: { id: string; name: string; domain: string; umami_website_id: string | null; installed: boolean }) {
  const c = config.umami!;
  const umami = new UmamiClient(c);
  let id = x.umami_website_id;
  let known = false;
  try {
    known = !!id && (await umami.hasWebsite(id));
    if (!known) {
      id = await umami.createWebsite(x.name || x.domain, x.domain);
      // Kennung gleich merken: klappt der Einbau nicht, entsteht beim nächsten Versuch kein zweiter Eintrag
      await db.query('UPDATE website_stats SET umami_website_id = $2 WHERE instance_id = $1', [x.id, id]);
    }
  } catch (e) {
    throw new Error(umamiErrorText(e));
  }
  if (known && x.installed) return;
  await hosting.stats(x.id, { script: `${c.publicOrigin}/script.js`, website: id! });
  await db.query('UPDATE website_stats SET installed = true, error = NULL WHERE instance_id = $1', [x.id]);
  if (!x.installed) await audit(db, null, 'instance', x.id, 'update', 'Besucherstatistik eingebaut');
}

/** alle gehosteten Websites: neue sofort, die übrigen stündlich prüfen; nie während ein Auftrag auf dem Server läuft */
export async function websiteStatsTick(db: Db, config: ServerConfig, hosting: HostingOps, log: (m: string) => void = () => undefined): Promise<number> {
  if (!config.umami) return 0;
  const due = (
    await db.query(
      `SELECT i.id, i.name, i.domain, x.umami_website_id, coalesce(x.installed, false) AS installed
         FROM instance i LEFT JOIN website_stats x ON x.instance_id = i.id
        WHERE i.deleted_at IS NULL AND NOT i.archived AND i.domain <> '' AND ${HOSTED}
          AND (x.checked_at IS NULL OR x.checked_at < now() - interval '1 hour')
          AND NOT EXISTS (SELECT 1 FROM hosting_run a WHERE a.server_id = i.server_id AND a.state = 'running')
        ORDER BY x.checked_at NULLS FIRST LIMIT 20`,
    )
  ).rows;
  for (const x of due) {
    await db.query('INSERT INTO website_stats (instance_id, checked_at) VALUES ($1, now()) ON CONFLICT (instance_id) DO UPDATE SET checked_at = now()', [x.id]);
    try {
      await ensureStats(db, config, hosting, x);
    } catch (e) {
      const msg = (e as Error).message.slice(0, 300);
      await db.query('UPDATE website_stats SET error = $2 WHERE instance_id = $1', [x.id, msg]);
      log(`[besucher] ${x.domain}: ${msg}`);
    }
  }
  return due.length;
}

export function startWebsiteStatsWorker(db: Db, config: ServerConfig, hosting: HostingOps, log: (m: string) => void): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const loop = async () => {
    await websiteStatsTick(db, config, hosting, log).catch((e) => log(`[besucher] ${(e as Error).message}`));
    if (!stopped) timer = setTimeout(() => void loop(), 30_000);
  };
  timer = setTimeout(() => void loop(), 60_000);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/** Kundenbericht: Zahlen je Instanz, die zählt; „error“ = Umami antwortet gerade nicht */
export async function statsForReport(config: Pick<ServerConfig, 'umami'>, websiteId: string | null, from: Date, to: Date): Promise<WebsiteStatsNumbers | 'error' | null> {
  if (!config.umami || !websiteId) return null;
  return new UmamiClient(config.umami).numbers(websiteId, from, to).catch(() => 'error' as const);
}
