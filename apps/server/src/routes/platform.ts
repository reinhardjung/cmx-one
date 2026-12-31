/**
 * 7.2 Plattformdienste wie Altversion (Cmx\Server\Platform\Controller): verbundene Dienste, lesende Prüfaufträge mit
 * Vorschau (Intent-Hash) und Idempotenz (request_key), Prüfabläufe, begrenzter Supportzugang (30 Minuten, nur lesend,
 * Schlüssel einmal angezeigt) und Plattformnachweise. Ziele kommen nie aus dem Browser.
 */
import {
  ApiError,
  PLATFORM_STALE_MS,
  PLATFORM_STATE_TEXT,
  SUPPORT_GRANT_MINUTES,
  supportGrantIssues,
  type PlatformAction,
  type PlatformOverview,
  type PlatformReport,
  type PlatformRun,
  type PlatformService,
  type PlatformServiceState,
  type SupportGrant,
} from '@cmx/contracts';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Queryable } from '../db/pool';
import type { Actor } from '../engine/types';
import { requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import { RawResponse, type Router } from '../http/http';
import { syncServices } from '../platform/worker';

const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest();
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const KEY_RE = /^[A-Za-z0-9-]{8,80}$/;
/** höchstens 60 Prüfungen je Dienst und Stunde (wie Altversion „rate 60“) */
const RATE_PER_HOUR = 60;
const SUPPORT_CHECKS_PER_GRANT = 20;

const isAdmin = (a: Actor) => a.user.role === 'admin';
function requireAdmin(a: Actor) {
  requirePerm(a, 'servers.read');
  if (!isAdmin(a)) throw new ApiError('forbidden', 'Nur für die Administration.');
}

const serviceDto = (r: Record<string, unknown>): PlatformService => {
  let state = r.state as PlatformServiceState;
  if (!r.enabled) state = 'disabled';
  else if (r.checked_at && Date.now() - new Date(r.checked_at as string).getTime() > PLATFORM_STALE_MS && state !== 'not_configured') state = 'stale';
  return {
    id: r.id as string,
    key: r.key as PlatformService['key'],
    name: r.name as string,
    endpoint: r.endpoint as string,
    state,
    observedVersion: (r.observed_version as string | null) ?? null,
    checkedAt: iso(r.checked_at),
    resultCode: r.result_code as string,
    version: r.version as number,
  };
};
const ACTION_SELECT = `SELECT a.*, s.name AS service_name, u.display_name AS actor_name, g.manager_id AS grant_manager
  FROM platform_action a JOIN platform_service s ON s.id = a.service_id LEFT JOIN app_user u ON u.id = a.actor_id LEFT JOIN platform_support_grant g ON g.id = a.grant_id`;
const actionDto = (r: Record<string, unknown>): PlatformAction => ({
  id: r.id as string,
  actionKey: 'health.check',
  serviceId: r.service_id as string,
  serviceName: r.service_name as string,
  state: r.state as PlatformAction['state'],
  resultCode: r.result_code as string,
  createdAt: iso(r.created_at)!,
  startedAt: iso(r.started_at),
  finishedAt: iso(r.finished_at),
  origin: r.grant_manager ? `Supportzugang ${r.grant_manager}` : r.run_id ? `Prüfablauf · ${r.actor_name ?? ''}` : ((r.actor_name as string) ?? 'System'),
  runId: (r.run_id as string | null) ?? null,
});
const grantDto = (r: Record<string, unknown>): SupportGrant => ({
  id: r.id as string,
  managerId: r.manager_id as string,
  managerOrigin: r.manager_origin as string,
  managerSubject: r.manager_subject as string,
  serviceId: r.service_id as string,
  serviceName: r.service_name as string,
  createdAt: iso(r.created_at)!,
  expiresAt: iso(r.expires_at)!,
  lastUsedAt: iso(r.last_used_at),
  state: r.revoked_at ? 'revoked' : new Date(r.expires_at as string).getTime() <= Date.now() ? 'expired' : 'active',
});

const intentHash = (s: { id: string; version: number }) => sha(`health.check|${s.id}|${s.version}`);
const runHash = (rows: { id: string; version: number }[]) => sha(`existing-services.health|${rows.map((s) => `${s.id}:${s.version}`).sort().join(',')}`).toString('hex');

async function enabledService(q: Queryable, id: string) {
  if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Dienst nicht gefunden.');
  const s = (await q.query('SELECT * FROM platform_service WHERE id = $1', [id])).rows[0];
  if (!s) throw new ApiError('not_found', 'Dienst nicht gefunden.');
  if (!s.enabled) throw new ApiError('validation', 'Dieser Dienst ist in der Installation nicht mehr eingerichtet.');
  return s as { id: string; key: string; name: string; endpoint: string; version: number };
}

async function rateCheck(q: Queryable, serviceId: string) {
  const n = Number((await q.query("SELECT count(*) FROM platform_action WHERE service_id = $1 AND created_at > now() - interval '1 hour'", [serviceId])).rows[0].count);
  if (n >= RATE_PER_HOUR) throw new ApiError('conflict', 'Zu viele Prüfungen dieses Dienstes in der letzten Stunde. Bitte später erneut versuchen.');
}

async function runDto(q: Queryable, id: string, createdAt: unknown): Promise<PlatformRun> {
  // je Dienst zählt der jüngste Auftrag des Ablaufs
  const rows = (await q.query('SELECT DISTINCT ON (service_id) state FROM platform_action WHERE run_id = $1 ORDER BY service_id, created_at DESC', [id])).rows as { state: string }[];
  const completed = rows.filter((r) => r.state === 'succeeded').length;
  const pending = rows.filter((r) => r.state === 'queued' || r.state === 'running').length;
  const failed = rows.length - completed - pending;
  return { id, createdAt: iso(createdAt)!, completed, failed, pending, canResume: failed > 0 && pending === 0 };
}

export function registerPlatformRoutes(r: Router, { db, config }: AppDeps): void {
  async function overview(actor: Actor): Promise<PlatformOverview> {
    const services = (await db.query('SELECT * FROM platform_service ORDER BY enabled DESC, name')).rows.map(serviceDto);
    const w = (await db.query('SELECT seen_at FROM platform_worker WHERE id = 1')).rows[0];
    return { services, workerSeenAt: iso(w?.seen_at), canManage: isAdmin(actor) };
  }

  r.get('/api/v1/platform', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'servers.read');
    return overview(actor);
  });

  r.post('/api/v1/platform/sync', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor);
    const n = await syncServices(db, config);
    await audit(db, actor, 'platform', '00000000-0000-0000-0000-000000000072', 'update', `Dienste aus der Installation übernommen (${n} geändert)`);
    return overview(actor);
  });

  r.post('/api/v1/platform/services/:id/preview', async (req) => {
    requirePerm(actorOf(req), 'servers.read');
    const s = await enabledService(db, req.params.id!);
    return {
      intentHash: intentHash(s).toString('hex'),
      serviceVersion: s.version,
      effects: `Liest den Zustand von „${s.name}“ (${s.endpoint}) über die in der Installation hinterlegte Adresse. Es wird nichts verändert; das Ergebnis meldet der Plattform-Worker.`,
    };
  });

  r.post('/api/v1/platform/services/:id/checks', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'servers.read');
    const b = await req.body();
    if (!isRecord(b) || typeof b.intentHash !== 'string' || !/^[a-f0-9]{64}$/.test(b.intentHash) || typeof b.requestKey !== 'string' || !KEY_RE.test(b.requestKey)) throw new ApiError('validation', 'Erwartet { intentHash, requestKey }.');
    return withTx(db, async (tx) => {
      // Wiederholung derselben Anfrage: bestehenden Auftrag liefern
      const prev = (await tx.query(`${ACTION_SELECT} WHERE a.actor_id = $1 AND a.request_key = $2`, [actor.user.id, b.requestKey])).rows[0];
      if (prev) return actionDto(prev);
      const s = await enabledService(tx, req.params.id!);
      if (!timingSafeEqual(intentHash(s), Buffer.from(b.intentHash as string, 'hex'))) throw new ApiError('conflict', 'Der Dienst wurde inzwischen geändert. Bitte die Prüfung neu vorbereiten.');
      await rateCheck(tx, s.id);
      const id = randomUUID();
      await tx.query("INSERT INTO platform_action (id, action_key, service_id, state, intent_hash, actor_id, request_key) VALUES ($1, 'health.check', $2, 'queued', $3, $4, $5)", [id, s.id, intentHash(s), actor.user.id, b.requestKey]);
      await audit(tx, actor, 'platform', s.id, 'access', `Prüfung von „${s.name}“ eingeplant`);
      return actionDto((await tx.query(`${ACTION_SELECT} WHERE a.id = $1`, [id])).rows[0]);
    });
  });

  r.get('/api/v1/platform/actions', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'servers.read');
    // eigene Aufträge; die Administration sieht zusätzlich die über Supportzugänge ausgelösten
    const rows = (await db.query(`${ACTION_SELECT} WHERE a.actor_id = $1 OR ($2 AND a.grant_id IS NOT NULL) ORDER BY a.created_at DESC LIMIT 50`, [actor.user.id, isAdmin(actor)])).rows;
    return rows.map(actionDto);
  });

  r.post('/api/v1/platform/actions/:id/cancel', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'servers.read');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Auftrag nicht gefunden.');
    const row = (await db.query(`${ACTION_SELECT} WHERE a.id = $1 AND a.actor_id = $2`, [req.params.id, actor.user.id])).rows[0];
    if (!row) throw new ApiError('not_found', 'Auftrag nicht gefunden.');
    const done = await db.query("UPDATE platform_action SET state = 'cancelled', finished_at = now() WHERE id = $1 AND state = 'queued'", [row.id]);
    if (!done.rowCount) throw new ApiError('conflict', 'Der Auftrag läuft bereits oder ist abgeschlossen.');
    return actionDto((await db.query(`${ACTION_SELECT} WHERE a.id = $1`, [row.id])).rows[0]);
  });

  /* ------------------------------------------------------------ Prüfabläufe (alle Dienste gemeinsam) */
  r.post('/api/v1/platform/runs/preview', async (req) => {
    requirePerm(actorOf(req), 'servers.read');
    const rows = (await db.query('SELECT id, name, version FROM platform_service WHERE enabled ORDER BY name')).rows;
    if (!rows.length) throw new ApiError('validation', 'Noch keine Dienste übernommen.');
    return { previewHash: runHash(rows), serviceIds: rows.map((x) => x.id), effects: `Plant je eine lesende Prüfung für ${rows.length} Dienste (${rows.map((x) => x.name).join(', ')}). Es wird nichts verändert.` };
  });

  r.post('/api/v1/platform/runs', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'servers.read');
    const b = await req.body();
    if (!isRecord(b) || typeof b.previewHash !== 'string' || !Array.isArray(b.serviceIds) || typeof b.requestKey !== 'string' || !KEY_RE.test(b.requestKey)) throw new ApiError('validation', 'Erwartet { previewHash, serviceIds, requestKey }.');
    return withTx(db, async (tx) => {
      const prev = (await tx.query('SELECT * FROM platform_run WHERE actor_id = $1 AND request_key = $2', [actor.user.id, b.requestKey])).rows[0];
      if (prev) return runDto(tx, prev.id, prev.created_at);
      const rows = (await tx.query('SELECT id, name, version FROM platform_service WHERE enabled ORDER BY name FOR UPDATE')).rows;
      const ids = [...(b.serviceIds as unknown[])].map(String).sort();
      if (runHash(rows) !== b.previewHash || ids.join() !== rows.map((x) => x.id).sort().join()) throw new ApiError('conflict', 'Die Dienste haben sich geändert. Bitte den Prüfablauf neu vorbereiten.');
      const id = randomUUID();
      const run = (await tx.query('INSERT INTO platform_run (id, actor_id, request_key) VALUES ($1, $2, $3) RETURNING *', [id, actor.user.id, b.requestKey])).rows[0];
      for (const s of rows) {
        await rateCheck(tx, s.id);
        await tx.query("INSERT INTO platform_action (id, action_key, service_id, state, intent_hash, actor_id, run_id) VALUES ($1, 'health.check', $2, 'queued', $3, $4, $5)", [randomUUID(), s.id, intentHash(s), actor.user.id, id]);
      }
      await audit(tx, actor, 'platform', id, 'access', `Prüfablauf für ${rows.length} Dienste eingeplant`);
      return runDto(tx, id, run.created_at);
    });
  });

  r.get('/api/v1/platform/runs', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'servers.read');
    const rows = (await db.query('SELECT id, created_at FROM platform_run WHERE actor_id = $1 ORDER BY created_at DESC LIMIT 20', [actor.user.id])).rows;
    return Promise.all(rows.map((x) => runDto(db, x.id, x.created_at)));
  });

  r.post('/api/v1/platform/runs/:id/resume', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'servers.read');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Prüfablauf nicht gefunden.');
    return withTx(db, async (tx) => {
      const run = (await tx.query('SELECT * FROM platform_run WHERE id = $1 AND actor_id = $2 FOR UPDATE', [req.params.id, actor.user.id])).rows[0];
      if (!run) throw new ApiError('not_found', 'Prüfablauf nicht gefunden.');
      const latest = (await tx.query('SELECT DISTINCT ON (a.service_id) a.service_id, a.state, s.enabled, s.version FROM platform_action a JOIN platform_service s ON s.id = a.service_id WHERE a.run_id = $1 ORDER BY a.service_id, a.created_at DESC', [run.id])).rows;
      if (latest.some((x) => x.state === 'queued' || x.state === 'running')) throw new ApiError('conflict', 'Der Prüfablauf läuft noch.');
      const again = latest.filter((x) => x.state !== 'succeeded' && x.enabled);
      if (!again.length) throw new ApiError('validation', 'Keine fehlgeschlagenen Schritte zum Wiederholen.');
      for (const s of again) {
        await rateCheck(tx, s.service_id);
        await tx.query("INSERT INTO platform_action (id, action_key, service_id, state, intent_hash, actor_id, run_id) VALUES ($1, 'health.check', $2, 'queued', $3, $4, $5)", [randomUUID(), s.service_id, intentHash({ id: s.service_id, version: s.version }), actor.user.id, run.id]);
      }
      return runDto(tx, run.id, run.created_at);
    });
  });

  /* ------------------------------------------------------------ Begrenzter Supportzugang */
  const GRANT_SELECT = 'SELECT g.*, s.name AS service_name FROM platform_support_grant g JOIN platform_service s ON s.id = g.service_id';
  r.get('/api/v1/platform/support-grants', async (req) => {
    requireAdmin(actorOf(req));
    return (await db.query(`${GRANT_SELECT} ORDER BY g.created_at DESC LIMIT 50`)).rows.map(grantDto);
  });

  r.post('/api/v1/platform/support-grants', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor);
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Erwartet eine Supportfreigabe.');
    const input = {
      managerId: String(b.managerId ?? '').trim(),
      managerOrigin: String(b.managerOrigin ?? '').trim().toLowerCase().replace(/\/$/, ''),
      managerSubject: String(b.managerSubject ?? '').trim(),
      serviceId: String(b.serviceId ?? ''),
    };
    const requestKey = String(b.requestKey ?? '');
    if (!KEY_RE.test(requestKey)) throw new ApiError('validation', 'Anfrageschlüssel fehlt.');
    const errs = supportGrantIssues(input);
    if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
    return withTx(db, async (tx) => {
      const prev = (await tx.query(`${GRANT_SELECT} WHERE g.created_by = $1 AND g.request_key = $2`, [actor.user.id, requestKey])).rows[0];
      // Wiederholung: Schlüssel ist nicht mehr verfügbar (nur einmal angezeigt)
      if (prev) return { grant: grantDto(prev), token: null };
      const s = await enabledService(tx, input.serviceId);
      const token = randomBytes(32).toString('hex');
      const id = randomUUID();
      await tx.query(
        `INSERT INTO platform_support_grant (id, manager_id, manager_origin, manager_subject, service_id, token_hash, request_key, created_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(mins => $9))`,
        [id, input.managerId, input.managerOrigin, input.managerSubject, s.id, sha(token), requestKey, actor.user.id, SUPPORT_GRANT_MINUTES],
      );
      await audit(tx, actor, 'platform', id, 'create', `Supportzugang für ${input.managerId} (${input.managerOrigin}) auf „${s.name}“ für ${SUPPORT_GRANT_MINUTES} Minuten freigegeben`);
      return { grant: grantDto((await tx.query(`${GRANT_SELECT} WHERE g.id = $1`, [id])).rows[0]), token };
    });
  }, { stepUp: true });

  r.post('/api/v1/platform/support-grants/:id/revoke', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor);
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Freigabe nicht gefunden.');
    const row = (await db.query('UPDATE platform_support_grant SET revoked_at = coalesce(revoked_at, now()) WHERE id = $1 RETURNING id, manager_id', [req.params.id])).rows[0];
    if (!row) throw new ApiError('not_found', 'Freigabe nicht gefunden.');
    await audit(db, actor, 'platform', row.id, 'update', `Supportzugang für ${row.manager_id} widerrufen`);
    return grantDto((await db.query(`${GRANT_SELECT} WHERE g.id = $1`, [row.id])).rows[0]);
  });

  /* Gegenstelle: nur mit Schlüssel, nur der freigegebene Dienst, nur lesend */
  const failures = new Map<string, number[]>();
  const recent = (k: string) => (failures.get(k) ?? []).filter((t) => t > Date.now() - 15 * 60_000);
  const json = (status: number, body: unknown) => new RawResponse(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, JSON.stringify(body));
  async function supportGrant(req: { ip?: string | null; raw: { headers: Record<string, string | string[] | undefined> } }) {
    const ip = req.ip ?? '-';
    if (recent(ip).length >= 20) return { error: json(429, { error: 'Zu viele Fehlversuche.' }) };
    const token = /^Bearer\s+([a-f0-9]{64})$/.exec(String(req.raw.headers.authorization ?? ''))?.[1];
    const g = token ? (await db.query(`${GRANT_SELECT} WHERE g.token_hash = $1`, [sha(token)])).rows[0] : undefined;
    const origin = req.raw.headers.origin;
    if (!g || g.revoked_at || new Date(g.expires_at).getTime() <= Date.now() || (typeof origin === 'string' && origin !== g.manager_origin)) {
      failures.set(ip, [...recent(ip), Date.now()]);
      return { error: json(401, { error: 'Supportzugang ungültig, abgelaufen oder widerrufen.' }) };
    }
    await db.query('UPDATE platform_support_grant SET last_used_at = now() WHERE id = $1', [g.id]);
    return { grant: g as Record<string, unknown> & { id: string; service_id: string; service_name: string; manager_id: string } };
  }

  r.get(
    '/api/v1/platform/support/status',
    async (req) => {
      const a = await supportGrant(req);
      if ('error' in a) return a.error;
      const s = serviceDto((await db.query('SELECT * FROM platform_service WHERE id = $1', [a.grant.service_id])).rows[0]);
      return { service: { name: s.name, state: s.state, stateText: PLATFORM_STATE_TEXT[s.state], observedVersion: s.observedVersion, checkedAt: s.checkedAt }, expiresAt: iso(a.grant.expires_at) };
    },
    { public: true, noCsrf: true },
  );

  r.post(
    '/api/v1/platform/support/checks',
    async (req) => {
      const a = await supportGrant(req);
      if ('error' in a) return a.error;
      return withTx(db, async (tx) => {
        const used = Number((await tx.query('SELECT count(*) FROM platform_action WHERE grant_id = $1', [a.grant.id])).rows[0].count);
        if (used >= SUPPORT_CHECKS_PER_GRANT) return json(429, { error: 'Prüfkontingent dieses Supportzugangs ausgeschöpft.' });
        const s = await enabledService(tx, a.grant.service_id);
        await rateCheck(tx, s.id);
        const id = randomUUID();
        await tx.query("INSERT INTO platform_action (id, action_key, service_id, state, intent_hash, grant_id) VALUES ($1, 'health.check', $2, 'queued', $3, $4)", [id, s.id, intentHash(s), a.grant.id]);
        await audit(tx, null, 'platform', s.id, 'access', `Prüfung von „${s.name}“ über Supportzugang ${a.grant.manager_id} eingeplant`);
        return { id, state: 'queued' };
      });
    },
    { public: true, noCsrf: true },
  );

  r.get(
    '/api/v1/platform/support/checks/:id',
    async (req) => {
      const a = await supportGrant(req);
      if ('error' in a) return a.error;
      if (!UUID_RE.test(req.params.id!)) return json(404, { error: 'Auftrag nicht gefunden.' });
      const row = (await db.query('SELECT id, state, result_code, created_at, finished_at FROM platform_action WHERE id = $1 AND grant_id = $2', [req.params.id, a.grant.id])).rows[0];
      if (!row) return json(404, { error: 'Auftrag nicht gefunden.' });
      return { id: row.id, state: row.state, resultCode: row.result_code, createdAt: iso(row.created_at), finishedAt: iso(row.finished_at) };
    },
    { public: true, noCsrf: true },
  );

  /* ------------------------------------------------------------ Plattformnachweise (24 Stunden) */
  async function report(): Promise<PlatformReport> {
    const to = new Date();
    const from = new Date(to.getTime() - 24 * 3600_000);
    const rows = (
      await db.query(
        `SELECT s.*, count(a.id)::int AS actions, count(a.id) FILTER (WHERE a.state = 'succeeded')::int AS succeeded,
           count(a.id) FILTER (WHERE a.state IN ('failed','unknown_result'))::int AS failed,
           count(a.id) FILTER (WHERE a.grant_id IS NOT NULL)::int AS support_checks,
           avg(extract(epoch FROM a.finished_at - a.created_at)) FILTER (WHERE a.state = 'succeeded') AS mean_seconds
         FROM platform_service s LEFT JOIN platform_action a ON a.service_id = s.id AND a.created_at >= $1 AND a.created_at < $2
         GROUP BY s.id ORDER BY s.enabled DESC, s.name`,
        [from, to],
      )
    ).rows;
    return {
      from: from.toISOString(),
      to: to.toISOString(),
      interpretation: 'Gespeicherte Prüfaufträge der letzten 24 Stunden. Verfügbarkeit, SLA und eingesparte Arbeitszeit sind damit nicht gemessen.',
      items: rows.map((x) => ({
        serviceId: x.id,
        serviceName: x.name,
        actions: x.actions,
        succeeded: x.succeeded,
        failed: x.failed,
        supportChecks: x.support_checks,
        meanSeconds: x.mean_seconds === null ? null : Math.round(Number(x.mean_seconds) * 10) / 10,
        state: serviceDto(x).state,
      })),
    };
  }
  r.get('/api/v1/platform/report', async (req) => {
    requireAdmin(actorOf(req));
    return report();
  });
  r.get('/api/v1/platform/report.csv', async (req) => {
    requireAdmin(actorOf(req));
    const rep = await report();
    const cell = (v: unknown) => {
      const s = String(v ?? '');
      // CSV-Formelinjektion verhindern
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines = [
      ['Dienst', 'Zustand', 'Aufträge', 'Bestätigt', 'Fehlgeschlagen/unklar', 'Über Supportzugang', 'Mittlere Dauer (s)', 'Von', 'Bis'],
      ...rep.items.map((i) => [i.serviceName, PLATFORM_STATE_TEXT[i.state], i.actions, i.succeeded, i.failed, i.supportChecks, i.meanSeconds ?? '', rep.from, rep.to]),
    ];
    // wie Altversion als { content, filename } (Download im Browser)
    return { filename: 'cmx-plattformnachweise.csv', content: '\ufeff' + lines.map((l) => l.map(cell).join(';')).join('\r\n') + '\r\n' };
  });
}
