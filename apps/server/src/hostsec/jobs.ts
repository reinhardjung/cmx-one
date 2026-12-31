/**
 * 7.4 Serveraufträge über den CMX-Zugang (Sicherheitsstatus, gestoppte Container, Host-Reparatur, WAF/GeoBlocking).
 * Ändernde Aufträge höchstens einer je Server; Host-Reparatur nur im freigegebenen 5-Minuten-Fenster (sonst
 * „Fenster abgelaufen“); Lease abgelaufen = „Ergebnis unklar“.
 */
import { ApiError, wafEffective, type ServerJobAction } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import { syncServer } from '../routes/terminal';
import { withTermix } from '../termix/client';
import { parseAppVersion, parseContainers, parseHostSecurity, parseWafHits } from './parse';
import { hostActionTick, ownCaddyStatus, ownServerId } from './actions';
import { statusFailed, statusWorked } from './check-failed';
import { evaluateWaf, storeWaf, wafSince, wafStageNote } from './waf-watch';
import { beforePorts, enableFirewall, evaluatePorts, firewallState, readPorts, type PortRead } from './ports';
import { selfCheckTick } from './self-check';
import { appVersionTick, evaluateHostAlarms, hostWatchTick, rowToStatus } from './watch';
import { hostRebootTick, releaseHeldAlarms, startUpdates } from './reboot';
import { updateNotesTick } from './update-notes';
import type { HostSecurity } from '@cmx/contracts';

const PLUGIN = '/plugin-api/cmx-one';
const LEASE_SECONDS = 300;

export async function enqueueServerJob(
  q: Queryable,
  serverId: string,
  action: ServerJobAction,
  x: { instanceId?: string | null; policyVersion?: number | null; containerId?: string | null; imageId?: string | null; windowStart?: Date | null; windowEnd?: Date | null; intentHash?: Buffer | null; requestKey?: string | null; actorId?: string | null } = {},
): Promise<string> {
  const id = randomUUID();
  await q.query(
    `INSERT INTO server_job (id, server_id, action, instance_id, policy_version, container_id, image_id, window_start, window_end, state, intent_hash, request_key, actor_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'queued', $10, $11, $12)`,
    [id, serverId, action, x.instanceId ?? null, x.policyVersion ?? null, x.containerId ?? null, x.imageId ?? null, x.windowStart ?? null, x.windowEnd ?? null, x.intentHash ?? null, x.requestKey ?? null, x.actorId ?? null],
  );
  return id;
}

const REASON: Record<string, string> = {
  access_not_configured: 'CMX-Zugang ist für diesen Server nicht eingerichtet.',
  access_denied: 'Der Server lehnt den CMX-Schlüssel ab.',
  host_key_changed: 'Der Host-Schlüssel des Servers hat sich geändert. Bitte den Zugang neu prüfen.',
  host_key_unconfirmed: 'Der Host-Schlüssel ist nicht bestätigt. Bitte „Zugang prüfen“ am Server ausführen.',
  timeout: 'Zeitüberschreitung auf dem Server.',
  unreachable: 'Server nicht erreichbar.',
  host_busy: 'Auf diesem Server läuft bereits ein ändernder Auftrag.',
  window_expired: 'Das freigegebene Zeitfenster ist abgelaufen.',
  ports_failed: 'Die Firewall liess sich nicht einschalten (root oder sudo ohne Rückfrage und Python nötig). Nichts geändert.',
  updates_failed: 'Die Installation liess sich nicht starten (root oder sudo ohne Rückfrage nötig).',
  // Termix hat noch das CMX-Plugin der vorigen Version
  invalid_host_action: 'Das CMX-Plugin in Termix passt nicht zu dieser CMX-Version (läuft gerade ein Update?). Nach dem Update erneut versuchen.',
};
const EXIT_TEXT: Record<number, string> = {
  130: 'CMX-Layout /etc/caddy/cmx fehlt oder ist für den SSH-Benutzer nicht beschreibbar.',
  131: 'Das Snippet ist in der Caddy-Konfiguration der Domain nicht eingebunden (import /etc/caddy/cmx/<domain>.caddy).',
  132: 'GeoIP-Datenbank /etc/caddy/cmx/geoip/country.mmdb fehlt oder ist beschädigt – nichts geändert.',
  133: 'Snippet konnte nicht geschrieben werden.',
  134: 'Caddy hat die neue Konfiguration abgelehnt – die vorherige ist wieder aktiv.',
  140: 'Docker ist auf dem Server nicht installiert.',
  141: 'Der SSH-Benutzer darf Docker nicht verwenden.',
  142: 'Container nicht gefunden.',
  143: 'Container oder Abbild hat sich geändert – nichts gestartet.',
  144: 'Container läuft bereits oder ist nicht gestoppt.',
  145: 'Container konnte nicht gestartet werden.',
  146: 'Container läuft nach dem Start nicht stabil.',
  147: 'Installationspfad der Instanz nicht gefunden.',
  148: 'Auf dem Server werden gerade Updates installiert – nicht neu gestartet. Bitte danach erneut versuchen.',
  149: 'Der SSH-Benutzer darf den Server nicht neu starten (sudo ohne Rückfrage nötig).',
  150: 'Neustart konnte nicht ausgelöst werden.',
};

