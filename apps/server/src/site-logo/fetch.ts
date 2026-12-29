/**
 * Fremde Website abrufen (Regel 120): nur https auf Port 443, nur öffentliche Adressen. Geprüft wird genau die Adresse,
 * zu der verbunden wird (eigene Namensauflösung der Verbindung), damit weder ein Verweis auf der Seite noch ein
 * umgebogener DNS-Eintrag ins interne Netz führt. Grösse, Zeit und Zahl der Weiterleitungen sind begrenzt.
 */
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';

const blocked = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blocked.addSubnet(net, bits, 'ipv4');
// Übergangsnetze (Teredo, 6to4) und Dokumentation innerhalb des öffentlichen IPv6-Bereichs
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) blocked.addSubnet(net, bits, 'ipv6');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

export function isPublicAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return !blocked.check(ip, 'ipv4');
  return v === 6 && globalV6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6');
}

export const publicLookup: LookupFunction = (host, options, cb) => {
  dnsLookup(host, { family: options.family, hints: options.hints, all: true }, (err, list: LookupAddress[]) => {
    if (err) return cb(err, '', 0);
    if (!list.length || list.some((a) => !isPublicAddress(a.address))) return cb(new Error('Adresse ist nicht öffentlich.'), '', 0);
    if (options.all) return cb(null, list);
    cb(null, list[0]!.address, list[0]!.family);
  });
};

/** Nur https, Port 443, echter Name statt IP-Adresse, ohne Zugangsdaten */
export function allowedUrl(raw: string): URL {
  const u = new URL(raw);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (u.protocol !== 'https:' || u.port || u.username || u.password || isIP(host) || !host.includes('.')) throw new Error('Adresse ist nicht erlaubt.');
  return u;
}

export interface Fetched {
  url: string;
  status: number;
  body: Buffer;
}
export type FetchPublic = (url: string, maxBytes: number) => Promise<Fetched>;

function once(u: URL, maxBytes: number, signal: AbortSignal): Promise<{ status: number; location?: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = request(u, { method: 'GET', agent: false, lookup: publicLookup, signal, headers: { 'User-Agent': 'CMX-One', Accept: '*/*', 'Accept-Encoding': 'identity' } }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.destroy();
        return resolve({ status, location: res.headers.location, body: Buffer.alloc(0) });
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > maxBytes) {
          reject(new Error('Antwort ist zu gross.'));
          return void req.destroy();
        }
        chunks.push(c);
      });
      res.on('error', reject);
      res.on('end', () => (res.complete ? resolve({ status, body: Buffer.concat(chunks) }) : reject(new Error('Antwort ist unvollständig.'))));
    });
    req.on('error', reject);
    req.end();
  });
}

export const fetchPublic: FetchPublic = async (raw, maxBytes) => {
  const signal = AbortSignal.timeout(20_000);
  let u = allowedUrl(raw);
  for (let hop = 0; hop < 5; hop++) {
    const r = await once(u, maxBytes, signal);
    if (!r.location) return { url: u.href, status: r.status, body: r.body };
    u = allowedUrl(new URL(r.location, u).href);
  }
  throw new Error('Zu viele Weiterleitungen.');
};
