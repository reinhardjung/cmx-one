/**
 * Reparaturen auf dem eigenen CMX-Server (17.12.2026) – derselbe Weg wie System → Updates: Die App führt selbst nichts
 * auf dem Server aus. Sie legt nur „<auftrag-id> <aktion>“ als Auftrag in <hostsecDir>/inbox/request ab; der
 * Reparatur-Dienst des Servers (systemd cmx-hostsec.path → deploy/host-security/cmx-hostsec.sh run, als root) prüft die
 * Aktion gegen eine feste Liste, führt sie aus und schreibt Zustand und Ausgabe nach <hostsecDir>/runs/<id>.state bzw.
 * <id>.log (für die App nur lesbar). Das Ergebnis legt CMX als Notiz am Server ab und liest danach den Sicherheitsstatus neu.
 */
import { HOST_ACTIONS, lightFromPlain, type HostActionKind, type HostActionRun, type HostActions } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { lstat, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import { addSystemNote } from '../engine/repo';
import { ownServerId } from '../platform/install-owner';
import { enqueueServerJob } from './jobs';
import { hostingRebootReady, REMOTE_ACTIONS } from './reboot';

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOG_BYTES = 60_000;
/** übernimmt der Dienst einen Auftrag nicht so schnell, gilt er als nicht angenommen */
const PICKUP_MS = 10 * 60_000;
/** länger läuft keine Aktion (CrowdSec-Installation am längsten) */
const RUN_MS = 45 * 60_000;
/** Updates installieren samt Warten auf andere Installationen und Neustart */
export const UPDATES_MS = 75 * 60_000;
/** Boot-Kennung des Servers, auf dem CMX One läuft (im Container dieselbe wie auf dem Server); Testersatz */
export const bootIdHooks = { read: () => readSmall('/proc/sys/kernel/random/boot_id', 64) };
const BOOT_LINE = /^CMX_BOOT:([0-9a-f-]{36})$/m;
/** Ausgabe von cmx-updates: Text für die Notiz und Boot-Kennung vor dem Neustart */
export const updatesResult = (log: string) => ({ boot: BOOT_LINE.exec(log)?.[1] ?? null, text: log.replace(BOOT_LINE, '').trim() });

export { ownServerId };

const exists = async (p: string) => {
  try {
    await lstat(p);
    return true;
  } catch {
    return false;
  }
};

/** Reparatur-Dienst eingerichtet? (cmx-hostsec.sh install-service schreibt host-ready) */
export async function hostsecReady(config: Pick<ServerConfig, 'hostsecDir'>): Promise<boolean> {
  return !!config.hostsecDir && (await exists(join(config.hostsecDir, 'host-ready')));
}

async function readSmall(path: string, max = LOG_BYTES): Promise<string | null> {
  try {
    const st = await lstat(path);
    if (!st.isFile()) return null;
    const buf = await readFile(path);
    return buf.subarray(Math.max(0, buf.length - max)).toString('utf8');
  } catch {
    return null;
  }
}

/** state-Datei des Dienstes: key=value je Zeile */
export function parseRunState(text: string): { state: string; exit: number | null } {
  const kv = new Map(text.split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)] as const).filter(([k]) => k));
  const exit = Number(kv.get('exit'));
  return { state: kv.get('state') ?? '', exit: Number.isInteger(exit) ? exit : null };
}

export const RUN_SELECT = "SELECT a.*, coalesce(u.display_name, CASE WHEN a.actor_id IS NULL THEN 'System' ELSE '' END) AS actor_name FROM host_action a LEFT JOIN app_user u ON u.id = a.actor_id";
const runDto = (r: Record<string, unknown>): HostActionRun => ({
  id: r.id as string,
  action: r.action as HostActionKind,
  label: HOST_ACTIONS[r.action as HostActionKind].label,
  state: r.state as HostActionRun['state'],
  requestedAt: new Date(r.created_at as string).toISOString(),
  finishedAt: r.finished_at ? new Date(r.finished_at as string).toISOString() : null,
  actorName: r.actor_name as string,
  output: r.output as string,
});

