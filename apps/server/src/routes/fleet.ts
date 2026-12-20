/**
 * Geräte-Überwachung pro Kunde (FleetDM, Reiny 20.12.2026): Geräte eines Kontakts (Karte „Geräte (Fleet)“ im Kontakt)
 * und Zuweisung von Hand für Geräte ohne passende Seriennummer im Inventar (Monitor → FleetDM, „Nicht zugeordnet“).
 * Lesen braucht Leserecht auf Kontakt und Server, Zuweisen Schreibrecht auf Server; jede Zuweisung wird protokolliert.
 */
import { ApiError, type FleetContactHosts } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { checkRowAccess, requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import { contacts } from '../entities';
import { fleetHostsOfContact, fleetSyncState } from '../fleet/hosts';
import type { Router } from '../http/http';
import { resetMonitorCache } from '../monitoring/overview';

export function registerFleetRoutes(r: Router, { db, config }: AppDeps): void {
  const configured = !!config.monitoring.fleet;
  const publicUrl = config.serviceLinks.devices ?? null;

  r.get('/api/v1/fleet/contacts/:id/hosts', async (req): Promise<FleetContactHosts> => {
    const actor = actorOf(req);
    requirePerm(actor, 'contacts.read');
    requirePerm(actor, 'servers.read');
    const id = String(req.params.id ?? '');
    if (!UUID_RE.test(id)) throw new ApiError('validation', 'Ungültige Kontakt-ID.');
    await checkRowAccess(db, contacts as never, id, actor, 'read');
    if (!configured) return { configured: false, simulated: false, syncedAt: null, hosts: [] };
    const [hosts, state] = await Promise.all([fleetHostsOfContact(db, id, publicUrl), fleetSyncState(db)]);
    return { configured: true, simulated: false, syncedAt: state.syncedAt, hosts };
  });

  r.put('/api/v1/fleet/hosts/:id/contact', async (req): Promise<void> => {
    const actor = actorOf(req);
    requirePerm(actor, 'servers.write');
    const hostId = Number(req.params.id);
    if (!Number.isSafeInteger(hostId) || hostId <= 0) throw new ApiError('validation', 'Ungültiges Gerät.');
    const body = await req.body();
    if (!isRecord(body) || !(body.contactId === null || (typeof body.contactId === 'string' && UUID_RE.test(body.contactId)))) throw new ApiError('validation', 'Ungültiger Kontakt.');
    const contactId = body.contactId as string | null;
    if (contactId) await checkRowAccess(db, contacts as never, contactId, actor, 'read');
    const host = (await db.query('SELECT name FROM fleet_host WHERE fleet_id = $1', [hostId])).rows[0] as { name: string } | undefined;
    if (!host) throw new ApiError('not_found', 'Gerät nicht gefunden.');
    if (contactId) {
      const c = (await db.query('SELECT display_name FROM contact WHERE id = $1 AND deleted_at IS NULL', [contactId])).rows[0] as { display_name: string } | undefined;
      if (!c) throw new ApiError('not_found', 'Kontakt nicht gefunden.');
      await db.query('UPDATE fleet_host SET contact_id = $2 WHERE fleet_id = $1', [hostId, contactId]);
      await audit(db, actor, 'contact', contactId, 'update', `FleetDM: Gerät „${host.name}“ zugewiesen`);
    } else {
      const prev = (await db.query('UPDATE fleet_host h SET contact_id = NULL FROM fleet_host o WHERE h.fleet_id = $1 AND o.fleet_id = h.fleet_id RETURNING o.contact_id', [hostId])).rows[0] as { contact_id: string | null } | undefined;
      if (prev?.contact_id) await audit(db, actor, 'contact', prev.contact_id, 'update', `FleetDM: Zuweisung von Gerät „${host.name}“ entfernt`);
    }
    resetMonitorCache();
  });
}
