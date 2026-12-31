/**
 * System → VPN (Regel 181, Reiny 31.12.2026, nur Administration): Terminal, Verwaltung der Dienste und SSH gibt es nur über
 * NetBird. Diese Seite muss gerade dann gehen, wenn NetBird ausfällt: Sie liest nur update/vpn.json (schreibt
 * deploy/services/vpn/lock.sh) und legt Aufträge für den Update-Dienst des Servers ab (deploy/cmx.sh update-run). Weder VPN
 * noch Termix sind dafür nötig.
 *   vpn notzugang <ip|zu>   30 Minuten ohne VPN, nur für die Internet-Adresse der Person, die klickt
 *   vpn beitreten           Beitrittscode aus inbox/vpn-code (Geheimnis: nie in Protokoll, Antwort oder Auftragszeile)
 *   vpn zurueck             zurück zum eigenen NetBird
 */
import { ApiError, type SystemVpnOverview, type VpnWebsiteState } from '@cmx/contracts';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { isIPv4 } from 'node:net';
import { join } from 'node:path';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import type { Actor } from '../engine/types';
import { UUID_RE } from '../engine/values';
import { publicHost } from '../hostsec/ports';
import type { Router } from '../http/http';
import { hostingOps } from './hosting';
import { hostOrders, older } from './system-updates';
import { vpnNet } from './terminal';

/** Ab dieser Fassung lässt ein Website-Server SSH auch von der öffentlichen Adresse des CMX-Servers zu (Rückweg beim Wechsel) */
const BOOTSTRAP_MIN = '1.5.0';
const CODE_RE = /^CMXVPN1\.[A-Za-z0-9_-]{40,1900}$/;

