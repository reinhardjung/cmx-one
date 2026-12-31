/**
 * Hosting-Server (Entscheid 16.12.2026): Server vorbereiten und Instanzen über /srv/cmx/bin/cmx-instance.
 *
 * Ablauf „Server vorbereiten“ (Option A, alles über das Termix-Plugin):
 *  1. Erstanmeldung mit Kennwort im Plugin; Host-Schlüssel wird angezeigt, bestätigt, gespeichert und danach geprüft.
 *     Das Kennwort steht nur im Request an Termix: nie in DB, Protokoll, Audit oder Fehlermeldung.
 *  2. Eingegebene Schlüssel und CMX-Schlüssel für den Login-Benutzer und „cloudmeister“.
 *  3. Skripte übertragen, cmx-host-bootstrap.sh losgelöst starten, JSON-Zeilen abfragen und je Schritt speichern.
 *  4. Aussperr-Schutz: neue Verbindung als cloudmeister mit Schlüssel und sudo, erst dann sshd härten.
 *  5. /srv/cmx/state.json lesen, capabilities speichern, Status „Bereit“, Setup-Protokoll in Dateien beim Server.
 * Jeder Schritt ist idempotent; nach einem Abbruch setzt ein neuer Lauf fort.
 */
import {
  ApiError,
  capabilityOf,
  hostingDomain,
  parsePublicKeys,
  prepareIssues,
  stageDomainFor,
  type DnsCheck,
  type DnsStatus,
  type HostingRun,
  type HostingRunKind,
  type HostingServerOption,
  type HostingStep,
  type InstanceDns,
  type InstanceHosting,
  type ServerHosting,
  type ServerPrepareInput,
  type ServerPrepareResult,
  type WpSetupChoice,
  zoneDay,
  zoneTime,
  regionTimeZone,
} from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import type { KeyRing } from '../auth/keys';
import type { ServerConfig } from '../config';
import { withTx, type Db } from '../db/pool';
import { requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord, UUID_RE } from '../engine/values';
import { Router } from '../http/http';
import { withTermix, type TermixConfig } from '../termix/client';
import { kumaEnsureWebsite, kumaRemoveWebsite } from '../monitoring/kuma-write';
import { insertFile, objectPath } from './files';
import { syncServer, termixHostId, vpnIpOf, vpnNet } from './terminal';
import { enqueueServerJob } from '../hostsec/jobs';
import { removeFormMailbox } from '../websites/forms';
import { importHooks } from '../websites/site-transfer';
import { wpAdminResult, wpRemoveMailbox, wpSetupAfterCreate, wpSetupAfterFirstLive, wpSetupForCreate } from '../wordpress/setup';

const PLUGIN = '/plugin-api/cmx-one';
const FP_RE = /^SHA256:[A-Za-z0-9+/]{43}$/;
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
export const ADMIN_USER = 'cloudmeister';
export const HOSTING_FILES = ['cmx-host-bootstrap.sh', 'cmx-agents', 'cmx-haertung', 'cmx-instance', 'cmx-backup', 'cmx-dns-check', 'cmx-wp'] as const;
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

/** Testersatz: Abfrage-Pause und Skriptordner */
export const hostingHooks: { pollMs: number; dir?: string } = { pollMs: 2000 };

/** Skripte aus deploy/hosting (im Abbild unter /app/hosting, CMX_HOSTING_DIR überschreibt) */
export function hostingFile(name: (typeof HOSTING_FILES)[number] | 'cmx-updates' | 'cmx-ports' | 'cmx-geraet' | 'cmx-geraet-aufnahme'): Buffer {
  const dirs = [hostingHooks.dir, process.env.CMX_HOSTING_DIR, '/app/hosting', resolve(process.cwd(), 'deploy/hosting'), resolve(process.cwd(), '../../deploy/hosting')].filter(Boolean) as string[];
  for (const d of dirs) if (existsSync(join(d, name))) return readFileSync(join(d, name));
  throw new ApiError('unavailable', `Skript ${name} fehlt in der Installation (CMX_HOSTING_DIR).`);
}

function requireAdmin(actor: Actor, perm: 'servers.write' | 'instances.write') {
  requirePerm(actor, perm);
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
}
const termixOf = (config: ServerConfig): TermixConfig => {
  const c = config.termix;
  if (!c?.credentialId || !c.publicKey) throw new ApiError('unavailable', 'Termix mit CMX-Zugang ist nicht eingerichtet (deploy/cmx.sh termix-setup).');
  return c;
};

type PluginError = ApiError & { reason?: string; status?: number };
const REASON_TEXT: Record<string, string> = {
  access_denied: 'Anmeldung abgelehnt (Benutzer, Kennwort oder Schlüssel).',
  host_key_changed: 'Der Host-Schlüssel des Servers stimmt nicht mit dem bestätigten Fingerabdruck überein. Verbindung abgelehnt.',
  unreachable: 'Server nicht erreichbar.',
  timeout: 'Zeitüberschreitung beim Verbinden.',
  keys_failed: 'Schlüssel konnten nicht eingetragen werden (root oder sudo ohne Rückfrage nötig).',
  upload_failed: 'Skript konnte nicht übertragen werden.',
  invalid_keys: 'Ungültiger öffentlicher Schlüssel.',
  confirm_required: 'Entfernen braucht eine Bestätigung.',
  // Termix hat noch das CMX-Plugin der vorigen Version (z. B. während eines Updates, bis termix_plugin_sync durch ist)
  invalid_hosting: 'Das CMX-Plugin in Termix passt nicht zu dieser CMX-Version (läuft gerade ein Update?). Nach dem Update erneut versuchen.',
};
/** Fehlermeldung ohne Request-Inhalte (Kennwort, Token) */
const pluginText = (e: unknown) => {
  const reason = (e as PluginError).reason ?? '';
  return REASON_TEXT[reason] ?? (e instanceof ApiError ? e.message : 'Termix-Auftrag fehlgeschlagen.');
};
async function plugin<R>(cfg: TermixConfig, path: string, body: Record<string, unknown>, timeoutMs = 90_000): Promise<R> {
  try {
    return await withTermix(cfg, (api) => api<R>('POST', `${PLUGIN}${path}`, { installation: cfg.installation, ...body }, timeoutMs));
  } catch (e) {
    const err = new ApiError((e as PluginError).reason === 'host_key_changed' ? 'conflict' : e instanceof ApiError ? e.code : 'unavailable', pluginText(e)) as PluginError;
    err.reason = (e as PluginError).reason;
    throw err;
  }
}

/* -------------------------------------------------------------------------------------------- Fortschritt */
/** JSON-Zeilen {"step","state","msg"} bzw. das Ergebnis {"ok",…} aus der Ausgabe lesen */
export function parseLines(text: string): { steps: HostingStep[]; result: Record<string, unknown> | null } {
  const steps: HostingStep[] = [];
  let result: Record<string, unknown> | null = null;
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('{')) continue;
    let x: unknown;
    try {
      x = JSON.parse(t);
    } catch {
      continue;
    }
    if (!isRecord(x)) continue;
    if (typeof x.step === 'string' && /^[a-z0-9_]{1,40}$/.test(x.step) && ['running', 'ok', 'fail', 'warn'].includes(x.state as string))
      steps.push({ step: x.step, state: x.state as HostingStep['state'], msg: typeof x.msg === 'string' ? x.msg.slice(0, 2000) : '' });
    else if (typeof x.ok === 'boolean') result = x;
  }
  return { steps, result };
}

export async function setStep(db: Db, runId: string, s: HostingStep) {
  await db.query(
    `INSERT INTO hosting_run_step (run_id, step, position, state, msg)
     VALUES ($1, $2, (SELECT coalesce(max(position) + 1, 0) FROM hosting_run_step WHERE run_id = $1), $3, $4)
     ON CONFLICT (run_id, step) DO UPDATE SET state = $3, msg = $4`,
    [runId, s.step, s.state, s.msg],
  );
}
/** Lauf beenden, der nicht aus diesem Modul stammt (Überwachungs-Agenten, monitoring/agents.ts) */
export async function endRun(db: Db, runId: string, state: 'ok' | 'fail', error: string | null) {
  try {
    await finishRun(db, runId, state, error);
  } finally {
    active.delete(runId);
  }
}
async function finishRun(db: Db, runId: string, state: 'ok' | 'fail', error: string | null) {
  await db.query('UPDATE hosting_run SET state = $2, error = $3, finished_at = now() WHERE id = $1', [runId, state, error?.slice(0, 2000) ?? null]);
}

