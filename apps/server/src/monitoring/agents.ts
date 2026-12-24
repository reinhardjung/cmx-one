/**
 * Überwachungs-Agenten auf jedem verwalteten Server (Reiny 24.12.2026, Regel 131): Termix braucht nur die Adresse, die übrigen
 * Tools (Beszel, Wazuh, PatchMon, Fleet) ein Programm auf dem Server. CMX installiert es über den geprüften CMX-Zugang selbst
 * (deploy/hosting/cmx-agents), einmal je Server und erneut, wenn sich das Skript oder die eingeschalteten Dienste ändern.
 * Nie auf externen oder archivierten Servern und nicht auf dem eigenen Server (den richtet services/setup.sh ein).
 */
import { ApiError } from '@cmx/contracts';
import { createHash } from 'node:crypto';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import type { Db } from '../db/pool';
import { ownServerId } from '../hostsec/actions';
import { endRun, hostingBusy, hostingFile, parseLines, setStep, startRun } from '../routes/hosting';
import { syncServer } from '../routes/terminal';
import { withTermix, type TermixConfig } from '../termix/client';

/** Testersatz: Abfrage-Pause */
export const agentHooks = { pollMs: 5000 };
const MAX_MINUTES = 40;
const TOOLS: Record<string, string> = { BESZEL: 'Beszel', WAZUH: 'Wazuh', PATCHMON: 'PatchMon', FLEET: 'Fleet' };

const REASON: Record<string, string> = {
  access_denied: 'Der Server lehnt den CMX-Schlüssel ab.',
  host_key_changed: 'Der Host-Schlüssel des Servers hat sich geändert. Bitte „Zugang prüfen“ am Server ausführen.',
  host_key_unconfirmed: 'Der Host-Schlüssel ist nicht bestätigt. Bitte „Zugang prüfen“ am Server ausführen.',
  unreachable: 'Server nicht erreichbar.',
  timeout: 'Zeitüberschreitung beim Verbinden.',
  agents_failed: 'Die Einrichtung liess sich nicht starten (root oder sudo ohne Rückfrage nötig).',
};

interface Row {
  id: string;
  name: string;
  hostname: string;
  ip_address: string | null;
  ssh_port: number;
  ssh_user: string;
  access_fingerprint: string;
}

/** Anmeldedaten der Agenten; NetBird und Notzugang gehören nur zum Vorbereiten eines Hosting-Servers */
export const agentValues = (config: Pick<ServerConfig, 'hostingMonitor'>) => config.hostingMonitor.filter((l) => l.split('_')[0]! in TOOLS);
export const setupHash = (script: string, values: string[]) => createHash('sha256').update(script).update('\0').update(values.map((l) => l.split('=')[0]).sort().join()).digest('hex');

/** nächster Server, dessen Agenten fehlen oder nicht dem aktuellen Stand entsprechen */
async function nextServer(db: Db, config: ServerConfig, hash: string): Promise<Row | null> {
  const rows = (
    await db.query(
      `SELECT s.id, s.name, s.hostname, host(s.ip_address) AS ip_address, s.ssh_port, s.ssh_user, s.access_fingerprint
         FROM server s LEFT JOIN server_agents a ON a.server_id = s.id
        WHERE s.deleted_at IS NULL AND NOT s.archived AND NOT s.external AND s.ssh_user <> ''
          AND s.access_verified_at IS NOT NULL AND s.access_fingerprint IS NOT NULL
          AND s.id IS DISTINCT FROM $2::uuid AND lower(s.hostname) <> $3
          -- noch nie, anderer Stand, Zugang neu geprüft (z. B. Server neu aufgesetzt) oder Wiederholung fällig
          AND (a.server_id IS NULL OR a.setup_hash <> $1 OR a.checked_at < s.access_verified_at OR (a.state = 'fail' AND a.retry_at <= now()))
        ORDER BY a.checked_at NULLS FIRST, s.created_at`,
      [hash, await ownServerId(db), new URL(config.publicOrigin).hostname.toLowerCase()],
    )
  ).rows as Row[];
  for (const s of rows) if (!(await hostingBusy(db, s.id))) return s;
  return null;
}

