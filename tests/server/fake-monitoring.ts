import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Lokaler Ersatz für Beszel (PocketBase-API: auth-with-password, systems) und Uptime Kuma (/metrics mit API-Schlüssel).
 * Kein Netz. `mode` steuert Fehlerfälle: 'down' bricht Verbindungen ab, 'garbage' liefert unlesbare Antworten.
 */
export interface FakeMonitoring {
  url: string;
  email: string;
  password: string;
  apiKey: string;
  mode: 'ok' | 'down' | 'garbage';
  systems: { name: string; host: string; status: string; info: Record<string, number>; updated: string }[];
  metrics: string;
  requests: string[];
  close(): Promise<void>;
}

const read = (req: IncomingMessage) =>
  new Promise<string>((res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => res(Buffer.concat(chunks).toString('utf8')));
  });

export const KUMA_METRICS = `# HELP monitor_status Monitor Status (1 = UP, 0= DOWN, 2= PENDING, 3= MAINTENANCE)
# TYPE monitor_status gauge
monitor_status{monitor_name="Staging",monitor_type="http",monitor_url="https://projekt-5.example.invalid/",monitor_hostname="null",monitor_port="null"} 0
monitor_status{monitor_name="Bergwerk Shop",monitor_type="http",monitor_url="https://projekt-2.example.invalid/shop",monitor_hostname="null",monitor_port="null"} 1
monitor_status{monitor_name="Fremd",monitor_type="http",monitor_url="https://fremd.example.invalid",monitor_hostname="null",monitor_port="null"} 1
# HELP monitor_response_time Monitor Response Time (ms)
# TYPE monitor_response_time gauge
monitor_response_time{monitor_name="Staging",monitor_type="http",monitor_url="https://projekt-5.example.invalid/",monitor_hostname="null",monitor_port="null"} -1
monitor_response_time{monitor_name="Bergwerk Shop",monitor_type="http",monitor_url="https://projekt-2.example.invalid/shop",monitor_hostname="null",monitor_port="null"} 187
monitor_response_time{monitor_name="Fremd",monitor_type="http",monitor_url="https://fremd.example.invalid",monitor_hostname="null",monitor_port="null"} 55
`;

export async function startFakeMonitoring(): Promise<FakeMonitoring> {
  const fake: FakeMonitoring = {
    url: '',
    email: 'cmx-readonly@example.invalid',
    password: 'beszel-lesepasswort-123',
    apiKey: 'uk1_testschluessel_0123456789',
    mode: 'ok',
    systems: [
      { name: 'staging', host: 'node-5.example.invalid', status: 'up', info: { cpu: 71.26, mp: 93.8, dp: 91.5, u: 3_600 * 50 }, updated: '2026-11-26T08:59:30.000Z' },
      { name: 'Atelier Web', host: '10.9.9.9', status: 'up', info: { cpu: 12.5, mp: 40.04, dp: 30, u: 86_400 * 3 }, updated: '2026-11-26T08:59:31.000Z' },
      { name: 'archiv-alt', host: '192.0.2.16', status: 'down', info: { cpu: 0, mp: 0, dp: 0, u: 0 }, updated: '2026-11-20T08:00:00.000Z' },
      { name: 'unbekannt', host: 'x.example.invalid', status: 'up', info: { cpu: 1, mp: 1, dp: 1, u: 1 }, updated: '2026-11-26T08:59:31.000Z' },
    ],
    metrics: KUMA_METRICS,
    requests: [],
    close: async () => undefined,
  };
  const token = 'pb-token-abc';
  const srv = createServer(async (req, res) => {
    fake.requests.push(`${req.method} ${req.url} ${req.headers.authorization ?? ''}`);
    if (fake.mode === 'down') return req.socket.destroy();
    const send = (status: number, body: string, type = 'application/json') => {
      res.writeHead(status, { 'Content-Type': type });
      res.end(body);
    };
    if (fake.mode === 'garbage') return send(200, 'kein json');
    if (req.method === 'POST' && req.url === '/api/collections/users/auth-with-password') {
      const b = JSON.parse(await read(req)) as { identity: string; password: string };
      if (b.identity !== fake.email || b.password !== fake.password) return send(400, JSON.stringify({ code: 400, message: 'Failed to authenticate.', data: {} }));
      return send(200, JSON.stringify({ token, record: { id: 'u1', email: fake.email } }));
    }
    if (req.method === 'GET' && req.url?.startsWith('/api/collections/systems/records')) {
      if (req.headers.authorization !== token) return send(403, JSON.stringify({ code: 403, message: 'forbidden' }));
      return send(200, JSON.stringify({ page: 1, perPage: 500, totalItems: fake.systems.length, items: fake.systems.map((s, i) => ({ id: `sys${i}`, collectionName: 'systems', ...s })) }));
    }
    if (req.method === 'GET' && req.url === '/metrics') {
      if (req.headers.authorization !== `Basic ${Buffer.from(`:${fake.apiKey}`).toString('base64')}`) return send(401, 'Unauthorized', 'text/plain');
      return send(200, fake.metrics, 'text/plain; version=0.0.4');
    }
    send(404, '{}');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  fake.url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  fake.close = () => new Promise((r) => srv.close(() => r()));
  return fake;
}
