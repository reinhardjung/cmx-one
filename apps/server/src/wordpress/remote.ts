/**
 * WordPress-Wartung (20.12.2026): Aufrufe von /srv/cmx/bin/cmx-wp auf dem Hosting-Server über das CMX-Termix-Plugin
 * (/wordpress/job, /wordpress/poll). Vor jedem Auftrag wird cmx-wp übertragen, damit der Server immer den Stand dieser
 * CMX-Version nutzt. Keine Geheimnisse in Protokoll oder Fehlermeldung.
 */
import { ApiError } from '@cmx/contracts';
import type { ServerConfig } from '../config';
import type { Db } from '../db/pool';
import { isRecord } from '../engine/values';
import { hostingFile, parseLines } from '../routes/hosting';
import { syncServer } from '../routes/terminal';
import { withTermix, type TermixConfig } from '../termix/client';

const PLUGIN = '/plugin-api/cmx-one';
const DOMAIN_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Testersatz: Abfrage-Pause */
export const wpRemoteHooks: { pollMs: number } = { pollMs: 3000 };

const REASON: Record<string, string> = {
  access_denied: 'Der Server lehnt den CMX-Schlüssel ab.',
  host_key_changed: 'Der Host-Schlüssel des Servers stimmt nicht mit dem bestätigten Fingerabdruck überein. Verbindung abgelehnt.',
  unreachable: 'Server nicht erreichbar.',
  timeout: 'Zeitüberschreitung beim Verbinden.',
  upload_failed: 'cmx-wp konnte nicht übertragen werden.',
  invalid_hosting: 'Ungültiger Auftrag.',
  invalid_domain: 'Ungültige Domain.',
};
export const reasonText = (e: unknown) => REASON[(e as { reason?: string }).reason ?? ''] ?? (e instanceof ApiError ? e.message : 'Termix-Auftrag fehlgeschlagen.');

async function call<R>(cfg: TermixConfig, path: string, body: Record<string, unknown>, timeoutMs: number): Promise<R> {
  try {
    return await withTermix(cfg, (api) => api<R>('POST', `${PLUGIN}${path}`, { installation: cfg.installation, ...body }, timeoutMs));
  } catch (e) {
    const err = new ApiError((e as { reason?: string }).reason === 'host_key_changed' ? 'conflict' : 'unavailable', reasonText(e)) as ApiError & { reason?: string };
    err.reason = (e as { reason?: string }).reason;
    throw err;
  }
}

export interface WpTarget {
  cfg: TermixConfig;
  hostId: number;
  fingerprint: string;
  domain: string;
  instanceId: string;
  serverId: string;
}

/** WordPress-Instanz auf einem bereiten Hosting-Server mit bestätigtem Host-Schlüssel */
export async function wpTarget(db: Db, config: Pick<ServerConfig, 'termix'>, instanceId: string): Promise<WpTarget> {
  const cfg = config.termix;
  if (!cfg?.credentialId || !cfg.publicKey) throw new ApiError('unavailable', 'Termix mit CMX-Zugang ist nicht eingerichtet (deploy/cmx.sh termix-setup).');
  const i = (await db.query('SELECT id, server_id, domain, application FROM instance WHERE id = $1 AND deleted_at IS NULL', [instanceId])).rows[0];
  if (!i) throw new ApiError('not_found', 'Instanz nicht gefunden.');
  if (!/^\s*wordpress\b/i.test(i.application)) throw new ApiError('validation', 'Nur für WordPress-Instanzen.');
  const domain = String(i.domain ?? '').trim().toLowerCase();
  if (!DOMAIN_RE.test(domain)) throw new ApiError('validation', 'Die Instanz hat keine gültige Domain.');
  if (!i.server_id) throw new ApiError('validation', 'Die Instanz ist keinem Server zugeordnet.');
  const s = (await db.query('SELECT id, name, hostname, host(ip_address) AS ip_address, ssh_port, ssh_user, access_fingerprint FROM server WHERE id = $1 AND deleted_at IS NULL', [i.server_id])).rows[0];
  if (!s?.access_fingerprint) throw new ApiError('validation', 'Host-Schlüssel des Servers ist nicht bestätigt.');
  const ready = (await db.query("SELECT 1 FROM server_hosting WHERE server_id = $1 AND state = 'ready'", [s.id])).rowCount;
  if (!ready) throw new ApiError('validation', 'Der Server ist kein bereiter Hosting-Server.');
  const link = (await db.query('SELECT host_id FROM server_termix_link WHERE server_id = $1', [s.id])).rows[0];
  const hostId = (link?.host_id as number | undefined) ?? (await syncServer(db, cfg, s));
  return { cfg, hostId, fingerprint: s.access_fingerprint, domain, instanceId: i.id, serverId: s.id };
}

