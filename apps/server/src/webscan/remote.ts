/**
 * WebScan läuft immer über den einen eigens verbundenen Scanner (Reiny 24.12. und 29.12.2026), damit Sperren nie CMX One treffen. Das
 * CMX-Plugin in Termix startet cmx-webscan.py dort losgelöst; CMX fragt den Fortschritt ab, holt die ZIP-Datei und räumt auf.
 */
import { ApiError, isIpv4, type WebscanScanner, type WebscanScannerInput, type WebscanScannerResult } from '@cmx/contracts';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import { withTx, type Db, type Queryable } from '../db/pool';
import { saveRecord } from '../engine/repo';
import type { Actor } from '../engine/types';
import { servers } from '../entities';
import { ownServerId } from '../platform/install-owner';
import { ADMIN_USER } from '../routes/hosting';
import { syncServer } from '../routes/terminal';
import { withTermix, type TermixConfig } from '../termix/client';

/** Testersatz: Abfrage-Pause */
export const remoteHooks = { pollMs: 3000 };

const REASON: Record<string, string> = {
  access_denied: 'Der Scanner lehnt den CMX-Schlüssel ab. Bitte den Scanner neu verbinden.',
  host_key_changed: 'Der Scanner meldet sich mit einem anderen Host-Schlüssel als früher. Wurde er neu aufgesetzt, zuerst seinen Eintrag unter „Server“ löschen und ihn dann neu verbinden.',
  host_key_unconfirmed: 'Der Host-Schlüssel des Scanners ist nicht bestätigt. Bitte den Scanner neu verbinden.',
  unreachable: 'Der Scanner ist nicht erreichbar.',
  timeout: 'Zeitüberschreitung beim Verbinden mit dem Scanner.',
  keys_failed: 'Der Schlüssel von CMX konnte nicht eingetragen werden (root oder sudo ohne Rückfrage nötig).',
  webscan_failed: 'Der Scan liess sich auf dem Scanner nicht starten (root oder sudo ohne Rückfrage nötig).',
  invalid_hosting: 'Das CMX-Plugin in Termix passt nicht zu dieser CMX-Version (läuft gerade ein Update?). Nach dem Update erneut versuchen.',
};
const ZIP = 'CMX_WEBSCAN_ZIP:';

const SCANNER_SQL = `SELECT id, name, hostname, coalesce(host(ip_address), '') AS ip_address, ssh_port, ssh_user, access_fingerprint,
    (access_verified_at IS NOT NULL AND access_fingerprint IS NOT NULL) AS ready
  FROM server WHERE is_scanner AND deleted_at IS NULL AND NOT archived AND NOT external`;
export interface Scanner {
  id: string;
  name: string;
  hostname: string;
  ip_address: string;
  ssh_port: number;
  ssh_user: string;
  access_fingerprint: string;
}
type Origin = Pick<ServerConfig, 'publicOrigin'>;
/** Eintrag des Servers, auf dem CMX One läuft: der selbst angelegte, sonst der mit der Adresse von CMX One als Hostname */
async function selfId(q: Queryable, config: Origin): Promise<string | null> {
  const id = await ownServerId(q);
  if (id) return id;
  const host = new URL(config.publicOrigin).hostname.toLowerCase();
  return ((await q.query('SELECT id::text FROM server WHERE lower(btrim(hostname)) = $1 AND deleted_at IS NULL AND NOT external ORDER BY created_at LIMIT 1', [host])).rows[0]?.id as string | undefined) ?? null;
}
async function current(q: Queryable, config: Origin): Promise<(Scanner & { ready: boolean }) | null> {
  const s = (await q.query(SCANNER_SQL)).rows[0] as (Scanner & { ready: boolean }) | undefined;
  return s && s.id !== (await selfId(q, config)) ? s : null;
}
/** der verbundene Scanner für die Anzeige; `ready` = false: CMX hat keinen geprüften Zugang mehr */
export async function scannerInfo(q: Queryable, config: Origin): Promise<WebscanScanner | null> {
  const s = await current(q, config);
  return s && { id: s.id, name: s.name, ipAddress: s.ip_address, ready: s.ready };
}
/** Ohne verbundenen Scanner gibt es keinen Scan: weder CMX One selbst noch ein anderer Server springt ein */
export async function requireScanner(q: Queryable, config: Origin): Promise<Scanner> {
  const s = await current(q, config);
  if (!s) throw new ApiError('validation', 'Es ist kein Scanner verbunden. Bitte zuerst einen Scanner verbinden.');
  if (!s.ready) throw new ApiError('validation', `CMX One hat keinen Zugang mehr zum Scanner „${s.name}“. Bitte ihn neu verbinden.`);
  return s;
}
/** Es gibt genau einen Scanner: Der neue ersetzt den bisherigen, der als gewöhnlicher Server eingetragen bleibt */
async function useAsScanner(db: Db, actor: Actor, id: string, summary: string): Promise<void> {
  await withTx(db, async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['webscan_scanner']);
    await tx.query('UPDATE server SET is_scanner = false WHERE is_scanner AND id <> $1', [id]);
    await tx.query('UPDATE server SET is_scanner = true, archived = false WHERE id = $1', [id]);
    await audit(tx, actor, 'server', id, 'update', summary);
  });
}

