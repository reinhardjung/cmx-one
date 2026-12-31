/**
 * 7.1 Terminal und Snippets wie Altversion (docs/termix.md): Server werden nach dem Speichern bzw. beim Öffnen in
 * Termix abgeglichen (ohne SSH-Geheimnisse, Freigabe „connect“ für die Termix-Administratorrolle). Snippets laufen nur
 * nach ausdrücklicher Freigabe in CMX (Inhalt per SHA-256 gebunden) in einer neuen, echten Termix-Sitzung; das Ergebnis
 * meldet das CMX-Termix-Plugin. Öffnen und Ausführen nur für die Administration mit Schreibrecht auf Server.
 */
import { ApiError, snippetExecutable, sshAddress, type Snippet, type SnippetExecution, type SnippetExecutionStart, type TerminalObject, type TerminalStatus, type TerminalTarget } from '@cmx/contracts';
import { createHash, randomUUID } from 'node:crypto';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Db, type Queryable } from '../db/pool';
import type { Actor } from '../engine/types';
import { loadRecords, requirePerm } from '../engine/repo';
import { snippets } from '../entities';
import { isRecord, UUID_RE } from '../engine/values';
import type { Router } from '../http/http';
import { termixMarker, withTermix, type TermixConfig, type TermixHost } from '../termix/client';

const PLUGIN = '/plugin-api/cmx-one';
const hex32 = (uuid: string) => uuid.replace(/-/g, '').toLowerCase();
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest();
const FINAL = new Set(['succeeded', 'failed', 'unknown', 'expired']);

function requireTerminal(actor: Actor) {
  requirePerm(actor, 'servers.write');
  if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Terminal und Snippet-Ausführung sind der Administration vorbehalten.');
}

interface ServerRow {
  id: string;
  name: string;
  hostname: string;
  ip_address: string | null;
  ssh_port: number;
  ssh_user: string;
  external?: boolean;
}

async function targetOf(q: Queryable, kind: TerminalObject, id: string): Promise<{ server: ServerRow; objectId: string; path: string | null }> {
  if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Nicht gefunden.');
  let serverId = id;
  let path: string | null = null;
  if (kind === 'instance') {
    const inst = (await q.query('SELECT server_id, install_path FROM instance WHERE id = $1 AND deleted_at IS NULL', [id])).rows[0];
    if (!inst) throw new ApiError('not_found', 'Instanz nicht gefunden.');
    if (!inst.server_id) throw new ApiError('validation', 'Der Instanz ist kein Server zugeordnet.');
    serverId = inst.server_id;
    path = inst.install_path || null;
  }
  const server = (await q.query<ServerRow>('SELECT id, name, hostname, host(ip_address) AS ip_address, ssh_port, ssh_user, external FROM server WHERE id = $1 AND deleted_at IS NULL', [serverId])).rows[0];
  if (!server) throw new ApiError('not_found', 'Server nicht gefunden.');
  if (server.external) throw new ApiError('validation', 'Externer Server: CMX One hat hier keinen Zugang.');
  return { server, objectId: id, path };
}

/** Server in Termix anlegen bzw. abgleichen; liefert die Host-ID. Konflikte statt Überschreiben fremder Änderungen. */
/** Domain aus dem Servernamen „Domain · Typ“ (z. B. „cloudmeister.one · ONE“ → „cloudmeister.one“), sonst null */
export function termixDomain(name: string): string | null {
  const i = name.indexOf(' · ');
  const domain = i > 0 ? name.slice(0, i).trim() : '';
  return domain && domain.length <= 100 ? domain : null;
}

/** Termix-Ordner beim Anlegen: Domain aus dem Namensschema, sonst „CMX One“ */
export function termixFolder(name: string): string {
  return termixDomain(name) ?? 'CMX One';
}

/** VPN dieser Installation (Regel 181): Adresse des gemeinsamen VPN-Servers, leer = eigenes NetBird */
export const vpnNet = () => (process.env.CMX_HOSTING_NETBIRD_SHARED?.trim() === '1' ? (process.env.CMX_HOSTING_NETBIRD_URL?.trim() ?? '') : '');

