/**
 * Modul „Websites“: Auslieferungen über den CMX-Zugang (Termix-Plugin). Höchstens eine je Website; Lease abgelaufen =
 * „Ergebnis unklar“.
 * - Statisch (Entscheid 20.12.2026): auf den vorbereiteten Hosting-Server über `cmx-instance deploy astro` (Auftrag
 *   `deploy` des Plugins, Artefakt `site.tar.zst` aus der Forgejo-Registry, nur lesendes Token). Die Instanz muss dort
 *   angelegt sein („Auf Server anlegen“), sonst lehnt cmx-instance ab.
 * - Mit Server: weiterhin Ablauf `site_deploy` (rootless Podman). Geheimnisse werden nur hier entschlüsselt und nur an
 *   das Plugin übergeben (nie gespeichert, nie in der Ausgabe).
 */
import { randomUUID } from 'node:crypto';
import type { ServerConfig } from '../config';
import { decField, type KeyRing } from '../auth/keys';
import { withTx, type Db, type Queryable } from '../db/pool';
import { parseLines } from '../routes/hosting';
import { syncServer } from '../routes/terminal';
import { withTermix, type TermixConfig } from '../termix/client';
import { serverImageRef, staticArtifactUrl } from './forgejo';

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
  site_busy: 'Für diese Website läuft auf dem Server bereits eine Auslieferung.',
};
export const SITE_EXIT_TEXT: Record<number, string> = {
  150: 'Website-Layout (/srv/cmx-sites bzw. Podman-Verzeichnisse) fehlt oder ist nicht beschreibbar – deploy/host-security/setup-host.sh ausführen.',
  151: 'CMX-Layout /etc/caddy/cmx/sites fehlt oder ist im Caddyfile nicht eingebunden (import /etc/caddy/cmx/sites/*.caddy).',
  152: 'Build konnte nicht aus der Forgejo-Registry geladen werden (Token, Netz oder Build fehlt).',
  153: 'Build-Archiv ungültig oder mit unzulässigen Pfaden – nichts geändert.',
  154: 'Build enthält keine index.html – nichts geändert.',
  155: 'Release konnte nicht umgeschaltet werden.',
  156: 'Der Dienst startete nicht oder bestand die Gesundheitsprüfung nicht – vorheriger Stand wieder aktiv.',
  157: 'Podman ist auf dem Server nicht installiert.',
  158: 'Caddy hat die Konfiguration abgelehnt – vorheriger Stand wieder aktiv.',
};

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
async function hostingDeploy(cfg: TermixConfig, hostId: number, fingerprint: string | null, body: Record<string, unknown>): Promise<{ code: number | null; result: Record<string, unknown> | null; text: string; timedOut: boolean }> {
  const call = <R>(path: string, b: Record<string, unknown>, t: number) =>
    withTermix(cfg, (api) => api<R>('POST', `${PLUGIN}${path}`, { installation: cfg.installation, host_id: hostId, fingerprint, ...b }, t));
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
      if ((e as { reason?: string }).reason === 'host_key_changed' || ++errors > 10) throw e;
      continue;
    }
    offset = p.offset;
    text += p.output;
    if (p.state !== 'running') return { code: p.state === 'done' ? p.exit_code : null, result: parseLines(text).result, text, timedOut: false };
  }
  return { code: null, result: null, text, timedOut: true };
}

