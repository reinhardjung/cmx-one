/**
 * Geräte-Überwachung pro Kunde (Reiny 20.12.2026): CMX übernimmt alle 15 Minuten die Geräte aus FleetDM in die Tabelle
 * fleet_host – nur lesend, mit dem API-Benutzer „observer“ (CMX_FLEET_TOKEN_FILE, angelegt von services/fleet/bootstrap.sh).
 *
 * Kunde eines Geräts: von Hand zugewiesen (fleet_host.contact_id) oder sonst über die Seriennummer: das Inventar-Gerät mit
 * derselben Seriennummer (ohne Gross-/Kleinschreibung) und einem Kunden. Passen mehrere Inventar-Geräte mit verschiedenen
 * Kunden, bleibt das Gerät „Nicht zugeordnet“. Fleet ohne Lizenz kennt keine Teams, deshalb keine Zuordnung in Fleet selbst.
 */
import { FLEET_SYNC_MINUTES, type FleetAssignment, type FleetHost, type FleetHostStatus } from '@cmx/contracts';
import type { MonitoringConfig } from '../config';
import { withTx, type Db } from '../db/pool';
import { get, json, SourceFailure, type SourceError } from '../monitoring/poller';

type FleetCfg = NonNullable<MonitoringConfig['fleet']>;

export interface FleetHostData {
  id: number;
  name: string;
  platform: string;
  os: string;
  serial: string;
  model: string;
  status: FleetHostStatus;
  seenAt: string | null;
  failingPolicies: number;
}

const PER_PAGE = 500;
const MAX_HOSTS = 10_000;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const count = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 1_000_000 ? v : 0);
const iso = (v: unknown): string | null => {
  if (typeof v !== 'string' || !v || v.startsWith('0001-')) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};
const auth = (c: FleetCfg) => ({ headers: { Authorization: `Bearer ${c.token}`, Accept: 'application/json' } });

/** Alle Geräte aus Fleet (seitenweise, nach ID) */
export async function fetchFleetHosts(c: FleetCfg): Promise<FleetHostData[]> {
  const out: FleetHostData[] = [];
  for (let page = 0; out.length < MAX_HOSTS; page++) {
    const r = json(await get(`${c.url}/api/v1/fleet/hosts?page=${page}&per_page=${PER_PAGE}&order_key=id&order_direction=asc`, auth(c))) as { hosts?: unknown };
    if (!Array.isArray(r.hosts)) throw new SourceFailure('invalid_response');
    for (const x of r.hosts) {
      const h = x as Record<string, unknown>;
      const id = h.id;
      if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) continue;
      const issues = (h.issues ?? {}) as Record<string, unknown>;
      out.push({
        id,
        name: str(h.display_name, 255) || str(h.computer_name, 255) || str(h.hostname, 255) || `Gerät ${id}`,
        platform: str(h.platform, 40),
        os: str(h.os_version, 160),
        serial: str(h.hardware_serial, 120),
        model: str(h.hardware_model, 160),
        status: h.status === 'online' ? 'online' : 'offline',
        seenAt: iso(h.seen_time),
        failingPolicies: count(issues.failing_policies_count),
      });
    }
    if (r.hosts.length < PER_PAGE) break;
  }
  return out;
}

/** Verschiedene CVE in der Software eines Geräts (Fleet ohne Lizenz: nur die CVE-Kennungen) */
export async function fetchFleetVulnerabilities(c: FleetCfg, hostId: number): Promise<number> {
  const r = json(await get(`${c.url}/api/v1/fleet/hosts/${hostId}/software?vulnerable=true&per_page=1000`, auth(c))) as { software?: unknown };
  if (!Array.isArray(r.software)) throw new SourceFailure('invalid_response');
  const cves = new Set<string>();
  const add = (v: unknown) => {
    const id = typeof v === 'string' ? v : v && typeof v === 'object' ? (v as { cve?: unknown }).cve : null;
    if (typeof id === 'string' && /^CVE-\d{4}-\d{3,}$/i.test(id)) cves.add(id.toUpperCase());
  };
  for (const s of r.software as Record<string, unknown>[]) {
    if (Array.isArray(s?.vulnerabilities)) s.vulnerabilities.forEach(add);
    if (Array.isArray(s?.installed_versions)) for (const v of s.installed_versions as Record<string, unknown>[]) if (Array.isArray(v?.vulnerabilities)) v.vulnerabilities.forEach(add);
  }
  return cves.size;
}