/** in diesem Prozess laufende Aufträge; ein „running“ ohne Eintrag hier wurde unterbrochen (Neustart von CMX) */
const active = new Set<string>();

async function runOf(db: Db, where: 'server_id' | 'instance_id', id: string, kinds?: HostingRunKind[]): Promise<HostingRun | null> {
  const r = (await db.query(`SELECT * FROM hosting_run WHERE ${where} = $1 ${kinds ? 'AND kind = ANY($2)' : ''} ORDER BY started_at DESC LIMIT 1`, kinds ? [id, kinds] : [id])).rows[0];
  if (!r) return null;
  if (r.state === 'running' && !active.has(r.id)) {
    await db.query("UPDATE hosting_run SET state = 'interrupted', error = 'Unterbrochen (CMX neu gestartet). Erneut starten setzt fort.', finished_at = now() WHERE id = $1 AND state = 'running'", [r.id]);
    if (r.kind === 'bootstrap') await db.query("UPDATE server_hosting SET state = 'failed', updated_at = now() WHERE server_id = $1 AND state = 'running'", [r.server_id]);
    return runOf(db, where, id, kinds);
  }
  const steps = (await db.query('SELECT step, state, msg FROM hosting_run_step WHERE run_id = $1 ORDER BY position', [r.id])).rows as HostingStep[];
  return { id: r.id, kind: r.kind, target: r.target, state: r.state, steps, error: r.error, waitingDns: r.waiting_dns === true, startedAt: iso(r.started_at)!, finishedAt: iso(r.finished_at) };
}

/** Läuft auf dem Server gerade ein Auftrag? Nach einem Neustart verwaiste Läufe gelten als unterbrochen. */
export async function hostingBusy(db: Db, serverId: string): Promise<boolean> {
  if (!(await db.query("SELECT 1 FROM hosting_run WHERE server_id = $1 AND state = 'running'", [serverId])).rowCount) return false;
  return (await runOf(db, 'server_id', serverId))?.state === 'running';
}

export async function startRun(db: Db, actor: Actor | null, serverId: string, instanceId: string | null, kind: HostingRunKind, target: string): Promise<string> {
  const id = randomUUID();
  try {
    await db.query("INSERT INTO hosting_run (id, server_id, instance_id, kind, target, state, actor_id) VALUES ($1, $2, $3, $4, $5, 'running', $6)", [id, serverId, instanceId, kind, target, actor?.user.id ?? null]);
  } catch (e) {
    if ((e as { code?: string }).code === '23505') {
      // läuft im Prozess wirklich noch? sonst als unterbrochen markieren und neu starten
      await runOf(db, 'server_id', serverId);
      try {
        await db.query("INSERT INTO hosting_run (id, server_id, instance_id, kind, target, state, actor_id) VALUES ($1, $2, $3, $4, $5, 'running', $6)", [id, serverId, instanceId, kind, target, actor?.user.id ?? null]);
      } catch {
        throw new ApiError('conflict', 'Auf diesem Server läuft bereits ein Auftrag.');
      }
    } else throw e;
  }
  active.add(id);
  return id;
}

/** Losgelösten Auftrag auf dem Server abfragen, bis er fertig ist; Schritte laufend speichern */
async function follow(db: Db, cfg: TermixConfig, hostId: number, fingerprint: string, runId: string, job: string, onStep?: (s: HostingStep) => void): Promise<{ code: number | null; result: Record<string, unknown> | null; text: string }> {
  let offset = 0;
  let rest = '';
  let text = '';
  let result: Record<string, unknown> | null = null;
  let errors = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, hostingHooks.pollMs));
    let p: { state: 'running' | 'done' | 'none'; exit_code: number | null; output: string; offset: number };
    try {
      p = await plugin(cfg, '/hosting/poll', { host_id: hostId, fingerprint, job, offset }, 45_000);
      errors = 0;
    } catch (e) {
      if ((e as PluginError).reason === 'host_key_changed' || ++errors > 30) throw e;
      continue;
    }
    offset = p.offset;
    text += p.output;
    const lines = (rest + p.output).split('\n');
    rest = lines.pop() ?? '';
    const parsed = parseLines(lines.join('\n'));
    for (const s of parsed.steps) {
      onStep?.(s);
      await setStep(db, runId, s);
    }
    if (parsed.result) result = parsed.result;
    if (p.state === 'done' || p.state === 'none') {
      const last = parseLines(rest);
      for (const s of last.steps) {
        onStep?.(s);
        await setStep(db, runId, s);
      }
      return { code: p.state === 'done' ? p.exit_code : null, result: last.result ?? result, text };
    }
  }
}

type Job = { job: string | null; exit_code: number; stdout: string; stderr: string };
const job = (cfg: TermixConfig, hostId: number, fingerprint: string, body: Record<string, unknown>, timeoutMs?: number) => plugin<Job>(cfg, '/hosting/job', { host_id: hostId, fingerprint, ...body }, timeoutMs);

/*
 * Hilfsbefehle (cmx-instance, cmx-backup, cmx-dns-check, cmx-wp) aktuell halten – Reiny 23.12.2026: nicht nach jedem
 * CMX-Update „Erneut vorbereiten“. Vor jedem Auftrag an einen Hosting-Server prüft CMX, ob dort die Skripte dieser
 * Version liegen (Merker je Server im Speicher, nach einem Neustart von CMX einmal neu), und spielt sie sonst nach.
 * Klappt das nicht (z. B. altes Termix-Plugin), läuft der Auftrag mit den vorhandenen Skripten weiter.
 */
export const HELPER_FILES = ['cmx-instance', 'cmx-backup', 'cmx-dns-check', 'cmx-wp'] as const;
const helpersOnServer = new Map<string, string>();
export const helperSyncState = helpersOnServer;
const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');
function helperFiles() {
  const files = HELPER_FILES.map((f) => [f, hostingFile(f)] as const);
  const h = createHash('sha256');
  for (const [f, c] of files) h.update(f).update('\0').update(c);
  return { files, hash: h.digest('hex') };
}
export type HostingCall = <R>(path: string, body: Record<string, unknown>, timeoutMs: number) => Promise<R>;
export async function ensureHostingHelpers(call: HostingCall, serverId: string): Promise<{ state: 'current' | 'updated' | 'failed'; count: number }> {
  let cur: ReturnType<typeof helperFiles>;
  try {
    cur = helperFiles();
  } catch {
    return { state: 'failed', count: 0 };
  }
  if (helpersOnServer.get(serverId) === cur.hash) return { state: 'current', count: 0 };
  try {
    for (const [f, c] of cur.files) {
      const r = await call<{ sha256: string }>('/hosting/upload', { file: f, content: c.toString('base64') }, 60_000);
      if (r.sha256 !== sha256(c)) return { state: 'failed', count: 0 };
    }
    const r = await call<Job>('/hosting/job', { action: 'helpers' }, 60_000);
    const m = /CMX_HELPERS_OK (\d+)/.exec(r.stdout ?? '');
    if (r.exit_code !== 0 || !m) return { state: 'failed', count: 0 };
    helpersOnServer.set(serverId, cur.hash);
    const count = Number(m[1]);
    return { state: count > 0 ? 'updated' : 'current', count };
  } catch {
    return { state: 'failed', count: 0 };
  }
}
/** Schritt im Lauf: nur melden, wenn etwas nachgespielt wurde oder es nicht klappte */
async function helpersStep(db: Db, runId: string, call: HostingCall, serverId: string) {
  const r = await ensureHostingHelpers(call, serverId);
  if (r.state === 'updated') await setStep(db, runId, { step: 'helpers', state: 'ok', msg: `Skripte auf dem Server aktualisiert (${r.count})` });
  if (r.state === 'failed') await setStep(db, runId, { step: 'helpers', state: 'warn', msg: 'Skripte auf dem Server nicht aktualisiert, Auftrag läuft mit dem vorhandenen Stand.' });
}