export async function hostActions(db: Db, config: Pick<ServerConfig, 'hostsecDir' | 'termix'>, serverId: string): Promise<HostActions> {
  const own = (await ownServerId(db)) === serverId;
  const runs = (await db.query(`${RUN_SELECT} WHERE a.server_id = $1 ORDER BY a.created_at DESC LIMIT 10`, [serverId])).rows.map(runDto);
  // anderer Server mit CMX-Zugang: nur Neustart, Updates (Regel 162) und Firewall (Regel 179)
  if (!own) return (await hostingRebootReady(db, config, serverId)) ? { available: true, reason: null, kinds: [...REMOTE_ACTIONS], runs } : { available: false, reason: null, runs };
  if (!(await hostsecReady(config))) return { available: false, reason: 'Der Reparatur-Dienst ist auf diesem Server noch nicht eingerichtet. Er kommt mit dem nächsten Update von CMX One.', runs };
  return { available: true, reason: null, runs };
}

/** Auftrag ablegen; höchstens einer gleichzeitig. Gibt die Auftrags-ID zurück. */
export async function requestHostAction(db: Db, config: Pick<ServerConfig, 'hostsecDir'>, serverId: string, action: HostActionKind, actorId: string | null): Promise<string> {
  const dir = config.hostsecDir!;
  const id = randomUUID();
  await withTx(db, async (tx) => {
    const open = (await tx.query("SELECT id FROM host_action WHERE state IN ('queued','running') AND job_id IS NULL FOR UPDATE")).rows[0];
    if (open) throw Object.assign(new Error('busy'), { code: 'busy' });
    await tx.query('INSERT INTO host_action (id, server_id, action, actor_id) VALUES ($1, $2, $3, $4)', [id, serverId, action, actorId]);
    const inbox = join(dir, 'inbox');
    const tmp = join(inbox, `.request-${id}`);
    await writeFile(tmp, `${id} ${action}\n`, { mode: 0o600 });
    await rename(tmp, join(inbox, 'request'));
  });
  return id;
}

/** Notiz am Server (oben in der Kachel); Version erhöhen, damit ein offener Editor nicht darüber speichert */
export async function addServerNote(q: Queryable, serverId: string, text: string, at?: Date): Promise<void> {
  await addSystemNote(q, 'server', serverId, lightFromPlain(text.slice(0, 100_000)), at);
  await q.query('UPDATE server SET version = version + 1, updated_at = now() WHERE id = $1', [serverId]);
}

const RESULT_TEXT: Record<string, string> = { succeeded: 'erledigt', failed: 'fehlgeschlagen', unknown_result: 'Ergebnis unklar' };
/** Notiztext eines fertigen Auftrags */
export const actionNote = (action: HostActionKind, state: string, actorName: string, output: string) =>
  `${HOST_ACTIONS[action].label}: ${RESULT_TEXT[state]}${actorName ? ` (ausgelöst von ${actorName})` : ''}${output.trim() ? `\n\n${output.trim()}` : ''}`;

