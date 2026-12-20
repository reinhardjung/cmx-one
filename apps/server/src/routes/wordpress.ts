/**
 * WordPress-Wartung (Reiny 20.12.2026, Ersatz für WP Remote): Zustand, sichere Updates, Zurückspielen, Malware-Prüfung,
 * Anmeldung über Pocket ID, Domain-Ablauf, Monatsbericht. Lesen: Instanz-Leserechte; alles andere nur Administration.
 */
import { ApiError, isWordPress, type WpOverview, type WpRun, type WpSite } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import type { Queryable } from '../db/pool';
import type { Actor } from '../engine/types';
import { requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { refreshStatus, setReportEmail, startRestore, startScan, startUpdate, updateIssues } from '../wordpress/care';
import { refreshExpiry, setManualExpiry } from '../wordpress/domain-expiry';
import { wpLogin } from '../wordpress/login';
import { createReport } from '../wordpress/report';

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const day = (v: unknown) => (v ? new Date(v as string).toISOString().slice(0, 10) : null);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function requireAdmin(actor: Actor) {
  requirePerm(actor, 'instances.write');
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
}

async function wpInstance(q: Queryable, id: string) {
  if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Instanz nicht gefunden.');
  const r = (await q.query('SELECT id, domain, application FROM instance WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
  if (!r) throw new ApiError('not_found', 'Instanz nicht gefunden.');
  if (!isWordPress(r.application)) throw new ApiError('validation', 'Nur für WordPress-Instanzen.');
  return r as { id: string; domain: string; application: string };
}

export async function wpRuns(q: Queryable, instanceId: string, limit = 10): Promise<WpRun[]> {
  const runs = (await q.query('SELECT * FROM wp_run WHERE instance_id = $1 ORDER BY started_at DESC LIMIT $2', [instanceId, limit])).rows;
  const steps = runs.length ? (await q.query('SELECT * FROM wp_run_step WHERE run_id = ANY($1::uuid[]) ORDER BY position', [runs.map((r) => r.id)])).rows : [];
  return runs.map((r) => ({
    id: r.id,
    kind: r.kind,
    state: r.state,
    summary: r.summary,
    startedAt: iso(r.started_at)!,
    finishedAt: iso(r.finished_at),
    snapshot: r.snapshot ?? null,
    visualDiff: r.visual_diff === null ? null : Number(r.visual_diff),
    steps: steps.filter((s) => s.run_id === r.id).map((s) => ({ step: s.step, state: s.state, msg: s.msg })),
    error: r.error ?? null,
  }));
}

export async function wpSite(q: Queryable, instanceId: string, domain: string): Promise<WpSite> {
  const s = (await q.query('SELECT * FROM wp_site WHERE instance_id = $1', [instanceId])).rows[0] ?? {};
  const comps = (await q.query('SELECT * FROM wp_component WHERE instance_id = $1 ORDER BY kind, lower(name)', [instanceId])).rows.map((c) => ({ kind: c.kind, slug: c.slug, name: c.name, version: c.version, active: c.active, update: c.update_version ?? null }));
  const errs = (await q.query('SELECT level, message FROM wp_php_error WHERE instance_id = $1 ORDER BY position LIMIT 20', [instanceId])).rows;
  const vulns = (await q.query('SELECT * FROM wp_vuln WHERE instance_id = $1 ORDER BY cvss DESC NULLS LAST, slug', [instanceId])).rows;
  const scan = (await q.query('SELECT * FROM wp_scan WHERE instance_id = $1', [instanceId])).rows[0];
  const exp = (await q.query('SELECT * FROM instance_domain_expiry WHERE instance_id = $1', [instanceId])).rows[0];
  const visual = (await q.query('SELECT path, diff FROM wp_visual WHERE instance_id = $1 ORDER BY path', [instanceId])).rows;
  const reports = (await q.query('SELECT r.* FROM wp_report r LEFT JOIN file f ON f.id = r.file_id WHERE r.instance_id = $1 ORDER BY r.month DESC LIMIT 12', [instanceId])).rows;
  const plugMod = (list: string[]) =>
    list.map((x) => {
      const i = x.indexOf(': ');
      return i < 0 ? { plugin: '', file: x, message: '' } : { plugin: x.slice(0, i), file: x.slice(i + 2), message: '' };
    });
  return {
    instanceId,
    domain,
    checkedAt: iso(s.checked_at),
    error: s.error ?? null,
    core: s.core ?? '',
    coreUpdate: s.core_update ?? null,
    php: s.php ?? '',
    db: s.db ?? '',
    admins: s.admins ?? 0,
    debugDisplay: s.debug_display ?? false,
    oidc: s.oidc ?? false,
    diskBytes: s.disk_bytes === null || s.disk_bytes === undefined ? null : Number(s.disk_bytes),
    plugins: comps.filter((c) => c.kind === 'plugin'),
    themes: comps.filter((c) => c.kind === 'theme'),
    errors24h: { fatal: s.fatal_24h ?? 0, total: s.errors_24h ?? 0, recent: errs },
    health: s.health_home === null || s.health_home === undefined ? null : { home: s.health_home, login: s.health_login ?? 0, ms: s.health_ms ?? 0, errorPage: !!s.health_error_page, php: !!s.health_php },
    vulnerabilities: vulns.map((v) => ({ kind: v.kind, slug: v.slug, version: v.version, title: v.title, cve: v.cve ?? null, cvss: v.cvss === null ? null : Number(v.cvss), severity: v.severity, fixedIn: v.fixed_in ?? null, link: v.link ?? null, firstSeenAt: iso(v.first_seen_at)! })),
    scan: scan ? { checkedAt: iso(scan.checked_at)!, coreModified: scan.core_modified, pluginModified: plugMod(scan.plugin_modified), uploadsPhp: scan.uploads_php, patterns: scan.patterns, clamav: scan.clamav ?? null } : null,
    domainExpiry: exp ? { domain: exp.domain, expiresAt: day(exp.expires_at), source: exp.source ?? null, checkedAt: iso(exp.checked_at), error: exp.error ?? null } : null,
    runs: await wpRuns(q, instanceId),
    reportEmail: s.report_email ?? '',
    visual: visual.map((v) => ({ path: v.path, diff: v.diff === null ? null : Number(v.diff) })),
    backups: s.backup_count === null || s.backup_count === undefined ? null : { count: s.backup_count, latest: iso(s.backup_latest) },
    reports: reports.map((r) => ({ month: day(r.month)!, fileId: r.file_id ?? null, sentTo: r.sent_to ?? null, sentAt: iso(r.sent_at), error: r.error ?? null })),
  };
}

export function registerWordPressRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/instances/:id/wordpress', async (req): Promise<WpSite> => {
    requirePerm(actorOf(req), 'instances.read');
    const i = await wpInstance(db, req.params.id!);
    return wpSite(db, i.id, i.domain.trim().toLowerCase());
  });

  r.post('/api/v1/instances/:id/wordpress/refresh', async (req): Promise<WpSite> => {
    requireAdmin(actorOf(req));
    const i = await wpInstance(db, req.params.id!);
    await refreshStatus(db, config, i.id);
    return wpSite(db, i.id, i.domain.trim().toLowerCase());
  });

  r.post('/api/v1/instances/:id/wordpress/update', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor);
    const i = await wpInstance(db, req.params.id!);
    const runId = await startUpdate(db, config, actor, i.id, updateIssues(await req.body()));
    return { runId };
  });

  r.post('/api/v1/instances/:id/wordpress/restore', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor);
    const i = await wpInstance(db, req.params.id!);
    const b = await req.body();
    const runId = await startRestore(db, config, actor, i.id, isRecord(b) ? String(b.snapshot ?? '') : '');
    return { runId };
  });

  r.post('/api/v1/instances/:id/wordpress/scan', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor);
    const i = await wpInstance(db, req.params.id!);
    return { runId: await startScan(db, config, actor, i.id) };
  });

  r.post('/api/v1/instances/:id/wordpress/login', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor);
    const i = await wpInstance(db, req.params.id!);
    const b = await req.body();
    return wpLogin(db, config, actor, i.id, isRecord(b) && b.renew === true);
  });

  r.put('/api/v1/instances/:id/wordpress/report-email', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor);
    const i = await wpInstance(db, req.params.id!);
    const b = await req.body();
    await setReportEmail(db, actor, i.id, isRecord(b) ? String(b.email ?? '') : '');
    return wpSite(db, i.id, i.domain.trim().toLowerCase());
  });

  /** Bericht für einen Monat (Standard: laufender Monat bis heute) erzeugen, ohne ihn zu senden */
  r.post('/api/v1/instances/:id/wordpress/report', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor);
    const i = await wpInstance(db, req.params.id!);
    const b = await req.body();
    const m = isRecord(b) && typeof b.month === 'string' ? b.month : new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' }).slice(0, 7);
    if (!MONTH_RE.test(m)) throw new ApiError('validation', 'Monat im Format JJJJ-MM.');
    const fileId = await createReport(db, config, i.id, `${m}-01`, new Date(), false);
    return { fileId };
  });

  /* Domain-Ablauf: gilt für alle Instanzen mit Domain (WordPress und Astro) */
  r.post('/api/v1/instances/:id/domain-expiry/refresh', async (req) => {
    requireAdmin(actorOf(req));
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Instanz nicht gefunden.');
    const e = await refreshExpiry(db, config, req.params.id!);
    if (!e) throw new ApiError('validation', 'Die Instanz hat keine Domain.');
    return e;
  });

  r.put('/api/v1/instances/:id/domain-expiry', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor);
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Instanz nicht gefunden.');
    const b = await req.body();
    const date = isRecord(b) && typeof b.expiresAt === 'string' && b.expiresAt ? b.expiresAt : null;
    if (date && (!DATE_RE.test(date) || Number.isNaN(Date.parse(date)))) throw new ApiError('validation', 'Ungültiges Datum.', [{ field: 'expiresAt', message: 'Datum im Format JJJJ-MM-TT.' }]);
    await setManualExpiry(db, req.params.id!, date);
    const e = (await db.query('SELECT * FROM instance_domain_expiry WHERE instance_id = $1', [req.params.id])).rows[0];
    return e ? { domain: e.domain, expiresAt: day(e.expires_at), source: e.source ?? null, checkedAt: iso(e.checked_at), error: e.error ?? null } : null;
  });

  /** Kacheln über Server → Instanzen */
  r.get('/api/v1/wordpress/overview', async (req): Promise<WpOverview> => {
    requirePerm(actorOf(req), 'instances.read');
    const x = (
      await db.query(
        `SELECT
           (SELECT count(*) FROM wp_site s JOIN instance i ON i.id = s.instance_id AND i.deleted_at IS NULL WHERE s.checked_at IS NOT NULL)::int AS sites,
           (SELECT count(DISTINCT v.instance_id) FROM wp_vuln v JOIN instance i ON i.id = v.instance_id AND i.deleted_at IS NULL)::int AS vulnerable,
           (SELECT count(*) FROM wp_vuln v JOIN instance i ON i.id = v.instance_id AND i.deleted_at IS NULL)::int AS vulnerabilities,
           ((SELECT count(*) FROM wp_component c JOIN instance i ON i.id = c.instance_id AND i.deleted_at IS NULL WHERE c.update_version IS NOT NULL)
            + (SELECT count(*) FROM wp_site s JOIN instance i ON i.id = s.instance_id AND i.deleted_at IS NULL WHERE s.core_update IS NOT NULL))::int AS updates`,
      )
    ).rows[0];
    return { sites: x.sites, vulnerable: x.vulnerable, vulnerabilities: x.vulnerabilities, updates: x.updates };
  });
}
