/**
 * Modul „Websites“: Auslieferungen über den CMX-Zugang (Termix-Plugin). Höchstens eine je Website; Lease abgelaufen =
 * „Ergebnis unklar“.
 * Astro-Websites sind immer statisch (Entscheid 20.12.2026, „mit Server“ gestrichen): auf den vorbereiteten
 * Hosting-Server über `cmx-instance deploy astro` (Auftrag `deploy` des Plugins, Artefakt `site.tar.zst` aus der
 * Forgejo-Registry, nur lesendes Token). Die Instanz muss dort angelegt sein („Auf Server anlegen“), sonst lehnt
 * cmx-instance ab. WordPress (23.12.2026): dasselbe mit Theme und Seiten über `cmx-instance deploy wordpress`.
 */
import { randomUUID } from 'node:crypto';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import { ensureHostingHelpers, hostingBusy, parseLines } from '../routes/hosting';
import { syncServer } from '../routes/terminal';
import { withTermix, type TermixConfig } from '../termix/client';
import { findArtifact } from './forgejo';

const PLUGIN = '/plugin-api/cmx-one';
const LEASE_SECONDS = 720;
/** Testersatz: Abfrage-Pause beim Hosting-Auftrag */
export const deployHooks = { pollMs: 2000 };

const REASON: Record<string, string> = {
  access_not_configured: 'CMX-Zugang ist für diesen Server nicht eingerichtet.',
  access_denied: 'Der Server lehnt den CMX-Schlüssel ab.',
  host_key_changed: 'Der Host-Schlüssel des Servers hat sich geändert. Bitte den Zugang neu prüfen.',
  host_key_unconfirmed: 'Der Host-Schlüssel ist nicht bestätigt. Bitte „Zugang prüfen“ am Server ausführen.',
  timeout: 'Zeitüberschreitung auf dem Server.',
  unreachable: 'Server nicht erreichbar.',
};
const PULL_FAILED = 'Build konnte nicht aus der Forgejo-Registry geladen werden (Token, Netz oder Build fehlt).';

async function finish(q: Queryable, id: string, state: string, x: { exitCode?: number | null; output?: string; error?: string | null } = {}) {
  await q.query("UPDATE website_deploy SET state = $2, exit_code = $3, output = $4, error = $5, finished_at = now(), lease_until = NULL WHERE id = $1 AND state = 'running'", [
    id,
    state,
    x.exitCode ?? null,
    (x.output ?? '').slice(-65_536),
    x.error ?? null,
  ]);
}

/** Losgelösten Hosting-Auftrag „deploy“ starten und abfragen, bis er fertig ist (höchstens bis kurz vor Lease-Ende) */
async function hostingDeploy(cfg: TermixConfig, serverId: string, hostId: number, fingerprint: string | null, body: Record<string, unknown>): Promise<{ code: number | null; result: Record<string, unknown> | null; text: string; timedOut: boolean }> {
  const call = <R>(path: string, b: Record<string, unknown>, t: number) =>
    withTermix(cfg, (api) => api<R>('POST', `${PLUGIN}${path}`, { installation: cfg.installation, host_id: hostId, fingerprint, ...b }, t));
  // Hilfsbefehle dieser CMX-Version auf dem Server (ohne „Erneut vorbereiten“); scheitert das, mit dem vorhandenen Stand weiter
  await ensureHostingHelpers(call, serverId);
  const started = await call<{ job: string | null; exit_code: number }>('/hosting/job', body, 90_000);
  if (started.exit_code !== 0 || !started.job) return { code: started.exit_code, result: { ok: false, error: 'Auslieferung liess sich auf dem Server nicht starten.' }, text: '', timedOut: false };
  const deadline = Date.now() + (LEASE_SECONDS - 60) * 1000;
  let offset = 0;
  let text = '';
  let errors = 0;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, deployHooks.pollMs));
    let p: { state: 'running' | 'done' | 'none'; exit_code: number | null; output: string; offset: number };
    try {
      p = await call('/hosting/poll', { job: started.job, offset }, 45_000);
      errors = 0;
    } catch (e) {
      if ((e as { reason?: string }).reason === 'host_key_changed' || ++errors > 30) throw e;
      continue;
    }
    offset = p.offset;
    text += p.output;
    if (p.state !== 'running') return { code: p.state === 'done' ? p.exit_code : null, result: parseLines(text).result, text, timedOut: false };
  }
  return { code: null, result: null, text, timedOut: true };
}

