/**
 * Hosting-Server neu starten (Reiny 22.12.2026): derselbe Knopf wie am CMX-Server, ausgeführt über den CMX-Zugang
 * (Serverauftrag „reboot“ im Termix-Plugin). CMX läuft dabei weiter und kann deshalb mehr als am eigenen Server:
 *  - Fertig ist der Auftrag erst, wenn der Server mit neuer Boot-Kennung wieder antwortet (sonst nach 15 Minuten „unklar“).
 *  - Ausfallmeldungen dieses Servers (Uptime Kuma, Beszel) werden so lange zurückgehalten. Gemeldet wird, was 5 Minuten
 *    nach dem Neustart noch besteht, und alles sofort, wenn der Server nicht zurückkommt.
 * Seit 29.12.2026 (Regel 162) auf jedem Server mit CMX-Zugang und auch als „Updates installieren und neu starten“: Das Skript
 * cmx-updates läuft dort losgelöst, CMX fragt den Stand ab und verfolgt danach den Neustart.
 */
import { ApiError, normalizeAlarm, type AlarmEvent, type AlarmSource } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import { alarmIntake } from '../routes/alarms';
import { hostingFile } from '../routes/hosting';
import { syncServer } from '../routes/terminal';
import { withTermix, type TermixConfig } from '../termix/client';
import { actionNote, addServerNote, RUN_SELECT, UPDATES_MS, updatesResult } from './actions';
import { enqueueServerJob } from './jobs';

/** Testersatz: Abstand der Nachfragen */
export const rebootHooks = { checkMs: 30_000 };
/** „shutdown -r +1“: vorher ist der Server noch nicht weg */
const FIRST_CHECK_MS = 75_000;
const GIVE_UP_MS = 15 * 60_000;
const BOOT = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** Server, die gerade Updates installieren oder neu starten oder seit höchstens 5 Minuten wieder da sind (Dienste laufen noch an) */
export const REBOOT_WINDOW_SQL = `SELECT server_id FROM host_action WHERE ((job_id IS NOT NULL AND action = 'reboot') OR action = 'updates_reboot')
  AND (state = 'running' OR (state = 'succeeded' AND finished_at > now() - interval '5 minutes'))`;

/** Server mit geprüftem CMX-Zugang; ein Hosting-Server muss fertig vorbereitet sein */
export async function hostingRebootReady(q: Queryable, config: Pick<ServerConfig, 'termix'>, serverId: string): Promise<boolean> {
  if (!config.termix?.credentialId) return false;
  return !!(await q.query("SELECT 1 FROM server s LEFT JOIN server_hosting h ON h.server_id = s.id WHERE s.id = $1 AND s.deleted_at IS NULL AND NOT s.external AND s.access_verified_at IS NOT NULL AND coalesce(h.state, 'ready') = 'ready'", [serverId])).rowCount;
}

/** auf anderen Servern über den CMX-Zugang möglich */
export const REMOTE_ACTIONS = ['reboot', 'updates_reboot', 'firewall_enable'] as const;
type RemoteAction = (typeof REMOTE_ACTIONS)[number];

/** Neustart (mit oder ohne Updates) oder Einschalten der Firewall einreihen; nicht, solange CMX auf dem Server etwas ausführt. Gibt die Auftrags-ID zurück. */
export async function requestHostingReboot(db: Db, serverId: string, actorId: string, action: RemoteAction = 'reboot'): Promise<string> {
  return withTx(db, async (tx) => {
    const busy = await tx.query(
      `SELECT 1 FROM hosting_run WHERE server_id = $1 AND state = 'running'
       UNION ALL SELECT 1 FROM wp_run r JOIN instance i ON i.id = r.instance_id WHERE i.server_id = $1 AND r.state = 'running'
       UNION ALL SELECT 1 FROM website_deploy d JOIN instance i ON i.id = d.instance_id WHERE i.server_id = $1 AND d.state IN ('queued','running')
       UNION ALL SELECT 1 FROM server_job WHERE server_id = $1 AND state IN ('queued','running') AND action IN ('container_start','waf_apply')`,
      [serverId],
    );
    if (busy.rowCount) throw new ApiError('conflict', 'Auf dem Server läuft gerade ein Auftrag (z. B. Update, Sicherung oder Auslieferung). Bitte warten, bis er fertig ist.');
    const jobId = await enqueueServerJob(tx, serverId, action, { actorId });
    const id = randomUUID();
    await tx.query("INSERT INTO host_action (id, server_id, action, actor_id, job_id) VALUES ($1, $2, $5, $3, $4)", [id, serverId, actorId, jobId, action]);
    return id;
  });
}

