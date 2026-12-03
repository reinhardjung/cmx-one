import { mkdtemp, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resetRemoteSupportCache } from '../../apps/server/src/routes/remote-support';
import { Client, startServer } from './helpers';

/** 8.5 Fernwartung wie Altversion (RustDesk Server OSS): Verbindungsdaten, Schlüssel aus dem Volume, Serverstatus. */
const KEY = 'K0mPLlX0eZq5pN4wTn8u9QzQ3Yh2s1v6r7c8b9a0dEf=';
const listen = (port: number) =>
  new Promise<Server | null>((res) => {
    const s = createServer((c) => c.end());
    s.once('error', () => res(null));
    s.listen(port, '127.0.0.1', () => res(s));
  });
afterEach(() => resetRemoteSupportCache());

describe('8.5 Fernwartung (RustDesk)', () => {
  it('ohne Einrichtung: nicht eingerichtet (auch für die Leserolle sichtbar)', async () => {
    const s = await startServer({ rustdesk: null });
    const c = new Client(s.url);
    await c.login('readonly');
    expect(await c.api().remoteSupport.info()).toEqual({ configured: false, host: '', publicKey: null, serverActive: null });
  });

  it('eingerichtet: Host, öffentlicher Schlüssel aus der Datei (nur gültige), Serverstatus per TCP', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cmx-rustdesk-'));
    const keyFile = join(dir, 'id_ed25519.pub');
    await writeFile(keyFile, `${KEY}\n`);
    const s = await startServer({ rustdesk: { host: 'remote.example.ch', keyFile, internal: '127.0.0.1' } });
    const c = new Client(s.url);
    await c.login();
    const api = c.api();
    const hbbs = await listen(21116);
    const hbbr = await listen(21117);
    try {
      const info = await api.remoteSupport.info();
      expect(info).toMatchObject({ configured: true, host: 'remote.example.ch', publicKey: KEY });
      if (hbbs && hbbr) expect(info.serverActive).toBe(true);
    } finally {
      hbbs?.close();
      hbbr?.close();
    }
    resetRemoteSupportCache();
    await writeFile(keyFile, 'kein schluessel');
    const off = await api.remoteSupport.info();
    expect(off.publicKey).toBeNull();
    if (hbbs && hbbr) expect(off.serverActive).toBe(false);
  });
});
