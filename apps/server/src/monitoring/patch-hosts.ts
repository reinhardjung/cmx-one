/**
 * PatchMon-Hosts und die Server in CMX One (Regel 162): Für jeden Host der Liste der zugehörige Server, ob CMX ihn neu
 * starten und Updates installieren kann (sonst der Grund) und der laufende oder letzte Auftrag. Zugeordnet wird nur, was
 * eindeutig ist, damit nie der falsche Server neu startet: über die Kennung des eigenen CMX-Servers, sonst über den Namen
 * oder den vollen Hostnamen. Ein kurzer Rechnername („web1“) genügt nicht.
 */
import { HOST_ACTIONS, type HostActionKind, type HostActionState, type MonitorDetail, type MonitorPatchHost } from '@cmx/contracts';
import type { ServerConfig } from '../config';
import type { Db } from '../db/pool';
import { hostsecReady, ownServerId } from '../hostsec/actions';
import { hostingRebootReady } from '../hostsec/reboot';

interface Srv {
  id: string;
  name: string;
  hostname: string;
  external: boolean;
  access: boolean;
}

export async function withPatchServers(db: Db, config: Pick<ServerConfig, 'hostsecDir' | 'termix'>, detail: MonitorDetail): Promise<MonitorDetail> {
  if (!detail.tables.some((t) => t.rows.some((r) => r.patch))) return detail;
  const ownId = await ownServerId(db);
  const servers = (await db.query('SELECT id, name, hostname, external, access_verified_at IS NOT NULL AS access FROM server WHERE deleted_at IS NULL AND NOT archived')).rows as Srv[];
  const ownHosts = new Set((await db.query('SELECT lower(name) AS name FROM monitor_patch_host WHERE own')).rows.map((r) => r.name as string));
  const runs = new Map(
    (
      await db.query(
        `SELECT DISTINCT ON (server_id) server_id, action, state, created_at, finished_at FROM host_action
          WHERE action IN ('reboot','updates_reboot') AND (state IN ('queued','running') OR finished_at > now() - interval '1 day') ORDER BY server_id, created_at DESC`,
      )
    ).rows.map((r) => [r.server_id as string, r]),
  );
  const same = (a: string, b: string) => !!a && a.trim().toLowerCase() === b.trim().toLowerCase();
  const matches = (name: string) => (ownHosts.has(name.toLowerCase()) ? servers.filter((s) => s.id === ownId) : servers.filter((s) => same(s.name, name) || same(s.hostname, name)));

  const names = detail.tables.flatMap((t) => t.rows.filter((r) => r.patch).map((r) => String(r.cells.name)));
  const used = new Map<string, number>();
  for (const n of names) for (const s of matches(n)) used.set(s.id, (used.get(s.id) ?? 0) + 1);

  const connect = async (name: string): Promise<Pick<MonitorPatchHost, 'server' | 'reason' | 'run'>> => {
    const none = (reason: string) => ({ server: null, reason, run: null });
    const found = matches(name);
    if (!found.length) return none(`Kein Server in CMX One hat den Namen oder Hostnamen «${name}».`);
    if (found.length > 1) return none(`Mehrere Server in CMX One heissen «${name}».`);
    const s = found[0]!;
    if (used.get(s.id)! > 1) return none(`Mehrere Hosts in PatchMon gehören zum Server «${s.name}».`);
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