export interface RemoteJob {
  run: string;
  name: string;
  targets: string[];
  domains: string[];
  script: string;
  /** alle laufenden Scans dieses CMX One: Das Aufräumen beim Start lässt sie in Ruhe */
  running: () => Promise<string[]>;
}
/** Starts nacheinander: Sonst räumt einer einen Lauf weg, der erst nach dem Nachsehen begonnen hat */
let starting: Promise<unknown> = Promise.resolve();

const termixOf = (config: Pick<ServerConfig, 'termix'>): TermixConfig => {
  if (!config.termix?.credentialId || !config.termix.publicKey) throw new ApiError('unavailable', 'Termix mit CMX-Zugang ist nicht eingerichtet (deploy/cmx.sh termix-setup).');
  return config.termix;
};
const readable = (e: unknown) => {
  const text = REASON[(e as { reason?: string }).reason ?? ''];
  return text ? new ApiError('unavailable', text) : e;
};

/**
 * Scanner einbinden, ohne dort etwas von Hand zu tun (Reiny 24.12.2026): Server anlegen (dieselbe IP nur einmal), einmal mit
 * Kennwort oder dem beim Anbieter hinterlegten CMX-Schlüssel anmelden und den Zugang für cloudmeister einrichten. Installiert wird erst beim ersten Scan und nur, was der Scan braucht.
 */
export async function addScanner(db: Db, config: Pick<ServerConfig, 'termix' | 'publicOrigin'>, actor: Actor, x: WebscanScannerInput): Promise<WebscanScannerResult> {
  const cfg = termixOf(config);
  const bad = (field: string, message: string) => new ApiError('validation', message, [{ field, message }]);
  if (!x.name || x.name.length > 120) throw bad('name', 'Bitte einen Namen angeben, z. B. Scanner.');
  if (!isIpv4(x.ipAddress)) throw bad('ipAddress', 'Bitte die IPv4-Adresse des Servers angeben.');
  if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(x.username)) throw bad('username', 'Ungültiger Benutzer.');
  if (x.password.length > 1024) throw bad('password', 'Das Kennwort ist zu lang.');
  if (x.fingerprint !== undefined && !/^SHA256:[A-Za-z0-9+/]{43}$/.test(x.fingerprint)) throw new ApiError('validation', 'Ungültiger Fingerabdruck.');
  const find = async () =>
    (await db.query("SELECT id, name, hostname, coalesce(host(ip_address), '') AS ip_address, ssh_port, ssh_user, access_fingerprint, access_verified_at, is_scanner FROM server WHERE ip_address = $1::inet AND deleted_at IS NULL ORDER BY access_verified_at NULLS LAST LIMIT 1", [x.ipAddress])).rows[0] as
      | (Scanner & { access_verified_at: Date | null; is_scanner: boolean })
      | undefined;
  let s = await find();
  if (s && s.id === (await selfId(db, config))) throw bad('ipAddress', 'Das ist der Server von CMX One selbst. Der Scanner braucht einen eigenen Server, damit eine Sperre nie CMX One trifft.');
  // schon verwaltet: Der Zugang ist geprüft, eine Anmeldung ist nicht nötig. Der bisherige Scanner dagegen wird wirklich neu
  // verbunden, z. B. nach einer Neuinstallation mit anderem Host-Schlüssel
  if (s?.access_verified_at && s.access_fingerprint && !s.is_scanner) {
    await useAsScanner(db, actor, s.id, 'Als Scanner eingebunden');
    return { state: 'ready', serverId: s.id };
  }
  if (!s) {
    await saveRecord(db, servers as never, { data: { name: x.name, status: 'unknown', hostname: '', ipAddress: x.ipAddress, os: '', ramUsagePercent: null, diskUsagePercent: null, contactId: null, sshKeyIds: [], notes: [], responsibleUserId: null, sshPort: 22, sshUser: ADMIN_USER } } as never, actor);
    s = (await find())!;
  }
  try {
    const hostId = await syncServer(db, cfg, { ...s, ssh_user: ADMIN_USER });
    const call = <R>(path: string, b: Record<string, unknown>) => withTermix(cfg, (api) => api<R>('POST', `/plugin-api/cmx-one/hosting/${path}`, { installation: cfg.installation, host_id: hostId, ...b }, 90_000));
    const r = await call<{ state: 'ok' | 'confirm'; fingerprint: string | null }>('keys', { fingerprint: x.fingerprint ?? null, username: x.username, password: x.password || null, keys: [cfg.publicKey!] });
    // schon einmal bestätigt und unverändert (bisheriger Scanner neu verbunden): keine zweite Rückfrage
    const fingerprint = x.fingerprint ?? (r.state === 'ok' ? s.access_fingerprint : null);
    if (r.state === 'confirm' || !fingerprint) {
      if (!r.fingerprint) throw new ApiError('unavailable', 'Termix lieferte keinen gültigen Fingerabdruck.');
      // einen geänderten Schlüssel nimmt das Plugin nie an: gleich sagen, statt nach der Bestätigung zu scheitern
      if (s.access_fingerprint && r.fingerprint !== s.access_fingerprint) throw readable({ reason: 'host_key_changed' });
      return { state: 'confirm', fingerprint: r.fingerprint };
    }
    // neue Verbindung mit dem CMX-Schlüssel: erst wenn sie samt sudo klappt, gilt der Zugang als geprüft
    const t = await call<{ exit_code: number; stdout: string }>('job', { fingerprint, action: 'test' });
    if (t.exit_code !== 0 || !t.stdout.includes('CMX_SUDO_OK')) throw Object.assign(new Error('keys_failed'), { reason: 'keys_failed' });
    await db.query('UPDATE server SET ssh_user = $2, access_fingerprint = $3, access_verified_at = now(), external = false, version = version + 1, updated_at = now() WHERE id = $1', [s.id, ADMIN_USER, fingerprint]);
    await useAsScanner(db, actor, s.id, `Als Scanner eingebunden, CMX-Zugang geprüft (Host-Schlüssel ${fingerprint})`);
    return { state: 'ready', serverId: s.id };
  } catch (e) {
    const reason = (e as { reason?: string }).reason;
    if (reason === 'access_denied') {
      throw x.password
        ? bad('password', 'Anmeldung abgelehnt. Bitte Benutzer und Kennwort prüfen. Erlaubt der Server keine Kennwörter, oben „Mit SSH-Schlüssel“ wählen.')
        : bad('username', 'Anmeldung abgelehnt. Der Schlüssel von CMX One ist für diesen Benutzer noch nicht hinterlegt.');
    }
    if (reason === 'host_key_changed') throw new ApiError('unavailable', 'Der Server meldet sich mit einem anderen Host-Schlüssel als vorhin. Bitte die IP-Adresse prüfen und neu beginnen.');
    if (reason === 'unreachable' || reason === 'timeout') throw new ApiError('unavailable', `Der Server ist unter ${s.hostname || s.ip_address} nicht erreichbar (SSH, Port ${s.ssh_port}). Bitte Adresse und Firewall des Anbieters prüfen.`);
    throw readable(e);
  }
}