/* -------------------------------------------------------------------------------------------- Server vorbereiten */
interface ServerRow {
  id: string;
  name: string;
  hostname: string;
  ip_address: string | null;
  ssh_port: number;
  ssh_user: string;
  external?: boolean;
  access_fingerprint: string | null;
}

/** Protokoll aus den Schritten als Textdatei in Dateien, dem Server zugeordnet */
async function storeProtocol(db: Db, config: ServerConfig, actor: Actor, server: ServerRow, run: HostingRun | null, extra: string) {
  if (!run) return;
  const lines = [
    `CMX One – Setup-Protokoll ${server.name}`,
    `Lauf ${run.id}, Start ${run.startedAt}, Ende ${new Date().toISOString()}`,
    `Zustand: ${run.state}${run.error ? ` (${run.error})` : ''}`,
    '',
    ...run.steps.map((s) => `[${s.state.toUpperCase().padEnd(4)}] ${s.step.padEnd(14)} ${s.msg}`),
    '',
    extra,
  ];
  const content = Buffer.from(lines.join('\n') + '\n');
  const key = randomUUID();
  const path = objectPath(config.storageDir, key);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, { mode: 0o600, flag: 'wx' });
  const stamp = `${zoneDay()} ${zoneTime().replace(':', '-')}`;
  await withTx(db, async (tx) => {
    await insertFile(tx, actor, {
      name: `Setup-Protokoll ${server.name.replace(/[\\/:*?"<>|]/g, '-')} ${stamp}.txt`,
      mime: 'text/plain',
      size: content.length,
      sha256: createHash('sha256').update(content).digest(),
      key,
      area: 'files',
      folderId: null,
      links: [`server:${server.id}`],
      summary: `Setup-Protokoll für ${server.name} abgelegt`,
    });
  });
}

async function runBootstrap(db: Db, config: ServerConfig, cfg: TermixConfig, actor: Actor, server: ServerRow, hostId: number, fingerprint: string, runId: string) {
  const fail = async (step: string, msg: string) => {
    await setStep(db, runId, { step, state: 'fail', msg });
    await finishRun(db, runId, 'fail', msg);
    await db.query("UPDATE server_hosting SET state = 'failed', updated_at = now() WHERE server_id = $1", [server.id]);
  };
  try {
    // 3. Skripte übertragen (Prüfsumme muss übereinstimmen)
    await setStep(db, runId, { step: 'upload', state: 'running', msg: 'Skripte übertragen' });
    for (const f of HOSTING_FILES) {
      const content = hostingFile(f);
      const r = await plugin<{ sha256: string }>(cfg, '/hosting/upload', { host_id: hostId, fingerprint, file: f, content: content.toString('base64') });
      if (r.sha256 !== createHash('sha256').update(content).digest('hex')) return await fail('upload', `Prüfsumme von ${f} stimmt nicht.`);
    }
    await setStep(db, runId, { step: 'upload', state: 'ok', msg: 'Skripte übertragen' });
    const hostname = DOMAIN_RE.test(server.hostname) ? server.hostname : hostingDomain(server.name)!;
    const started = await job(cfg, hostId, fingerprint, { action: 'bootstrap', name: server.name, hostname, monitor: [...config.hostingMonitor, `SERVER_TIMEZONE=${regionTimeZone()}`] });
    if (started.exit_code !== 0 || !started.job) return await fail('upload', 'Bootstrap liess sich nicht starten.');
    const res = await follow(db, cfg, hostId, fingerprint, runId, started.job);
    if (res.code !== 0) return await finishRun(db, runId, 'fail', 'Bootstrap mit Fehler beendet.').then(() => db.query("UPDATE server_hosting SET state = 'failed', updated_at = now() WHERE server_id = $1", [server.id]));

    // 4. NetBird (Regel 96): ab jetzt über die NetBird-IP verbinden; klappt das nicht, bleibt alles wie bisher (SSH öffentlich)
    const st0 = parseState((await job(cfg, hostId, fingerprint, { action: 'state' }, 30_000).catch(() => ({ stdout: '' }))).stdout);
    const vpnBefore = await vpnIpOf(db, server.id);
    if (st0?.vpnIp && st0.vpnIp !== vpnBefore) {
      await setStep(db, runId, { step: 'vpn_switch', state: 'running', msg: `Verbindung über NetBird (${st0.vpnIp}) prüfen` });
      await db.query("UPDATE server_hosting SET vpn_ip = $2, vpn_net = nullif($3, ''), updated_at = now() WHERE server_id = $1", [server.id, st0.vpnIp, vpnNet()]);
      let viaVpn = false;
      try {
        await syncServer(db, cfg, { ...server, ssh_user: ADMIN_USER });
        const t = await job(cfg, hostId, fingerprint, { action: 'test' }, 30_000);
        viaVpn = t.exit_code === 0 && t.stdout.includes('CMX_SUDO_OK');
      } catch {
        viaVpn = false;
      }
      if (viaVpn) {
        await setStep(db, runId, { step: 'vpn_switch', state: 'ok', msg: `CMX verbindet sich über NetBird (${st0.vpnIp})` });
      } else {
        await db.query('UPDATE server_hosting SET vpn_ip = $2, updated_at = now() WHERE server_id = $1', [server.id, vpnBefore]);
        await syncServer(db, cfg, { ...server, ssh_user: ADMIN_USER }).catch(() => undefined);
        await setStep(db, runId, { step: 'vpn_switch', state: 'warn', msg: 'Über NetBird nicht erreichbar; SSH bleibt wie bisher.' });
      }
    }

    // 5. Aussperr-Schutz: zweite, neue Verbindung als cloudmeister mit Schlüssel und sudo
    await setStep(db, runId, { step: 'lockout_test', state: 'running', msg: `Anmeldung als ${ADMIN_USER} mit Schlüssel und sudo prüfen` });
    let okSudo = false;
    try {
      const t = await job(cfg, hostId, fingerprint, { action: 'test' }, 30_000);
      okSudo = t.exit_code === 0 && t.stdout.includes('CMX_SUDO_OK');
    } catch {
      okSudo = false;
    }
    if (!okSudo) {
      await setStep(db, runId, { step: 'ssh_harden', state: 'fail', msg: 'Nicht gehärtet: Kennwort-Login bleibt aktiv.' });
      return await fail('lockout_test', `Anmeldung als ${ADMIN_USER} mit Schlüssel oder sudo fehlgeschlagen.`);
    }
    await setStep(db, runId, { step: 'lockout_test', state: 'ok', msg: `${ADMIN_USER} mit Schlüssel und sudo bestätigt` });
    const h = await job(cfg, hostId, fingerprint, { action: 'harden' }, 120_000);
    for (const s of parseLines(h.stdout).steps) if (s.step !== 'done') await setStep(db, runId, s);
    if (h.exit_code !== 0) return await fail('ssh_harden', parseLines(h.stdout).steps.find((s) => s.state === 'fail')?.msg || 'SSH-Härtung fehlgeschlagen; Kennwort-Login bleibt aktiv.');

    // 6. state.json lesen und speichern
    await setStep(db, runId, { step: 'state_read', state: 'running', msg: 'state.json lesen' });
    const st = await job(cfg, hostId, fingerprint, { action: 'state' }, 30_000);
    const state = parseState(st.stdout);
    if (!state) return await fail('state_read', '/srv/cmx/state.json fehlt oder ist ungültig.');
    await withTx(db, async (tx) => {
      await tx.query("UPDATE server_hosting SET state = 'ready', os = $2, bootstrap_version = $3, ready_at = now(), updated_at = now() WHERE server_id = $1", [server.id, state.os, state.version]);
      await tx.query('DELETE FROM server_capability WHERE server_id = $1', [server.id]);
      for (const c of state.capabilities) await tx.query('INSERT INTO server_capability (server_id, capability) VALUES ($1, $2)', [server.id, c]);
      // ab jetzt verbindet sich alles als cloudmeister; fertig eingerichtet = Status „Aktiv“ (Reiny 21.12.2026)
      await tx.query("UPDATE server SET ssh_user = $2, os = CASE WHEN os = '' THEN $3 ELSE os END, status = 'active', version = version + 1, updated_at = now() WHERE id = $1", [server.id, ADMIN_USER, state.os]);
      await audit(tx, actor, 'server', server.id, 'update', `Server vorbereitet (Bootstrap ${state.version}, ${state.capabilities.join(', ') || 'keine Fähigkeiten'})`);
    });
    await setStep(db, runId, { step: 'state_read', state: 'ok', msg: `Bereit: ${state.capabilities.join(', ')}` });
    await syncServer(db, cfg, { ...server, ssh_user: ADMIN_USER }).catch(() => undefined);
    await finishRun(db, runId, 'ok', null);
    // der Bootstrap hat die Hilfsbefehle eben installiert
    try {
      helpersOnServer.set(server.id, helperFiles().hash);
    } catch {
      /* Skript fehlt: beim nächsten Auftrag neu versuchen */
    }
    // Kachel „Sicherheit“ gleich mit dem neuen Stand (CrowdSec, WAF, GeoIP, Wazuh) füllen statt bis zur nächsten Stunde
    await enqueueServerJob(db, server.id, 'security_status', { actorId: actor.user.id }).catch(() => undefined);
  } catch (e) {
    await fail('error', pluginText(e)).catch(() => undefined);
  } finally {
    active.delete(runId);
    const run = await runOf(db, 'server_id', server.id, ['bootstrap']).catch(() => null);
    await storeProtocol(db, config, actor, server, run, `Host-Schlüssel ${fingerprint}`).catch(() => undefined);
  }
}

