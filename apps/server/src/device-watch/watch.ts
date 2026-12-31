/**
 * Linux-PCs von Kunden (31.12.2026, Reiny, Regel 189): aufnehmen, trennen, wieder verbinden, beenden. Getrennt wird nur per
 * Klick. Aufträge gehen ausschliesslich an Agenten aus device_watch, die in Wazuh zur Gruppe cmx-geraete gehören, und
 * nennen den Namen des PCs; cmx-geraet prüft ihn nochmals. Ein Server kann so nie getrennt werden.
 */
import { ApiError, DEVICE_BLOCK_FAILS, DEVICE_BLOCK_MINUTES, DEVICE_BLOCK_WINDOW_MINUTES, DEVICE_END_DAYS, DEVICE_LINK_HOURS, type DeviceWatch } from '@cmx/contracts';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { audit } from '../audit';
import type { ServerConfig } from '../config';
import { withTx, type Db } from '../db/pool';
import type { Actor } from '../engine/types';
import { UUID_RE } from '../engine/values';
import { hostingFile } from '../routes/hosting';
import { enrollmentToken, failedLogins, GROUP, pcAgents, pcReports, removeAgent, sendOrder, type DevicesCfg } from './wazuh';

/** Unbestätigte Aufträge wiederholen */
const RESEND_MINUTES = 3;
/** gleiche Version wie auf den Servern (deploy/services/wazuh/agent.sh) */
const AGENT_VERSION = '5.0.0-1';

type Cfg = Pick<ServerConfig, 'monitoring' | 'serviceLinks' | 'publicOrigin'>;
interface Row {
  item_id: string;
  agent_name: string;
  agent_id: string | null;
  link_token: string | null;
  link_expires_at: string | null;
  enrolled_at: string | null;
  online: boolean;
  last_seen: string | null;
  wanted: 'trennen' | 'verbinden' | 'entfernen';
  wanted_nr: number;
  wanted_at: string | null;
  wanted_by: string | null;
  sent_at: string | null;
  reported: 'verbunden' | 'getrennt' | 'fehler' | 'entfernt' | null;
  reported_nr: number;
  reported_at: string | null;
}

export function devicesCfg(config: Pick<ServerConfig, 'monitoring' | 'serviceLinks'>): (DevicesCfg & { address: string }) | null {
  const w = config.monitoring.wazuh;
  const link = config.serviceLinks.security;
  return w?.api && w.devices && link ? { ...w, api: w.api, devices: w.devices, address: new URL(link).hostname } : null;
}
function need(config: Cfg) {
  const c = devicesCfg(config);
  if (!c) throw new ApiError('unavailable', 'Wazuh ist auf dieser Installation nicht eingerichtet.');
  return c;
}

/** Hat der PC den letzten Auftrag bestätigt? «fehler» heisst: nicht getrennt, nochmals versuchen */
const confirmed = (r: Row) => r.reported !== 'fehler' && r.reported_nr >= r.wanted_nr;
const linkOpen = (r: Row) => !!r.link_token && !!r.link_expires_at && Date.parse(r.link_expires_at) > Date.now();
const load = async (db: Db, id: string) => (await db.query('SELECT * FROM device_watch WHERE item_id = $1', [id])).rows[0] as Row | undefined;

