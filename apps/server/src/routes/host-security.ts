/**
 * 7.4 Host-Sicherheit wie Altversion: Sicherheitsstatus je Server, Host-Reparatur (gestoppten Container im
 * freigegebenen 5-Minuten-Fenster starten), WAF/GeoBlocking je WordPress-Domain (Sollwert versioniert, angewendet nur
 * nach Freigabe), Schwachstellen aus Wordfence Intelligence. Lesen: Server-/Instanz-Leserechte; Ändern: Administration.
 */
import {
  ApiError,
  DEFAULT_WP_POLICY,
  GEO_MODE_TEXT,
  SERVER_JOB_TEXT,
  WAF_MODE_TEXT,
  WORDFENCE_NOTICE,
  wpPolicyIssues,
  type HostContainer,
  type HostIntent,
  type HostSecurity,
  type ServerJob,
  type VulnSourceSettings,
  type WpSecurityPolicy,
  type WpSecurityState,
} from '@cmx/contracts';
import { createHash } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { encField } from '../auth/keys';
import { withTx, type Queryable } from '../db/pool';
import type { Actor } from '../engine/types';
import { requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { enqueueServerJob } from '../hostsec/jobs';
import { findingsFor, refreshAdvisories, VULN_KEY_AAD } from '../hostsec/vuln';

const KEY_RE = /^[A-Za-z0-9-]{8,80}$/;
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest();
const REPAIR_WINDOW_MS = 5 * 60_000;

function requireAdmin(actor: Actor, perm: 'servers.write' | 'instances.write' | 'settings.manage') {
  requirePerm(actor, perm);
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
}

const JOB_SELECT = "SELECT j.*, coalesce(u.display_name, CASE WHEN j.actor_id IS NULL THEN 'System' ELSE '' END) AS actor_name FROM server_job j LEFT JOIN app_user u ON u.id = j.actor_id";
const jobDto = (r: Record<string, unknown>): ServerJob => ({
  id: r.id as string,
  serverId: r.server_id as string,
  action: r.action as ServerJob['action'],
  label: SERVER_JOB_TEXT[r.action as ServerJob['action']] + (r.action === 'container_start' ? ` ${String(r.container_id).slice(0, 12)}` : ''),
  state: r.state as ServerJob['state'],
  exitCode: (r.exit_code as number | null) ?? null,
  output: r.output as string,
  error: (r.error as string | null) ?? null,
  actorName: r.actor_name as string,
  createdAt: iso(r.created_at)!,
  finishedAt: iso(r.finished_at),
  windowEnd: iso(r.window_end),
});

async function serverRow(q: Queryable, id: string) {
  if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Server nicht gefunden.');
  const s = (await q.query('SELECT id, name, access_verified_at FROM server WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
  if (!s) throw new ApiError('not_found', 'Server nicht gefunden.');
  return s as { id: string; name: string; access_verified_at: string | null };
}
const needAccess = (s: { access_verified_at: string | null }) => {
  if (!s.access_verified_at) throw new ApiError('validation', 'Zuerst am Server den CMX-Zugang prüfen.');
};

async function hostSecurity(q: Queryable, serverId: string): Promise<HostSecurity> {
  const h = (await q.query('SELECT * FROM host_security WHERE server_id = $1', [serverId])).rows[0] ?? {};
  const domains = (await q.query('SELECT * FROM host_security_domain WHERE server_id = $1 ORDER BY domain', [serverId])).rows;
  const events = (await q.query('SELECT * FROM host_security_event WHERE server_id = $1 ORDER BY at DESC LIMIT 50', [serverId])).rows;
  const decisions = (await q.query('SELECT * FROM host_security_decision WHERE server_id = $1 ORDER BY id LIMIT 100', [serverId])).rows;
  return {
    checkedAt: iso(h.checked_at),
    caddy: h.caddy ?? 'unknown',
    coraza: h.coraza ?? 'unknown',
    geoip: h.geoip ?? 'unknown',
    cmxLayout: h.cmx_layout ?? 'unknown',
    crowdsec: h.crowdsec ?? 'unknown',
    crowdsecBouncers: h.crowdsec_bouncers ?? null,
    wazuh: h.wazuh ?? 'unknown',
    wazuhConnection: h.wazuh_connection ?? 'unknown',
    wazuhFim: h.wazuh_fim ?? 'unknown',
    firewall: h.firewall ?? 'unknown',
    sshPasswordAuth: h.ssh_password_auth ?? 'unknown',
    sshRootLogin: h.ssh_root_login ?? 'unknown',
    securityUpdates: h.security_updates ?? null,
    rebootRequired: h.reboot_required ?? null,
    sudo: h.sudo ?? null,
    geoDbAt: iso(h.geo_db_at),
    domains: domains.map((d) => ({ domain: d.domain, wafMode: d.waf_mode, geo: d.geo, imported: d.imported })),
    events: events.map((e) => ({ at: iso(e.at)!, domain: e.domain, ruleId: e.rule_id, message: e.message, uri: e.uri })),
    decisions: decisions.map((d) => ({ value: d.value, scope: d.scope, origin: d.origin, scenario: d.scenario, duration: d.duration })),
    error: h.error ?? null,
    effectiveness: 'unverified',
  };
}

async function wpInstance(q: Queryable, id: string) {
  if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Instanz nicht gefunden.');
  const r = (
    await q.query(
      `SELECT i.id, i.name, i.domain, i.application, i.server_id, s.access_verified_at FROM instance i LEFT JOIN server s ON s.id = i.server_id AND s.deleted_at IS NULL WHERE i.id = $1 AND i.deleted_at IS NULL`,
      [id],
    )
  ).rows[0];
  if (!r || !/^\s*wordpress\b/i.test(r.application)) throw new ApiError('not_found', 'WordPress-Instanz nicht gefunden.');
  return { ...r, domain: String(r.domain ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '') } as { id: string; name: string; domain: string; server_id: string | null; access_verified_at: string | null };
}

async function policyOf(q: Queryable, instanceId: string): Promise<{ policy: WpSecurityPolicy; version: number; appliedVersion: number | null; appliedAt: string | null }> {
  const p = (await q.query('SELECT * FROM wp_security_policy WHERE instance_id = $1', [instanceId])).rows[0];
  if (!p) return { policy: structuredClone(DEFAULT_WP_POLICY), version: 0, appliedVersion: null, appliedAt: null };
  const ex = (await q.query('SELECT rule_id, exact_path, reason FROM wp_waf_exclusion WHERE instance_id = $1 ORDER BY position', [instanceId])).rows;
  return {
    policy: { wafMode: p.waf_mode, anomalyThreshold: p.anomaly_threshold, geoMode: p.geo_mode, geoCountries: p.geo_countries ? String(p.geo_countries).split(',') : [], exclusions: ex.map((x) => ({ ruleId: x.rule_id, exactPath: x.exact_path, reason: x.reason })) },
    version: p.version,
    appliedVersion: p.applied_version,
    appliedAt: iso(p.applied_at),
  };
}

async function sourceStatus(q: Queryable): Promise<VulnSourceSettings> {
  const s = (await q.query('SELECT * FROM vuln_source WHERE id = 1')).rows[0];
  return { provider: 'wordfence', state: s.state, checkedAt: iso(s.checked_at), error: s.error, advisories: s.advisories, keyConfigured: !!s.api_key, version: s.version };
}

function describePolicy(domain: string, p: WpSecurityPolicy): string[] {
  return [
    `Datei /etc/caddy/cmx/${domain}.caddy schreiben (vorherige Fassung wird gesichert)`,
    `WAF (Coraza mit OWASP CRS): ${WAF_MODE_TEXT[p.wafMode]}${p.wafMode !== 'off' ? `, Anomalielimit ${p.anomalyThreshold}` : ''}`,
    `GeoBlocking: ${GEO_MODE_TEXT[p.geoMode]}${p.geoMode !== 'off' ? ` (${p.geoCountries.join(', ')})` : ''}`,
    ...p.exclusions.map((x) => `Ausnahme: CRS-Regel ${x.ruleId} nur für ${x.exactPath} – ${x.reason}`),
    'caddy reload – lehnt Caddy die Konfiguration ab, wird die vorherige Datei wiederhergestellt',
  ];
}
const policyHash = (instanceId: string, version: number, p: WpSecurityPolicy) => sha(JSON.stringify(['waf_apply', instanceId, version, p]));

export function registerHostSecurityRoutes(r: Router, { db, config }: AppDeps): void {
  /* ------------------------------------------------------------ Sicherheitsstatus je Server */
  r.get('/api/v1/servers/:id/security', async (req) => {
    requirePerm(actorOf(req), 'servers.read');
    const s = await serverRow(db, req.params.id!);
    return hostSecurity(db, s.id);
  });

  r.post('/api/v1/servers/:id/security/refresh', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor, 'servers.write');
    const s = await serverRow(db, req.params.id!);
    needAccess(s);
    const open = (await db.query("SELECT id FROM server_job WHERE server_id = $1 AND action = 'security_status' AND state IN ('queued','running')", [s.id])).rows[0];
    const id = open?.id ?? (await enqueueServerJob(db, s.id, 'security_status', { actorId: actor.user.id }));
    return jobDto((await db.query(`${JOB_SELECT} WHERE j.id = $1`, [id])).rows[0]);
  });

  r.get('/api/v1/servers/:id/jobs', async (req) => {
    requirePerm(actorOf(req), 'servers.read');
    const s = await serverRow(db, req.params.id!);
    return (await db.query(`${JOB_SELECT} WHERE j.server_id = $1 AND NOT (j.action IN ('security_status','containers') AND j.state = 'succeeded') ORDER BY j.created_at DESC LIMIT 20`, [s.id])).rows.map(jobDto);
  });

  r.get('/api/v1/server-jobs/:id', async (req) => {
    requirePerm(actorOf(req), 'servers.read');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Auftrag nicht gefunden.');
    const row = (await db.query(`${JOB_SELECT} WHERE j.id = $1`, [req.params.id])).rows[0];
    if (!row) throw new ApiError('not_found', 'Auftrag nicht gefunden.');
    return jobDto(row);
  });

  r.post('/api/v1/server-jobs/:id/cancel', async (req) => {
    requireAdmin(actorOf(req), 'servers.write');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Auftrag nicht gefunden.');
    const done = await db.query("UPDATE server_job SET state = 'cancelled', finished_at = now() WHERE id = $1 AND state = 'queued'", [req.params.id]);
    if (!done.rowCount) throw new ApiError('conflict', 'Der Auftrag läuft bereits oder ist abgeschlossen.');
    return jobDto((await db.query(`${JOB_SELECT} WHERE j.id = $1`, [req.params.id])).rows[0]);
  });

  /* ------------------------------------------------------------ Host-Reparatur */
  r.get('/api/v1/servers/:id/containers', async (req): Promise<HostContainer[]> => {
    requirePerm(actorOf(req), 'servers.read');
    const s = await serverRow(db, req.params.id!);
    return (await db.query('SELECT * FROM host_container WHERE server_id = $1 ORDER BY project, service, name', [s.id])).rows.map((c) => ({ containerId: c.container_id, imageId: c.image_id, name: c.name, project: c.project, service: c.service, state: c.state, observedAt: iso(c.observed_at)! }));
  });

  r.post('/api/v1/servers/:id/containers/refresh', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor, 'servers.write');
    const s = await serverRow(db, req.params.id!);
    needAccess(s);
    const id = await enqueueServerJob(db, s.id, 'containers', { actorId: actor.user.id });
    return jobDto((await db.query(`${JOB_SELECT} WHERE j.id = $1`, [id])).rows[0]);
  });

  const repairHash = (serverId: string, c: { container_id: string; image_id: string }, start: number, end: number) => sha(JSON.stringify(['container_start', serverId, c.container_id, c.image_id, start, end]));

  r.post('/api/v1/servers/:id/repair/preview', async (req): Promise<HostIntent> => {
    const actor = actorOf(req);
    requireAdmin(actor, 'servers.write');
    const s = await serverRow(db, req.params.id!);
    needAccess(s);
    const b = await req.body();
    const cid = isRecord(b) ? String(b.containerId ?? '') : '';
    const c = (await db.query('SELECT * FROM host_container WHERE server_id = $1 AND container_id = $2', [s.id, cid])).rows[0];
    if (!c) throw new ApiError('not_found', 'Container nicht (mehr) als gestoppt bekannt. Bitte neu lesen.');
    const start = Math.floor(Date.now() / 1000) * 1000;
    const end = start + REPAIR_WINDOW_MS;
    return {
      intentHash: repairHash(s.id, c, start, end).toString('hex'),
      effects: `Startet den gestoppten Container „${c.name}“${c.project ? ` (Compose-Projekt ${c.project}, Dienst ${c.service})` : ''} auf „${s.name}“. Nur wenn Container-ID und Abbild unverändert sind; danach wird der Zustand geprüft.`,
      steps: [`docker inspect ${c.container_id.slice(0, 12)} – Abbild ${c.image_id.slice(7, 19)} muss übereinstimmen`, `docker start ${c.container_id.slice(0, 12)}`, 'Zustand nach 5 Sekunden prüfen (laufend, ggf. gesund)'],
      window: { start: new Date(start).toISOString(), end: new Date(end).toISOString() },
    };
  });

  r.post('/api/v1/servers/:id/repair', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor, 'servers.write');
    const b = await req.body();
    if (!isRecord(b) || typeof b.containerId !== 'string' || typeof b.intentHash !== 'string' || !isRecord(b.window) || typeof b.requestKey !== 'string' || !KEY_RE.test(b.requestKey)) throw new ApiError('validation', 'Erwartet { containerId, window, intentHash, requestKey }.');
    const start = Date.parse(String(b.window.start));
    const end = Date.parse(String(b.window.end));
    if (!Number.isFinite(start) || !Number.isFinite(end) || end - start !== REPAIR_WINDOW_MS || end <= Date.now()) throw new ApiError('validation', 'Das Zeitfenster der Vorschau ist abgelaufen. Bitte neu vorbereiten.');
    return withTx(db, async (tx) => {
      const prev = (await tx.query(`${JOB_SELECT} WHERE j.actor_id = $1 AND j.request_key = $2`, [actor.user.id, b.requestKey])).rows[0];
      if (prev) return jobDto(prev);
      const s = await serverRow(tx, req.params.id!);
      needAccess(s);
      const c = (await tx.query('SELECT * FROM host_container WHERE server_id = $1 AND container_id = $2', [s.id, b.containerId])).rows[0];
      if (!c || repairHash(s.id, c, start, end).toString('hex') !== b.intentHash) throw new ApiError('conflict', 'Der Reparaturplan hat sich geändert. Bitte neu vorbereiten.');
      let id: string;
      try {
        id = await enqueueServerJob(tx, s.id, 'container_start', { containerId: c.container_id, imageId: c.image_id, windowStart: new Date(start), windowEnd: new Date(end), intentHash: Buffer.from(b.intentHash as string, 'hex'), requestKey: b.requestKey as string, actorId: actor.user.id });
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new ApiError('conflict', 'Auf diesem Server ist bereits ein ändernder Auftrag eingeplant.');
        throw e;
      }
      await audit(tx, actor, 'server', s.id, 'update', `Host-Reparatur freigegeben: Container ${c.name} (${c.container_id.slice(0, 12)}) im Fenster bis ${new Date(end).toISOString()}`);
      return jobDto((await tx.query(`${JOB_SELECT} WHERE j.id = $1`, [id])).rows[0]);
    });
  });

  /* ------------------------------------------------------------ WordPress: WAF/GeoBlocking und Schwachstellen */
  r.get('/api/v1/wordpress/sites/:id/security', async (req): Promise<WpSecurityState> => {
    requirePerm(actorOf(req), 'instances.read');
    const inst = await wpInstance(db, req.params.id!);
    const p = await policyOf(db, inst.id);
    const observed = inst.server_id ? (await db.query('SELECT * FROM host_security_domain WHERE server_id = $1 AND domain = $2', [inst.server_id, inst.domain])).rows[0] : null;
    const src = await sourceStatus(db);
    return {
      ...p,
      domain: inst.domain,
      observed: observed ? { domain: observed.domain, wafMode: observed.waf_mode, geo: observed.geo, imported: observed.imported } : null,
      findings: await findingsFor(db, inst.id),
      source: { provider: src.provider, state: src.state, checkedAt: src.checkedAt, error: src.error, advisories: src.advisories },
    };
  });

  r.put('/api/v1/wordpress/sites/:id/security/policy', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor, 'instances.write');
    const b = await req.body();
    if (!isRecord(b) || !isRecord(b.policy)) throw new ApiError('validation', 'Erwartet { policy, expectedVersion }.');
    const raw = b.policy;
    const policy: WpSecurityPolicy = {
      wafMode: raw.wafMode as WpSecurityPolicy['wafMode'],
      anomalyThreshold: Number(raw.anomalyThreshold),
      geoMode: raw.geoMode as WpSecurityPolicy['geoMode'],
      geoCountries: Array.isArray(raw.geoCountries) ? raw.geoCountries.map((c) => String(c).trim().toUpperCase()) : [],
      exclusions: Array.isArray(raw.exclusions) ? raw.exclusions.filter(isRecord).map((x) => ({ ruleId: Number(x.ruleId), exactPath: String(x.exactPath ?? '').trim(), reason: String(x.reason ?? '').trim() })) : [],
    };
    const errs = wpPolicyIssues(policy);
    if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
    return withTx(db, async (tx) => {
      const inst = await wpInstance(tx, req.params.id!);
      const cur = (await tx.query('SELECT version FROM wp_security_policy WHERE instance_id = $1 FOR UPDATE', [inst.id])).rows[0];
      if ((cur?.version ?? 0) !== Number(b.expectedVersion)) throw new ApiError('conflict', 'Die Richtlinie wurde inzwischen geändert. Bitte neu laden.');
      await tx.query(
        `INSERT INTO wp_security_policy (instance_id, waf_mode, anomaly_threshold, geo_mode, geo_countries, version, updated_by) VALUES ($1, $2, $3, $4, $5, 1, $6)
         ON CONFLICT (instance_id) DO UPDATE SET waf_mode = $2, anomaly_threshold = $3, geo_mode = $4, geo_countries = $5, version = wp_security_policy.version + 1, updated_at = now(), updated_by = $6`,
        [inst.id, policy.wafMode, policy.anomalyThreshold, policy.geoMode, policy.geoCountries.join(','), actor.user.id],
      );
      await tx.query('DELETE FROM wp_waf_exclusion WHERE instance_id = $1', [inst.id]);
      for (const [i, x] of policy.exclusions.entries()) await tx.query('INSERT INTO wp_waf_exclusion (instance_id, position, rule_id, exact_path, reason) VALUES ($1, $2, $3, $4, $5)', [inst.id, i, x.ruleId, x.exactPath, x.reason]);
      await audit(tx, actor, 'instance', inst.id, 'update', `Sicherheitsrichtlinie gespeichert: WAF ${WAF_MODE_TEXT[policy.wafMode]}, GeoBlocking ${GEO_MODE_TEXT[policy.geoMode]}${policy.geoCountries.length ? ` (${policy.geoCountries.join(', ')})` : ''}, ${policy.exclusions.length} Ausnahmen`);
      return policyOf(tx, inst.id);
    });
  });

  r.post('/api/v1/wordpress/sites/:id/security/preview', async (req): Promise<HostIntent> => {
    const actor = actorOf(req);
    requireAdmin(actor, 'instances.write');
    const inst = await wpInstance(db, req.params.id!);
    if (!inst.server_id) throw new ApiError('validation', 'Der Instanz ist kein Server zugeordnet.');
    if (!DOMAIN.test(inst.domain)) throw new ApiError('validation', 'Die Instanz braucht eine vollständige Domain (z. B. shop.example.ch).');
    needAccess(inst);
    const p = await policyOf(db, inst.id);
    if (!p.version) throw new ApiError('validation', 'Zuerst die Richtlinie speichern.');
    return { intentHash: policyHash(inst.id, p.version, p.policy).toString('hex'), effects: `Wendet die gespeicherte Richtlinie (Fassung ${p.version}) für ${inst.domain} auf dem Server an.`, steps: describePolicy(inst.domain, p.policy), window: null };
  });

  r.post('/api/v1/wordpress/sites/:id/security/apply', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor, 'instances.write');
    const b = await req.body();
    if (!isRecord(b) || typeof b.intentHash !== 'string' || typeof b.requestKey !== 'string' || !KEY_RE.test(b.requestKey)) throw new ApiError('validation', 'Erwartet { intentHash, requestKey }.');
    return withTx(db, async (tx) => {
      const prev = (await tx.query(`${JOB_SELECT} WHERE j.actor_id = $1 AND j.request_key = $2`, [actor.user.id, b.requestKey])).rows[0];
      if (prev) return jobDto(prev);
      const inst = await wpInstance(tx, req.params.id!);
      if (!inst.server_id || !DOMAIN.test(inst.domain)) throw new ApiError('validation', 'Server und vollständige Domain der Instanz sind erforderlich.');
      needAccess(inst);
      const p = await policyOf(tx, inst.id);
      if (!p.version || policyHash(inst.id, p.version, p.policy).toString('hex') !== b.intentHash) throw new ApiError('conflict', 'Die Richtlinie wurde inzwischen geändert. Bitte die Vorschau neu öffnen.');
      let id: string;
      try {
        id = await enqueueServerJob(tx, inst.server_id, 'waf_apply', { instanceId: inst.id, policyVersion: p.version, intentHash: Buffer.from(b.intentHash as string, 'hex'), requestKey: b.requestKey as string, actorId: actor.user.id });
      } catch (e) {
        if ((e as { code?: string }).code === '23505') throw new ApiError('conflict', 'Auf diesem Server ist bereits ein ändernder Auftrag eingeplant.');
        throw e;
      }
      await audit(tx, actor, 'instance', inst.id, 'update', `WAF/GeoBlocking-Richtlinie (Fassung ${p.version}) für ${inst.domain} zur Anwendung freigegeben`);
      return jobDto((await tx.query(`${JOB_SELECT} WHERE j.id = $1`, [id])).rows[0]);
    });
  });

  /* ------------------------------------------------------------ Schwachstellendatenquelle (Einstellungen) */
  r.get('/api/v1/settings/vulnerabilities', async (req) => {
    requireAdmin(actorOf(req), 'settings.manage');
    return { ...(await sourceStatus(db)), notice: WORDFENCE_NOTICE };
  });

  r.put('/api/v1/settings/vulnerabilities', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor, 'settings.manage');
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Erwartet { apiKey, expectedVersion }.');
    const key = typeof b.apiKey === 'string' ? b.apiKey.trim() : '';
    if (key && !/^[A-Za-z0-9]{32,256}$/.test(key)) throw new ApiError('validation', 'Ungültiger Wordfence-Schlüssel.', [{ field: 'apiKey', message: 'Wordfence-API-Schlüssel (nur Buchstaben und Ziffern).' }]);
    if (key && !req.keys.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    const cur = (await db.query('SELECT version FROM vuln_source WHERE id = 1')).rows[0];
    if (cur.version !== Number(b.expectedVersion)) throw new ApiError('conflict', 'Die Einstellung wurde inzwischen geändert. Bitte neu laden.');
    const remove = b.remove === true;
    await db.query(
      "UPDATE vuln_source SET api_key = $1, state = CASE WHEN $1::bytea IS NULL THEN 'not_configured' ELSE 'configured' END, checked_at = NULL, error = NULL, advisories = CASE WHEN $1::bytea IS NULL THEN 0 ELSE advisories END, version = version + 1 WHERE id = 1",
      [remove ? null : key ? encField(req.keys.sharedKey(), ...VULN_KEY_AAD, key) : (await db.query('SELECT api_key FROM vuln_source WHERE id = 1')).rows[0].api_key],
    );
    if (remove) await db.query('DELETE FROM vuln_advisory');
    await audit(db, actor, 'settings', '00000000-0000-0000-0000-000000000074', 'update', remove ? 'Wordfence-Schlüssel entfernt' : key ? 'Wordfence-Schlüssel gespeichert' : 'Schwachstellenquelle gespeichert');
    return { ...(await sourceStatus(db)), notice: WORDFENCE_NOTICE };
  });

  r.post('/api/v1/settings/vulnerabilities/refresh', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor, 'settings.manage');
    try {
      await refreshAdvisories(db, config, req.keys);
    } catch (e) {
      throw new ApiError('unavailable', (e as Error).message);
    }
    await audit(db, actor, 'settings', '00000000-0000-0000-0000-000000000074', 'access', 'Schwachstellendaten abgerufen');
    return { ...(await sourceStatus(db)), notice: WORDFENCE_NOTICE };
  });
}
