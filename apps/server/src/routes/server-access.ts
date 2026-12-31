/**
 * 7.3 CMX-Zugang je Server (CMX Server + Termix-Plugin): öffentlicher CMX-Schlüssel, Host-Schlüssel per SHA-256
 * bestätigt. Grundlage für Host-Sicherheit (7.4) und künftige Website-Deployments. Nur die Administration ändert.
 */
import { ApiError, type ServerAccess, type ServerAccessCheck } from '@cmx/contracts';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import type { Actor } from '../engine/types';
import { requirePerm } from '../engine/repo';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { withTermix } from '../termix/client';
import { syncServer } from './terminal';

const PLUGIN = '/plugin-api/cmx-one';
const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null);

function requireAdmin(actor: Actor, perm: 'servers.write') {
  requirePerm(actor, perm);
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
}

export function registerServerAccessRoutes(r: Router, { db, config }: AppDeps): void {
  /* ------------------------------------------------------------ CMX-Zugang je Server */
  async function accessOf(serverId: string): Promise<ServerAccess> {
    const s = (await db.query('SELECT ssh_user, access_fingerprint, access_verified_at FROM server WHERE id = $1 AND deleted_at IS NULL', [serverId])).rows[0];
    if (!s) throw new ApiError('not_found', 'Server nicht gefunden.');
    const key = config.termix?.publicKey ?? '';
    return {
      configured: !!(config.termix?.credentialId && key),
      publicKey: key,
      installCommand: key ? `mkdir -p ~/.ssh && chmod 700 ~/.ssh && grep -qxF '${key}' ~/.ssh/authorized_keys 2>/dev/null || echo '${key}' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys` : '',
      sshUser: s.ssh_user,
      fingerprint: s.access_fingerprint,
      verifiedAt: iso(s.access_verified_at),
    };
  }

  r.get('/api/v1/servers/:id/cmx-access', async (req) => {
    requirePerm(actorOf(req), 'servers.read');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Server nicht gefunden.');
    return accessOf(req.params.id!);
  });

  r.post('/api/v1/servers/:id/cmx-access/verify', async (req): Promise<ServerAccessCheck> => {
    const actor = actorOf(req);
    requireAdmin(actor, 'servers.write');
    const c = config.termix;
    if (!c?.credentialId) throw new ApiError('unavailable', 'Termix mit CMX-Zugang ist nicht eingerichtet (deploy/cmx.sh termix-setup).');
    if (!UUID_RE.test(req.params.id!)) throw new ApiError('not_found', 'Server nicht gefunden.');
    const b = await req.body();
    const expected = isRecord(b) && typeof b.fingerprint === 'string' ? b.fingerprint : null;
    if (expected !== null && !/^SHA256:[A-Za-z0-9+/]{43}$/.test(expected)) throw new ApiError('validation', 'Ungültiger Fingerabdruck.');
    const server = (await db.query('SELECT id, name, hostname, host(ip_address) AS ip_address, ssh_port, ssh_user, access_fingerprint, external FROM server WHERE id = $1 AND deleted_at IS NULL', [req.params.id])).rows[0];
    if (!server) throw new ApiError('not_found', 'Server nicht gefunden.');
    if (server.external) throw new ApiError('validation', 'Externer Server: CMX One hat hier keinen Zugang.');
    const hostId = await syncServer(db, c, server);
    let res: { state: 'verified' | 'confirm'; fingerprint: string | null };
    try {
      res = await withTermix(c, (api) => api('POST', `${PLUGIN}/access/verify`, { installation: c.installation, host_id: hostId, expected: expected ?? server.access_fingerprint ?? null }, 30_000));
    } catch (e) {
      const reason = (e as { reason?: string }).reason;
      const text: Record<string, string> = {
        access_denied: `Der Server lehnt den CMX-Schlüssel ab. Bitte den öffentlichen Schlüssel beim SSH-Benutzer „${server.ssh_user}“ eintragen.`,
        host_key_changed: 'Der Host-Schlüssel des Servers stimmt nicht mit dem bestätigten Fingerabdruck überein. Verbindung abgelehnt.',
        unreachable: 'Server nicht erreichbar.',
        timeout: 'Zeitüberschreitung beim Verbinden.',
      };
      if (reason && text[reason]) throw new ApiError(reason === 'host_key_changed' ? 'conflict' : 'validation', text[reason]);
      throw e;
    }
    if (res.state === 'confirm') {
      if (!res.fingerprint || !/^SHA256:[A-Za-z0-9+/]{43}$/.test(res.fingerprint)) throw new ApiError('unavailable', 'Termix lieferte keinen gültigen Fingerabdruck.');
      return { state: 'confirm', fingerprint: res.fingerprint };
    }
    const fp = res.fingerprint ?? expected ?? server.access_fingerprint ?? null;
    await db.query('UPDATE server SET access_fingerprint = $2, access_verified_at = now() WHERE id = $1', [server.id, fp]);
    await audit(db, actor, 'server', server.id, 'update', `CMX-Zugang geprüft${fp ? ` (Host-Schlüssel ${fp})` : ' (Host-Schlüssel in Termix bestätigt)'}`);
    return { state: 'verified', access: await accessOf(server.id) };
  }, { stepUp: true });

}
