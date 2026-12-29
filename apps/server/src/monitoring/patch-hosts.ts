/**
 * PatchMon-Hosts und die Server in CMX One (Regel 162): Für jeden Host der Liste der zugehörige Server, ob CMX ihn neu
 * starten und Updates installieren kann (sonst der Grund) und der laufende oder letzte Auftrag. Zugeordnet wird nur, was
 * eindeutig ist, damit nie der falsche Server neu startet: über die Kennung des eigenen CMX-Servers, sonst über den Namen
 * oder den vollen Hostnamen. Ein kurzer Rechnername („web1“) genügt nicht.
 * Dazu die Notizen über Updates, die direkt in PatchMon gestartet wurden.
 */
import { ApiError, HOST_ACTIONS, regionTimeZone, type HostActionKind, type HostActionState, type MonitorDetail, type MonitorPatchHost } from '@cmx/contracts';
import type { ServerConfig } from '../config';
import { withTx, type Db } from '../db/pool';
import { addServerNote, hostsecReady, ownServerId } from '../hostsec/actions';
import { hostingRebootReady } from '../hostsec/reboot';

interface Srv {
  id: string;
  name: string;
  hostname: string;
  external: boolean;
  access: boolean;
}

/** Zuordnung aller gemeldeten Hosts: eindeutiger Server oder der Grund, warum es keinen gibt */
async function patchServers(db: Db): Promise<{ ownId: string | null; find: (host: string) => { server: Srv; reason: null } | { server: null; reason: string } }> {
  const ownId = await ownServerId(db);
  const servers = (await db.query('SELECT id, name, hostname, external, access_verified_at IS NOT NULL AS access FROM server WHERE deleted_at IS NULL AND NOT archived')).rows as Srv[];
  const hosts = (await db.query('SELECT name, own FROM monitor_patch_host')).rows as { name: string; own: boolean }[];
  const ownHosts = new Set(hosts.filter((h) => h.own).map((h) => h.name.toLowerCase()));
  const same = (a: string, b: string) => !!a && a.trim().toLowerCase() === b.trim().toLowerCase();
  const matches = (name: string) => (ownHosts.has(name.toLowerCase()) ? servers.filter((s) => s.id === ownId) : servers.filter((s) => same(s.name, name) || same(s.hostname, name)));
  const used = new Map<string, number>();
  for (const h of hosts) for (const s of matches(h.name)) used.set(s.id, (used.get(s.id) ?? 0) + 1);
  const none = (reason: string) => ({ server: null, reason });
  return {
    ownId,
    find(name) {
      const found = matches(name);
      if (!found.length) return none(`Kein Server in CMX One hat den Namen oder Hostnamen «${name}».`);
      if (found.length > 1) return none(`Mehrere Server in CMX One heissen «${name}».`);
      if ((used.get(found[0]!.id) ?? 0) > 1) return none(`Mehrere Hosts in PatchMon gehören zum Server «${found[0]!.name}».`);
      return { server: found[0]!, reason: null };
    },
  };
}

const RUN_TEXT: Record<string, string> = { succeeded: 'erledigt', failed: 'fehlgeschlagen', cancelled: 'abgebrochen', unknown_result: 'Ergebnis unklar' };

/**
 * Direkt in PatchMon gestartete Updates (gemeldet von services/patchmon/alarms.py): einmal als Notiz am Server mit dem
 * Zeitpunkt des Laufs. Bricht die Verbindung zum Agenten ab, meldet PatchMon das echte Ergebnis manchmal später; nur dann
 * folgt eine zweite Notiz. stored = false: kein eindeutiger Server, der Lauf wird später erneut gemeldet.
 */