/** Installation auf dem Server losgelöst starten (Serverauftrag „updates_reboot“) */
export async function startUpdates(cfg: TermixConfig, hostId: number, fingerprint: string | null): Promise<{ exit_code: number; timed_out: boolean; stdout: string; stderr: string }> {
  const script = hostingFile('cmx-updates').toString('utf8');
  try {
    await withTermix(cfg, (api) => api('POST', '/plugin-api/cmx-one/updates/start', { installation: cfg.installation, host_id: hostId, fingerprint, script }, 90_000));
  } catch (e) {
    // Termix hat noch das CMX-Plugin der vorigen Version
    if ((e as { status?: number }).status === 404) (e as { reason?: string }).reason = 'invalid_host_action';
    throw e;
  }
  return { exit_code: 0, timed_out: false, stdout: '', stderr: '' };
}

/** Aufruf im CMX-Plugin für diesen Server; null = nicht erreichbar */
async function ask<R>(db: Db, config: Pick<ServerConfig, 'termix'>, serverId: string, path: string, body: Record<string, unknown> = {}): Promise<R | null> {
  const cfg = config.termix;
  const s = (await db.query('SELECT id, name, hostname, host(ip_address) AS ip_address, ssh_port, ssh_user, access_fingerprint FROM server WHERE id = $1 AND deleted_at IS NULL', [serverId])).rows[0];
  if (!cfg?.credentialId || !s) return null;
  try {
    const hostId = await syncServer(db, cfg, s);
    return await withTermix(cfg, (api) => api<R>('POST', `/plugin-api/cmx-one/${path}`, { installation: cfg.installation, host_id: hostId, fingerprint: s.access_fingerprint ?? null, ...body }, 45_000));
  } catch {
    return null;
  }
}

/** aktuelle Boot-Kennung; null = nicht erreichbar */
async function bootId(db: Db, config: Pick<ServerConfig, 'termix'>, serverId: string): Promise<string | null> {
  const r = await ask<{ stdout: string }>(db, config, serverId, 'host/run', { action: 'reboot_check' });
  return new RegExp(`CMX_BOOT:(${BOOT})`).exec(r?.stdout ?? '')?.[1] ?? null;
}

const lastCheck = new Map<string, number>();