async function itemOf(db: Db, id: string) {
  const it = UUID_RE.test(id) ? ((await db.query('SELECT inventory_number FROM inventory_item WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0] as { inventory_number: string } | undefined) : undefined;
  if (!it) throw new ApiError('not_found', 'Gerät nicht gefunden.');
  return it;
}

export async function deviceStatus(db: Db, config: Cfg, id: string): Promise<DeviceWatch> {
  await itemOf(db, id);
  const base: DeviceWatch = { configured: !!devicesCfg(config), simulated: false, state: 'off', command: null, commandUntil: null, online: null, lastSeen: null, net: 'connected', netAt: null, netBy: null, netFailed: false, blocked: [] };
  const r = await load(db, id);
  if (!r) return base;
  const open = linkOpen(r);
  if (!r.enrolled_at && !open) return base;
  const done = confirmed(r);
  const by = r.wanted_by ? ((await db.query('SELECT display_name FROM app_user WHERE id = $1', [r.wanted_by])).rows[0]?.display_name as string | undefined) : undefined;
  const blocked = (await db.query(`SELECT host(address) AS address, blocked_at + interval '${DEVICE_BLOCK_MINUTES} minutes' AS until FROM device_block WHERE item_id = $1 AND blocked_at > now() - interval '${DEVICE_BLOCK_MINUTES} minutes' ORDER BY blocked_at DESC LIMIT 50`, [id])).rows as { address: string; until: string }[];
  return {
    ...base,
    state: !r.enrolled_at ? 'link' : r.wanted === 'entfernen' ? 'ending' : 'active',
    command: open ? `wget -qO- ${config.publicOrigin}/pc/${r.link_token} | sudo bash` : null,
    commandUntil: open ? r.link_expires_at : null,
    online: r.reported ? r.online : null,
    lastSeen: r.last_seen,
    net: r.wanted === 'trennen' ? (done ? 'separated' : 'separating') : done || r.reported !== 'getrennt' ? 'connected' : 'reconnecting',
    netAt: done ? r.reported_at : r.wanted_at,
    netBy: by ?? null,
    netFailed: r.wanted === 'trennen' && r.reported === 'fehler' && r.reported_nr >= r.wanted_nr,
    blocked,
  };
}

/* ------------------------------------------------------------------------------------- aufnehmen */
const SEPARATED = 'Der PC ist vom Netz getrennt. Bitte zuerst wieder verbinden.';
export async function createLink(db: Db, config: Cfg, actor: Actor, id: string): Promise<DeviceWatch> {
  need(config);
  const it = await itemOf(db, id);
  const cur = await load(db, id);
  if (cur?.enrolled_at && cur.wanted === 'trennen') throw new ApiError('conflict', SEPARATED);
  const name = `pc-${it.inventory_number.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`.slice(0, 63);
  await db.query(
    `INSERT INTO device_watch (item_id, agent_name, link_token, link_expires_at) VALUES ($1, $2, $3, now() + interval '${DEVICE_LINK_HOURS} hours')
     ON CONFLICT (item_id) DO UPDATE SET link_token = $3, link_expires_at = excluded.link_expires_at`,
    [id, name, randomUUID()],
  );
  await audit(db, actor, 'inventory', id, 'update', 'Befehl zum Überwachen dieses PCs erstellt');
  return deviceStatus(db, config, id);
}

const byLink = async (db: Db, token: string) => {
  const r = UUID_RE.test(token) ? ((await db.query('SELECT w.* FROM device_watch w JOIN inventory_item i ON i.id = w.item_id AND i.deleted_at IS NULL WHERE w.link_token = $1', [token])).rows[0] as Row | undefined) : undefined;
  return r && linkOpen(r) ? r : null;
};

/** Skript für den PC des Kunden; nennt weder Kunde noch Gerät. null = Link gilt nicht */
export async function deviceScript(db: Db, config: Cfg, token: string): Promise<string | null> {
  if (!devicesCfg(config) || !(await byLink(db, token))) return null;
  const fill: Record<string, string> = { URL: `${config.publicOrigin}/pc/${token}`, WAZUH: AGENT_VERSION, GRUPPE: GROUP, PROGRAMM: hostingFile('cmx-geraet').toString('utf8').trimEnd() };
  return hostingFile('cmx-geraet-aufnahme').toString('utf8').replace(/@@([A-Z]+)@@/g, (all, k: string) => fill[k] ?? all);
}

/** Der PC meldet sich: Link verbrauchen, Name und Token für die Anmeldung bei Wazuh. null = Link gilt nicht (mehr) */
export async function deviceEnroll(db: Db, config: Cfg, token: string): Promise<string | null> {
  const c = need(config);
  // zuerst verbrauchen, damit zwei gleichzeitige Aufrufe nicht beide durchkommen; scheitert Wazuh, gilt der Link wieder
  const r = await byLink(db, token);
  if (!r || !(await db.query('UPDATE device_watch SET link_token = NULL WHERE link_token = $1', [token])).rowCount) return null;
  let secret: string;
  try {
    // neu aufgesetzter PC: Der alte Agent mit demselben Namen macht Platz
    for (const a of await pcAgents(c)) if (a.name === r.agent_name) await removeAgent(c, a.id);
    secret = await enrollmentToken(c, c.address, r.agent_name);
  } catch {
    await db.query('UPDATE device_watch SET link_token = $2 WHERE item_id = $1 AND link_token IS NULL', [r.item_id, token]);
    throw new ApiError('unavailable', 'Wazuh ist gerade nicht erreichbar. Bitte in ein paar Minuten nochmals versuchen.');
  }
  await db.query(
    `UPDATE device_watch SET enrolled_at = date_trunc('milliseconds', now()), agent_id = NULL, online = false, last_seen = NULL, link_expires_at = NULL,
       wanted = 'verbinden', wanted_nr = 0, wanted_at = NULL, wanted_by = NULL, sent_at = NULL, reported = NULL, reported_nr = 0, reported_at = NULL
     WHERE item_id = $1`,
    [r.item_id],
  );
  await audit(db, null, 'inventory', r.item_id, 'update', 'PC wird jetzt überwacht (Befehl am PC ausgeführt)');
  return `${r.agent_name}\n${secret}\n`;
}

/* --------------------------------------------------------------------------- trennen, verbinden, beenden */
async function submit(db: Db, c: DevicesCfg, r: Row): Promise<void> {
  if (!r.agent_id) return;
  await sendOrder(c, r.agent_id, r.agent_name, `${r.wanted} ${r.wanted_nr}`);
  await db.query('UPDATE device_watch SET sent_at = now() WHERE item_id = $1 AND wanted_nr = $2', [r.item_id, r.wanted_nr]);
}

/** Neuer Auftrag mit der nächsten Nummer, sofort abgeschickt; klappt das nicht, holt es der Takt nach */
async function command(db: Db, c: DevicesCfg, actor: Actor, id: string, wanted: Row['wanted'], note: string): Promise<void> {
  const r = await withTx(db, async (tx) => {
    const row = (await tx.query('UPDATE device_watch SET wanted = $2, wanted_nr = greatest(wanted_nr, reported_nr) + 1, wanted_at = now(), wanted_by = $3, sent_at = NULL, link_token = NULL WHERE item_id = $1 AND wanted <> $2 RETURNING *', [id, wanted, actor.user.id])).rows[0] as Row | undefined;
    if (row) await audit(tx, actor, 'inventory', id, 'update', note);
    return row;
  });
  if (r) await submit(db, c, r).catch(() => undefined);
}

async function watched(db: Db, id: string): Promise<Row> {
  await itemOf(db, id);
  const r = await load(db, id);
  if (!r?.enrolled_at) throw new ApiError('conflict', 'Dieses Gerät wird nicht überwacht.');
  if (r.wanted === 'entfernen') throw new ApiError('conflict', 'Die Überwachung wird gerade beendet.');
  return r;
}

export async function separateDevice(db: Db, config: Cfg, actor: Actor, id: string, separated: boolean): Promise<DeviceWatch> {
  const c = need(config);
  const r = await watched(db, id);
  if (!r.agent_id) throw new ApiError('conflict', 'Der PC hat sich noch nicht gemeldet.');
  await command(db, c, actor, id, separated ? 'trennen' : 'verbinden', separated ? 'Vom Netz getrennt' : 'Wieder mit dem Netz verbunden');
  return deviceStatus(db, config, id);
}

export async function endDevice(db: Db, config: Cfg, actor: Actor, id: string): Promise<DeviceWatch> {
  const c = need(config);
  await itemOf(db, id);
  const cur = await load(db, id);
  if (cur && !cur.enrolled_at) {
    await db.query('DELETE FROM device_watch WHERE item_id = $1 AND enrolled_at IS NULL', [id]);
    await audit(db, actor, 'inventory', id, 'update', 'Befehl zum Überwachen dieses PCs zurückgezogen');
    return deviceStatus(db, config, id);
  }
  const r = await watched(db, id);
  if (r.wanted === 'trennen') throw new ApiError('conflict', SEPARATED);
  await command(db, c, actor, id, 'entfernen', 'Überwachung dieses PCs beendet');
  return deviceStatus(db, config, id);
}

/* ------------------------------------------------------------------------------------------ Takt */
export async function deviceTick(db: Db, config: Cfg, log: (m: string) => void = () => undefined): Promise<void> {
  const c = devicesCfg(config);
  if (!c) return;
  let rows = (await db.query('SELECT * FROM device_watch WHERE enrolled_at IS NOT NULL')).rows as Row[];
  if (!rows.length) return;
  const agents = new Map((await pcAgents(c)).map((a) => [a.name, a]));
  const reports = new Map((await pcReports(c, rows.map((r) => r.agent_name))).map((r) => [r.agent, r]));
  for (const r of rows) {
    const a = agents.get(r.agent_name);
    await db.query('UPDATE device_watch SET agent_id = $2, online = $3, last_seen = coalesce($4, last_seen) WHERE item_id = $1 AND enrolled_at = $5 AND (agent_id, online, last_seen) IS DISTINCT FROM ($2, $3, coalesce($4, last_seen))', [r.item_id, a?.id ?? null, a?.online ?? false, a?.lastSeen ?? null, r.enrolled_at]);
    const x = reports.get(r.agent_name);
    // Meldungen aus der Zeit vor der (erneuten) Aufnahme zählen nicht
    if (!x || Date.parse(x.at) <= Math.max(Date.parse(r.enrolled_at!), r.reported_at ? Date.parse(r.reported_at) : 0)) continue;
    await withTx(db, async (tx) => {
      const cur = (await tx.query('UPDATE device_watch SET reported = $2, reported_nr = $3, reported_at = $4 WHERE item_id = $1 AND enrolled_at = $5 RETURNING *', [r.item_id, x.state, x.nr, x.at, r.enrolled_at])).rows[0] as Row | undefined;
      // Notweg am PC (sudo cmx-geraet verbinden): Der Auftrag ist damit aufgehoben und wird nicht wiederholt
      if (cur?.wanted === 'trennen' && x.state === 'verbunden' && x.nr >= cur.wanted_nr) {
        await tx.query("UPDATE device_watch SET wanted = 'verbinden', wanted_by = NULL WHERE item_id = $1", [r.item_id]);
        await audit(tx, null, 'inventory', r.item_id, 'update', 'Direkt am PC wieder mit dem Netz verbunden');
      }
      // CMX One kennt den Auftrag nicht mehr (ältere Datensicherung eingespielt): Es gilt, was der PC meldet, sonst fehlte «Wieder verbinden»
      if (cur?.wanted === 'verbinden' && x.state === 'getrennt' && x.nr > cur.wanted_nr) await tx.query("UPDATE device_watch SET wanted = 'trennen', wanted_nr = $2, wanted_by = NULL WHERE item_id = $1", [r.item_id, x.nr]);
    });
  }
  rows = (await db.query('SELECT * FROM device_watch WHERE enrolled_at IS NOT NULL')).rows as Row[];
  const failed = (r: Row, e: unknown) => log(`[pc] ${r.agent_name}: ${(e as Error).message}`);
  for (const r of rows) {
    try {
      const gone = r.wanted === 'entfernen' && (r.reported === 'entfernt' || Date.now() - Date.parse(r.wanted_at!) > DEVICE_END_DAYS * 86_400_000);
      if (gone) {
        if (r.agent_id) await removeAgent(c, r.agent_id);
        // schon ein neuer Befehl erstellt (PC neu aufgesetzt): Er bleibt gültig
        if (linkOpen(r)) await db.query("UPDATE device_watch SET enrolled_at = NULL, agent_id = NULL, wanted = 'verbinden', wanted_nr = 0, wanted_at = NULL, reported = NULL, reported_nr = 0, reported_at = NULL WHERE item_id = $1", [r.item_id]);
        else await db.query('DELETE FROM device_watch WHERE item_id = $1', [r.item_id]);
      } else if (!confirmed(r) && (!r.sent_at || (r.online && Date.now() - Date.parse(r.sent_at) > RESEND_MINUTES * 60_000))) await submit(db, c, r);
    } catch (e) {
      failed(r, e);
    }
  }
  // eindeutiger Angriff: dieselbe Adresse meldet sich immer wieder falsch an
  const online = new Map(rows.filter((r) => r.online && r.agent_id && r.wanted !== 'entfernen').map((r) => [r.agent_name, r]));
  if (!online.size) return;
  for (const f of await failedLogins(c, [...online.keys()], DEVICE_BLOCK_WINDOW_MINUTES, DEVICE_BLOCK_FAILS)) {
    const r = online.get(f.agent);
    if (!r || !isIP(f.address)) continue;
    const fresh = (await db.query(`INSERT INTO device_block (item_id, address) VALUES ($1, $2) ON CONFLICT (item_id, address) DO UPDATE SET blocked_at = now() WHERE device_block.blocked_at < now() - interval '${DEVICE_BLOCK_MINUTES} minutes'`, [r.item_id, f.address])).rowCount;
    if (!fresh) continue;
    try {
      await sendOrder(c, r.agent_id!, r.agent_name, `sperren ${f.address}`);
      await audit(db, null, 'inventory', r.item_id, 'update', `Adresse ${f.address} für ${DEVICE_BLOCK_MINUTES} Minuten gesperrt: viele falsche Anmeldungen`);
    } catch (e) {
      await db.query('DELETE FROM device_block WHERE item_id = $1 AND address = $2', [r.item_id, f.address]);
      failed(r, e);
    }
  }
  await db.query("DELETE FROM device_block WHERE blocked_at < now() - interval '1 day'");
}

export function startDeviceWatchWorker(db: Db, config: ServerConfig, log: (m: string) => void, everyMs = 15_000): () => void {
  if (!devicesCfg(config)) return () => undefined;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let last = '';
  const loop = async () => {
    let error = '';
    try {
      await deviceTick(db, config, log);
    } catch (e) {
      error = (e as Error).message;
      if (error !== last) log(`[pc] Fehler: ${error}`);
    }
    last = error;
    if (!stopped) timer = setTimeout(() => void loop(), everyMs).unref();
  };
  timer = setTimeout(() => void loop(), everyMs).unref();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