async function finish(q: Queryable, id: string, state: string, x: { exitCode?: number | null; output?: string; error?: string | null } = {}) {
  await q.query("UPDATE server_job SET state = $2, exit_code = $3, output = $4, error = $5, finished_at = now(), lease_until = NULL WHERE id = $1 AND state = 'running'", [
    id,
    state,
    x.exitCode ?? null,
    (x.output ?? '').slice(-65_536),
    x.error ?? null,
  ]);
}

export async function serverJobTick(db: Db, config: ServerConfig, log: (m: string) => void = () => undefined): Promise<boolean> {
  await db.query("UPDATE server_job SET state = 'unknown_result', error = 'Der Worker hat das Ergebnis nicht bestätigt.', finished_at = now(), lease_until = NULL WHERE state = 'running' AND lease_until < now()");
  await db.query("UPDATE server_job SET state = 'expired', error = 'Das freigegebene Zeitfenster ist abgelaufen.', finished_at = now() WHERE state = 'queued' AND window_end IS NOT NULL AND window_end < now()");
  const job = (
    await db.query(
      `UPDATE server_job SET state = 'running', started_at = now(), lease_until = now() + make_interval(secs => $1)
       WHERE id = (SELECT id FROM server_job WHERE state = 'queued' ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING *`,
      [LEASE_SECONDS],
    )
  ).rows[0];
  if (!job) return false;
  const cfg = config.termix;
  const s = (await db.query('SELECT id, name, hostname, host(ip_address) AS ip_address, ssh_port, ssh_user, access_fingerprint, access_verified_at FROM server WHERE id = $1 AND deleted_at IS NULL', [job.server_id])).rows[0];
  const fail = async (error: string, shared = false) => {
    await finish(db, job.id, 'failed', { error });
    if (job.action === 'security_status') await statusFailed(db, config, job.server_id, error, shared);
    return true;
  };
  if (!cfg?.credentialId) return fail('Termix mit CMX-Zugang ist nicht eingerichtet (deploy/cmx.sh termix-setup).');
  if (!s) return fail('Server nicht gefunden.');
  if (!s.access_verified_at) return fail('CMX-Zugang des Servers ist noch nicht geprüft.');
  let params: Record<string, unknown> = {};
  if (job.action === 'security_status') params = { waf_since: await wafSince(db, job.server_id) };
  if (job.action === 'container_start') params = { container_id: job.container_id, image_id: job.image_id, window_end: Math.floor(new Date(job.window_end).getTime() / 1000) };
  if (job.action === 'app_version') {
    const i = (await db.query('SELECT install_path FROM instance WHERE id = $1 AND deleted_at IS NULL', [job.instance_id])).rows[0];
    if (!i?.install_path) return fail('Instanz ohne Installationspfad.');
    params = { install_path: String(i.install_path).trim() };
  }
  if (job.action === 'waf_apply') {
    const p = (await db.query('SELECT i.domain, p.* FROM instance_security_policy p JOIN instance i ON i.id = p.instance_id WHERE p.instance_id = $1', [job.instance_id])).rows[0];
    if (!p || p.version !== job.policy_version) return fail('Die Richtlinie wurde inzwischen geändert. Bitte neu freigeben.');
    const ex = (await db.query('SELECT rule_id, exact_path FROM instance_waf_exclusion WHERE instance_id = $1 ORDER BY position', [job.instance_id])).rows;
    const waf = wafEffective({ wafMode: p.waf_mode, anomalyThreshold: p.anomaly_threshold }, p.waf_stage);
    params = {
      domain: String(p.domain).trim().toLowerCase(),
      waf_mode: waf.mode,
      threshold: waf.threshold,
      geo_mode: p.geo_mode,
      countries: p.geo_countries ? String(p.geo_countries).split(',') : [],
      exclusions: ex.map((x) => ({ rule_id: x.rule_id, path: x.exact_path })),
    };
  }
  let r: { exit_code: number | null; timed_out: boolean; stdout: string; stderr: string };
  let ports: PortRead | null = null;
  try {
    const hostId = await syncServer(db, cfg, s);
    if (job.action === 'updates_reboot') r = await startUpdates(cfg, hostId, s.access_fingerprint ?? null);
    else if (job.action === 'firewall_enable') r = await enableFirewall(db, cfg, job.server_id, hostId, s.access_fingerprint ?? null);
    else {
      const run = (p: Record<string, unknown>) =>
        withTermix<typeof r>(cfg, (api) => api('POST', `${PLUGIN}/host/run`, { installation: cfg.installation, host_id: hostId, fingerprint: s.access_fingerprint ?? null, action: job.action, ...p }, (job.action === 'security_status' ? 120 : 240) * 1000));
      r = await run(params).catch((e) => {
        // Termix hat noch das CMX-Plugin der vorigen Version: Status ohne Auswertung der Web-Firewall
        if (job.action === 'security_status' && (e as { reason?: string }).reason === 'invalid_host_action') return run({});
        throw e;
      });
      if (job.action === 'security_status' && r.exit_code === 0) ports = await readPorts(db, config, job.server_id, hostId, s.access_fingerprint ?? null);
    }
  } catch (e) {
    const reason = (e as { reason?: string }).reason ?? '';
    if (reason === 'window_expired') {
      await finish(db, job.id, 'expired', { error: REASON.window_expired });
      return true;
    }
    log(`[host] ${job.action} ${job.server_id}: ${reason || (e as Error).message}`);
    // ohne Grund aus dem Plugin liegt es an Termix selbst, nicht an diesem Server
    return fail(REASON[reason] ?? (e as Error).message, !reason && e instanceof ApiError && e.code === 'unavailable');
  }
  const output = `${r.stdout}${r.stderr ? `\n${r.stderr}` : ''}`;
  if (r.exit_code !== 0 || r.timed_out) {
    if (r.timed_out) {
      await finish(db, job.id, 'unknown_result', { output, error: 'Zeitüberschreitung – Ergebnis auf dem Server prüfen.' });
      if (job.action === 'security_status') await statusFailed(db, config, job.server_id, REASON.timeout!);
      return true;
    }
    const text = (r.exit_code !== null && EXIT_TEXT[r.exit_code]) || `Fehlgeschlagen (Code ${r.exit_code ?? 'unbekannt'}).`;
    await finish(db, job.id, 'failed', { exitCode: r.exit_code, output, error: text });
    if (job.action === 'security_status') await statusFailed(db, config, job.server_id, text);
    return true;
  }
  let alarm: { prev: HostSecurity | null; cur: HostSecurity } | null = null;
  try {
    await withTx(db, async (tx) => {
      if (job.action === 'security_status') {
        const h = parseHostSecurity(r.stdout);
        // eigener Server: Caddy (mit Coraza und GeoIP) läuft im Container von CMX One – Stand vom Reparatur-Dienst
        if ((await ownServerId(tx)) === job.server_id) {
          const own = await ownCaddyStatus(config);
          if (own && h.caddy === 'not_installed') Object.assign(h, own);
        }
        if (ports) h.firewall = firewallState(ports.report);
        const row = (await tx.query('SELECT * FROM host_security WHERE server_id = $1', [job.server_id])).rows[0];
        const prev = beforePorts(rowToStatus(row), !!ports && !row?.ports_read_at, h.firewall);
        alarm = { prev, cur: { ...h, checkedAt: new Date().toISOString(), geoDbAt: null, error: null, effectiveness: 'unverified' } };
        await tx.query(
          `INSERT INTO host_security (server_id, checked_at, caddy, coraza, geoip, cmx_layout, crowdsec, crowdsec_bouncers, wazuh, wazuh_connection, wazuh_fim, firewall, ssh_password_auth, ssh_root_login, security_updates, reboot_required, sudo, geo_db_at, error, error_at)
           VALUES ($1, now(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, NULL, NULL)
           ON CONFLICT (server_id) DO UPDATE SET checked_at = now(), caddy = $2, coraza = $3, geoip = $4, cmx_layout = $5, crowdsec = $6, crowdsec_bouncers = $7, wazuh = $8, wazuh_connection = $9,
             wazuh_fim = $10, firewall = $11, ssh_password_auth = $12, ssh_root_login = $13, security_updates = $14, reboot_required = $15, sudo = $16, geo_db_at = $17, error = NULL, error_at = NULL`,
          [job.server_id, h.caddy, h.coraza, h.geoip, h.cmxLayout, h.crowdsec, h.crowdsecBouncers, h.wazuh, h.wazuhConnection, h.wazuhFim, h.firewall, h.sshPasswordAuth, h.sshRootLogin, h.securityUpdates, h.rebootRequired, h.sudo, h.geoDbAt],
        );
        await tx.query('DELETE FROM host_security_domain WHERE server_id = $1', [job.server_id]);
        for (const d of h.domains) await tx.query('INSERT INTO host_security_domain (server_id, domain, waf_mode, geo, imported) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING', [job.server_id, d.domain, d.wafMode, d.geo, d.imported]);
        await tx.query('DELETE FROM host_security_event WHERE server_id = $1', [job.server_id]);
        for (const e of h.events) await tx.query('INSERT INTO host_security_event (server_id, at, domain, rule_id, message, uri) VALUES ($1, $2, $3, $4, $5, $6)', [job.server_id, e.at, e.domain, e.ruleId, e.message, e.uri]);
        await tx.query('DELETE FROM host_security_decision WHERE server_id = $1', [job.server_id]);
        for (const d of h.decisions) await tx.query('INSERT INTO host_security_decision (server_id, value, scope, origin, scenario, duration) VALUES ($1, $2, $3, $4, $5, $6)', [job.server_id, d.value, d.scope, d.origin, d.scenario, d.duration]);
        const waf = parseWafHits(r.stdout);
        if (waf) await storeWaf(tx, config, job.server_id, h.domains, waf);
        await finish(tx, job.id, 'succeeded', { exitCode: 0 });
      } else if (job.action === 'containers') {
        const list = parseContainers(r.stdout);
        await tx.query('DELETE FROM host_container WHERE server_id = $1', [job.server_id]);
        for (const c of list) await tx.query('INSERT INTO host_container (server_id, container_id, image_id, name, project, service, state, observed_at) VALUES ($1, $2, $3, $4, $5, $6, $7, now()) ON CONFLICT DO NOTHING', [job.server_id, c.containerId, c.imageId, c.name, c.project, c.service, c.state]);
        await finish(tx, job.id, 'succeeded', { exitCode: 0, output: `${list.length} gestoppte Container` });
      } else if (job.action === 'container_start') {
        const ok = r.stdout.includes('CMX_STARTED');
        await finish(tx, job.id, ok ? 'succeeded' : 'failed', { exitCode: 0, output, error: ok ? null : 'Start nicht bestätigt.' });
        if (ok) await tx.query('DELETE FROM host_container WHERE server_id = $1 AND container_id = $2', [job.server_id, job.container_id]);
      } else if (job.action === 'app_version') {
        const v = parseAppVersion(r.stdout);
        if (v) {
          // nur bei Änderung speichern (Version erhöhen, damit ein offener Editor nicht darüber speichert)
          await tx.query('UPDATE instance SET app_version = $2, version = version + 1, updated_at = now() WHERE id = $1 AND deleted_at IS NULL AND app_version IS DISTINCT FROM $2', [job.instance_id, v.version]);
        }
        await finish(tx, job.id, 'succeeded', { exitCode: 0, output: v ? `${v.app} ${v.version}` : 'Keine Version gefunden (weder WordPress noch Generator-Angabe noch Astro).' });
      } else if (job.action === 'updates_reboot') {
        // nur gestartet; hostRebootTick verfolgt Installation und Neustart
        await finish(tx, job.id, 'succeeded', { exitCode: 0 });
      } else if (job.action === 'firewall_enable') {
        await finish(tx, job.id, 'succeeded', { exitCode: 0, output });
      } else if (job.action === 'reboot') {
        // nur ausgelöst; fertig ist der Neustart erst in hostRebootTick
        const ok = r.stdout.includes('CMX_REBOOT:');
        await finish(tx, job.id, ok ? 'succeeded' : 'failed', { exitCode: 0, output, error: ok ? null : 'Neustart nicht bestätigt.' });
      } else {
        const ok = r.stdout.includes('CMX_WAF_APPLIED:');
        await finish(tx, job.id, ok ? 'succeeded' : 'failed', { exitCode: 0, output, error: ok ? null : 'Anwendung nicht bestätigt.' });
        if (ok) await tx.query('UPDATE instance_security_policy SET applied_version = $2, applied_at = now() WHERE instance_id = $1', [job.instance_id, job.policy_version]);
        if (ok && !job.actor_id) await wafStageNote(tx, job.server_id, job.instance_id);
      }
      // nach Änderungen den Sicherheitsstatus neu lesen
      if (job.action === 'waf_apply' || job.action === 'firewall_enable') await enqueueServerJob(tx, job.server_id, 'security_status');
      if (job.action === 'container_start') await enqueueServerJob(tx, job.server_id, 'containers');
    });
  } catch (e) {
    alarm = null;
    await finish(db, job.id, 'failed', { output, error: (e as Error).message });
    if (job.action === 'security_status') await statusFailed(db, config, job.server_id, (e as Error).message);
  }
  // Alarmregeln S1/S2: Probleme als System-Ticket, behobene entstören
  const a = alarm as { prev: HostSecurity | null; cur: HostSecurity } | null;
  if (a) await statusWorked(db, config, job.server_id).catch((e) => log(`[host] Alarm ${job.server_id}: ${(e as Error).message}`));
  if (a) await evaluateHostAlarms(db, config, job.server_id, a.prev, a.cur).catch((e) => log(`[host] Alarm ${job.server_id}: ${(e as Error).message}`));
  // Alarmregeln S5/S6: Web-Firewall bereit zum Blockieren, Fehlalarme
  if (a) await evaluateWaf(db, config, job.server_id).catch((e) => log(`[host] Web-Firewall ${job.server_id}: ${(e as Error).message}`));
  // Alarmregel S9: nötige Ports zu, unbekannte offen
  const again = a ? await evaluatePorts(db, config, job.server_id, ports).catch((e) => (log(`[host] Ports ${job.server_id}: ${(e as Error).message}`), false)) : false;
  if (again) await enqueueServerJob(db, job.server_id, 'security_status');
  log(`[host] ${job.action} ${job.server_id}: erledigt`);
  return true;
}

