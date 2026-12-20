/**
 * Bekannte Sicherheitslücken (Reiny 20.12.2026, wichtigste Funktion der WordPress-Wartung): Quelle WPVulnerability
 * (wpvulnerability.net, frei, ohne Schlüssel und Konto; fasst CVE, Wordfence, Patchstack, WPScan und JVN zusammen).
 * CMX fragt nur nach tatsächlich installierten Komponenten (Plugin/Theme je Slug, Core je Version), höchstens alle
 * 12 Stunden je Komponente. Befunde werden je Instanz gespeichert und als System-Ticket gemeldet (Quelle „system“,
 * ein Vorfall je Instanz und Komponente); ist die Komponente nicht mehr betroffen, wird der Vorfall entstört.
 * Kein Befund ist kein Nachweis von Schwachstellenfreiheit.
 */
import { compareVersion, fixedInOf, matchAdvisories, parseWpvResponse, SEVERITY_RANK, WP_KIND_TEXT, WP_SEVERITY_TEXT, type WpKind, type WpSeverity, type WpvAdvisory } from '@cmx/contracts';
import { KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import { withTx, type Db } from '../db/pool';
import { alarmIntake } from '../routes/alarms';

export const WPV_BASE = 'https://www.wpvulnerability.net';
const REFRESH_HOURS = 12;
const MAX_BYTES = 8 * 1024 * 1024;

/** Testersatz */
export const vulnHooks: { fetch?: typeof fetch } = {};

const SLUG = /^[a-z0-9][a-z0-9._-]{0,99}$/;
const VERSION = /^[0-9][0-9a-z.+~-]{0,39}$/i;

async function fetchAdvisories(kind: WpKind, slug: string): Promise<WpvAdvisory[]> {
  const url = `${WPV_BASE}/${kind}/${encodeURIComponent(slug)}/`;
  const res = await (vulnHooks.fetch ?? fetch)(url, { headers: { Accept: 'application/json', 'User-Agent': 'CMX-One' }, redirect: 'error', signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`WPVulnerability antwortet mit ${res.status}.`);
  const text = await res.text();
  if (text.length > MAX_BYTES) throw new Error('Antwort zu gross.');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error('Antwort nicht lesbar.');
  }
  return parseWpvResponse(json);
}

/** Hinweise einer Komponente aktualisieren, wenn älter als 12 Stunden (Fehler bleiben gespeichert, alte Hinweise gelten weiter) */
export async function refreshComponent(db: Db, kind: WpKind, slug: string, force = false): Promise<void> {
  if (kind === 'core' ? !VERSION.test(slug) : !SLUG.test(slug)) return;
  if (!force) {
    const r = (await db.query('SELECT fetched_at FROM wp_advisory_source WHERE kind = $1 AND slug = $2', [kind, slug])).rows[0];
    if (r && Date.now() - new Date(r.fetched_at).getTime() < REFRESH_HOURS * 3_600_000) return;
  }
  let list: WpvAdvisory[];
  try {
    list = await fetchAdvisories(kind, slug);
  } catch (e) {
    await db.query(
      `INSERT INTO wp_advisory_source (kind, slug, fetched_at, error) VALUES ($1, $2, now(), $3)
       ON CONFLICT (kind, slug) DO UPDATE SET fetched_at = now(), error = $3`,
      [kind, slug, (e as Error).message.slice(0, 300)],
    );
    return;
  }
  await withTx(db, async (tx) => {
    await tx.query(
      `INSERT INTO wp_advisory_source (kind, slug, fetched_at, error) VALUES ($1, $2, now(), NULL)
       ON CONFLICT (kind, slug) DO UPDATE SET fetched_at = now(), error = NULL`,
      [kind, slug],
    );
    await tx.query('DELETE FROM wp_advisory WHERE kind = $1 AND slug = $2', [kind, slug]);
    const seen = new Set<string>();
    for (const a of list) {
      if (seen.has(a.id)) continue;
      seen.add(a.id);
      await tx.query(
        `INSERT INTO wp_advisory (kind, slug, adv_id, title, cve, cvss, severity, min_version, min_op, max_version, max_op, unfixed, link)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [kind, slug, a.id, a.title, a.cve, a.cvss, a.severity, a.range.minVersion, a.range.minOperator, a.range.maxVersion, a.range.maxOperator, a.unfixed, a.link],
      );
    }
  });
}

const rowToAdv = (r: Record<string, unknown>): WpvAdvisory => ({
  id: r.adv_id as string,
  title: r.title as string,
  cve: (r.cve as string | null) ?? null,
  cvss: r.cvss === null || r.cvss === undefined ? null : Number(r.cvss),
  severity: r.severity as WpSeverity,
  range: { minVersion: (r.min_version as string | null) ?? null, minOperator: (r.min_op as never) ?? null, maxVersion: (r.max_version as string | null) ?? null, maxOperator: (r.max_op as never) ?? null },
  unfixed: r.unfixed === true,
  link: (r.link as string | null) ?? null,
});

interface Installed {
  kind: WpKind;
  slug: string;
  name: string;
  version: string;
}

/** Hinweise für alle Komponenten der Instanz holen und Befunde neu berechnen; liefert die Befunde */
export async function evaluateInstance(db: Db, config: ServerConfig, instanceId: string): Promise<number> {
  const site = (await db.query('SELECT s.core, i.name, i.domain FROM wp_site s JOIN instance i ON i.id = s.instance_id WHERE s.instance_id = $1', [instanceId])).rows[0];
  if (!site) return 0;
  const installed: Installed[] = (await db.query('SELECT kind, slug, name, version FROM wp_component WHERE instance_id = $1', [instanceId])).rows as Installed[];
  if (site.core) installed.push({ kind: 'core', slug: site.core, name: 'WordPress', version: site.core });
  for (const c of installed) await refreshComponent(db, c.kind, c.slug);

  const found: { c: Installed; a: WpvAdvisory }[] = [];
  for (const c of installed) {
    const advs = (await db.query('SELECT * FROM wp_advisory WHERE kind = $1 AND slug = $2', [c.kind, c.slug])).rows.map(rowToAdv);
    // Core: die Abfrage gilt schon genau dieser Version; Plugins/Themes: Versionsbereich prüfen
    const hits = c.kind === 'core' ? advs.filter((a) => !a.range.maxVersion || matchAdvisories(c.version, [a]).length) : matchAdvisories(c.version, advs);
    for (const a of hits) found.push({ c, a });
  }
  await withTx(db, async (tx) => {
    const keep = found.map((f) => `${f.c.kind}|${f.c.slug}|${f.a.id}`);
    await tx.query("DELETE FROM wp_vuln WHERE instance_id = $1 AND NOT ((kind || '|' || slug || '|' || adv_id) = ANY($2))", [instanceId, keep]);
    for (const { c, a } of found)
      await tx.query(
        `INSERT INTO wp_vuln (instance_id, kind, slug, adv_id, version, title, cve, cvss, severity, fixed_in, link)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (instance_id, kind, slug, adv_id) DO UPDATE SET version = $5, title = $6, cve = $7, cvss = $8, severity = $9, fixed_in = $10, link = $11`,
        [instanceId, c.kind, c.slug, a.id, c.version, a.title, a.cve, a.cvss, a.severity, fixedInOf(a), a.link],
      );
  });
  await vulnAlarms(db, config, instanceId, site.name || site.domain, site.domain);
  return found.length;
}

/** System-Tickets: ein Vorfall je Instanz und Komponente (wpvuln:<instanz>:<art>:<slug>); entstören, wenn behoben */
export async function vulnAlarms(db: Db, config: ServerConfig, instanceId: string, name: string, domain: string): Promise<void> {
  const rows = (await db.query('SELECT * FROM wp_vuln WHERE instance_id = $1 ORDER BY kind, slug', [instanceId])).rows;
  const byComp = new Map<string, Record<string, unknown>[]>();
  for (const r of rows) {
    const k = `${r.kind}:${r.slug}`;
    byComp.set(k, [...(byComp.get(k) ?? []), r]);
  }
  const firing = new Map(
    (await db.query("SELECT i.incident_key, i.state, t.status AS t_status, t.deleted_at AS t_deleted FROM alarm_incident i LEFT JOIN ticket t ON t.id = i.ticket_id WHERE i.source = 'system' AND i.incident_key LIKE $1", [`wpvuln:${instanceId}:%`])).rows.map((r) => [
      r.incident_key as string,
      r as { state: string; t_status: string | null; t_deleted: string | null },
    ]),
  );
  const intake = alarmIntake(db, config);
  const keys = new KeyRing(config.instanceKey);
  const link = `${config.publicOrigin}/#/instances/${instanceId}?module=server`;
  const stamp = Date.now();
  for (const [comp, list] of byComp) {
    const key = `wpvuln:${instanceId}:${comp}`;
    const inc = firing.get(key);
    if (inc?.state === 'firing' && inc.t_status && inc.t_status !== 'closed' && !inc.t_deleted) continue;
    const top = list.reduce((a, b) => (SEVERITY_RANK[b.severity as WpSeverity] > SEVERITY_RANK[a.severity as WpSeverity] ? b : a));
    const sev = top.severity as WpSeverity;
    const kind = list[0]!.kind as WpKind;
    const label = kind === 'core' ? `WordPress ${list[0]!.version}` : `${WP_KIND_TEXT[kind]} „${list[0]!.slug}“ ${list[0]!.version}`;
    const fixes = list.map((r) => r.fixed_in as string | null).filter(Boolean) as string[];
    const fix = fixes.length ? fixes.reduce((a, b) => (compareVersion(a, b) >= 0 ? a : b)) : null;
    const lines = list.slice(0, 20).map((r) => `- ${r.title}${r.cve ? ` (${r.cve})` : ''}, Schwere ${WP_SEVERITY_TEXT[r.severity as WpSeverity]}${r.cvss !== null ? ` ${Number(r.cvss).toFixed(1)}` : ''}${r.link ? `\n  ${r.link}` : ''}`);
    await intake(
      'system',
      {
        schema: 1,
        event_id: `${key}:firing:${stamp}`,
        incident_key: key,
        resource: domain,
        summary: `Sicherheitslücke: ${label} auf ${domain}`,
        message: `${list.length === 1 ? 'Eine bekannte Sicherheitslücke betrifft' : `${list.length} bekannte Sicherheitslücken betreffen`} ${label} auf ${domain}.\n\n${lines.join('\n')}\n\n${fix ? `Behoben ab Version ${fix}: in CMX One „Sichere Updates“ ausführen.` : 'Noch keine Korrektur bekannt: Komponente deaktivieren oder ersetzen.'}\n\nInstanz in CMX: ${name} – ${link}\nQuelle: WPVulnerability (wpvulnerability.net)`,
        state: 'firing',
        severity: sev === 'critical' || sev === 'high' ? 'critical' : 'warning',
        priority: sev === 'critical' ? 'urgent' : sev === 'high' ? 'high' : 'normal',
        channels: sev === 'critical' ? ['email', 'sms'] : ['email'],
      },
      keys,
    ).catch(() => undefined);
  }
  for (const [key, inc] of firing) {
    if (inc.state !== 'firing' || byComp.has(key.split(':').slice(2).join(':'))) continue;
    await intake(
      'system',
      { schema: 1, event_id: `${key}:resolved:${stamp}`, incident_key: key, resource: domain, summary: `Sicherheitslücke behoben auf ${domain}`, message: `Die gemeldete Komponente auf ${domain} ist nicht mehr betroffen (aktualisiert oder entfernt).`, state: 'resolved', severity: 'info', channels: ['email'] },
      keys,
    ).catch(() => undefined);
  }
}
