import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Lokaler ScreenTinker-Ersatz für Tests nach docs/openapi.yaml (3.3.0): Bearer-Token st_… mit Stufe read/write/full,
 * GET /api/devices (limit/offset), /api/groups, /api/playlists, POST /api/devices/{id}/command mit
 * { success, status: sent|queued|offline }, 400 + capability, 403 bei zu tiefer Stufe bzw. CORPORATE_DEVICE_CONTROL.
 */
export interface FakeScreenTinker {
  url: string;
  token: string;
  /** Stufe des Tokens */
  scope: 'read' | 'write' | 'full';
  log: { method: string; path: string; body?: unknown }[];
  devices: Record<string, unknown>[];
  /** Geräte ohne Fähigkeit „screen_power“ bzw. zentral gesteuert */
  noPower: Set<string>;
  corporate: Set<string>;
  close(): Promise<void>;
}

export const ST_TOKEN = `st_${'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8s9T0u1V'}`;
const WRITE_SCOPE = ['refresh', 'screen_on', 'screen_off', 'set_volume', 'set_brightness'];

export async function startFakeScreenTinker(): Promise<FakeScreenTinker> {
  const now = Math.floor(Date.now() / 1000);
  const state: Omit<FakeScreenTinker, 'url' | 'close'> = {
    token: ST_TOKEN,
    scope: 'write',
    log: [],
    devices: [
      {
        id: 'b6f1c0de-0001-4000-8000-000000000001',
        name: 'Empfang',
        status: 'online',
        last_heartbeat: now - 20,
        location_label: 'Zürich, Erdgeschoss',
        group_ids: ['g1'],
        playlist_id: 'p1',
        platform_family: 'android',
        android_version: '12',
        app_version: '3.3.0',
        screen_width: 1920,
        screen_height: 1080,
        ip_address: '203.0.113.7',
        local_ip: '10.0.10.21',
        storage_total_mb: 32000,
        storage_free_mb: 20000,
        temperature_c: 47.6,
        pairing_code: 'GEHEIM',
      },
      { id: 'b6f1c0de-0001-4000-8000-000000000002', name: 'Lager', status: 'offline', last_heartbeat: now - 7200, group_ids: ['g1', 'g2'], playlist_id: null, platform_family: 'web', ip_address: '203.0.113.7' },
      { id: 'b6f1c0de-0001-4000-8000-000000000003', name: 'Kiosk', status: 'online', last_heartbeat: null, group_ids: [], playlist_id: 'p2', platform_family: 'tizen' },
      { id: '../../etc', name: 'Ungültig', status: 'online' },
    ],
    noPower: new Set(['b6f1c0de-0001-4000-8000-000000000003']),
    corporate: new Set(),
  };
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString();
      const body = raw ? JSON.parse(raw) : undefined;
      state.log.push({ method: req.method ?? '', path: `${u.pathname}${u.search}`, ...(body ? { body } : {}) });
      const json = (v: unknown, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(v));
      if (req.headers.authorization !== `Bearer ${state.token}`) return json({ error: 'Invalid token' }, 401);
      if (req.method === 'GET' && u.pathname === '/api/devices') {
        const limit = Math.min(Number(u.searchParams.get('limit') ?? 100), 500);
        const offset = Number(u.searchParams.get('offset') ?? 0);
        return json(state.devices.slice(offset, offset + limit));
      }
      if (req.method === 'GET' && u.pathname === '/api/groups') return json([{ id: 'g1', name: 'Büro' }, { id: 'g2', name: 'Logistik' }]);
      if (req.method === 'GET' && u.pathname === '/api/playlists') return json([{ id: 'p1', name: 'Willkommen' }, { id: 'p2', name: 'Menü' }]);
      const cmd = /^\/api\/devices\/([^/]+)\/command$/.exec(u.pathname);
      if (req.method === 'POST' && cmd) {
        const id = decodeURIComponent(cmd[1]!);
        const type = (body as { type?: string } | undefined)?.type ?? '';
        if (state.scope === 'read' || (!WRITE_SCOPE.includes(type) && state.scope !== 'full')) return json({ error: 'Insufficient scope' }, 403);
        const d = state.devices.find((x) => x.id === id);
        if (!d) return json({ error: 'Not found' }, 404);
        if (state.corporate.has(id)) return json({ error: 'Head office controls this screen', code: 'CORPORATE_DEVICE_CONTROL' }, 403);
        if (type.startsWith('screen_') && state.noPower.has(id)) return json({ error: 'That screen cannot do that', capability: 'screen_power' }, 400);
        return json({ success: true, status: d.status === 'online' ? 'sent' : 'queued', device_id: id });
      }
      json({ error: 'Not found' }, 404);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return Object.assign(state, { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) });
}