/** offene Neustarts verfolgen: ausgelöst → läuft → wieder da bzw. unklar; Ergebnis als Notiz am Server */
export async function hostRebootTick(db: Db, config: Pick<ServerConfig, 'termix'>): Promise<void> {
  const open = (await db.query(`SELECT a.*, j.state AS job_state, j.error AS job_error, j.output AS job_output, j.exit_code AS job_exit FROM (${RUN_SELECT}) a JOIN server_job j ON j.id = a.job_id WHERE a.state IN ('queued','running')`)).rows;
  for (const a of open) {
    const done = (state: 'succeeded' | 'failed' | 'unknown_result', output: string) =>
      withTx(db, async (tx) => {
        const upd = await tx.query("UPDATE host_action SET state = $2, output = $3, exit_code = $4, finished_at = now() WHERE id = $1 AND state IN ('queued','running')", [a.id, state, output, a.job_exit]);
        if (!upd.rowCount) return;
        lastCheck.delete(a.id);
        // die Kennzeichnung liegt in /run und ist nach einem echten Neustart weg
        if (state === 'succeeded' && a.action !== 'firewall_enable') await tx.query('UPDATE host_security SET reboot_required = false WHERE server_id = $1', [a.server_id]);
        await addServerNote(tx, a.server_id, actionNote(a.action, state, a.actor_name, output));
      });
    if (a.state === 'queued') {
      if (['queued', 'running'].includes(a.job_state)) continue;
      if (a.action === 'updates_reboot' && a.job_state === 'succeeded') {
        await db.query("UPDATE host_action SET state = 'running', started_at = now() WHERE id = $1 AND state = 'queued'", [a.id]);
        continue;
      }
      if (a.action === 'firewall_enable') {
        await done(a.job_state === 'succeeded' ? 'succeeded' : a.job_state === 'unknown_result' ? 'unknown_result' : 'failed', a.job_output || a.job_error || 'Die Firewall liess sich nicht einschalten.');
        continue;
      }
      const boot = new RegExp(`CMX_REBOOT:(${BOOT})`).exec(a.job_output)?.[1];
      if (a.job_state === 'succeeded' && boot) await db.query("UPDATE host_action SET state = 'running', boot_id = $2, started_at = now() WHERE id = $1 AND state = 'queued'", [a.id, boot]);
      else await done(a.job_state === 'unknown_result' ? 'unknown_result' : 'failed', a.job_error ?? 'Neustart nicht ausgeführt.');
      continue;
    }
    const since = Date.now() - new Date(a.started_at).getTime();
    // Updates werden noch installiert: Stand abfragen, danach beginnt das Warten auf den Neustart
    if (a.action === 'updates_reboot' && !a.boot_id) {
      if (Date.now() - (lastCheck.get(a.id) ?? 0) < rebootHooks.checkMs) continue;
      lastCheck.set(a.id, Date.now());
      const p = await ask<{ state: 'running' | 'done' | 'none'; exit_code: number | null; output: string }>(db, config, a.server_id, 'updates/poll');
      const r = updatesResult(p?.output ?? '');
      if (p?.state === 'done' && p.exit_code === 0 && r.boot) await db.query("UPDATE host_action SET boot_id = $2, output = $3, started_at = now() WHERE id = $1 AND state = 'running'", [a.id, r.boot, r.text]);
      else if (p?.state === 'done') await done('failed', r.text || 'Die Installation ist fehlgeschlagen.');
      // „none“ kurz nach dem Start heisst nur, dass der Lauf noch keine Prozessnummer geschrieben hat
      else if (p?.state === 'none' && since > 3 * 60_000) await done('unknown_result', `${r.text}\n\nDie Installation wurde auf dem Server unterbrochen.`);
      else if (since > UPDATES_MS) await done('unknown_result', p ? 'Die Installation wurde nicht rechtzeitig fertig.' : 'Der Server war zu lange nicht erreichbar, das Ergebnis der Installation ist nicht bekannt.');
      continue;
    }
    if (since < FIRST_CHECK_MS || Date.now() - (lastCheck.get(a.id) ?? 0) < rebootHooks.checkMs) continue;
    lastCheck.set(a.id, Date.now());
    const list = a.output ? `${a.output}\n\n` : '';
    const now = await bootId(db, config, a.server_id);
    if (now && now !== a.boot_id) await done('succeeded', `${list}Der Server wurde neu gestartet und ist nach ${Math.max(1, Math.round(since / 60_000))} Min. wieder erreichbar.`);
    else if (since > GIVE_UP_MS) await done('unknown_result', list + (now ? 'Der Server antwortet, wurde aber nicht neu gestartet.' : 'Der Server hat sich 15 Minuten nach dem Neustart nicht zurückgemeldet.'));
  }
}

/* ------------------------------------------------------------------ Alarme während des Neustarts */
/** Namen, unter denen die Meldung den Server oder eine seiner Websites nennen kann */
function names(ev: AlarmEvent): string[] {
  const out = [ev.resource, ev.summary.replace(/ ist (nicht|wieder) erreichbar$/, ''), /^Connection to (.+) is (?:up|down)\b/.exec(ev.summary)?.[1] ?? ''];
  try {
    out.push(new URL(ev.resource).hostname);
  } catch {
    /* keine Adresse */
  }
  return [...new Set(out.map((x) => x.trim().toLowerCase().replace(/^www\./, '')).filter(Boolean))];
}