const DNS_STATUS: DnsStatus[] = ['ok', 'teilweise', 'falsch', 'fehlt', 'fehler'];
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const HOST = /^[a-z0-9.-]{1,253}$/i;
const ips = (x: unknown) => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string' && IPV4.test(v)).slice(0, 20) : []);
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.round(x) : null);
/** Ausgabe von „cmx-instance dns“ prüfen und auf den Vertrag abbilden (nichts ungeprüft durchreichen) */
export function parseDns(x: Record<string, unknown>): InstanceDns | null {
  if (x.ok !== true || typeof x.domain !== 'string' || !Array.isArray(x.checks)) return null;
  const st = (v: unknown): DnsStatus => (DNS_STATUS.includes(v as DnsStatus) ? (v as DnsStatus) : 'fehler');
  const checks: DnsCheck[] = x.checks.filter(isRecord).slice(0, 11).map((c) => ({
    domain: typeof c.domain === 'string' && HOST.test(c.domain) ? c.domain : '',
    expected: typeof c.expected === 'string' && IPV4.test(c.expected) ? c.expected : '',
    status: st(c.status),
    zone: typeof c.zone === 'string' && HOST.test(c.zone) ? c.zone : '',
    ttl: num(c.ttl) ?? 0,
    authoritative: (Array.isArray(c.authoritative) ? c.authoritative : []).filter(isRecord).slice(0, 13).map((a) => ({
      ns: typeof a.ns === 'string' && HOST.test(a.ns) ? a.ns : '',
      ip: typeof a.ip === 'string' && IPV4.test(a.ip) ? a.ip : '',
      a: ips(a.a),
      cname: typeof a.cname === 'string' && HOST.test(a.cname) ? a.cname : null,
      ok: a.ok === true,
      ...(typeof a.note === 'string' ? { note: a.note.slice(0, 120) } : {}),
    })),
    public: (Array.isArray(c.public) ? c.public : []).filter(isRecord).slice(0, 5).map((p) => ({
      resolver: typeof p.resolver === 'string' && IPV4.test(p.resolver) ? p.resolver : '',
      a: ips(p.a),
      ttlRest: num(p.ttl_rest),
    })),
  }));
  return { domain: x.domain, expected: typeof x.expected === 'string' && IPV4.test(x.expected) ? x.expected : '', status: st(x.status), checks, checkedAt: new Date().toISOString() };
}

export function parseState(text: string): { version: string; os: string; capabilities: string[]; vpnIp: string | null } | null {
  let x: unknown;
  try {
    x = JSON.parse(text.trim());
  } catch {
    return null;
  }
  if (!isRecord(x) || typeof x.bootstrap_version !== 'string' || !/^[0-9A-Za-z.+-]{1,32}$/.test(x.bootstrap_version) || !Array.isArray(x.capabilities)) return null;
  const caps = x.capabilities.filter((c): c is string => typeof c === 'string' && /^[a-z0-9-]{1,40}$/.test(c));
  // NetBird-IP (Bootstrap ab 1.2.0): nur 100.64.0.0/10
  const vpn = typeof x.vpn_ip === 'string' ? /^100\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(x.vpn_ip) : null;
  const vpnIp = vpn && Number(vpn[1]) >= 64 && Number(vpn[1]) <= 127 && Number(vpn[2]) <= 255 && Number(vpn[3]) <= 255 ? x.vpn_ip as string : null;
  return { version: x.bootstrap_version, os: typeof x.os === 'string' ? x.os.slice(0, 80) : '', capabilities: [...new Set(caps)], vpnIp };
}

/* -------------------------------------------------------------------------------------------- Instanzaufträge */
interface InstanceRow {
  id: string;
  server_id: string | null;
  domain: string;
  application: string;
}

/**
 * Uptime Kuma (Wunsch Reiny 20.12.2026): Live-Domain jeder Website automatisch überwachen, beim Entfernen wieder
 * löschen. Stage bekommt keinen Monitor. Fehler halten den Auftrag nicht auf, sie stehen im Verlauf der Instanz.
 */
async function kumaSync(db: Db, actor: Actor, inst: InstanceRow, kumaUrl: string | null, op: 'ensure' | 'remove') {
  if (!kumaUrl) return;
  try {
    if (op === 'ensure') {
      const r = await kumaEnsureWebsite(kumaUrl, inst.domain);
      if (r.created) await audit(db, actor, 'instance', inst.id, 'update', `Uptimes: Monitor für https://${inst.domain}/ angelegt`);
    } else {
      const r = await kumaRemoveWebsite(kumaUrl, inst.domain);
      if (r.removed) await audit(db, actor, 'instance', inst.id, 'update', `Uptimes: Monitor für ${inst.domain} entfernt`);
    }
  } catch (e) {
    await audit(db, actor, 'instance', inst.id, 'update', `Uptimes: ${(e as Error).message}`.slice(0, 300)).catch(() => undefined);
  }
}

/** WordPress fertig einrichten nach dem Anlegen bzw. dem ersten Livegang (20.12.2026); null = nicht WordPress */
type WpFollowUp = { config: ServerConfig; choice: WpSetupChoice } | null;

/** Zusätze zum Auftrag beim Exportieren und Importieren einer Website (Regel 134) */
export interface RunHooks {
  /** Angaben zur Übertragung zwischen Hosting-Server und CMX, nur an das Termix-Plugin */
  transfer?: Record<string, string>;
  before?: (onStep: (s: HostingStep) => Promise<void>) => Promise<void>;
  after?: (onStep: (s: HostingStep) => Promise<void>) => Promise<void>;
  done?: (error: string | null) => Promise<void>;
}

