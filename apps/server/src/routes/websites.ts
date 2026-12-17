/**
 * Modul „Websites“ (Entscheid 07.12.2026): Astro-Websites aus Forgejo-Repos. Anlegen legt Instanz, Repo aus der Vorlage
 * und das CI-Geheimnis für die Build-Meldung an. Die CI meldet fertige Builds signiert (öffentliche Route, HMAC);
 * ausgeliefert wird über den CMX-Zugang des Servers. Lesen: Instanz-Leserechte; Ändern: Administration.
 */
import {
  ApiError,
  buildHookMessage,
  COMMIT_RE,
  DEPLOY_TRIGGER_TEXT,
  normalizeDomain,
  siteSlug,
  SITE_TYPE_TEXT,
  WEBSITE_APPLICATION,
  websiteCreateIssues,
  websiteSettingsIssues,
  type DeployTrigger,
  type Instance,
  type InstanceInput,
  type SiteType,
  type Website,
  type WebsiteCreateInput,
  type WebsiteDeploy,
  type WebsiteIntent,
  type WebsiteSettings,
  type WebsiteSettingsInput,
} from '@cmx/contracts';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { decField, encField, type KeyRing } from '../auth/keys';
import { withTx, type Queryable } from '../db/pool';
import { instances } from '../entities';
import type { Actor } from '../engine/types';
import { requirePerm, getRecord, saveRecordTx } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import { RawResponse, type Router } from '../http/http';
import { ensureOrg, ForgejoError, generateRepo, setActionsSecret, setActionsVariable } from '../websites/forgejo';
import type { ForgejoConfig } from '../config';

const KEY_RE = /^[A-Za-z0-9-]{8,80}$/;
/** Organisation in Forgejo für alle Website-Repos (der Runner ist nur dort registriert) */
export const WEBSITES_ORG = 'cmx-websites';
const HOOK_WINDOW_S = 600;
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest();
const json = (status: number, body: unknown) => new RawResponse(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, JSON.stringify(body));

function requireAdmin(actor: Actor) {
  requirePerm(actor, 'instances.write');
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
}

export const DEPLOY_SELECT =
  "SELECT d.*, coalesce(u.display_name, CASE WHEN d.actor_id IS NULL THEN 'CI (Forgejo)' ELSE '' END) AS actor_name FROM website_deploy d LEFT JOIN app_user u ON u.id = d.actor_id";
export function deployDto(r: Record<string, unknown>): WebsiteDeploy {
  const commit = r.commit as string;
  return {
    id: r.id as string,
    instanceId: r.instance_id as string,
    commit,
    trigger: r.trigger as DeployTrigger,
    state: r.state as WebsiteDeploy['state'],
    label: `${DEPLOY_TRIGGER_TEXT[r.trigger as DeployTrigger]} · ${commit.slice(0, 8)}`,
    exitCode: (r.exit_code as number | null) ?? null,
    output: r.output as string,
    error: (r.error as string | null) ?? null,
    actorName: r.actor_name as string,
    createdAt: iso(r.created_at)!,
    startedAt: iso(r.started_at),
    finishedAt: iso(r.finished_at),
  };
}