/** Ausfallmeldung eines neu startenden Servers zurückhalten. true = erledigt, nicht weitergeben */
export async function holdAlarm(db: Db, source: AlarmSource, payload: unknown): Promise<boolean> {
  if (source !== 'uptime-kuma' && source !== 'beszel') return false;
  let ev: AlarmEvent;
  try {
    ev = normalizeAlarm(source, payload, Math.floor(Date.now() / 1000));
  } catch {
    return false; // meldet der Alarm-Eingang
  }
  if (ev.state === 'resolved') {
    const gone = (await db.query('DELETE FROM alarm_held WHERE source = $1 AND incident_key = $2', [source, ev.incidentKey])).rowCount;
    // bestand der Vorfall schon vor dem Neustart, muss die Entstörung durch
    return !!gone && !(await db.query("SELECT 1 FROM alarm_incident WHERE source = $1 AND incident_key = $2 AND state = 'firing'", [source, ev.incidentKey])).rowCount;
  }
  const n = names(ev);
  // Beszel: nur „meldet sich nicht“; Auslastung und Festplatte haben mit dem Neustart nichts zu tun
  const beszel = source === 'beszel' ? /^Connection to .+ is (up|down)\b/.exec(ev.summary)?.[1] : null;
  if (source === 'beszel' && !beszel) return false;
  const server = (
    await db.query(
      `SELECT s.id FROM server s WHERE s.id IN (${REBOOT_WINDOW_SQL})
         AND (lower(s.name) = ANY($1) OR lower(s.hostname) = ANY($1)
              OR EXISTS (SELECT 1 FROM instance i LEFT JOIN instance_stage t ON t.instance_id = i.id LEFT JOIN website_domain w ON w.instance_id = i.id
                         WHERE i.server_id = s.id AND i.deleted_at IS NULL
                           AND (regexp_replace(lower(btrim(i.domain)), '^www\\.', '') = ANY($1) OR t.stage_domain = ANY($1) OR regexp_replace(lower(w.domain), '^www\\.', '') = ANY($1))))
       LIMIT 1`,
      [n],
    )
  ).rows[0];
  if (!server) return false;
  // Beszel meldet „wieder da“ als eigenes Ereignis statt als Entstörung
  if (beszel === 'up') {
    await db.query("DELETE FROM alarm_held WHERE source = 'beszel' AND server_id = $1", [server.id]);
    return true;
  }
  await db.query(
    `INSERT INTO alarm_held (source, incident_key, server_id, event_id, resource, summary, message, occurred_at, severity, priority, channels)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (source, incident_key) DO NOTHING`,
    [source, ev.incidentKey, server.id, ev.eventId, ev.resource, ev.summary, ev.message, ev.occurredAt, ev.severity, ev.priority, ev.channels],
  );
  return true;
}

/** Was nach dem Neustart (samt Karenz) noch besteht, jetzt melden */
export async function releaseHeldAlarms(db: Db, config: ServerConfig): Promise<void> {
  const rows = (await db.query(`SELECT * FROM alarm_held WHERE server_id NOT IN (${REBOOT_WINDOW_SQL}) ORDER BY created_at LIMIT 100`)).rows;
  if (!rows.length) return;
  const intake = alarmIntake(db, config);
  const keys = new KeyRing(config.instanceKey);
  for (const r of rows) {
    // einzelne Fehler halten die übrigen nicht auf; nicht Gemeldetes kommt beim nächsten Durchgang wieder dran
    const ok = await intake(r.source as AlarmSource, { schema: 1, event_id: `held:${r.event_id}`.slice(0, 200), incident_key: r.incident_key, resource: r.resource, summary: r.summary, message: r.message, state: 'firing', occurred_at: Number(r.occurred_at), severity: r.severity, priority: r.priority, channels: r.channels }, keys).then(() => true, () => false);
    if (ok) await db.query('DELETE FROM alarm_held WHERE source = $1 AND incident_key = $2', [r.source, r.incident_key]);
  }
}
