import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Lokaler Frigate-Ersatz für Tests (API wie Frigate 0.14+: /api/login mit Cookie frigate_token, /api/config,
 * /api/stats, /api/events, /api/events/<id>/thumbnail.jpg, /api/<kamera>/latest.jpg). Keine externen Dienste.
 */
export interface FakeFrigate {
  url: string;
  /** Anfragen (Methode + Pfad mit Abfrage) */
  log: string[];
  /** Anmeldung verlangen (eingebaute Authentifizierung) */
  auth: { user: string; password: string } | null;
  /** gültige Token; leeren = Ablauf nachstellen */
  tokens: Set<string>;
  cameras: Record<string, { enabled?: boolean; detect?: { enabled: boolean }; friendly_name?: string }>;
  fps: Record<string, number>;
  events: { id: string; camera: string; label: string; start_time: number; end_time: number | null; thumbnail?: string }[];
  /** eingebettete Vorschaubilder wie bis 0.13 */
  embedThumbnails: boolean;
  close(): Promise<void>;
}

export const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKAP/9k=', 'base64');

export async function startFakeFrigate(): Promise<FakeFrigate> {
  const now = Date.now() / 1000;
  const state: Omit<FakeFrigate, 'url' | 'close'> = {
    log: [],
    auth: null,
    tokens: new Set(),
    cameras: { eingang: { detect: { enabled: true } }, garage_hinten: { detect: { enabled: false }, friendly_name: 'Garage hinten' }, garten: { detect: { enabled: true } } },
    fps: { eingang: 5, garage_hinten: 5, garten: 0 },
    events: [
      { id: `${(now - 60).toFixed(6)}-aa11bb`, camera: 'eingang', label: 'person', start_time: now - 60, end_time: now - 30 },
      { id: `${(now - 300).toFixed(6)}-cc22dd`, camera: 'garage_hinten', label: 'car', start_time: now - 300, end_time: now - 280 },
      { id: `${(now - 900).toFixed(6)}-ee33ff`, camera: 'eingang', label: 'dog', start_time: now - 900, end_time: null },
      { id: `${(now - 1800).toFixed(6)}-gg44hh`, camera: 'garten', label: 'package', start_time: now - 1800, end_time: now - 1790 },
    ],
    embedThumbnails: false,
  };
  let n = 0;
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    state.log.push(`${req.method} ${u.pathname}${u.search}`);
    const json = (v: unknown, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(v));
    if (req.method === 'POST' && u.pathname === '/api/login') {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const b = JSON.parse(Buffer.concat(chunks).toString() || '{}') as { user?: string; password?: string };
        if (!state.auth || b.user !== state.auth.user || b.password !== state.auth.password) return void json({ message: 'Login failed' }, 401);
        const t = `token.${++n}.abcdefghij`;
        state.tokens.add(t);
        res.writeHead(200, { 'Set-Cookie': `frigate_token=${t}; Path=/; HttpOnly; Secure`, 'Content-Type': 'application/json' }).end('{}');
      });
      return;
    }
    if (state.auth) {
      const t = /frigate_token=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
      if (!t || !state.tokens.has(t)) return void res.writeHead(401).end();
    }
    if (u.pathname === '/api/config') return json({ cameras: state.cameras, version: '0.16.0' });
    if (u.pathname === '/api/stats')
      return json({ cameras: Object.fromEntries(Object.keys(state.cameras).map((c) => [c, { camera_fps: state.fps[c] ?? 0, process_fps: 0, detection_fps: 0, ...(c === 'eingang' ? { detection_enabled: 1 } : {}) }])) });
    if (u.pathname === '/api/events') {
      const cam = u.searchParams.get('camera');
      const labels = u.searchParams.get('labels')?.split(',');
      const limit = Number(u.searchParams.get('limit') ?? 100);
      const list = state.events
        .filter((e) => (!cam || e.camera === cam) && (!labels || labels.includes(e.label)))
        .sort((a, b) => b.start_time - a.start_time)
        .slice(0, limit)
        .map((e) => ({ ...e, has_snapshot: true, has_clip: true, ...(state.embedThumbnails ? { thumbnail: JPEG.toString('base64') } : {}) }));
      return json(list);
    }
    const thumb = /^\/api\/events\/([^/]+)\/thumbnail\.jpg$/.exec(u.pathname);
    if (thumb) return state.events.some((e) => e.id === decodeURIComponent(thumb[1]!)) ? void res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(JPEG) : void res.writeHead(404).end();
    const latest = /^\/api\/([^/]+)\/latest\.jpg$/.exec(u.pathname);
    if (latest && state.cameras[decodeURIComponent(latest[1]!)]) return void res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(JPEG);
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  return Object.assign(state, { url: `http://127.0.0.1:${port}`, close: () => new Promise<void>((r) => server.close(() => r())) });
}