/**
 * NetBird-IP eines vorbereiteten Hosting-Servers (Regel 96); dann verbindet sich Termix darüber, öffentliches SSH ist zu.
 * Nur im selben Netz wie dieser CMX-Server (Regel 181): Nach dem Wechsel des VPN geht es über die öffentliche Adresse
 * weiter (der Website-Server lässt SSH von diesem CMX-Server zu), bis der Website-Server auch gewechselt hat.
 */
export async function vpnIpOf(q: Queryable, serverId: string): Promise<string | null> {
  const r = (await q.query<{ ip: string | null }>("SELECT host(vpn_ip) AS ip FROM server_hosting WHERE server_id = $1 AND coalesce(vpn_net, '') = $2", [serverId, vpnNet()])).rows[0];
  return r?.ip ?? null;
}

/** Termix-Host eines Servers; steht dort noch die Adresse eines anderen VPN, wird zuerst abgeglichen */
export async function termixHostId(db: Db, cfg: TermixConfig, server: ServerRow): Promise<number> {
  const link = (await db.query<{ host_id: number; address: string }>('SELECT host_id, address FROM server_termix_link WHERE server_id = $1', [server.id])).rows[0];
  if (link && (!/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(link.address) || link.address === (await vpnIpOf(db, server.id)))) return link.host_id;
  return syncServer(db, cfg, server);
}

export async function syncServer(db: Db, cfg: TermixConfig, server: ServerRow): Promise<number> {
  const address = sshAddress({ hostname: server.hostname, ipAddress: server.ip_address ?? '', vpnIp: await vpnIpOf(db, server.id) });
  if (!address || !server.ssh_user) throw new ApiError('validation', 'Für das Terminal Hostname bzw. IP-Adresse und SSH-Benutzer am Server ergänzen.');
  const payload = { name: server.name, ip: address, port: server.ssh_port, username: server.ssh_user, notes: termixMarker(cfg, server.id) };
  // Ordner in Termix = Gruppe wie in Uptime Kuma, PatchMon und Wazuh: Domain aus dem Namensschema „Domain · Typ“.
  // Ohne Domain im Namen gibt CMX den Ordner nur beim Anlegen vor; einen in Termix gewählten Ordner lässt es dann stehen.
  const domain = termixDomain(server.name);
  const folder = termixFolder(server.name);
  const origin = cfg.publicUrl.replace(/\/$/, '');
  const link = (await db.query('SELECT * FROM server_termix_link WHERE server_id = $1', [server.id])).rows[0];
  if (link && link.origin !== origin) throw new ApiError('conflict', 'Der Server gehört zu einer anderen Termix-Anbindung.');
  // 7.3 CMX-Zugang: Eintrag nutzt den CMX-Schlüssel des Connectors. Entscheid 14.12.2026: die Freigabe an die
  // Termix-Administratoren (Gruppe cmx_admin über Pocket ID) gibt diesen Zugang mit (shareSshAuth), sonst steht der
  // Server zwar in Termix, lässt sich aber ohne eigenen Schlüssel nicht verbinden. Der private Schlüssel bleibt in Termix.
  const access = cfg.credentialId
    ? { authType: 'key', credentialId: cfg.credentialId, overrideCredentialUsername: true, shareSshAuth: true }
    : { authType: 'none', shareSshAuth: false };
  const same = (h: Partial<TermixHost>, p: typeof payload) => h.name === p.name && h.ip === p.ip && Number(h.port) === p.port && h.username === p.username;
  const hostId = await withTermix(cfg, async (api) => {
    // nach einem abgebrochenen Anlegen über das unveränderliche Kennzeichen wiederfinden
    const hosts = await api<TermixHost[]>('GET', '/host/db/host');
    const matches = (Array.isArray(hosts) ? hosts : []).filter((h) => h?.notes === payload.notes);
    if (matches.length > 1 || (link && (!matches.length || matches[0]!.id !== link.host_id))) throw new ApiError('conflict', 'Die Termix-Zuordnung wurde verändert. Bitte den Eintrag in Termix prüfen.');
    let host: TermixHost;
    if (!matches.length) {
      host = await api<TermixHost>('POST', '/host/db/host', { ...payload, connectionType: 'ssh', enableSsh: true, statusCheckEnabled: false, folder, ...access });
    } else {
      host = matches[0]!;
      if (host.userId && host.userId !== cfg.userId) throw new ApiError('conflict', 'Der Termix-Eintrag gehört nicht zur CMX-Anbindung.');
      if (!same(host, payload) || (domain && host.folder !== domain) || !!host.shareSshAuth !== access.shareSshAuth || (cfg.credentialId && (host.authType !== 'key' || Number(host.credentialId) !== cfg.credentialId))) {
        // in Termix geänderte Verbindungsdaten nicht stillschweigend überschreiben
        if (link && !same(host, { name: link.name, ip: link.address, port: link.port, username: link.username, notes: payload.notes })) throw new ApiError('conflict', 'Die Verbindungsdaten wurden in Termix geändert. Bitte zuerst dort prüfen.');
        // Termix ersetzt beim PUT den ganzen Eintrag: übrige Einstellungen erhalten, nie SSH-Anmeldedaten senden
        const keep = ['connectionType', 'folder', 'tags', 'credentialId', 'overrideCredentialUsername', 'shareSshAuth', 'pin', 'jumpHosts', 'statusCheckEnabled', 'statusCheckInterval', 'sshOptions', 'enableSsh', 'enableFileManager', 'enableTunnel', 'authType'];
        const preserved = Object.fromEntries(Object.entries(host).filter(([k]) => keep.includes(k)));
        host = await api<TermixHost>('PUT', `/host/db/host/${host.id}`, { ...preserved, ...payload, ...access, ...(domain ? { folder: domain } : {}) });
      }
    }
    if (!Number.isInteger(host?.id) || host.id < 1) throw new ApiError('unavailable', 'Termix hat keinen gültigen Server bestätigt.');
    const shared = await api<{ success?: boolean }>('POST', `/rbac/host/${host.id}/share`, { targets: [{ type: 'role', id: cfg.shareRoleId }], permissionLevel: 'connect' });
    if (shared?.success !== true) throw new ApiError('unavailable', 'Termix hat die Freigabe nicht bestätigt.');
    return host.id;
  });
  await db.query(
    `INSERT INTO server_termix_link (server_id, host_id, origin, name, address, port, username) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (server_id) DO UPDATE SET host_id = $2, origin = $3, name = $4, address = $5, port = $6, username = $7, synced_at = now()`,
    [server.id, hostId, origin, payload.name, payload.ip, payload.port, payload.username],
  );
  return hostId;
}