export async function storePatchRun(db: Db, payload: unknown): Promise<{ schema: 1; accepted: true; stored: boolean }> {
  const o = (payload ?? {}) as Record<string, unknown>;
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const id = text(o.id, 80);
  const state = text(o.state, 20);
  const start = new Date(text(o.started_at, 40));
  const end = new Date(text(o.finished_at, 40));
  if (!id || !Object.hasOwn(RUN_TEXT, state) || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw new ApiError('validation', 'PatchMon-Lauf: Kennung, Ergebnis oder Zeitpunkt fehlt.');
  const host = (await db.query('SELECT name FROM monitor_patch_host WHERE host_id = $1', [text(o.host_id, 80)])).rows[0] as { name: string } | undefined;
  const server = host ? (await patchServers(db)).find(host.name).server : null;
  if (!server) return { schema: 1, accepted: true, stored: false };
  const packages = (Array.isArray(o.packages) ? o.packages.slice(0, 1000) : []).flatMap((p) => {
    const [name, from, to] = (Array.isArray(p) ? p : []).map((x) => text(x, 200));
    return name ? [name + (from && to ? ` ${from} → ${to}` : to ? ` ${to} (neu)` : '')] : [];
  });
  const time = (d: Date) => d.toLocaleString('de-CH', { timeZone: regionTimeZone(), day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const user = text(o.user, 120);
  const note = [
    `Updates aus PatchMon: ${RUN_TEXT[state]}${user ? ` (ausgelöst von ${user})` : ''}`,
    `Begonnen ${time(start)}, beendet ${time(end)}.`,
    packages.length ? `${packages.length} ${packages.length === 1 ? 'Paket' : 'Pakete'}:\n${packages.join('\n')}` : 'PatchMon nennt für diesen Lauf keine Pakete.',
    text(o.error, 1000),
    text(o.output, 4000),
  ];
  await withTx(db, async (tx) => {
    const isNew = await tx.query(
      `INSERT INTO monitor_patch_run (run_id, server_id, state, finished_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (run_id) DO UPDATE SET state = EXCLUDED.state, finished_at = EXCLUDED.finished_at WHERE monitor_patch_run.state = 'unknown_result' AND EXCLUDED.state <> 'unknown_result'`,
      [id, server.id, state, end],
    );
    if (isNew.rowCount) await addServerNote(tx, server.id, note.filter(Boolean).join('\n\n'), end);
  });
  return { schema: 1, accepted: true, stored: true };
}

export async function withPatchServers(db: Db, config: Pick<ServerConfig, 'hostsecDir' | 'termix'>, detail: MonitorDetail): Promise<MonitorDetail> {
  if (!detail.tables.some((t) => t.rows.some((r) => r.patch))) return detail;
  const { ownId, find } = await patchServers(db);
  const runs = new Map(
    (
      await db.query(
        `SELECT DISTINCT ON (server_id) server_id, action, state, created_at, finished_at FROM host_action
          WHERE action IN ('reboot','updates_reboot') AND (state IN ('queued','running') OR finished_at > now() - interval '1 day') ORDER BY server_id, created_at DESC`,
      )
    ).rows.map((r) => [r.server_id as string, r]),
  );
  const connect = async (name: string): Promise<Pick<MonitorPatchHost, 'server' | 'reason' | 'run'>> => {
    const { server: s, reason: missing } = find(name);
    if (!s) return { server: null, reason: missing, run: null };
    const own = s.id === ownId;
    const r = runs.get(s.id);
    const reason = own
      ? (await hostsecReady(config)) ? null : 'Der Reparatur-Dienst ist auf diesem Server noch nicht eingerichtet. Er kommt mit dem nächsten Update von CMX One.'
      : s.external
        ? 'Externer Server: CMX One verwaltet ihn nicht.'
        : !s.access
          ? 'Der CMX-Zugang ist am Server noch nicht geprüft.'
          : (await hostingRebootReady(db, config, s.id)) ? null : 'Der Server ist noch nicht fertig vorbereitet.';
    return {
      server: { id: s.id, name: s.name, hostname: s.hostname, own },
      reason,
      run: r
        ? { action: r.action as HostActionKind, label: HOST_ACTIONS[r.action as HostActionKind].label, state: r.state as HostActionState, requestedAt: new Date(r.created_at).toISOString(), finishedAt: r.finished_at ? new Date(r.finished_at).toISOString() : null }
        : null,
    };
  };
  // Kopie: Der Stand aus PatchMon ist zwischengespeichert, Aufträge und Zuordnung sind es nicht
  const tables = await Promise.all(detail.tables.map(async (t) => ({ ...t, rows: await Promise.all(t.rows.map(async (r) => (r.patch ? { ...r, patch: { ...r.patch, ...(await connect(String(r.cells.name))) } } : r))) })));
  return { ...detail, tables };
}
