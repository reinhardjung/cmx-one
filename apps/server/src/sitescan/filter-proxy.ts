/**
 * Filter vor Chromium (SiteScan, Regel 160): Jede Verbindung der fremden Website läuft hier durch. Erlaubt sind nur die Ports
 * 80 und 443 und nur öffentliche Adressen. Geprüft wird genau die Adresse, zu der verbunden wird, damit weder ein Verweis auf
 * der Seite noch ein umgebogener DNS-Eintrag in das interne Netz des Servers führt. Die Datenmenge je Scan ist begrenzt.
 */
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import { connect, isIP, type AddressInfo, type LookupFunction, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { isPublicAddress, publicLookup } from '../site-logo/fetch';

const MAX_BYTES = 300 * 1024 * 1024;
const IDLE_MS = 60_000;
/** Antwort stammt vom Filter und nicht von der Website */
export const FILTER_HEADER = 'x-cmx-filter';

export interface FilterProxy {
  port: number;
  close(): Promise<void>;
}
/** nur Tests: eigene Namensauflösung */
export interface FilterOptions {
  lookup?: LookupFunction;
  /** Testserver haben freie Ports und lokale Adressen */
  target?: (host: string, port: number) => { host: string; port: number } | null;
}

/** „host:port“ prüfen; null = nicht erlaubt */
export function allowedTarget(host: string, port: number): { host: string; port: number } | null {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if ((port !== 80 && port !== 443) || !h) return null;
  // bei einer IP-Adresse fragt die Verbindung keine Namensauflösung, darum hier prüfen
  if (isIP(h)) return isPublicAddress(h) ? { host: h, port } : null;
  return h.includes('.') && /^[a-z0-9.-]+$/.test(h) ? { host: h, port } : null;
}

export async function startFilterProxy(opts: FilterOptions = {}): Promise<FilterProxy> {
  const lookup = opts.lookup ?? publicLookup;
  const target = opts.target ?? allowedTarget;
  const sockets = new Set<Duplex>();
  let bytes = 0;
  const track = <T extends Socket>(s: T): T => {
    sockets.add(s);
    s.setTimeout(IDLE_MS, () => s.destroy());
    s.on('error', () => s.destroy());
    s.on('close', () => sockets.delete(s));
    return s;
  };
  const count = (n: number, ...ends: Duplex[]) => {
    bytes += n;
    if (bytes > MAX_BYTES) ends.forEach((x) => x.destroy());
  };

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const deny = (status = 403) => {
      if (!res.headersSent) res.writeHead(status, { 'content-length': 0, connection: 'close', [FILTER_HEADER]: '1' });
      res.end();
    };
    let u: URL;
    try {
      u = new URL(req.url ?? '');
    } catch {
      return deny(400);
    }
    const t = u.protocol === 'http:' && !u.username ? target(u.hostname, Number(u.port || 80)) : null;
    if (!t || bytes > MAX_BYTES) return deny();
    const headers = { ...req.headers };
    for (const h of ['proxy-connection', 'proxy-authorization', 'connection', 'keep-alive', 'upgrade']) delete headers[h];
    const up = request({ host: t.host, port: t.port, method: req.method, path: u.pathname + u.search, headers: { ...headers, host: u.host, connection: 'close' }, lookup, agent: false, timeout: IDLE_MS }, (r) => {
      res.writeHead(r.statusCode ?? 502, r.headers);
      r.on('data', (c: Buffer) => count(c.length, req.socket));
      r.on('error', () => res.destroy());
      r.pipe(res);
    });
    up.on('timeout', () => up.destroy());
    up.on('error', () => deny(502));
    res.on('close', () => up.destroy());
    req.pipe(up);
  });
  server.on('connection', track);
  server.on('connect', (req: IncomingMessage, client: Socket, head: Buffer) => {
    const m = /^(\[[0-9a-f:.]+\]|[^:]+):(\d{1,5})$/i.exec(req.url ?? '');
    const t = m ? target(m[1]!, Number(m[2])) : null;
    if (!t || bytes > MAX_BYTES) return void client.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
    const up = track(connect({ host: t.host, port: t.port, lookup }));
    let open = false;
    up.on('connect', () => {
      open = true;
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) up.write(head);
      up.on('data', (c: Buffer) => count(c.length, up, client));
      up.pipe(client);
      client.pipe(up);
    });
    up.on('error', () => (open ? client.destroy() : client.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n')));
    up.on('close', () => client.destroy());
    client.on('close', () => up.destroy());
  });
  await new Promise<void>((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok));
  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise((ok) => {
        server.close(() => ok());
        for (const s of sockets) s.destroy();
      }),
  };
}