/** Zustand der offenen Aufträge aus dem Ordner des Dienstes übernehmen; fertige als Notiz ablegen */
export async function hostActionTick(db: Db, config: Pick<ServerConfig, 'hostsecDir'>): Promise<number> {
  if (!config.hostsecDir) return 0;
  const open = (await db.query(`${RUN_SELECT} WHERE a.state IN ('queued','running') AND a.job_id IS NULL ORDER BY a.created_at`)).rows;
  let done = 0;
  for (const row of open) {
    if (!ID_RE.test(row.id)) continue;
    const base = join(config.hostsecDir, 'runs', row.id as string);
    const stText = await readSmall(`${base}.state`, 4096);
    const log = (await readSmall(`${base}.log`)) ?? '';
    const st = stText ? parseRunState(stText) : null;
    const age = Date.now() - new Date(row.created_at).getTime();
    let next: 'running' | 'succeeded' | 'failed' | 'unknown_result' | null = null;
    let output = log;
    if (st?.state === 'succeeded' || st?.state === 'failed') next = st.state;
    else if (st?.state === 'running') next = age > (row.action === 'updates_reboot' ? UPDATES_MS : RUN_MS) ? 'unknown_result' : 'running';
    else if (age > PICKUP_MS) {
      next = 'unknown_result';
      output = 'Der Reparatur-Dienst des Servers hat den Auftrag nicht übernommen (cmx-hostsec.path läuft nicht?).';
    }
    // Updates mit Neustart: fertig erst, wenn der Server mit neuer Boot-Kennung läuft (CMX One war dazwischen selbst weg)
    if (row.action === 'updates_reboot') {
      const r = updatesResult(log);
      output = next === 'unknown_result' && !log ? output : r.text;
      if (next === 'succeeded') {
        const boot = (await bootIdHooks.read())?.trim();
        const rebooted = !!boot && !!r.boot && boot !== r.boot;
        if (!rebooted) next = age > UPDATES_MS ? 'unknown_result' : 'running';
        output += rebooted ? '\n\nDer Server wurde neu gestartet.' : '\n\nDer Server wurde danach nicht neu gestartet.';
      }
    }
    if (!next || (next === 'running' && row.state === 'running')) continue;
    await withTx(db, async (tx) => {
      const upd = await tx.query(
        `UPDATE host_action SET state = $2, exit_code = $3, output = $4, started_at = coalesce(started_at, now()), finished_at = CASE WHEN $2 = 'running' THEN NULL ELSE now() END
         WHERE id = $1 AND state IN ('queued','running')`,
        [row.id, next, st?.exit ?? null, output.slice(-LOG_BYTES)],
      );
      if (!upd.rowCount || next === 'running') return;
      done++;
      await addServerNote(tx, row.server_id, actionNote(row.action as HostActionKind, next, row.actor_name as string, output));
      // nach einer Reparatur den Sicherheitsstatus neu lesen (nicht nach Neustart: der Server ist gerade weg)
      if (row.action !== 'reboot' && row.action !== 'doctor') {
        const s = (await tx.query('SELECT access_verified_at FROM server WHERE id = $1', [row.server_id])).rows[0];
        const queued = (await tx.query("SELECT 1 FROM server_job WHERE server_id = $1 AND action = 'security_status' AND state IN ('queued','running')", [row.server_id])).rows[0];
        if (s?.access_verified_at && !queued) await enqueueServerJob(tx, row.server_id, 'security_status');
      }
    });
  }
  return done;
}

/**
 * Eigener Server: Caddy läuft bei CMX One im Container (Abbild „web“, mit Coraza und GeoIP). Der Statusabruf über SSH
 * sieht nur Programme des Hosts; den Stand des Containers schreibt der Reparatur-Dienst alle 15 Minuten nach
 * <hostsecDir>/status (caddy=active|inactive, modules=waf,geoip, geodb=<Unixzeit>).
 */
export async function ownCaddyStatus(config: Pick<ServerConfig, 'hostsecDir'>): Promise<{ caddy: string; coraza: string; geoip: string; geoDbAt: Date | null } | null> {
  if (!config.hostsecDir) return null;
  const path = join(config.hostsecDir, 'status');
  try {
    const st = await lstat(path);
    if (!st.isFile() || Date.now() - st.mtimeMs > 2 * 3600_000) return null;
  } catch {
    return null;
  }
  const text = (await readSmall(path, 4096)) ?? '';
  const kv = new Map(text.split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()] as const).filter(([k]) => k));
  const caddy = kv.get('caddy');
  if (caddy !== 'active' && caddy !== 'inactive') return null;
  const mods = (kv.get('modules') ?? '').split(',');
  const geo = Number(kv.get('geodb'));
  const geoDbAt = Number.isFinite(geo) && geo > 0 ? new Date(geo * 1000) : null;
  return {
    caddy,
    coraza: mods.includes('waf') ? 'active' : 'not_installed',
    geoip: !mods.includes('geoip') ? 'not_installed' : geoDbAt ? 'installed' : 'missing',
    geoDbAt,
  };
}