const dto = (x: Record<string, unknown>): SnippetExecution => ({
  id: x.id as string,
  snippetId: (x.snippet_id as string) ?? '',
  snippetName: x.snippet_name as string,
  objectType: x.object_type as TerminalObject,
  objectId: x.object_id as string,
  serverId: x.server_id as string,
  state: x.state as SnippetExecution['state'],
  exitCode: (x.exit_code as number | null) ?? null,
  contentSha256: (x.content_sha256 as Buffer).toString('hex'),
  createdAt: new Date(x.created_at as string).toISOString(),
  startedAt: x.started_at ? new Date(x.started_at as string).toISOString() : null,
  finishedAt: x.finished_at ? new Date(x.finished_at as string).toISOString() : null,
  actorName: (x.actor_name as string) ?? '',
});
const SELECT = `SELECT e.*, coalesce(u.display_name, '') AS actor_name FROM snippet_execution e LEFT JOIN app_user u ON u.id = e.actor_id`;

export function registerTerminalRoutes(r: Router, { db, config }: AppDeps): void {
  const cfg = () => config.termix;
  const kindOf = (k: string | undefined): TerminalObject => {
    if (k !== 'server' && k !== 'instance') throw new ApiError('not_found', 'Unbekannter Typ.');
    return k;
  };

  r.get('/api/v1/terminal/status', async (req): Promise<TerminalStatus> => {
    requirePerm(actorOf(req), 'servers.read');
    const c = cfg();
    return { configured: !!c, publicUrl: c?.publicUrl ?? '' };
  });

  r.post('/api/v1/terminal/:kind/:id/open', async (req): Promise<TerminalTarget> => {
    const actor = actorOf(req);
    requireTerminal(actor);
    const c = cfg();
    if (!c) throw new ApiError('unavailable', 'Termix ist nicht eingerichtet (deploy/cmx.sh termix-setup).');
    const { server } = await targetOf(db, kindOf(req.params.kind), req.params.id!);
    const hostId = await syncServer(db, c, server);
    await audit(db, actor, 'server', server.id, 'access', 'Terminal in Termix geöffnet');
    return { hostId, url: `${c.publicUrl.replace(/\/$/, '')}/?view=terminal&hostId=${hostId}#cmx-server` };
  }, { stepUp: true });

  r.get('/api/v1/terminal/:kind/:id/snippets', async (req): Promise<Snippet[]> => {
    requirePerm(actorOf(req), 'snippets.read');
    const kind = kindOf(req.params.kind);
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Nicht gefunden.');
    // massgebend ist nur „Verfügbar für“ (Regel 128): passende und allgemeine Snippets
    const rows = (await db.query(`SELECT id FROM snippet WHERE deleted_at IS NULL AND NOT archived AND scope IN ('general', $1) ORDER BY lower(name)`, [kind])).rows;
    return (await loadRecords<Snippet>(db, snippets as never, rows.map((x) => x.id), actorOf(req))).filter((s) => snippetExecutable(s.content));
  });

  r.post('/api/v1/terminal/:kind/:id/executions', async (req): Promise<SnippetExecutionStart> => {
    const actor = actorOf(req);
    requireTerminal(actor);
    requirePerm(actor, 'snippets.read');
    const c = cfg();
    if (!c) throw new ApiError('unavailable', 'Termix ist nicht eingerichtet (deploy/cmx.sh termix-setup).');
    const kind = kindOf(req.params.kind);
    const b = await req.body();
    if (!isRecord(b) || typeof b.snippetId !== 'string' || !UUID_RE.test(b.snippetId) || typeof b.contentSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(b.contentSha256)) throw new ApiError('validation', 'Erwartet { snippetId, contentSha256 }.');
    const t = await targetOf(db, kind, req.params.id!);
    const sn = (await db.query('SELECT id, name, scope, content FROM snippet WHERE id = $1 AND deleted_at IS NULL AND NOT archived', [b.snippetId])).rows[0];
    if (!sn) throw new ApiError('not_found', 'Snippet nicht gefunden.');
    if (sn.scope !== 'general' && sn.scope !== kind) throw new ApiError('validation', 'Das Snippet gehört nicht zu diesem Ziel.');
    if (!snippetExecutable(sn.content)) throw new ApiError('validation', 'Das Snippet ist leer, zu lang oder enthält Steuerzeichen.');
    const digest = sha256(sn.content);
    // Freigabe gilt genau für den angezeigten Inhalt
    if (digest.toString('hex') !== b.contentSha256) throw new ApiError('conflict', 'Das Snippet wurde inzwischen geändert. Bitte den aktuellen Inhalt prüfen und erneut freigeben.');
    const hostId = await syncServer(db, c, t.server);
    const targetVpn = await vpnIpOf(db, t.server.id);
    const id = randomUUID();
    await db.query(
      `INSERT INTO snippet_execution (id, snippet_id, snippet_name, content_sha256, object_type, object_id, server_id, actor_id, state) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'prepared')`,
      [id, sn.id, sn.name, digest, kind, t.objectId, t.server.id, actor.user.id],
    );
    let token: string;
    try {
      const prepared = await withTermix(c, (api) =>
        api<{ id: string; token: string }>('POST', `${PLUGIN}/executions/prepare`, {
          installation: c.installation,
          id: hex32(id),
          actor_id: sha256(actor.user.id).toString('hex'),
          object_type: kind,
          object_id: hex32(t.objectId),
          server_id: hex32(t.server.id),
          host_id: hostId,
          target: { ip: sshAddress({ hostname: t.server.hostname, ipAddress: t.server.ip_address ?? '', vpnIp: targetVpn }), port: t.server.ssh_port, username: t.server.ssh_user },
          path: kind === 'instance' ? t.path : null,
          content: sn.content,
          content_sha256: digest.toString('hex'),
        }),
      );
      if (prepared?.id !== hex32(id) || !/^[a-f0-9]{64}$/.test(prepared?.token ?? '')) throw new ApiError('unavailable', 'Termix hat die Ausführung nicht vorbereitet.');
      token = prepared.token;
    } catch (e) {
      await db.query("UPDATE snippet_execution SET state = 'failed', finished_at = now() WHERE id = $1", [id]);
      throw e;
    }
    await audit(db, actor, kind, t.objectId, 'update', `Snippet „${sn.name}“ zur Ausführung freigegeben (SHA-256 ${digest.toString('hex').slice(0, 12)}…)`);
    const execution = dto((await db.query(`${SELECT} WHERE e.id = $1`, [id])).rows[0]);
    return { execution, url: `${c.publicUrl.replace(/\/$/, '')}/?view=cmx-server-terminal&hostId=${hostId}#cmx-server&execution=${hex32(id)}&launch=${token}` };
  }, { stepUp: true });

  r.get('/api/v1/terminal/executions/:id', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'servers.read');
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Ausführung nicht gefunden.');
    let row = (await db.query(`${SELECT} WHERE e.id = $1`, [id])).rows[0];
    if (!row) throw new ApiError('not_found', 'Ausführung nicht gefunden.');
    const c = cfg();
    if (c && !FINAL.has(row.state)) {
      const st = await withTermix(c, (api) => api<{ state?: string; exit_code?: number | null; started_at?: number | null; finished_at?: number | null }>('POST', `${PLUGIN}/executions/status`, { installation: c.installation, id: hex32(id) })).catch(() => null);
      if (st && ['prepared', 'running', 'succeeded', 'failed', 'unknown', 'expired'].includes(String(st.state))) {
        await withTx(db, async (tx) => {
          await tx.query(
            `UPDATE snippet_execution SET state = $2, exit_code = $3, started_at = coalesce(started_at, to_timestamp($4)), finished_at = CASE WHEN $5::bigint IS NULL THEN finished_at ELSE to_timestamp($5) END WHERE id = $1 AND state NOT IN ('succeeded','failed','unknown','expired')`,
            [id, st.state, Number.isInteger(st.exit_code) ? st.exit_code : null, st.started_at ?? null, st.finished_at ?? null],
          );
          if (FINAL.has(String(st.state))) await audit(tx, actor, row.object_type, row.object_id, 'update', `Snippet „${row.snippet_name}“: ${st.state}${Number.isInteger(st.exit_code) ? ` (Exit-Code ${st.exit_code})` : ''}`);
        });
        row = (await db.query(`${SELECT} WHERE e.id = $1`, [id])).rows[0];
      }
    }
    return dto(row);
  });

  r.get('/api/v1/terminal/:kind/:id/executions', async (req) => {
    requirePerm(actorOf(req), 'servers.read');
    const kind = kindOf(req.params.kind);
    const id = req.params.id!;
    if (!UUID_RE.test(id)) throw new ApiError('not_found', 'Nicht gefunden.');
    return (await db.query(`${SELECT} WHERE e.object_type = $1 AND e.object_id = $2 ORDER BY e.created_at DESC LIMIT 20`, [kind, id])).rows.map(dto);
  });
}