async function websiteRows(q: Queryable, where: string, params: unknown[], forgejo: ForgejoConfig | null): Promise<Website[]> {
  const rows = (
    await q.query(
      `SELECT i.id::text AS id, i.name, i.status, i.server_id::text, coalesce(s.name, '') AS server_name, i.contact_id::text, w.site_type, w.repo_owner, w.repo_name,
              w.default_branch, w.repo_error, w.port
         FROM website w JOIN instance i ON i.id = w.instance_id AND i.deleted_at IS NULL LEFT JOIN server s ON s.id = i.server_id AND s.deleted_at IS NULL
        WHERE ${where} ORDER BY lower(i.name)`,
      params,
    )
  ).rows;
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const doms = (await q.query('SELECT instance_id::text, domain FROM website_domain WHERE instance_id = ANY($1::uuid[]) ORDER BY position', [ids])).rows;
  const builds = (await q.query('SELECT instance_id::text, commit, built_at FROM website_build WHERE instance_id = ANY($1::uuid[]) ORDER BY built_at DESC', [ids])).rows;
  const last = (await q.query(`SELECT DISTINCT ON (d.instance_id) d.instance_id::text AS iid, x.* FROM website_deploy d JOIN (${DEPLOY_SELECT}) x ON x.id = d.id WHERE d.instance_id = ANY($1::uuid[]) ORDER BY d.instance_id, d.created_at DESC`, [ids])).rows;
  const live = (await q.query("SELECT DISTINCT ON (instance_id) instance_id::text, commit, finished_at FROM website_deploy WHERE instance_id = ANY($1::uuid[]) AND state = 'succeeded' ORDER BY instance_id, finished_at DESC", [ids])).rows;
  return rows.map((r) => {
    const l = live.find((x) => x.instance_id === r.id);
    const d = last.find((x) => x.iid === r.id);
    return {
      instanceId: r.id,
      name: r.name,
      status: r.status,
      siteType: r.site_type as SiteType,
      domains: doms.filter((x) => x.instance_id === r.id).map((x) => x.domain as string),
      serverId: r.server_id ?? null,
      serverName: r.server_name,
      contactId: r.contact_id ?? null,
      repo: r.repo_owner && r.repo_name && !r.repo_error ? { owner: r.repo_owner, name: r.repo_name, url: forgejo ? `${forgejo.url}/${r.repo_owner}/${r.repo_name}` : '', defaultBranch: r.default_branch } : null,
      repoError: r.repo_error ?? null,
      port: r.port ?? null,
      builds: builds.filter((x) => x.instance_id === r.id).slice(0, 20).map((x) => ({ commit: x.commit, builtAt: iso(x.built_at)! })),
      liveCommit: l?.commit ?? null,
      liveAt: iso(l?.finished_at),
      lastDeploy: d ? deployDto(d) : null,
    };
  });
}

async function oneWebsite(q: Queryable, id: string, forgejo: ForgejoConfig | null): Promise<Website> {
  if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Website nicht gefunden.');
  const w = (await websiteRows(q, 'i.id = $1', [id], forgejo))[0];
  if (!w) throw new ApiError('not_found', 'Website nicht gefunden.');
  return w;
}

/** Repo in Forgejo anlegen bzw. vervollständigen (idempotent): Organisation, Repo aus Vorlage, CI-Geheimnis, -Variable */
async function provisionRepo(q: Queryable, keys: KeyRing, forgejo: ForgejoConfig | null, publicOrigin: string, instanceId: string): Promise<void> {
  const w = (await q.query('SELECT w.*, i.name, coalesce(c.display_name, \'\') AS contact_name FROM website w JOIN instance i ON i.id = w.instance_id LEFT JOIN contact c ON c.id = i.contact_id WHERE w.instance_id = $1', [instanceId])).rows[0];
  const setError = (e: string | null) => q.query('UPDATE website SET repo_error = $2 WHERE instance_id = $1', [instanceId, e]);
  if (!forgejo) {
    await setError('Forgejo ist nicht angebunden (CMX_FORGEJO_URL).');
    return;
  }
  try {
    await ensureOrg(forgejo, w.repo_owner, w.repo_owner === WEBSITES_ORG ? 'CMX Websites' : w.contact_name || w.repo_owner);
    const info = await generateRepo(forgejo, w.repo_owner, w.repo_name, `Website ${w.name} (CMX One)`);
    const secret = decField(keys.sharedKey(), 'website', 'hook_secret', instanceId, w.hook_secret);
    await setActionsSecret(forgejo, w.repo_owner, w.repo_name, 'CMX_HOOK_SECRET', secret);
    await setActionsVariable(forgejo, w.repo_owner, w.repo_name, 'CMX_HOOK_URL', `${publicOrigin}/api/v1/websites/hooks/build`);
    await setActionsVariable(forgejo, w.repo_owner, w.repo_name, 'CMX_SITE_TYPE', w.site_type);
    if (forgejo.packageToken) await setActionsSecret(forgejo, w.repo_owner, w.repo_name, 'CMX_PACKAGE_TOKEN', forgejo.packageToken);
    await q.query('UPDATE website SET default_branch = $2, repo_error = NULL WHERE instance_id = $1', [instanceId, info.defaultBranch]);
  } catch (e) {
    await setError(e instanceof ForgejoError ? e.message : `Forgejo: ${(e as Error).message}`);
  }
}