export async function websiteDeployTick(db: Db, config: ServerConfig, ring: KeyRing, log: (m: string) => void = () => undefined): Promise<boolean> {
  await db.query("UPDATE website_deploy SET state = 'unknown_result', error = 'Der Worker hat das Ergebnis nicht bestätigt.', finished_at = now(), lease_until = NULL WHERE state = 'running' AND lease_until < now()");
  const job = (
    await db.query(
      `UPDATE website_deploy SET state = 'running', started_at = now(), lease_until = now() + make_interval(secs => $1)
       WHERE id = (SELECT id FROM website_deploy WHERE state = 'queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING *`,
      [LEASE_SECONDS],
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
  const domains = (await db.query('SELECT domain FROM website_domain WHERE instance_id = $1 ORDER BY position', [job.instance_id])).rows.map((r) => r.domain as string);
  if (!domains.length) return fail('Die Website braucht mindestens eine Domain.');
  const succeed = async (output: string) => {
    await withTx(db, async (tx) => {
      await finish(tx, job.id, 'succeeded', { exitCode: 0, output });
      await tx.query("UPDATE instance SET status = 'active', app_version = $2, updated_at = now(), version = version + 1 WHERE id = $1", [job.instance_id, String(job.commit).slice(0, 8)]);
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

  // Statisch: Hosting-Server mit cmx-instance (Entscheid 20.12.2026)
  if (w.site_type === 'static') {
    const ready = (
      await db.query("SELECT 1 FROM server_hosting h JOIN server_capability c ON c.server_id = h.server_id AND c.capability = 'astro' WHERE h.server_id = $1 AND h.state = 'ready'", [w.sid])
    ).rows.length;
    if (!ready) return fail('Der Server ist nicht als Hosting-Server für Astro vorbereitet (Server → Karte „Hosting“ → „Server vorbereiten“).');
    let h: Awaited<ReturnType<typeof hostingDeploy>>;
    try {
      h = await hostingDeploy(cfg, await hostOf(), w.access_fingerprint ?? null, { action: 'deploy', domain: w.instance_domain, artifact: staticArtifactUrl(fg, w.repo_owner, w.repo_name, job.commit), token: fg.deployToken });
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
        : err || (h.code === 152 ? SITE_EXIT_TEXT[152]! : `Fehlgeschlagen (Code ${h.code ?? 'unbekannt'}).`);
      return fail(text, h.code, h.text);
    }
    return succeed(h.text);
  }

  // Mit Server: rootless Podman über den Ablauf site_deploy
  let env: string[];
  try {
    const vars = (await db.query('SELECT name, value FROM website_env WHERE instance_id = $1 ORDER BY name', [job.instance_id])).rows.map((r) => `${r.name}=${r.value}`);
    const secrets = (await db.query('SELECT name, value FROM website_secret WHERE instance_id = $1 ORDER BY name', [job.instance_id])).rows.map(
      (r) => `${r.name}=${decField(ring.sharedKey(), 'website_secret', 'value', `${job.instance_id}:${r.name}`, r.value)}`,
    );
    env = [...vars, ...secrets];
  } catch (e) {
    return fail(`Geheimnisse nicht lesbar: ${(e as Error).message}`);
  }
  const params: Record<string, unknown> = {
    action: 'site_deploy',
    site: String(job.instance_id).replace(/-/g, '').slice(0, 12),
    site_type: w.site_type,
    domains,
    release: job.commit,
    token: fg.deployToken,
    artifact: serverImageRef(fg, w.repo_owner, w.repo_name, job.commit),
    port: w.port,
    env,
  };
  let r: { exit_code: number | null; timed_out: boolean; stdout: string; stderr: string };
  try {
    const hostId = await hostOf();
    r = await withTermix(cfg, (api) => api('POST', `${PLUGIN}/site/run`, { installation: cfg.installation, host_id: hostId, fingerprint: w.access_fingerprint ?? null, ...params }, 660_000));
  } catch (e) {
    return failPlugin(e);
  }
  const output = `${r.stdout}${r.stderr ? `\n${r.stderr}` : ''}`;
  if (r.timed_out) {
    await finish(db, job.id, 'unknown_result', { output, error: 'Zeitüberschreitung – Zustand auf dem Server prüfen.' });
    return true;
  }
  if (r.exit_code !== 0 || !r.stdout.includes(`CMX_SITE_LIVE:${job.commit}`)) {
    const text = (r.exit_code !== null && SITE_EXIT_TEXT[r.exit_code]) || (r.exit_code === 0 ? 'Auslieferung nicht bestätigt.' : `Fehlgeschlagen (Code ${r.exit_code ?? 'unbekannt'}).`);
    return fail(text, r.exit_code, output);
  }
  return succeed(output);
}

export function startWebsiteDeployWorker(db: Db, config: ServerConfig, ring: KeyRing, log: (m: string) => void): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const loop = async () => {
    try {
      for (let i = 0; i < 10 && !stopped && (await websiteDeployTick(db, config, ring, log)); i++);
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