/** Abgleich: Geräte übernehmen, Schwachstellen je Gerät zählen (4 gleichzeitig), entfernte Geräte löschen */
export async function syncFleet(db: Db, c: FleetCfg): Promise<{ total: number } | SourceError> {
  let hosts: FleetHostData[];
  try {
    hosts = await fetchFleetHosts(c);
  } catch (e) {
    const code: SourceError = e instanceof SourceFailure ? e.code : 'unreachable';
    await db.query(`INSERT INTO fleet_sync (id, error) VALUES (true, $1) ON CONFLICT (id) DO UPDATE SET error = EXCLUDED.error`, [code]);
    return code;
  }
  const vulns = new Map<number, number | null>();
  let next = 0;
  const worker = async () => {
    while (next < hosts.length) {
      const h = hosts[next++]!;
      // einzelnes Gerät ohne Antwort: bisherigen Wert behalten
      vulns.set(h.id, await fetchFleetVulnerabilities(c, h.id).catch(() => null));
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  await withTx(db, async (tx) => {
    for (const h of hosts) {
      await tx.query(
        `INSERT INTO fleet_host (fleet_id, name, platform, os_version, hardware_serial, hardware_model, status, seen_at, failing_policies, vulnerabilities, synced_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
         ON CONFLICT (fleet_id) DO UPDATE SET name = EXCLUDED.name, platform = EXCLUDED.platform, os_version = EXCLUDED.os_version,
           hardware_serial = EXCLUDED.hardware_serial, hardware_model = EXCLUDED.hardware_model, status = EXCLUDED.status, seen_at = EXCLUDED.seen_at,
           failing_policies = EXCLUDED.failing_policies, vulnerabilities = coalesce(EXCLUDED.vulnerabilities, fleet_host.vulnerabilities), synced_at = now()`,
        [h.id, h.name, h.platform, h.os, h.serial, h.model, h.status, h.seenAt, h.failingPolicies, vulns.get(h.id) ?? null],
      );
    }
    await tx.query('DELETE FROM fleet_host WHERE NOT (fleet_id = ANY($1::bigint[]))', [hosts.map((h) => h.id)]);
    await tx.query(`INSERT INTO fleet_sync (id, synced_at, error) VALUES (true, now(), NULL) ON CONFLICT (id) DO UPDATE SET synced_at = now(), error = NULL`);
  });
  return { total: hosts.length };
}

export function startFleetWorker(db: Db, c: MonitoringConfig, log: (m: string) => void, everyMs = FLEET_SYNC_MINUTES * 60_000): () => void {
  const fleet = c.fleet;
  if (!fleet) return () => undefined;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await syncFleet(db, fleet);
      if (typeof r === 'string') log(`[fleet] Abgleich fehlgeschlagen: ${r}`);
    } catch (e) {
      log(`[fleet] Fehler: ${(e as Error).message}`);
    } finally {
      running = false;
    }
  };
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  void tick();
  return () => clearInterval(t);
}

/* ------------------------------------------------------------------------------- Abfragen */
/**
 * Geräte mit wirksamem Kunden: von Hand zugewiesen (Kontakt nicht im Papierkorb) vor Seriennummer im Inventar (genau ein
 * Kunde). $1 = Filter auf den Kunden (null = alle).
 */
const HOSTS_SQL = `
  SELECT h.*, coalesce(m.id, s.contact_id) AS eff_contact,
         CASE WHEN m.id IS NOT NULL THEN 'manual' WHEN s.contact_id IS NOT NULL THEN 'serial' END AS assignment
    FROM fleet_host h
    LEFT JOIN contact m ON m.id = h.contact_id AND m.deleted_at IS NULL
    LEFT JOIN LATERAL (
      SELECT CASE WHEN count(DISTINCT i.contact_id) = 1 THEN (array_agg(i.contact_id))[1] END AS contact_id
        FROM inventory_item i JOIN contact ic ON ic.id = i.contact_id AND ic.deleted_at IS NULL
       WHERE h.hardware_serial <> '' AND i.deleted_at IS NULL AND i.serial_number <> ''
         AND upper(btrim(i.serial_number)) = upper(btrim(h.hardware_serial))
    ) s ON true`;

interface HostRow {
  fleet_id: string;
  name: string;
  platform: string;
  os_version: string;
  hardware_serial: string;
  hardware_model: string;
  status: FleetHostStatus;
  seen_at: Date | null;
  failing_policies: number;
  vulnerabilities: number | null;
  eff_contact: string | null;
  assignment: FleetAssignment | null;
}

const toHost = (r: HostRow, publicUrl: string | null): FleetHost => ({
  id: Number(r.fleet_id),
  name: r.name,
  os: r.os_version,
  platform: r.platform,
  serial: r.hardware_serial,
  model: r.hardware_model,
  status: r.status,
  seenAt: r.seen_at ? new Date(r.seen_at).toISOString() : null,
  failingPolicies: r.failing_policies,
  vulnerabilities: r.vulnerabilities,
  url: publicUrl ? `${publicUrl.replace(/\/$/, '')}/hosts/${r.fleet_id}` : null,
  contactId: r.eff_contact,
  assignment: r.assignment,
});

/** Reihenfolge: offline zuerst, dann nach Name */
const ORDER = `ORDER BY (status = 'online'), lower(name), fleet_id`;

export async function fleetHostsOfContact(db: Db, contactId: string, publicUrl: string | null): Promise<FleetHost[]> {
  const rows = (await db.query(`SELECT * FROM (${HOSTS_SQL}) x WHERE eff_contact = $1 ${ORDER}`, [contactId])).rows as HostRow[];
  return rows.map((r) => toHost(r, publicUrl));
}

export async function allFleetHosts(db: Db, publicUrl: string | null): Promise<FleetHost[]> {
  const rows = (await db.query(`SELECT * FROM (${HOSTS_SQL}) x ${ORDER}`)).rows as HostRow[];
  return rows.map((r) => toHost(r, publicUrl));
}

export async function fleetSyncState(db: Db): Promise<{ syncedAt: string | null; error: SourceError | null }> {
  const r = (await db.query('SELECT synced_at, error FROM fleet_sync WHERE id')).rows[0] as { synced_at: Date | null; error: SourceError | null } | undefined;
  return { syncedAt: r?.synced_at ? new Date(r.synced_at).toISOString() : null, error: r?.error ?? null };
}