async function runInstanceJob(db: Db, cfg: TermixConfig, actor: Actor, inst: InstanceRow, hostId: number, fingerprint: string, runId: string, body: Record<string, unknown>, kumaUrl: string | null = null, wp: WpFollowUp = null, appConfig: ServerConfig | null = null, hooks: RunHooks = {}) {
  let failed: string | null = 'Unterbrochen.';
  try {
    if (inst.server_id) await helpersStep(db, runId, (path, b, t) => plugin(cfg, path, { host_id: hostId, fingerprint, ...b }, t), inst.server_id);
    const onStep = (x: HostingStep) => setStep(db, runId, x);
    await hooks.before?.(onStep);
    // WordPress: Zugangsdaten und Angaben zuerst, der Server installiert damit, bevor die Website online geht (23.12.2026)
    const wpCreate = wp && body.type === 'wordpress' && body.action === 'create' ? wp : null;
    const setup = wpCreate ? await wpSetupForCreate(db, wpCreate.config, actor, inst, typeof body.stage === 'string' ? body.stage : null, wpCreate.choice, onStep) : null;
    const started = await job(cfg, hostId, fingerprint, { ...body, ...(setup ? { setup } : {}), ...(hooks.transfer ? { transfer: hooks.transfer } : {}) });
    if (started.exit_code !== 0 || !started.job) throw new ApiError('unavailable', 'Auftrag liess sich nicht starten.');
    const adminStates = new Set<string>();
    const res = await follow(db, cfg, hostId, fingerprint, runId, started.job, (x) => void (x.step === 'admin' && adminStates.add(x.state)));
    if (wpCreate) await wpAdminResult(db, actor, inst.id, adminStates);
    let ok = res.code === 0 && res.result?.ok === true;
    let error = ok ? null : typeof res.result?.error === 'string' ? res.result.error : 'Auftrag mit Fehler beendet.';
    if (ok && wp && body.type === 'wordpress' && (body.action === 'create' || (body.action === 'promote' && res.result?.first === true))) {
      // Instanzdaten zuerst nachziehen (Stage/Live), dann im selben Lauf fertig einrichten – Schritte erscheinen im Lauf
      if (body.action === 'promote') await db.query('UPDATE instance_stage SET live_at = coalesce(live_at, now()) WHERE instance_id = $1', [inst.id]);
      try {
        if (body.action === 'create') await wpSetupAfterCreate(db, wp.config, actor, inst.id, wp.choice, onStep);
        else await wpSetupAfterFirstLive(db, wp.config, actor, inst.id, onStep);
      } catch (e) {
        ok = false;
        error = `WordPress läuft, ist aber nicht fertig eingerichtet: ${e instanceof ApiError ? e.message : 'Fehler beim Einrichten.'}`;
        await setStep(db, runId, { step: 'setup', state: 'fail', msg: error }).catch(() => undefined);
      }
    }
    if (ok && hooks.after) {
      try {
        await hooks.after(onStep);
      } catch (e) {
        ok = false;
        error = e instanceof Error ? e.message.slice(0, 500) : 'Fehler beim Abschliessen.';
        await setStep(db, runId, { step: 'finish', state: 'fail', msg: error }).catch(() => undefined);
      }
    }
    failed = error;
    await finishRun(db, runId, ok ? 'ok' : 'fail', error);
    if (!ok && res.result?.state === 'wartet-auf-dns') await db.query('UPDATE hosting_run SET waiting_dns = true WHERE id = $1', [runId]);
    if (ok && body.action === 'create') {
      // mit Temp-Domain und noch nicht live: „Website öffnen“ zeigt auf Stage
      const onStage = typeof body.stage === 'string' && res.result?.live === false;
      await db.query("UPDATE instance SET status = 'active', url = $2, install_path = $3, updated_at = now() WHERE id = $1", [inst.id, `https://${onStage ? body.stage : inst.domain}`, `/srv/cmx/${body.type}/${inst.domain}`]);
      if (!onStage && typeof body.stage === 'string') await db.query('UPDATE instance_stage SET live_at = coalesce(live_at, now()) WHERE instance_id = $1', [inst.id]);
      // bestehende Website auf dem Server (z. B. nach einer Neuinstallation von CMX) wird übernommen, nicht neu angelegt
      const what = res.result?.existing === true ? 'Bestehende Instanz auf dem Server übernommen' : 'Instanz auf dem Server angelegt';
      await audit(db, actor, 'instance', inst.id, 'update', `${what} (${body.type}, ${onStage ? `Temp-Domain ${String(body.stage)}` : inst.domain})`);
      if (!onStage) await kumaSync(db, actor, inst, kumaUrl, 'ensure');
    }
    if (ok && body.action === 'promote') {
      await db.query("UPDATE instance SET status = 'active', url = $2, updated_at = now() WHERE id = $1", [inst.id, `https://${inst.domain}`]);
      await db.query('UPDATE instance_stage SET live_at = coalesce(live_at, now()) WHERE instance_id = $1', [inst.id]);
      await audit(db, actor, 'instance', inst.id, 'update', `Stage auf Live übernommen (${inst.domain}, ${String(res.result?.release ?? '').slice(0, 100)})`);
      await kumaSync(db, actor, inst, kumaUrl, 'ensure');
    }
    if (ok && body.action === 'remove') {
      await db.query("UPDATE instance SET status = 'unknown', install_path = '', updated_at = now() WHERE id = $1", [inst.id]);
      await db.query('DELETE FROM instance_removal_request WHERE instance_id = $1', [inst.id]);
      await audit(db, actor, 'instance', inst.id, 'update', `Instanz vom Server entfernt (Backup: ${String(res.result?.backup ?? '').slice(0, 300)})`);
      await db.query('DELETE FROM instance_stage WHERE instance_id = $1', [inst.id]);
      // mit der Website ist auch das Zählskript weg; die bisherigen Zahlen bleiben in Umami (Regel 153)
      await db.query('UPDATE website_stats SET installed = false, checked_at = NULL, error = NULL WHERE instance_id = $1', [inst.id]);
      await kumaSync(db, actor, inst, kumaUrl, 'remove');
      if (wp) {
        await db.query('UPDATE wp_site SET oidc = false WHERE instance_id = $1', [inst.id]);
        await wpRemoveMailbox(wp.config, inst.domain).then(
          (gone) => (gone ? audit(db, actor, 'instance', inst.id, 'update', 'Absender-Postfach der Website in Stalwart gelöscht') : undefined),
          (e) => audit(db, actor, 'instance', inst.id, 'update', `Absender-Postfach nicht gelöscht: ${(e as Error).message}`.slice(0, 300)),
        );
      }
      // SMTP pro Instanz (Regel 91): Absender-Postfach in Stalwart löschen und die gespeicherten Zugangsdaten entfernen
      if (appConfig) {
        await removeFormMailbox(db, appConfig, inst.id).then(
          (gone) => (gone ? audit(db, actor, 'instance', inst.id, 'update', `Absender-Postfach ${gone} gelöscht`) : undefined),
          (e) => audit(db, actor, 'instance', inst.id, 'update', `Absender-Postfach nicht gelöscht: ${(e as Error).message}`.slice(0, 300)),
        );
      }
    }
    if (ok && body.action === 'restore') await audit(db, actor, 'instance', inst.id, 'update', `Website auf einen früheren Stand zurückgesetzt (${inst.domain})`);
    if (ok && body.action === 'rollback') await audit(db, actor, 'instance', inst.id, 'update', `Rollback auf ${String(res.result?.release ?? '').slice(0, 100)}${body.content ? ' mit Inhalten der Seiten' : ''}`);
    if (ok && body.action === 'deploy') await audit(db, actor, 'instance', inst.id, 'update', `Ausgeliefert: ${String(res.result?.release ?? '').slice(0, 100)}`);
  } catch (e) {
    failed = pluginText(e);
    await setStep(db, runId, { step: 'error', state: 'fail', msg: failed }).catch(() => undefined);
    await finishRun(db, runId, 'fail', failed).catch(() => undefined);
  } finally {
    await hooks.done?.(failed).catch(() => undefined);
    active.delete(runId);
  }
}

/** für „Website exportieren“ und „Website importieren“ (routes/site-transfer.ts) */
export interface HostingOps {
  /** „Server vorbereiten“ (auch System → VPN: Website-Server aufnehmen) */
  prepare(actor: Actor, serverId: string, input: unknown): Promise<ServerPrepareResult>;
  /** prüft Server, Typ und Domain, ohne etwas zu ändern */
  target(i: InstanceRow): Promise<{ s: ServerRow; type: string }>;
  provision(actor: Actor, keys: KeyRing, instanceId: string, x: { aliases: string[]; php?: string; wpChoice: WpSetupChoice }): Promise<InstanceHosting>;
  startExport(actor: Actor, instanceId: string, hooks: RunHooks): Promise<void>;
  /** früheren Stand aus dem Speicher einspielen (Regel 186) */
  startRestore(actor: Actor, instanceId: string, hooks: RunHooks): Promise<void>;
  /** Zählskript der Besucherstatistik einbauen, null = entfernen (Regel 153) */
  stats(instanceId: string, on: { script: string; website: string } | null): Promise<void>;
}

/** dieselben Abläufe für Hintergrundaufgaben, ohne Routen */
export const hostingOps = (deps: AppDeps): HostingOps => registerHostingRoutes(new Router(), deps);