export function startServerJobWorker(db: Db, config: ServerConfig, log: (m: string) => void): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let lastWatch = 0;
  let lastUpdateNotes = 0;
  const loop = async () => {
    try {
      for (let i = 0; i < 20 && !stopped && (await serverJobTick(db, config, log)); i++);
      // Reparaturen auf dem eigenen Server (Zustand aus dem Ordner des Dienstes)
      await hostActionTick(db, config);
      // Neustart von Hosting-Servern verfolgen, zurückgehaltene Alarme freigeben
      await hostRebootTick(db, config);
      await releaseHeldAlarms(db, config);
      // stündlicher Sicherheitsstatus aller Server mit CMX-Zugang (alle 5 Minuten fällige einreihen)
      if (Date.now() - lastWatch > 5 * 60_000) {
        lastWatch = Date.now();
        const n = await hostWatchTick(db, config);
        if (n) log(`[host] Sicherheitsstatus für ${n} Server eingereiht`);
        // installierte Version der Instanzen (einmal täglich je Instanz)
        await appVersionTick(db, config);
        // Sicherung ausserhalb des Servers, Instanzschlüssel (Alarmregeln S7/S8)
        await selfCheckTick(db, config);
      }
      // Updates von CMX One und Zusatzdiensten als Notiz am eigenen Server (jede Minute)
      if (Date.now() - lastUpdateNotes > 60_000) {
        lastUpdateNotes = Date.now();
        await updateNotesTick(db, config);
      }
    } catch (e) {
      log(`[host] Fehler: ${(e as Error).message}`);
    }
    if (!stopped) timer = setTimeout(() => void loop(), 3_000);
  };
  void loop();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