export interface VpnState {
  at: number;
  mode: 'auto' | 'an' | 'aus';
  locked: boolean;
  connected: boolean;
  downSince: number | null;
  emergency: { ip: string; until: number } | null;
  shared: boolean;
  confirmed: boolean;
  url: string | null;
  publicIp: string | null;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const ip4 = (v: unknown) => (typeof v === 'string' && isIPv4(v) ? v : null);

/** Stand der Sperre vom Server; null = NetBird nicht eingerichtet oder nicht lesbar */
export async function readVpnState(dir: string | null | undefined): Promise<VpnState | null> {
  if (!dir) return null;
  try {
    const x = JSON.parse(await readFile(join(dir, 'vpn.json'), 'utf8')) as Record<string, unknown>;
    const at = num(x.at);
    if (at === null) return null;
    const e = x.emergency as Record<string, unknown> | null | undefined;
    const ip = ip4(e?.ip);
    const until = num(e?.until);
    return {
      at,
      mode: x.mode === 'an' || x.mode === 'aus' ? x.mode : 'auto',
      locked: x.locked === true,
      connected: x.connected === true,
      downSince: num(x.downSince),
      emergency: ip && until ? { ip, until } : null,
      shared: x.shared === true,
      confirmed: x.confirmed === true,
      url: typeof x.url === 'string' && /^https:\/\/[a-z0-9.-]+$/.test(x.url) ? x.url : null,
      publicIp: ip4(x.publicIp),
    };
  } catch {
    return null;
  }
}

export function registerSystemVpnRoutes(r: Router, deps: AppDeps): void {
  const { db, config } = deps;
  const { hostRun, request } = hostOrders(config);
  const admin = (actor: Actor) => {
    if (actor.user.role !== 'admin') throw new ApiError('forbidden', 'Nur für die Administration.');
    return actor;
  };

  async function websites(shared: boolean): Promise<SystemVpnOverview['websites']> {
    const rows = (
      await db.query<{ id: string; name: string; state: string; version: string | null; vpn: boolean; here: boolean }>(
        `SELECT s.id, s.name, h.state, h.bootstrap_version AS version, h.vpn_ip IS NOT NULL AS vpn, coalesce(h.vpn_net, '') = $1 AS here
           FROM server_hosting h JOIN server s ON s.id = h.server_id
          WHERE s.deleted_at IS NULL AND h.state <> 'none' AND h.bootstrap_version IS NOT NULL ORDER BY lower(s.name)`,
        [vpnNet()],
      )
    ).rows;
    return rows.map((x) => {
      const missing = shared ? !(x.vpn && x.here) : x.vpn && older(x.version ?? '0', BOOTSTRAP_MIN);
      const state: VpnWebsiteState = x.state === 'running' ? 'running' : !missing ? 'ok' : x.state === 'failed' ? 'failed' : 'prepare';
      return { id: x.id, name: x.name, state };
    });
  }

  async function overview(ip: string | null): Promise<SystemVpnOverview> {
    const [host, v] = await Promise.all([hostRun(), readVpnState(config.updateDir)]);
    const busy = host.run?.state === 'requested' || host.run?.state === 'running';
    const iso = (s: number) => new Date(s * 1000).toISOString();
    return {
      installed: !!v,
      available: host.available,
      unavailableReason: host.unavailableReason,
      shared: v?.shared ?? false,
      confirmed: v?.confirmed ?? false,
      url: v?.url ?? null,
      connected: v?.connected ?? false,
      downSince: v?.downSince ? iso(v.downSince) : null,
      locked: v?.locked ?? false,
      off: v?.mode === 'aus',
      emergency: v?.emergency && v.emergency.until * 1000 > Date.now() ? { ip: v.emergency.ip, until: iso(v.emergency.until) } : null,
      // private, Docker- und VPN-Adressen taugen nicht für den Notzugang
      myIp: publicHost((ip ?? '').replace(/^::ffff:/, ''), ''),
      websites: v ? await websites(v.shared) : [],
      run: host.run?.target === 'vpn' || busy ? host.run : null,
    };
  }
  const ready = async (ip: string | null) => {
    const cur = await overview(ip);
    if (!cur.installed) throw new ApiError('conflict', 'Das VPN ist auf diesem Server nicht eingerichtet.');
    return cur;
  };

  r.get('/api/v1/system/vpn', async (req) => {
    const actor = admin(actorOf(req));
    return overview(actor.ip ?? null);
  });

  r.post('/api/v1/system/vpn/notzugang', async (req) => {
    const actor = admin(actorOf(req));
    const b = (await req.body()) as { open?: unknown } | null;
    if (typeof b?.open !== 'boolean') throw new ApiError('validation', 'Erwartet { open }.');
    const cur = await ready(actor.ip ?? null);
    if (!b.open) {
      await request(cur, 'vpn notzugang zu');
      await audit(db, actor, 'settings', 'system', 'update', 'VPN: Notzugang geschlossen');
      return overview(actor.ip ?? null);
    }
    if (!cur.locked) throw new ApiError('conflict', 'Terminal und Verwaltung sind im Moment nicht gesperrt.');
    if (!cur.myIp) throw new ApiError('conflict', 'Deine Internet-Adresse ist nicht erkennbar. Schalte die NetBird-App aus und lade die Seite neu.');
    await request(cur, `vpn notzugang ${cur.myIp}`);
    await audit(db, actor, 'settings', 'system', 'update', `VPN: Notzugang für 30 Minuten geöffnet, Adresse ${cur.myIp}`);
    return overview(actor.ip ?? null);
  }, { stepUp: true });

  r.post('/api/v1/system/vpn/beitreten', async (req) => {
    const actor = admin(actorOf(req));
    const b = (await req.body()) as { code?: unknown } | null;
    const code = typeof b?.code === 'string' ? b.code.replace(/\s+/g, '') : '';
    if (!CODE_RE.test(code)) throw new ApiError('validation', 'Das ist kein vollständiger Beitrittscode. Kopiere ihn nochmals ganz.', [{ field: 'code', message: 'Kein vollständiger Beitrittscode.' }]);
    const cur = await ready(actor.ip ?? null);
    if (cur.shared) throw new ApiError('conflict', 'Dieser Server ist schon im gemeinsamen VPN.');
    const open = cur.websites.filter((w) => w.state !== 'ok');
    if (open.length) throw new ApiError('conflict', `Zuerst diese Website-Server vorbereiten: ${open.map((w) => w.name).join(', ')}.`);
    // Ohne bekannte eigene Adresse liessen die Website-Server SSH von hier nach dem Wechsel nicht mehr zu
    const own = (await readVpnState(config.updateDir))?.publicIp;
    if (cur.websites.length && !own) throw new ApiError('conflict', 'Die öffentliche Adresse dieses Servers ist noch nicht bekannt. Versuche es nach dem nächsten Update nochmals.');
    await request(cur, 'vpn beitreten', async (inbox) => {
      const tmp = join(inbox, `.vpn-code-${process.pid}`);
      await writeFile(tmp, `${code}\n`, { mode: 0o600 });
      await rename(tmp, join(inbox, 'vpn-code'));
    });
    await audit(db, actor, 'settings', 'system', 'update', 'VPN: Beitritt zum gemeinsamen VPN ausgelöst');
    return overview(actor.ip ?? null);
  }, { stepUp: true });

  r.post('/api/v1/system/vpn/zurueck', async (req) => {
    const actor = admin(actorOf(req));
    const cur = await ready(actor.ip ?? null);
    if (!cur.shared) throw new ApiError('conflict', 'Dieser Server nutzt schon sein eigenes VPN.');
    await request(cur, 'vpn zurueck');
    await audit(db, actor, 'settings', 'system', 'update', 'VPN: zurück zum eigenen NetBird ausgelöst');
    return overview(actor.ip ?? null);
  }, { stepUp: true });

  r.post('/api/v1/system/vpn/website-server', async (req) => {
    const actor = admin(actorOf(req));
    const b = (await req.body()) as { serverId?: unknown } | null;
    const id = typeof b?.serverId === 'string' && UUID_RE.test(b.serverId) ? b.serverId : '';
    const cur = await ready(actor.ip ?? null);
    const site = cur.websites.find((w) => w.id === id);
    if (!site) throw new ApiError('not_found', 'Website-Server nicht gefunden.');
    if (site.state === 'running') throw new ApiError('conflict', `${site.name} wird gerade vorbereitet.`);
    // ohne Kennwort: Zugang und Host-Schlüssel sind bei vorbereiteten Servern bestätigt
    const res = await hostingOps(deps).prepare(actor, id, { username: 'cloudmeister', password: '', publicKeys: '' });
    if (res.state !== 'started') throw new ApiError('conflict', `${site.name}: Öffne den Server und klicke auf «Erneut vorbereiten».`);
    return overview(actor.ip ?? null);
  }, { stepUp: true });
}