async function nextPort(q: Queryable): Promise<number> {
  const used = new Set((await q.query('SELECT port FROM website WHERE port IS NOT NULL')).rows.map((r) => r.port as number));
  for (let p = 20000; p <= 29999; p++) if (!used.has(p)) return p;
  throw new ApiError('conflict', 'Keine freien Ports für Websites mit Server mehr.');
}

async function settingsOf(q: Queryable, instanceId: string): Promise<WebsiteSettings> {
  const w = (await q.query('SELECT version FROM website WHERE instance_id = $1', [instanceId])).rows[0];
  if (!w) throw new ApiError('not_found', 'Website nicht gefunden.');
  return {
    domains: (await q.query('SELECT domain FROM website_domain WHERE instance_id = $1 ORDER BY position', [instanceId])).rows.map((r) => r.domain),
    env: (await q.query('SELECT name, value FROM website_env WHERE instance_id = $1 ORDER BY name', [instanceId])).rows.map((r) => ({ name: r.name, value: r.value })),
    secrets: (await q.query('SELECT name, updated_at FROM website_secret WHERE instance_id = $1 ORDER BY name', [instanceId])).rows.map((r) => ({ name: r.name, updatedAt: iso(r.updated_at)! })),
    version: w.version,
  };
}

/** Freigabe-Hash: Website, Commit, Server, Zugang, Domains und Einstellungsfassung */
async function deployIntent(q: Queryable, instanceId: string, commit: string): Promise<{ hash: Buffer; intent: WebsiteIntent; serverId: string }> {
  const w = (
    await q.query(
      `SELECT w.site_type, w.version, w.port, i.name, i.server_id, s.name AS server_name, s.access_fingerprint, s.access_verified_at
         FROM website w JOIN instance i ON i.id = w.instance_id AND i.deleted_at IS NULL LEFT JOIN server s ON s.id = i.server_id AND s.deleted_at IS NULL WHERE w.instance_id = $1`,
      [instanceId],
    )
  ).rows[0];
  if (!w) throw new ApiError('not_found', 'Website nicht gefunden.');
  if (!w.server_id || !w.server_name) throw new ApiError('validation', 'Der Website ist kein Server zugeordnet.');
  if (!w.access_verified_at) throw new ApiError('validation', 'Zuerst am Server den CMX-Zugang prüfen.');
  if (!(await q.query('SELECT 1 FROM website_build WHERE instance_id = $1 AND commit = $2', [instanceId, commit])).rows.length) throw new ApiError('validation', 'Für diesen Commit liegt kein Build vor.');
  const doms = (await q.query('SELECT domain FROM website_domain WHERE instance_id = $1 ORDER BY position', [instanceId])).rows.map((r) => r.domain as string);
  if (!doms.length) throw new ApiError('validation', 'Die Website braucht mindestens eine Domain.');
  const hash = sha(JSON.stringify(['site_deploy', instanceId, commit, w.server_id, w.access_fingerprint, doms, w.version, w.site_type]));
  const steps =
    w.site_type === 'static'
      ? [
          `Build ${commit.slice(0, 8)} aus der Forgejo-Registry laden (nur lesendes Paket-Token)`,
          `Nach /srv/cmx-sites/${doms[0]}/releases/${commit.slice(0, 8)}… entpacken (Pfade geprüft), „current“ umschalten`,
          `Caddy-Site /etc/caddy/cmx/sites/${doms[0]}.caddy für ${doms.join(', ')} schreiben (mit WAF/GeoBlocking-Snippet)`,
          'caddy reload – lehnt Caddy ab, werden Site und vorheriges Release wiederhergestellt',
          'Höchstens 5 ältere Releases behalten (für das Zurücksetzen)',
        ]
      : [
          `Abbild ${commit.slice(0, 8)} aus der Forgejo-Registry laden (podman pull, nur lesendes Token)`,
          `Variablen und Geheimnisse als Datei (Rechte 600) schreiben, Dienst cmx-site-${instanceId.slice(0, 8)} per Quadlet (rootless Podman) auf 127.0.0.1:${w.port} neu starten`,
          'Gesundheitsprüfung bis 60 s – sonst vorheriges Abbild wieder starten',
          `Caddy-Site /etc/caddy/cmx/sites/${doms[0]}.caddy (reverse_proxy) für ${doms.join(', ')} schreiben, caddy reload mit Rücknahme`,
        ];
  return {
    hash,
    serverId: w.server_id,
    intent: { intentHash: hash.toString('hex'), effects: `Liefert „${w.name}“ (${SITE_TYPE_TEXT[w.site_type as SiteType]}) mit Commit ${commit.slice(0, 8)} auf ${w.server_name} aus.`, steps },
  };
}

