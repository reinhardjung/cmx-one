/**
 * WebScan von einem anderen Server aus (Reiny 24.12.2026: eigener Scanner-VPS, damit Sperren nie CMX One treffen). Das
 * CMX-Plugin in Termix startet cmx-webscan.py dort losgelöst; CMX fragt den Fortschritt ab, holt die ZIP-Datei und räumt auf.
 */
import { ApiError } from '@cmx/contracts';
import type { ServerConfig } from '../config';
import type { Db, Queryable } from '../db/pool';
import { syncServer } from '../routes/terminal';
import { withTermix } from '../termix/client';

/** Testersatz: Abfrage-Pause */
export const remoteHooks = { pollMs: 3000 };

const REASON: Record<string, string> = {
  access_denied: 'Der Scanner lehnt den CMX-Schlüssel ab. Bitte am Server „Zugang prüfen“.',
  host_key_changed: 'Der Host-Schlüssel des Scanners hat sich geändert. Bitte am Server „Zugang prüfen“.',
  host_key_unconfirmed: 'Der Host-Schlüssel des Scanners ist nicht bestätigt. Bitte am Server „Zugang prüfen“.',
  unreachable: 'Der Scanner ist nicht erreichbar.',
  timeout: 'Zeitüberschreitung beim Verbinden mit dem Scanner.',
  webscan_failed: 'Der Scan liess sich auf dem Scanner nicht starten (root oder sudo ohne Rückfrage nötig).',
  invalid_hosting: 'Das CMX-Plugin in Termix passt nicht zu dieser CMX-Version (läuft gerade ein Update?). Nach dem Update erneut versuchen.',
};
const ZIP = 'CMX_WEBSCAN_ZIP:';

const SERVER = "SELECT id, name, hostname, coalesce(host(ip_address), '') AS ip_address, ssh_port, ssh_user, access_fingerprint FROM server WHERE deleted_at IS NULL AND access_verified_at IS NOT NULL AND access_fingerprint IS NOT NULL";
export interface Scanner {
  id: string;
  name: string;
  hostname: string;
  ip_address: string;
  ssh_port: number;
  ssh_user: string;
  access_fingerprint: string;
}
export const scanners = async (q: Queryable): Promise<Scanner[]> => (await q.query(`${SERVER} AND NOT archived ORDER BY name`)).rows as Scanner[];
export async function scannerOf(q: Queryable, id: string): Promise<Scanner> {
  const s = (await q.query(`${SERVER} AND id = $1`, [id])).rows[0] as Scanner | undefined;
  if (!s) throw new ApiError('validation', 'Bitte zuerst am Server den CMX-Zugang prüfen.', [{ field: 'serverId', message: 'Bitte zuerst am Server den CMX-Zugang prüfen.' }]);
  return s;
}

export interface RemoteJob {
  run: string;
  name: string;
  targets: string[];
  domains: string[];
  script: string;
}

export async function remoteScan(db: Db, config: Pick<ServerConfig, 'termix'>, s: Scanner, job: RemoteJob, timeout: number, onLine: (l: string) => void): Promise<{ code: number | null; output: string; zip: Buffer | null }> {
  const cfg = config.termix;
  if (!cfg?.credentialId) throw new ApiError('unavailable', 'Termix mit CMX-Zugang ist nicht eingerichtet (deploy/cmx.sh termix-setup).');
  const readable = (e: unknown) => {
    const text = REASON[(e as { reason?: string }).reason ?? ''];
    return text ? new ApiError('unavailable', text) : e;
  };
  const hostId = await syncServer(db, cfg, s);
  const call = <R>(path: string, b: Record<string, unknown>, t: number) =>
    withTermix(cfg, (api) => api<R>('POST', `/plugin-api/cmx-one/webscan/${path}`, { installation: cfg.installation, host_id: hostId, fingerprint: s.access_fingerprint, run: job.run, ...b }, t));
  try {
    await call('start', { name: job.name, targets: job.targets, domains: job.domains, script: job.script }, 90_000);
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