type Job = { job: string | null; exit_code: number; stdout: string; stderr: string };

async function upload(t: WpTarget) {
  const content = hostingFile('cmx-wp').toString('base64');
  await call(t.cfg, '/hosting/upload', { host_id: t.hostId, fingerprint: t.fingerprint, file: 'cmx-wp', content }, 60_000);
}

/** kurzer Auftrag (status, oidc): Ergebnis-Zeile {"ok":…} */
export async function wpShort(t: WpTarget, body: Record<string, unknown>, timeoutMs = 300_000): Promise<Record<string, unknown>> {
  await upload(t);
  const out = await call<Job>(t.cfg, '/wordpress/job', { host_id: t.hostId, fingerprint: t.fingerprint, domain: t.domain, ...body }, timeoutMs);
  const res = parseLines(out.stdout).result;
  if (!res) throw new ApiError('unavailable', (out.stderr || out.stdout || 'Keine Antwort von cmx-wp.').slice(-300));
  return res;
}

export type StepSink = (s: { step: string; state: 'running' | 'ok' | 'fail' | 'warn'; msg: string }) => Promise<void>;

/** losgelöster Auftrag (update, scan, restore): starten und abfragen, bis er fertig ist */
export async function wpLong(t: WpTarget, body: Record<string, unknown>, onStep: StepSink): Promise<{ code: number | null; result: Record<string, unknown> | null }> {
  await upload(t);
  const started = await call<Job>(t.cfg, '/wordpress/job', { host_id: t.hostId, fingerprint: t.fingerprint, domain: t.domain, ...body }, 60_000);
  if (started.exit_code !== 0 || !started.job) throw new ApiError('unavailable', 'Auftrag liess sich nicht starten.');
  let offset = 0;
  let rest = '';
  let result: Record<string, unknown> | null = null;
  let errors = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, wpRemoteHooks.pollMs));
    let p: { state: 'running' | 'done' | 'none'; exit_code: number | null; output: string; offset: number };
    try {
      p = await call(t.cfg, '/wordpress/poll', { host_id: t.hostId, fingerprint: t.fingerprint, job: started.job, offset }, 45_000);
      errors = 0;
    } catch (e) {
      if ((e as { reason?: string }).reason === 'host_key_changed' || ++errors > 20) throw e;
      continue;
    }
    offset = p.offset;
    const lines = (rest + p.output).split('\n');
    rest = lines.pop() ?? '';
    const parsed = parseLines(lines.join('\n'));
    for (const s of parsed.steps) await onStep(s);
    if (parsed.result) result = parsed.result;
    if (p.state === 'done' || p.state === 'none') {
      const last = parseLines(rest);
      for (const s of last.steps) await onStep(s);
      return { code: p.state === 'done' ? p.exit_code : null, result: last.result ?? result };
    }
  }
}

export const strArr = (v: unknown, max = 100, len = 300): string[] => (Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, max).map((x) => (x as string).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, len)) : []);
export { isRecord };