export async function remoteScan(db: Db, config: Pick<ServerConfig, 'termix'>, s: Scanner, job: RemoteJob, timeout: number, onLine: (l: string) => void): Promise<{ code: number | null; output: string; zip: Buffer | null }> {
  const cfg = termixOf(config);
  const hostId = await syncServer(db, cfg, s);
  const call = <R>(path: string, b: Record<string, unknown>, t: number) =>
    withTermix(cfg, (api) => api<R>('POST', `/plugin-api/cmx-one/webscan/${path}`, { installation: cfg.installation, host_id: hostId, fingerprint: s.access_fingerprint, run: job.run, ...b }, t));
  try {
    const start = starting.then(async () => call('start', { name: job.name, targets: job.targets, domains: job.domains, script: job.script, keep: await job.running() }, 90_000));
    starting = start.catch(() => undefined);
    await start;
    const deadline = Date.now() + timeout;
    let offset = 0;
    let errors = 0;
    let rest = '';
    let output = '';
    let zip = '';
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, remoteHooks.pollMs));
      let p: { state: 'running' | 'done' | 'none'; exit_code: number | null; output: string; offset: number };
      try {
        p = await call('poll', { offset }, 45_000);
      } catch (e) {
        // kurze Aussetzer überstehen (Termix-Neustart, Netz): der Scan läuft auf dem Scanner weiter
        if ((e as { reason?: string }).reason === 'host_key_changed' || ++errors > 40) throw e;
        continue;
      }
      const more = p.offset > offset;
      offset = p.offset;
      const lines = (rest + p.output).split('\n');
      rest = lines.pop()!;
      for (const l of lines) {
        if (l.startsWith(ZIP)) zip = l.slice(ZIP.length);
        else {
          output = (output + l + '\n').slice(-20_000);
          if (l.trim()) onLine(l.trim());
        }
      }
      if (p.state === 'running') errors = 0;
      // „none“ direkt nach dem Start heisst nur, dass der Lauf noch keine Prozessnummer geschrieben hat
      else if (p.state === 'done' ? !more : ++errors > 3) return { code: p.exit_code, output, zip: zip ? Buffer.from(zip, 'base64') : null };
    }
    return { code: null, output, zip: null };
  } catch (e) {
    throw readable(e);
  } finally {
    await call('stop', {}, 45_000).catch((e) => console.error(`[webscan] Aufräumen auf dem Scanner: ${(e as Error).message}`));
  }
}
