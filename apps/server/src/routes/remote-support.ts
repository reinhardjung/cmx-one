/**
 * 8.5 Fernwartung (RustDesk) wie Altversion (portal/app.py „rustdesk“): Verbindungsdaten aus der Installation,
 * öffentlicher Schlüssel aus dem RustDesk-Volume (nur lesend), Serverstatus per TCP-Prüfung von hbbs (21116) und
 * hbbr (21117) im internen Netz – höchstens einmal pro Minute.
 */
import { RUSTDESK_KEY_RE, type RemoteSupportInfo } from '@cmx/contracts';
import { readFile } from 'node:fs/promises';
import { connect } from 'node:net';
import { actorOf, type AppDeps } from '../app';
import { requirePerm } from '../engine/repo';
import type { Router } from '../http/http';

/** TCP-Verbindung möglich? (Zeitgrenze 2 s) */
export function tcpOpen(host: string, port: number, timeoutMs = 2000): Promise<boolean> {
  return new Promise((resolve) => {
    const s = connect({ host, port });
    const done = (ok: boolean) => {
      s.destroy();
      resolve(ok);
    };
    s.setTimeout(timeoutMs, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

let cache: { at: number; active: boolean } | null = null;
export const resetRemoteSupportCache = () => (cache = null);

export function registerRemoteSupportRoutes(r: Router, { config }: AppDeps): void {
  r.get('/api/v1/remote-support', async (req): Promise<RemoteSupportInfo> => {
    requirePerm(actorOf(req), 'tickets.read');
    const rd = config.rustdesk;
    if (!rd) return { configured: false, host: '', publicKey: null, serverActive: null };
    const raw = (await readFile(rd.keyFile, 'utf8').catch(() => '')).trim();
    const publicKey = RUSTDESK_KEY_RE.test(raw) ? raw : null;
    if (!cache || Date.now() - cache.at > 60_000) {
      const [id, relay] = await Promise.all([tcpOpen(rd.internal, 21116), tcpOpen(rd.internal.replace(/hbbs/, 'hbbr'), 21117)]);
      cache = { at: Date.now(), active: id && relay };
    }
    return { configured: true, host: rd.host, publicKey, serverActive: cache.active };
  });
}
