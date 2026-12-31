/**
 * Linux-PCs von Kunden überwachen und vom Netz trennen (31.12.2026, Reiny, Regel 189), Karte am Gerät im Inventar; nur
 * Administration, Trennen, Verbinden und Beenden mit Passkey (Regel 182).
 *
 * Öffentlich (deploy/Caddyfile gibt genau diese Wege frei und schreibt sie nicht ins Zugriffsprotokoll):
 * - GET  /pc/<Link>: Skript zum Aufnehmen; nennt weder Kunde noch Gerät und verbraucht den Link nicht
 * - POST /pc/<Link>/start: Link verbrauchen, Name und Token für die Anmeldung bei Wazuh
 */
import { ApiError, type DeviceWatch } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import type { Actor } from '../engine/types';
import { isRecord } from '../engine/values';
import { createLink, deviceEnroll, deviceScript, deviceStatus, endDevice, separateDevice } from '../device-watch/watch';
import { RawResponse, type Req, type Router } from '../http/http';

function admin(req: Req): Actor {
  const actor = actorOf(req);
  requirePerm(actor, 'inventory.write');
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
  return actor;
}
const plain = (status: number, text: string) => new RawResponse(status, { 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Cache-Control': 'private, no-store', 'Content-Type': 'text/plain; charset=utf-8' }, text);
// mit Status 200, sonst zeigt der Befehl am PC gar nichts an
const GONE = '#!/usr/bin/env bash\necho "Dieser Befehl gilt nicht mehr. Er wurde schon benutzt oder ist abgelaufen. In CMX One am Gerät einen neuen erstellen."\nexit 1\n';

export function registerDeviceWatchRoutes(r: Router, { db, config }: AppDeps): void {
  const base = '/api/v1/inventory/:id/watch';
  r.get(base, async (req): Promise<DeviceWatch> => {
    admin(req);
    return deviceStatus(db, config, req.params.id!);
  });
  r.post(`${base}/link`, async (req) => createLink(db, config, admin(req), req.params.id!));
  r.post(`${base}/network`, async (req) => {
    const actor = admin(req);
    const b = await req.body();
    if (!isRecord(b) || typeof b.separated !== 'boolean') throw new ApiError('validation', 'Erwartet { separated }.');
    return separateDevice(db, config, actor, req.params.id!, b.separated);
  }, { stepUp: true });
  r.post(`${base}/end`, async (req) => endDevice(db, config, admin(req), req.params.id!), { stepUp: true });

  const open = { public: true, noCsrf: true };
  r.get('/pc/:token', async (req) => plain(200, (await deviceScript(db, config, req.params.token!)) ?? GONE), open);
  r.post('/pc/:token/start', async (req) => {
    const out = await deviceEnroll(db, config, req.params.token!);
    return out ? plain(200, out) : plain(410, 'Dieser Befehl gilt nicht mehr.');
  }, open);
}