/* -------------------------------------------------------------------------------------------- Routen */
export function registerHostingRoutes(r: Router, { db, config }: AppDeps): HostingOps {
  async function serverRow(id: string): Promise<ServerRow> {
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Server nicht gefunden.');
    const s = (await db.query('SELECT id, name, hostname, host(ip_address) AS ip_address, ssh_port, ssh_user, access_fingerprint, external FROM server WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
    if (!s) throw new ApiError('not_found', 'Server nicht gefunden.');
    return s;
  }
  async function hostingOf(serverId: string): Promise<ServerHosting> {
    const s = await serverRow(serverId);
    const h = (await db.query('SELECT state, host(ipv6_address) AS ipv6, os, bootstrap_version FROM server_hosting WHERE server_id = $1', [serverId])).rows[0];
    const run = await runOf(db, 'server_id', serverId, ['bootstrap']);
    const h2 = run ? (await db.query('SELECT state FROM server_hosting WHERE server_id = $1', [serverId])).rows[0] : h;
    const caps = (await db.query('SELECT capability FROM server_capability WHERE server_id = $1 ORDER BY capability', [serverId])).rows.map((x) => x.capability as string);
    return {
      configured: !!(config.termix?.credentialId && config.termix.publicKey),
      state: (h2?.state ?? 'none') as ServerHosting['state'],
      ipv6: h?.ipv6 ?? '',
      os: h?.os ?? null,
      bootstrapVersion: h?.bootstrap_version ?? null,
      capabilities: caps,
      fingerprint: s.access_fingerprint,
      run,
    };
  }

  r.get('/api/v1/servers/:id/hosting', async (req) => {
    requirePerm(actorOf(req), 'servers.read');
    return hostingOf(req.params.id!);
  });

  async function prepare(actor: Actor, serverId: string, b: unknown): Promise<ServerPrepareResult> {
    requireAdmin(actor, 'servers.write');
    const cfg = termixOf(config);
    const server = await serverRow(serverId);
    if (!isRecord(b) || Object.keys(b).some((k) => !['ipv6', 'username', 'password', 'publicKeys', 'fingerprint'].includes(k))) throw new ApiError('validation', 'Ungültige Angaben.');
    const input: ServerPrepareInput = {
      // nur IPv4 (Entscheid des Inhabers): eine IPv6 wird nicht mehr angenommen
      ipv6: '',
      username: typeof b.username === 'string' ? b.username.trim() : '',
      password: typeof b.password === 'string' ? b.password : '',
      publicKeys: typeof b.publicKeys === 'string' ? b.publicKeys : '',
      fingerprint: typeof b.fingerprint === 'string' ? b.fingerprint : undefined,
    };
    // Erstanmeldung mit Kennwort nur, solange der CMX-Schlüssel noch nicht bestätigt eingetragen ist. Bestehender Hosting-Server
    // nach einer Neuinstallation von CMX (Regel 87): Kennwort-Login ist dort abgeschaltet; ist der CMX-Zugang geprüft
    // (Schlüssel beim SSH-Benutzer eingetragen, Host-Schlüssel bestätigt), läuft „Server vorbereiten“ mit dem Schlüssel.
    const known =
      !!server.access_fingerprint ||
      (await db.query("SELECT 1 FROM hosting_run_step s JOIN hosting_run r ON r.id = s.run_id WHERE r.server_id = $1 AND s.step = 'keys' AND s.state = 'ok' LIMIT 1", [server.id])).rowCount! > 0;
    if (server.external) throw new ApiError('validation', 'Externer Server: CMX One hat hier keinen Zugang.');
    const firstLogin = !known || !!input.password;
    const issues = prepareIssues({ name: server.name, ipAddress: server.ip_address ?? '' }, input, !known);
    if (issues.length) throw new ApiError('validation', issues[0]!.message, issues.map((i) => ({ field: i.field, message: i.message })));
    if (input.fingerprint !== undefined && !FP_RE.test(input.fingerprint)) throw new ApiError('validation', 'Ungültiger Fingerabdruck.');
    const keys = parsePublicKeys(input.publicKeys).keys;
    if (!keys.includes(cfg.publicKey!)) keys.push(cfg.publicKey!);
    // bereits bestätigter Schlüssel gilt; ein abweichender bestätigter Wert wird nicht still übernommen
    if (server.access_fingerprint && input.fingerprint && input.fingerprint !== server.access_fingerprint) throw new ApiError('conflict', REASON_TEXT.host_key_changed!);
    const expected = server.access_fingerprint ?? input.fingerprint ?? null;

    await db.query(
      `INSERT INTO server_hosting (server_id, ipv6_address) VALUES ($1, NULLIF($2, '')::inet)
       ON CONFLICT (server_id) DO UPDATE SET ipv6_address = NULLIF($2, '')::inet, updated_at = now()`,
      [server.id, input.ipv6 ?? ''],
    );
    // Termix-Eintrag (Ordner nach „Domain · Typ“); Benutzer der Erstanmeldung
    const hostId = await syncServer(db, cfg, { ...server, ssh_user: server.ssh_user || input.username });

    let fingerprint = expected;
    if (firstLogin) {
      let res: { state: 'ok' | 'confirm'; fingerprint: string | null };
      try {
        res = await plugin(cfg, '/hosting/keys', { host_id: hostId, fingerprint: expected, username: input.username, password: input.password, keys }, 90_000);
      } finally {
        input.password = '';
      }
      if (res.state === 'confirm') {
        if (!res.fingerprint || !FP_RE.test(res.fingerprint)) throw new ApiError('unavailable', 'Termix lieferte keinen gültigen Fingerabdruck.');
        return { state: 'confirm', fingerprint: res.fingerprint };
      }
      fingerprint = expected;
    }
    if (!fingerprint) throw new ApiError('validation', 'Host-Schlüssel ist noch nicht bestätigt.');
    if (!server.access_fingerprint) await db.query('UPDATE server SET access_fingerprint = $2, access_verified_at = now() WHERE id = $1', [server.id, fingerprint]);

    const runId = await startRun(db, actor, server.id, null, 'bootstrap', server.name);
    await db.query("UPDATE server_hosting SET state = 'running', updated_at = now() WHERE server_id = $1", [server.id]);
    await setStep(db, runId, { step: 'connect', state: 'ok', msg: `Host-Schlüssel ${fingerprint} bestätigt` });
    await setStep(db, runId, { step: 'keys', state: 'ok', msg: firstLogin ? `${keys.length} Schlüssel eingetragen (${input.username}, ${ADMIN_USER})` : 'Schlüssel bereits eingetragen' });
    await audit(db, actor, 'server', server.id, 'update', `Server vorbereiten gestartet (Host-Schlüssel ${fingerprint})`);
    void runBootstrap(db, config, cfg, actor, { ...server, access_fingerprint: fingerprint }, hostId, fingerprint, runId);
    return { state: 'started', hosting: await hostingOf(server.id) };
  }
  r.post('/api/v1/servers/:id/hosting/prepare', async (req) => prepare(actorOf(req), req.params.id!, await req.body()), { stepUp: true });

  r.get('/api/v1/hosting/servers', async (req): Promise<HostingServerOption[]> => {
    requirePerm(actorOf(req), 'servers.read');
    const type = capabilityOf(req.query.get('type') ?? '');
    if (!/^[a-z0-9-]{1,40}$/.test(type)) return [];
    const rows = await db.query(
      `SELECT s.id, s.name FROM server s JOIN server_hosting h ON h.server_id = s.id AND h.state = 'ready'
        JOIN server_capability c ON c.server_id = s.id AND c.capability = $1
       WHERE s.deleted_at IS NULL ORDER BY s.name`,
      [type],
    );
    return rows.rows.map((x) => ({ id: x.id, name: x.name }));
  });

  /* Instanzen */
  async function instanceRow(id: string): Promise<InstanceRow> {
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Instanz nicht gefunden.');
    const i = (await db.query('SELECT id, server_id, domain, application FROM instance WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
    if (!i) throw new ApiError('not_found', 'Instanz nicht gefunden.');
    return i;
  }
  async function instanceHosting(id: string): Promise<InstanceHosting> {
    const i = await instanceRow(id);
    const ready = i.server_id ? !!(await db.query("SELECT 1 FROM server_hosting WHERE server_id = $1 AND state = 'ready'", [i.server_id])).rowCount : false;
    const req = (await db.query('SELECT requested_at FROM instance_removal_request WHERE instance_id = $1', [id])).rows[0];
    const st = (await db.query('SELECT stage_domain, live_at FROM instance_stage WHERE instance_id = $1', [id])).rows[0];
    // WordPress: zurücknehmen lässt sich nur, was CMX aus dem Repo ausgeliefert hat (mindestens zwei Fassungen)
    const rollback = capabilityOf(i.application) === 'astro' || (await db.query("SELECT count(DISTINCT d.commit) > 1 AS yes FROM website_deploy d JOIN website w ON w.instance_id = d.instance_id AND w.kind = 'wordpress' WHERE d.instance_id = $1 AND d.state = 'succeeded'", [id])).rows[0].yes === true;
    return { serverReady: ready, run: await runOf(db, 'instance_id', id), removalRequestedAt: iso(req?.requested_at), stageDomain: st?.stage_domain ?? null, liveAt: iso(st?.live_at), rollback };
  }
  /** Server bereit, Typ in den capabilities, Host-Schlüssel bestätigt */
  async function target(i: InstanceRow) {
    const cfg = termixOf(config);
    if (!i.server_id) throw new ApiError('validation', 'Zuerst einen Server wählen.', [{ field: 'serverId', message: 'Server wählen.' }]);
    if (!DOMAIN_RE.test(i.domain)) throw new ApiError('validation', 'Gültige Domain eingeben, z. B. kunde.ch.', [{ field: 'domain', message: 'Gültige Domain.' }]);
    const type = capabilityOf(i.application);
    if (!['astro', 'wordpress'].includes(type)) throw new ApiError('validation', 'Typ Astro oder WordPress wählen.', [{ field: 'application', message: 'Astro oder WordPress.' }]);
    const s = await serverRow(i.server_id);
    const ok = (await db.query("SELECT 1 FROM server_hosting h JOIN server_capability c ON c.server_id = h.server_id AND c.capability = $2 WHERE h.server_id = $1 AND h.state = 'ready'", [s.id, type])).rowCount;
    if (!ok) throw new ApiError('validation', `Der Server ist nicht bereit für ${i.application}.`, [{ field: 'serverId', message: 'Server nicht bereit.' }]);
    if (!s.access_fingerprint) throw new ApiError('validation', 'Host-Schlüssel des Servers ist nicht bestätigt.');
    const hostId = await termixHostId(db, cfg, s);
    return { cfg, s, type, hostId, fingerprint: s.access_fingerprint };
  }
  /** weitere Domains einer Website (Shop → Websites) als Aliase der Live-Domain */
  async function websiteAliases(i: InstanceRow): Promise<string[]> {
    const rows = (await db.query('SELECT domain FROM website_domain WHERE instance_id = $1 ORDER BY position', [i.id])).rows;
    return rows.map((r) => r.domain as string).filter((d) => d !== i.domain && DOMAIN_RE.test(d)).slice(0, 10);
  }
  /**
   * Temp-Domain (Entscheid 20.12.2026, Astro und WordPress): neue Instanz → <domain-mit-bindestrichen>.<Domain des Servers>.
   * Schon früher ohne Stage angelegte Instanzen bleiben ohne Stage.
   */
  async function stageFor(i: InstanceRow, type: string, s: ServerRow): Promise<string | null> {
    if (type !== 'astro' && type !== 'wordpress') return null;
    const cur = (await db.query('SELECT stage_domain FROM instance_stage WHERE instance_id = $1', [i.id])).rows[0];
    if (cur) return cur.stage_domain as string;
    // schon ohne Stage angelegt (und nicht wieder entfernt): bleibt ohne Stage
    const last = (await db.query("SELECT kind FROM hosting_run WHERE instance_id = $1 AND kind IN ('create','remove') AND state = 'ok' ORDER BY started_at DESC LIMIT 1", [i.id])).rows[0];
    if (last?.kind === 'create') return null;
    const serverDomain = hostingDomain(s.name) ?? (DOMAIN_RE.test(s.hostname) ? s.hostname : null);
    const stage = serverDomain ? stageDomainFor(i.domain, serverDomain) : null;
    if (!stage || stage === i.domain || !DOMAIN_RE.test(stage)) throw new ApiError('validation', 'Für die Temp-Domain braucht der Server einen Namen nach „Domain · Hosting“ (z. B. blumio.ch · Hosting).', [{ field: 'serverId', message: 'Server-Name ohne Domain.' }]);
    try {
      await db.query('INSERT INTO instance_stage (instance_id, stage_domain) VALUES ($1, $2)', [i.id, stage]);
    } catch (e) {
      if ((e as { code?: string }).code === '23505') throw new ApiError('validation', `Die Temp-Domain ${stage} gehört schon zu einer anderen Instanz.`, [{ field: 'domain', message: 'Temp-Domain belegt.' }]);
      throw e;
    }
    return stage;
  }
  async function startInstance(req: Parameters<Parameters<Router['post']>[1]>[0], kind: HostingRunKind, body: (i: InstanceRow, type: string) => Record<string, unknown>) {
    const actor = actorOf(req);
    requireAdmin(actor, 'instances.write');
    const i = await instanceRow(req.params.id!);
    const t = await target(i);
    const runId = await startRun(db, actor, t.s.id, i.id, kind, i.domain);
    void runInstanceJob(db, t.cfg, actor, i, t.hostId, t.fingerprint, runId, body(i, t.type), config.monitoring.uptimeKuma?.url ?? null, t.type === 'wordpress' ? { config, choice: { plugins: false, settings: false } } : null, config);
    return instanceHosting(i.id);
  }

  r.get('/api/v1/instances/:id/hosting', async (req) => {
    requirePerm(actorOf(req), 'instances.read');
    return instanceHosting(req.params.id!);
  });

  r.post('/api/v1/instances/:id/hosting/create', async (req) => {
    const b = await req.body();
    const aliases = isRecord(b) && Array.isArray(b.aliases) ? b.aliases.map((x) => String(x).trim().toLowerCase()).filter(Boolean) : [];
    const php = isRecord(b) && typeof b.php === 'string' && b.php ? b.php : undefined;
    if (aliases.length > 10 || aliases.some((a) => !DOMAIN_RE.test(a))) throw new ApiError('validation', 'Ungültiger Alias.', [{ field: 'aliases', message: 'Domains, z. B. www.kunde.ch.' }]);
    if (php && !/^8\.[1-4]$/.test(php)) throw new ApiError('validation', 'PHP 8.1–8.4.', [{ field: 'php', message: 'PHP 8.1–8.4.' }]);
    // WordPress-Vorlage (20.12.2026): Plugins und Grundeinstellungen getrennt wählbar, ohne Auswahl nackt
    const wt = isRecord(b) && isRecord(b.wpTemplate) ? b.wpTemplate : {};
    const wpChoice: WpSetupChoice = { plugins: wt.plugins === true, settings: wt.settings === true };
    const actor = actorOf(req);
    requireAdmin(actor, 'instances.write');
    return provision(actor, req.keys, req.params.id!, { aliases, php, wpChoice });
  }, { stepUp: true });
  async function provision(actor: Actor, keys: KeyRing, instanceId: string, { aliases, php, wpChoice }: { aliases: string[]; php?: string; wpChoice: WpSetupChoice }): Promise<InstanceHosting> {
    const i = await instanceRow(instanceId);
    const t = await target(i);
    const stage = await stageFor(i, t.type, t.s);
    const names = aliases.length ? aliases : await websiteAliases(i);
    // Website aus einer Export-Datei (Regel 134): solange der Import nicht fertig ist, gehört er zu jedem Anlegen
    const hooks = await importHooks({ db, config }, keys, actor, i.id, stage);
    const runId = await startRun(db, actor, t.s.id, i.id, 'create', i.domain);
    void runInstanceJob(db, t.cfg, actor, i, t.hostId, t.fingerprint, runId, { action: 'create', type: t.type, domain: i.domain, ...(names.length ? { aliases: names } : {}), ...(php && t.type === 'wordpress' ? { php } : {}), ...(stage ? { stage } : {}) }, config.monitoring.uptimeKuma?.url ?? null, t.type === 'wordpress' ? { config, choice: wpChoice } : null, null, hooks);
    return instanceHosting(i.id);
  }

  /** Stage auf Live übernehmen; beim ersten Mal richtet der Server die gewünschte Domain ein (DNS-Prüfung, HTTPS) */
  r.post('/api/v1/instances/:id/hosting/promote', async (req) => {
    requireAdmin(actorOf(req), 'instances.write');
    const i = await instanceRow(req.params.id!);
    if (!(await db.query('SELECT 1 FROM instance_stage WHERE instance_id = $1', [i.id])).rowCount) throw new ApiError('validation', 'Diese Instanz hat keine Temp-Domain (Stage).');
    const aliases = await websiteAliases(i);
    return startInstance(req, 'promote', (x, type) => ({ action: 'promote', type, domain: x.domain, ...(aliases.length ? { aliases } : {}) }));
  }, { stepUp: true });

  /** Astro-Auslieferung: Push → Forgejo-Build → CMX holt das Artefakt → cmx-instance deploy */
  r.post('/api/v1/instances/:id/hosting/deploy', async (req) => {
    const b = await req.body();
    const artifact = isRecord(b) && typeof b.artifact === 'string' ? b.artifact : '';
    const fg = config.forgejo;
    if (!fg?.packageToken) throw new ApiError('unavailable', 'Forgejo mit Paket-Token ist nicht eingerichtet.');
    let ok = false;
    try {
      const u = new URL(artifact);
      ok = u.protocol === 'https:' && u.origin === new URL(fg.url).origin && /\/api\/packages\/[^/]+\/generic\/[^/]+\/[^/]+\/[^/]+\.tar\.(zst|gz)$/.test(u.pathname) && !u.search && !u.hash;
    } catch {
      ok = false;
    }
    if (!ok) throw new ApiError('validation', 'Artefakt aus der Forgejo-Registry (…/generic/<paket>/<version>/<datei>.tar.zst oder .tar.gz) angeben.', [{ field: 'artifact', message: 'Ungültiges Artefakt.' }]);
    return startInstance(req, 'deploy', (i, type) => {
      if (type !== 'astro') throw new ApiError('validation', 'Ausliefern nur für Astro-Instanzen.');
      return { action: 'deploy', domain: i.domain, artifact, token: fg.packageToken };
    });
  }, { stepUp: true });

  r.post('/api/v1/instances/:id/hosting/rollback', async (req) => {
    const actor = actorOf(req);
    requireAdmin(actor, 'instances.write');
    const i = await instanceRow(req.params.id!);
    const t = await target(i);
    if (t.type === 'wordpress') {
      // vorheriges Theme; Inhalte der Seiten nur auf ausdrücklichen Wunsch
      const b = await req.body();
      const content = isRecord(b) && b.content === true;
      return startInstance(req, 'rollback', (x) => ({ action: 'rollback', type: 'wordpress', domain: x.domain, ...(content ? { content: true } : {}) }));
    }
    const runId = await startRun(db, actor, t.s.id, i.id, 'rollback', i.domain);
    try {
      const out = await job(t.cfg, t.hostId, t.fingerprint, { action: 'rollback', domain: i.domain });
      const res = parseLines(out.stdout).result;
      const ok = out.exit_code === 0 && res?.ok === true;
      await setStep(db, runId, { step: 'rollback', state: ok ? 'ok' : 'fail', msg: ok ? `Aktiv: ${String(res?.release ?? '')}` : String(res?.error ?? 'Rollback fehlgeschlagen.') });
      await finishRun(db, runId, ok ? 'ok' : 'fail', ok ? null : String(res?.error ?? 'Rollback fehlgeschlagen.'));
      if (ok) await audit(db, actor, 'instance', i.id, 'update', `Rollback auf ${String(res?.release ?? '').slice(0, 100)}`);
    } catch (e) {
      await finishRun(db, runId, 'fail', pluginText(e));
    } finally {
      active.delete(runId);
    }
    return instanceHosting(i.id);
  }, { stepUp: true });

  /** DNS beim zuständigen Nameserver (cmx-dns-check auf dem Server); ändert nichts */
  r.get('/api/v1/instances/:id/hosting/dns', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'instances.read');
    const i = await instanceRow(req.params.id!);
    const t = await target(i);
    const out = await job(t.cfg, t.hostId, t.fingerprint, { action: 'dns', domain: i.domain }, 120_000);
    const res = parseLines(out.stdout).result;
    const dns = res ? parseDns(res) : null;
    if (!dns) throw new ApiError('unavailable', typeof res?.error === 'string' ? res.error : 'DNS-Prüfung nicht lesbar.');
    return dns;
  });

  r.get('/api/v1/instances/:id/hosting/status', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'instances.read');
    const i = await instanceRow(req.params.id!);
    const t = await target(i);
    const out = await job(t.cfg, t.hostId, t.fingerprint, { action: 'status', domain: i.domain }, 60_000);
    const res = parseLines(out.stdout).result;
    if (!res) throw new ApiError('unavailable', 'Status nicht lesbar.');
    return res;
  });

  /** KI (MCP) fragt nur an; entfernt wird erst nach Bestätigung durch einen Menschen in CMX One */
  r.post('/api/v1/instances/:id/hosting/remove-request', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'instances.write');
    const i = await instanceRow(req.params.id!);
    await db.query('INSERT INTO instance_removal_request (instance_id, requested_by) VALUES ($1, $2) ON CONFLICT (instance_id) DO NOTHING', [i.id, actor.user.id]);
    await audit(db, actor, 'instance', i.id, 'update', `Entfernen angefragt (${i.domain}) – wartet auf Bestätigung`);
    return instanceHosting(i.id);
  });

  r.post('/api/v1/instances/:id/hosting/remove', async (req) => {
    const b = await req.body();
    // KI-Zugang und KI-Assistent rufen ohne Browsersitzung auf: dort nie entfernen
    if (!req.sessionId) throw new ApiError('forbidden', 'Entfernen bestätigt nur ein Mensch in CMX One.');
    const i = await instanceRow(req.params.id!);
    if (!isRecord(b) || b.confirm !== i.domain) throw new ApiError('validation', `Zum Bestätigen die Domain „${i.domain}“ eingeben.`, [{ field: 'confirm', message: 'Domain eingeben.' }]);
    return startInstance(req, 'remove', (x) => ({ action: 'remove', domain: x.domain, confirm: true }));
  }, { stepUp: true });

  return {
    target,
    prepare,
    provision,
    async startExport(actor, instanceId, hooks) {
      const i = await instanceRow(instanceId);
      const t = await target(i);
      const runId = await startRun(db, actor, t.s.id, i.id, 'export', i.domain);
      void runInstanceJob(db, t.cfg, actor, i, t.hostId, t.fingerprint, runId, { action: 'export', type: t.type, domain: i.domain }, null, null, null, hooks);
    },
    async startRestore(actor, instanceId, hooks) {
      const i = await instanceRow(instanceId);
      const t = await target(i);
      const runId = await startRun(db, actor, t.s.id, i.id, 'restore', i.domain);
      void runInstanceJob(db, t.cfg, actor, i, t.hostId, t.fingerprint, runId, { action: 'restore', domain: i.domain }, null, null, null, hooks);
    },
    async stats(instanceId, on) {
      const i = await instanceRow(instanceId);
      const t = await target(i);
      await ensureHostingHelpers((path, b, ms) => plugin(t.cfg, path, { host_id: t.hostId, fingerprint: t.fingerprint, ...b }, ms), t.s.id);
      const out = await job(t.cfg, t.hostId, t.fingerprint, { action: 'stats', type: t.type, domain: i.domain, ...(on ?? {}) }, 120_000);
      const res = parseLines(out.stdout).result;
      if (out.exit_code !== 0 || res?.ok !== true) throw new ApiError('unavailable', typeof res?.error === 'string' ? res.error.slice(0, 300) : 'Der Hosting-Server hat die Änderung nicht bestätigt.');
    },
  };
}