/** Auslieferung einplanen; eine wartende ältere wird ersetzt, eine laufende blockiert */
export async function enqueueDeploy(q: Queryable, instanceId: string, commit: string, trigger: DeployTrigger, x: { actorId?: string | null; intentHash?: Buffer | null; requestKey?: string | null } = {}): Promise<string> {
  const active = (await q.query("SELECT id, state FROM website_deploy WHERE instance_id = $1 AND state IN ('queued','running') FOR UPDATE", [instanceId])).rows[0];
  if (active?.state === 'running') throw new ApiError('conflict', 'Auf dieser Website läuft gerade eine Auslieferung.');
  if (active) await q.query("UPDATE website_deploy SET state = 'cancelled', error = 'Durch eine neuere Auslieferung ersetzt.', finished_at = now() WHERE id = $1", [active.id]);
  const id = randomUUID();
  await q.query('INSERT INTO website_deploy (id, instance_id, commit, trigger, state, intent_hash, request_key, actor_id) VALUES ($1, $2, $3, $4, \'queued\', $5, $6, $7)', [
    id,
    instanceId,
    commit,
    trigger,
    x.intentHash ?? null,
    x.requestKey ?? null,
    x.actorId ?? null,
  ]);
  return id;
}

export function registerWebsiteRoutes(r: Router, { db, config }: AppDeps): void {
  r.get('/api/v1/websites', async (req): Promise<Website[]> => {
    requirePerm(actorOf(req), 'instances.read');
    return websiteRows(db, 'true', [], config.forgejo);
  });

  r.get('/api/v1/websites/:id', async (req) => {
    requirePerm(actorOf(req), 'instances.read');
    return oneWebsite(db, req.params.id!, config.forgejo);
  });

  r.post('/api/v1/websites', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor);
    const b = await req.body();
    if (!isRecord(b) || !isRecord(b.input) || typeof b.requestKey !== 'string' || !KEY_RE.test(b.requestKey)) throw new ApiError('validation', 'Erwartet { input, requestKey }.');
    const raw = b.input;
    const input: WebsiteCreateInput = {
      name: String(raw.name ?? '').trim(),
      contactId: typeof raw.contactId === 'string' && raw.contactId ? raw.contactId : null,
      serverId: typeof raw.serverId === 'string' && raw.serverId ? raw.serverId : null,
      domain: normalizeDomain(String(raw.domain ?? '')),
      siteType: raw.siteType as SiteType,
      instanceId: typeof raw.instanceId === 'string' && UUID_RE.test(raw.instanceId) ? raw.instanceId : null,
    };
    const errs = websiteCreateIssues(input);
    if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
    if (!req.keys.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    const id = await withTx(db, async (tx) => {
      if ((await tx.query('SELECT 1 FROM website_domain WHERE domain = $1', [input.domain])).rows.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'domain', message: 'Diese Domain gehört schon zu einer Website.' }]);
      const contact = input.contactId ? (await tx.query('SELECT display_name FROM contact WHERE id = $1 AND deleted_at IS NULL', [input.contactId])).rows[0] : null;
      if (input.contactId && !contact) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'contactId', message: 'Kontakt nicht gefunden.' }]);
      // Alle Website-Repos in einer Organisation: nur dort läuft der Runner (Kunden-Repos in Forgejo bekommen keinen)
      const owner = WEBSITES_ORG;
      const repo = [siteSlug(contact?.display_name ?? ''), siteSlug(input.name)].filter(Boolean).join('-').slice(0, 100);
      if ((await tx.query('SELECT 1 FROM website WHERE repo_owner = $1 AND repo_name = $2', [owner, repo])).rows.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'name', message: `Repo ${owner}/${repo} gibt es schon – anderen Namen wählen.` }]);
      const data: InstanceInput = {
        name: input.name,
        status: 'unknown',
        serverId: input.serverId,
        domain: input.domain,
        application: WEBSITE_APPLICATION,
        appVersion: '',
        contactId: input.contactId,
        notes: '',
        responsibleUserId: actor.user.id,
        installPath: input.siteType === 'static' ? `/srv/cmx-sites/${input.domain}/current` : '',
        url: `https://${input.domain}`,
        tags: [],
      };
      // Nachholen (17.12.2026): bestehende Instanz ohne Website übernehmen, sonst neu anlegen
      let inst: Instance;
      if (input.instanceId) {
        const cur = (await tx.query('SELECT version, application FROM instance WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [input.instanceId])).rows[0];
        if (!cur) throw new ApiError('not_found', 'Instanz nicht gefunden.');
        if ((await tx.query('SELECT 1 FROM website WHERE instance_id = $1', [input.instanceId])).rows.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'name', message: 'Diese Instanz ist schon eine Website.' }]);
        const old = (await getRecord(tx, instances, input.instanceId, actor)) as Instance;
        inst = (await saveRecordTx(
          tx,
          instances,
          { id: input.instanceId, expectedVersion: cur.version, data: { ...data, status: old.status, appVersion: old.appVersion, notes: old.notes, responsibleUserId: old.responsibleUserId, tags: old.tags, installPath: old.installPath || data.installPath } },
          actor,
        )) as Instance;
      } else inst = (await saveRecordTx(tx, instances, { data }, actor)) as Instance;
      const secret = randomBytes(32).toString('hex');
      await tx.query('INSERT INTO website (instance_id, site_type, repo_owner, repo_name, hook_secret, port) VALUES ($1, $2, $3, $4, $5, $6)', [
        inst.id,
        input.siteType,
        owner,
        repo,
        encField(req.keys.sharedKey(), 'website', 'hook_secret', inst.id, secret),
        input.siteType === 'server' ? await nextPort(tx) : null,
      ]);
      await tx.query('INSERT INTO website_domain (instance_id, position, domain) VALUES ($1, 0, $2)', [inst.id, input.domain]);
      await audit(tx, actor, 'instance', inst.id, 'create', `Website angelegt (${SITE_TYPE_TEXT[input.siteType]}, Repo ${owner}/${repo})`);
      return inst.id;
    });
    // Forgejo ausserhalb der Transaktion: ein Fehler lässt die Website bestehen („Repo erneut einrichten“)
    await provisionRepo(db, req.keys, config.forgejo, config.publicOrigin, id);
    return oneWebsite(db, id, config.forgejo);
  });

  r.post('/api/v1/websites/:id/repo', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor);
    const w = await oneWebsite(db, req.params.id!, config.forgejo);
    await provisionRepo(db, req.keys, config.forgejo, config.publicOrigin, w.instanceId);
    await audit(db, actor, 'instance', w.instanceId, 'update', 'Website-Repo in Forgejo eingerichtet');
    return oneWebsite(db, w.instanceId, config.forgejo);
  });

  r.get('/api/v1/websites/:id/settings', async (req) => {
    requirePerm(actorOf(req), 'instances.read');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Website nicht gefunden.');
    return settingsOf(db, req.params.id!);
  });

  r.put('/api/v1/websites/:id/settings', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor);
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Website nicht gefunden.');
    const b = await req.body();
    if (!isRecord(b)) throw new ApiError('validation', 'Erwartet { domains, env, secrets, expectedVersion }.');
    const input: WebsiteSettingsInput = {
      domains: Array.isArray(b.domains) ? b.domains.map((d) => normalizeDomain(String(d))) : [],
      env: Array.isArray(b.env) ? b.env.filter(isRecord).map((x) => ({ name: String(x.name ?? '').trim(), value: String(x.value ?? '') })) : [],
      secrets: Array.isArray(b.secrets) ? b.secrets.filter(isRecord).map((x) => ({ name: String(x.name ?? '').trim(), ...(typeof x.value === 'string' ? { value: x.value } : {}), ...(x.remove === true ? { remove: true } : {}) })) : [],
      expectedVersion: Number(b.expectedVersion),
    };
    const errs = websiteSettingsIssues(input);
    if (errs.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', errs);
    if (input.secrets.some((s) => s.value !== undefined) && !req.keys.available) throw new ApiError('unavailable', 'Verschlüsselung ist nicht konfiguriert (CMX_INSTANCE_KEY).');
    return withTx(db, async (tx) => {
      const id = req.params.id!;
      const cur = (await tx.query('SELECT version FROM website WHERE instance_id = $1 FOR UPDATE', [id])).rows[0];
      if (!cur) throw new ApiError('not_found', 'Website nicht gefunden.');
      if (cur.version !== input.expectedVersion) throw new ApiError('conflict', 'Die Einstellungen wurden inzwischen geändert. Bitte neu laden.');
      const taken = (await tx.query('SELECT domain FROM website_domain WHERE domain = ANY($1::text[]) AND instance_id <> $2', [input.domains, id])).rows.map((x) => x.domain as string);
      if (taken.length) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'domains', message: `Schon bei einer anderen Website: ${taken.join(', ')}` }]);
      const existingSecrets = new Set((await tx.query('SELECT name FROM website_secret WHERE instance_id = $1', [id])).rows.map((x) => x.name as string));
      for (const s of input.secrets) if (s.value === undefined && !s.remove && !existingSecrets.has(s.name)) throw new ApiError('validation', 'Bitte Eingaben prüfen.', [{ field: 'secrets', message: `Geheimnis ${s.name} braucht einen Wert.` }]);
      await tx.query('DELETE FROM website_domain WHERE instance_id = $1', [id]);
      for (const [n, d] of input.domains.entries()) await tx.query('INSERT INTO website_domain (instance_id, position, domain) VALUES ($1, $2, $3)', [id, n, d]);
      await tx.query('UPDATE instance SET domain = $2, url = $3, updated_at = now(), version = version + 1 WHERE id = $1', [id, input.domains[0], `https://${input.domains[0]}`]);
      await tx.query('DELETE FROM website_env WHERE instance_id = $1', [id]);
      for (const v of input.env) await tx.query('INSERT INTO website_env (instance_id, name, value) VALUES ($1, $2, $3)', [id, v.name, v.value]);
      // Geheimnisse: nicht genannte bleiben, „remove“ entfernt, „value“ setzt
      const keep = new Set(input.secrets.filter((s) => !s.remove).map((s) => s.name));
      for (const name of existingSecrets) if (!keep.has(name) || input.secrets.some((s) => s.name === name && s.remove)) await tx.query('DELETE FROM website_secret WHERE instance_id = $1 AND name = $2', [id, name]);
      for (const s of input.secrets)
        if (s.value !== undefined && !s.remove)
          await tx.query('INSERT INTO website_secret (instance_id, name, value) VALUES ($1, $2, $3) ON CONFLICT (instance_id, name) DO UPDATE SET value = $3, updated_at = now()', [
            id,
            s.name,
            encField(req.keys.sharedKey(), 'website_secret', 'value', `${id}:${s.name}`, s.value),
          ]);
      await tx.query('UPDATE website SET version = version + 1 WHERE instance_id = $1', [id]);
      await audit(tx, actor, 'instance', id, 'update', `Website-Einstellungen gespeichert: ${input.domains.join(', ')}; ${input.env.length} Variablen, ${keep.size} Geheimnisse (Werte nicht protokolliert)`);
      return settingsOf(tx, id);
    });
  });

  r.get('/api/v1/websites/:id/deploys', async (req) => {
    requirePerm(actorOf(req), 'instances.read');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Website nicht gefunden.');
    return (await db.query(`${DEPLOY_SELECT} WHERE d.instance_id = $1 ORDER BY d.created_at DESC LIMIT 30`, [req.params.id])).rows.map(deployDto);
  });

  r.post('/api/v1/websites/:id/deploys/preview', async (req): Promise<WebsiteIntent> => {
    requireAdmin(actorOf(req));
    const b = await req.body();
    if (!isRecord(b) || typeof b.commit !== 'string' || !COMMIT_RE.test(b.commit)) throw new ApiError('validation', 'Erwartet { commit }.');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Website nicht gefunden.');
    return (await deployIntent(db, req.params.id!, b.commit)).intent;
  });

  r.post('/api/v1/websites/:id/deploys', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor);
    const b = await req.body();
    if (!isRecord(b) || typeof b.commit !== 'string' || !COMMIT_RE.test(b.commit) || typeof b.intentHash !== 'string' || typeof b.requestKey !== 'string' || !KEY_RE.test(b.requestKey))
      throw new ApiError('validation', 'Erwartet { commit, intentHash, requestKey }.');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Website nicht gefunden.');
    const id = req.params.id!;
    return withTx(db, async (tx) => {
      const prev = (await tx.query(`${DEPLOY_SELECT} WHERE d.actor_id = $1 AND d.request_key = $2`, [actor.user.id, b.requestKey])).rows[0];
      if (prev) return deployDto(prev);
      const { hash } = await deployIntent(tx, id, b.commit as string);
      if (hash.toString('hex') !== b.intentHash) throw new ApiError('conflict', 'Website, Server oder Einstellungen haben sich geändert. Bitte die Vorschau neu öffnen.');
      const live = (await tx.query("SELECT commit FROM website_deploy WHERE instance_id = $1 AND state = 'succeeded' ORDER BY finished_at DESC LIMIT 1", [id])).rows[0];
      const newest = (await tx.query('SELECT commit FROM website_build WHERE instance_id = $1 ORDER BY built_at DESC LIMIT 1', [id])).rows[0];
      const trigger: DeployTrigger = live && b.commit !== newest?.commit ? 'rollback' : 'manual';
      const did = await enqueueDeploy(tx, id, b.commit as string, trigger, { actorId: actor.user.id, intentHash: hash, requestKey: b.requestKey as string });
      await audit(tx, actor, 'instance', id, 'update', `Auslieferung freigegeben: ${DEPLOY_TRIGGER_TEXT[trigger]} (${(b.commit as string).slice(0, 8)})`);
      return deployDto((await tx.query(`${DEPLOY_SELECT} WHERE d.id = $1`, [did])).rows[0]);
    });
  });

  r.post('/api/v1/website-deploys/:id/cancel', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor);
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Auslieferung nicht gefunden.');
    return withTx(db, async (tx) => {
      const d = (await tx.query('SELECT * FROM website_deploy WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
      if (!d) throw new ApiError('not_found', 'Auslieferung nicht gefunden.');
      if (d.state !== 'queued') throw new ApiError('conflict', 'Die Auslieferung läuft bereits oder ist abgeschlossen.');
      await tx.query("UPDATE website_deploy SET state = 'cancelled', finished_at = now() WHERE id = $1", [d.id]);
      await audit(tx, actor, 'instance', d.instance_id, 'update', `Auslieferung ${d.commit.slice(0, 8)} abgebrochen`);
      return deployDto((await tx.query(`${DEPLOY_SELECT} WHERE d.id = $1`, [d.id])).rows[0]);
    });
  });

  /* ------------------------------------------------------------ Build-Meldung der CI (öffentlich, HMAC) */
  const failures = new Map<string, number[]>();
  const recent = (ip: string) => (failures.get(ip) ?? []).filter((t) => t > Date.now() - 15 * 60_000);
  r.post(
    '/api/v1/websites/hooks/build',
    async (req) => {
      const ip = req.ip ?? '-';
      if (recent(ip).length >= 20) return json(429, { error: 'Zu viele Fehlversuche.' });
      const denied = () => {
        failures.set(ip, [...recent(ip), Date.now()]);
        return json(401, { error: 'Meldung abgelehnt.' });
      };
      const b = await req.body();
      if (!isRecord(b) || typeof b.repo !== 'string' || typeof b.commit !== 'string' || typeof b.sig !== 'string' || typeof b.ts !== 'number') return json(400, { error: 'Erwartet { repo, commit, ts, sig }.' });
      const m = /^([a-z0-9][a-z0-9._-]{0,99})\/([a-z0-9][a-z0-9._-]{0,99})$/.exec(b.repo);
      if (!m || !COMMIT_RE.test(b.commit) || !/^[a-f0-9]{64}$/.test(b.sig) || !Number.isSafeInteger(b.ts)) return denied();
      if (Math.abs(Date.now() / 1000 - b.ts) > HOOK_WINDOW_S) return denied();
      const w = (await db.query('SELECT w.instance_id::text AS id, w.hook_secret, i.server_id FROM website w JOIN instance i ON i.id = w.instance_id AND i.deleted_at IS NULL WHERE w.repo_owner = $1 AND w.repo_name = $2', [m[1], m[2]])).rows[0];
      if (!w || !req.keys.available) return denied();
      const secret = decField(req.keys.sharedKey(), 'website', 'hook_secret', w.id, w.hook_secret);
      const want = createHmac('sha256', secret).update(buildHookMessage(b.repo, b.commit, b.ts)).digest();
      if (!timingSafeEqual(want, Buffer.from(b.sig, 'hex'))) return denied();
      const commit = b.commit;
      const res = await withTx(db, async (tx) => {
        const known = (await tx.query('INSERT INTO website_build (instance_id, commit) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING commit', [w.id, commit])).rows.length === 0;
        if (known) return { state: 'known' };
        await audit(tx, null, 'instance', w.id, 'update', `Build ${commit.slice(0, 8)} von der CI gemeldet`);
        if (!w.server_id) return { state: 'recorded' };
        try {
          const id = await enqueueDeploy(tx, w.id, commit, 'build');
          return { state: 'queued', deploy: id };
        } catch {
          return { state: 'recorded' };
        }
      });
      return json(200, res);
    },
    { public: true, noCsrf: true },
  );
}