/** Skript losgelöst starten und bis zum Ende verfolgen; liefert die Meldungen je Agent */
async function install(db: Db, cfg: TermixConfig, s: Row, runId: string, script: string, monitor: string[]): Promise<{ ok: string[]; bad: string[] }> {
  const hostId = await syncServer(db, cfg, s);
  const call = <R>(path: string, b: Record<string, unknown>, t: number) =>
    withTermix(cfg, (api) => api<R>('POST', `/plugin-api/cmx-one/agents/${path}`, { installation: cfg.installation, host_id: hostId, fingerprint: s.access_fingerprint, ...b }, t));
  await call('start', { name: s.name, monitor, script }, 90_000);
  const ok: string[] = [];
  const bad: string[] = [];
  const deadline = Date.now() + MAX_MINUTES * 60_000;
  let offset = 0;
  let rest = '';
  let errors = 0;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, agentHooks.pollMs));
    let p: { state: 'running' | 'done' | 'none'; exit_code: number | null; output: string; offset: number };
    try {
      p = await call('poll', { offset }, 45_000);
    } catch (e) {
      // kurze Aussetzer überstehen: das Skript läuft auf dem Server weiter
      if ((e as { reason?: string }).reason === 'host_key_changed' || ++errors > 30) throw e;
      continue;
    }
    const more = p.offset > offset;
    offset = p.offset;
    const lines = (rest + p.output).split('\n');
    rest = lines.pop()!;
    for (const x of parseLines(lines.join('\n')).steps) {
      if (x.step === 'done') continue;
      await setStep(db, runId, x);
      (x.state === 'ok' ? ok : bad).push(x.msg);
    }
    if (p.state === 'running') errors = 0;
    // „none“ direkt nach dem Start heisst nur, dass der Lauf noch keine Prozessnummer geschrieben hat
    else if (p.state === 'done' ? !more : ++errors > 3) {
      if (p.exit_code !== 0 && !bad.length) bad.push('Einrichtung mit Fehler beendet.');
      return { ok, bad };
    }
  }
  throw new ApiError('unavailable', 'Die Einrichtung wurde nicht rechtzeitig fertig.');
}

/** höchstens ein Server je Aufruf; true = es gab etwas zu tun */
export async function agentTick(db: Db, config: ServerConfig, log: (m: string) => void = () => undefined): Promise<boolean> {
  const cfg = config.termix;
  const values = agentValues(config);
  if (!cfg?.credentialId || !values.length) return false;
  const script = hostingFile('cmx-agents').toString('utf8');
  const hash = setupHash(script, values);
  const s = await nextServer(db, config, hash);
  if (!s) return false;
  let runId: string;
  try {
    runId = await startRun(db, null, s.id, null, 'agents', s.name);
  } catch {
    return false; // inzwischen läuft dort ein anderer Auftrag
  }
  let ok: string[] = [];
  let bad: string[] = [];
  try {
    ({ ok, bad } = await install(db, cfg, s, runId, script, values));
  } catch (e) {
    bad = [REASON[(e as { reason?: string }).reason ?? ''] ?? (e as Error).message];
  }
  const state = bad.length ? 'fail' : 'ok';
  const result = [...bad, ...ok].join('; ').slice(0, 400);
  const prev = (await db.query('SELECT state, result FROM server_agents WHERE server_id = $1', [s.id])).rows[0] as { state: string; result: string } | undefined;
  // Wiederholung nach 1, 2, 4 … höchstens 24 Stunden
  await db.query(
    `INSERT INTO server_agents (server_id, setup_hash, state, result, tries, retry_at) VALUES ($1, $2, $3, $4, 1, CASE WHEN $3 = 'fail' THEN now() + interval '1 hour' END)
     ON CONFLICT (server_id) DO UPDATE SET setup_hash = $2, state = $3, result = $4, checked_at = now(),
       tries = CASE WHEN $3 = 'fail' THEN server_agents.tries + 1 ELSE 0 END,
       retry_at = CASE WHEN $3 = 'fail' THEN now() + least(24, power(2, least(server_agents.tries, 5))) * interval '1 hour' END`,
    [s.id, hash, state, result],
  );
  await endRun(db, runId, state, bad.length ? bad.join('; ') : null);
  // im Verlauf des Servers nur, wenn sich etwas geändert hat
  if (prev?.state !== state || prev.result !== result) await audit(db, null, 'server', s.id, 'update', state === 'ok' ? `Überwachung eingerichtet: ${result}` : `Überwachung nicht vollständig: ${result}`);
  log(`[agents] ${s.name}: ${result}`);
  return true;
}

export function startAgentWorker(db: Db, config: ServerConfig, log: (m: string) => void, everyMs = 60_000): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const loop = async () => {
    try {
      while (!stopped && (await agentTick(db, config, log)));
    } catch (e) {
      log(`[agents] Fehler: ${(e as Error).message}`);
    }
    if (!stopped) timer = setTimeout(() => void loop(), everyMs);
  };
  // nach dem Start warten: bei einem Update übernimmt Termix das CMX-Plugin erst kurz nach der App
  timer = setTimeout(() => void loop(), Math.max(everyMs, 5 * 60_000));
  timer.unref();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