/**
 * Entscheid 14.12.2026: Server erscheinen ohne Klick in Termix. Beim Start und danach stündlich werden alle Server mit
 * SSH-Benutzer, die noch keinen Termix-Eintrag haben, abgeglichen (gleich wie nach dem Speichern bzw. „Zugang prüfen“).
 * Fehler je Server werden nur protokolliert; der nächste Lauf versucht es erneut.
 */
export function startTermixAutoSync(db: Db, cfg: TermixConfig | null, log: (m: string) => void, everyMs = 3600_000): () => void {
  if (!cfg) return () => undefined;
  const tick = async () => {
    try {
      const rows = (
        await db.query(
          `SELECT s.id, s.name, s.hostname, host(s.ip_address) AS ip_address, s.ssh_port, s.ssh_user,
                  EXISTS (SELECT 1 FROM server_termix_link l WHERE l.server_id = s.id) AS linked FROM server s
            WHERE s.deleted_at IS NULL AND NOT s.external AND s.ssh_user <> '' AND (s.hostname <> '' OR s.ip_address IS NOT NULL)`,
        )
      ).rows as (ServerRow & { linked: boolean })[];
      // auch bereits eingetragene Server abgleichen (z. B. Freigabe des CMX-Zugangs nachholen); ohne Änderung kein Schreiben
      for (const s of rows) {
        try {
          await syncServer(db, cfg, s);
          if (!s.linked) log(`[termix] ${s.name} in Termix eingetragen`);
        } catch (e) {
          log(`[termix] ${s.name} nicht eingetragen: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      log(`[termix] Abgleich fehlgeschlagen: ${(e as Error).message}`);
    }
  };
  const first = setTimeout(() => void tick(), 30_000);
  first.unref();
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  return () => {
    clearTimeout(first);
    clearInterval(t);
  };
}