export async function websiteDeployTick(db: Db, config: ServerConfig, log: (m: string) => void = () => undefined): Promise<boolean> {
  await db.query("UPDATE website_deploy SET state = 'unknown_result', error = 'Der Worker hat das Ergebnis nicht bestätigt.', finished_at = now(), lease_until = NULL WHERE state = 'running' AND lease_until < now()");
  // Höchstens ein Auftrag je Server: läuft dort schon einer (Anlegen, Livegang, andere Auslieferung), wartet diese
  const busy: string[] = [];
  for (const r of (await db.query("SELECT DISTINCT i.server_id::text AS id FROM website_deploy d JOIN instance i ON i.id = d.instance_id WHERE d.state = 'queued' AND i.server_id IS NOT NULL")).rows)
    if (await hostingBusy(db, r.id)) busy.push(r.id);
  const job = (
    await db.query(
      `UPDATE website_deploy SET state = 'running', started_at = now(), lease_until = now() + make_interval(secs => $1)
       WHERE id = (SELECT d.id FROM website_deploy d JOIN instance i ON i.id = d.instance_id
                    WHERE d.state = 'queued' AND (i.server_id IS NULL OR (i.server_id <> ALL($2::uuid[])
                      AND NOT EXISTS (SELECT 1 FROM website_deploy o JOIN instance oi ON oi.id = o.instance_id WHERE o.state = 'running' AND oi.server_id = i.server_id)))
                    ORDER BY d.created_at LIMIT 1 FOR UPDATE OF d SKIP LOCKED)
       RETURNING *`,
      [LEASE_SECONDS, busy],
    )
  ).rows[0];
  if (!job) return false;
  const fail = async (error: string, exitCode: number | null = null, output = '') => {
    await finish(db, job.id, 'failed', { error, exitCode, output });
    await db.query("UPDATE instance SET status = 'error', updated_at = now() WHERE id = $1", [job.instance_id]);
    return true;
  };
  const cfg = config.termix;
  const fg = config.forgejo;
  if (!cfg?.credentialId) return fail('Termix mit CMX-Zugang ist nicht eingerichtet (deploy/cmx.sh termix-setup).');
  if (!fg) return fail('Forgejo ist nicht angebunden (CMX_FORGEJO_URL).');
  const w = (
    await db.query(
      `SELECT w.*, i.server_id, i.domain AS instance_domain, s.id AS sid, s.name AS server_name, s.hostname, host(s.ip_address) AS ip_address, s.ssh_port, s.ssh_user, s.access_fingerprint, s.access_verified_at
         FROM website w JOIN instance i ON i.id = w.instance_id AND i.deleted_at IS NULL LEFT JOIN server s ON s.id = i.server_id AND s.deleted_at IS NULL WHERE w.instance_id = $1`,
      [job.instance_id],
    )
  ).rows[0];
  if (!w) return fail('Website nicht gefunden.');
  if (!w.sid) return fail('Der Website ist kein Server zugeordnet.');
  if (!w.access_verified_at) return fail('CMX-Zugang des Servers ist noch nicht geprüft.');
  if (!w.repo_owner || !w.repo_name || w.repo_error) return fail('Das Repo der Website ist nicht eingerichtet.');
  const wordpress = w.kind === 'wordpress';
  const domains = (await db.query('SELECT domain FROM website_domain WHERE instance_id = $1 ORDER BY position', [job.instance_id])).rows.map((r) => r.domain as string);
  if (!domains.length && !wordpress) return fail('Die Website braucht mindestens eine Domain.');
  const succeed = async (output: string) => {
    await withTx(db, async (tx) => {
      await finish(tx, job.id, 'succeeded', { exitCode: 0, output });
      await tx.query("UPDATE instance SET status = 'active', app_version = coalesce($2, app_version), updated_at = now(), version = version + 1 WHERE id = $1", [job.instance_id, wordpress ? null : String(job.commit).slice(0, 8)]);
      // Sicherheitsstatus des Servers nachlesen (Domains, WAF-Snippets)
      await tx.query("INSERT INTO server_job (id, server_id, action, state) SELECT $1, $2, 'security_status', 'queued' WHERE NOT EXISTS (SELECT 1 FROM server_job WHERE server_id = $2 AND action = 'security_status' AND state IN ('queued','running'))", [randomUUID(), w.sid]);
    });
    log(`[website] ${job.instance_id}: ${String(job.commit).slice(0, 8)} live`);
    return true;
  };
  const failPlugin = (e: unknown) => {
    const reason = (e as { reason?: string }).reason ?? '';
    log(`[website] ${job.instance_id}: ${reason || (e as Error).message}`);
    return fail(REASON[reason] ?? (e as Error).message);
  };
  const hostOf = () => syncServer(db, cfg, { id: w.sid, name: w.server_name, hostname: w.hostname, ip_address: w.ip_address, ssh_port: w.ssh_port, ssh_user: w.ssh_user });

  // Hosting-Server mit cmx-instance (Entscheid 20.12.2026)
  const ready = (
    await db.query("SELECT 1 FROM server_hosting h JOIN server_capability c ON c.server_id = h.server_id AND c.capability = $2 WHERE h.server_id = $1 AND h.state = 'ready'", [w.sid, w.kind])
  ).rows.length;
  if (!ready) return fail(`Der Server ist nicht als Hosting-Server für ${wordpress ? 'WordPress' : 'Astro'} vorbereitet (Server → Karte „Hosting“ → „Server vorbereiten“).`);
  let h: Awaited<ReturnType<typeof hostingDeploy>>;
  try {
    h = await hostingDeploy(cfg, w.sid, await hostOf(), w.access_fingerprint ?? null, { action: 'deploy', ...(wordpress ? { type: 'wordpress', ...(job.overwrite_pages ? { overwrite_pages: true } : {}) } : {}), domain: w.instance_domain, artifact: await findArtifact(fg, w.repo_owner, w.repo_name, job.commit), token: fg.deployToken });
  } catch (e) {
    return failPlugin(e);
  }
  if (h.timedOut) {
    await finish(db, job.id, 'unknown_result', { output: h.text, error: 'Zeitüberschreitung – Zustand auf dem Server prüfen.' });
    return true;
  }
  if (h.code !== 0 || h.result?.ok !== true) {
    const err = typeof h.result?.error === 'string' ? h.result.error : '';
    const text = /zuerst create/.test(err)
      ? 'Die Website ist auf dem Server noch nicht angelegt (Instanz → Karte „Auf dem Server“ → „Auf Server anlegen“).'
      : err || (h.code === 152 ? PULL_FAILED : `Fehlgeschlagen (Code ${h.code ?? 'unbekannt'}).`);
    return fail(text, h.code, h.text);
  }
  return succeed(h.text);
}

export function startWebsiteDeployWorker(db: Db, config: ServerConfig, log: (m: string) => void): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const loop = async () => {
    try {
      for (let i = 0; i < 10 && !stopped && (await websiteDeployTick(db, config, log)); i++);
    } catch (e) {
      log(`[website] Fehler: ${(e as Error).message}`);
    }
    if (!stopped) timer = setTimeout(() => void loop(), 3_000);
  };
  void loop();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
