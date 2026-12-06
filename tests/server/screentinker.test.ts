import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../apps/server/src/config';
import { installationServices } from '../../apps/server/src/platform/services';
import { ST_TOKEN, startFakeScreenTinker, type FakeScreenTinker } from './fake-screentinker';
import { Client, startServer } from './helpers';

/** Phase 6 (G08): Anbindung ScreenTinker gegen lokalen Ersatz nach der öffentlichen API – ohne Netz. */
const EMPFANG = 'b6f1c0de-0001-4000-8000-000000000001';
const LAGER = 'b6f1c0de-0001-4000-8000-000000000002';
const KIOSK = 'b6f1c0de-0001-4000-8000-000000000003';
let fake: FakeScreenTinker | null = null;
afterEach(async () => {
  await fake?.close();
  fake = null;
});
async function setup(f: FakeScreenTinker, opts: { publicUrl?: string; role?: 'admin' | 'member' } = {}) {
  const s = await startServer({ screenTinker: { url: f.url, token: ST_TOKEN, publicUrl: opts.publicUrl ?? '' } });
  const c = new Client(s.url);
  await c.login(opts.role ?? 'admin');
  return { s, api: c.api() };
}

describe('Konfiguration', () => {
  it('Ursprung, Token Pflicht und im Format st_…, Verweisadresse nur https', () => {
    const base = { CMX_DATABASE_URL: 'postgres://unused', NODE_ENV: 'production', CMX_PUBLIC_ORIGIN: 'https://one.example.ch', CMX_COOKIE_SECURE: 'true', CMX_OIDC_ISSUER: 'https://login.example.ch', CMX_OIDC_CLIENT_ID: 'cmx-one', CMX_OIDC_CLIENT_SECRET: 'x'.repeat(32), CMX_INSTANCE_KEY: Buffer.alloc(32, 7).toString('base64') };
    expect(loadConfig(base).screenTinker).toBeNull();
    expect(loadConfig({ ...base, CMX_SCREENTINKER_URL: 'http://screentinker:3001', CMX_SCREENTINKER_TOKEN: ST_TOKEN }).screenTinker).toEqual({ url: 'http://screentinker:3001', token: ST_TOKEN, publicUrl: '' });
    expect(loadConfig({ ...base, CMX_SCREENTINKER_URL: 'https://signage.example.ch', CMX_SCREENTINKER_TOKEN: ST_TOKEN }).screenTinker!.publicUrl).toBe('https://signage.example.ch');
    expect(() => loadConfig({ ...base, CMX_SCREENTINKER_URL: 'https://signage.example.ch' })).toThrow(/CMX_SCREENTINKER_TOKEN/);
    expect(() => loadConfig({ ...base, CMX_SCREENTINKER_URL: 'https://signage.example.ch', CMX_SCREENTINKER_TOKEN: 'eyJhbGciOi.jwt' })).toThrow(/st_/);
    expect(() => loadConfig({ ...base, CMX_SCREENTINKER_URL: 'http://signage.example.ch', CMX_SCREENTINKER_TOKEN: ST_TOKEN })).toThrow(/CMX_SCREENTINKER_URL/);
    expect(() => loadConfig({ ...base, CMX_SCREENTINKER_URL: 'http://screentinker:3001', CMX_SCREENTINKER_TOKEN: ST_TOKEN, CMX_SCREENTINKER_PUBLIC_URL: 'http://signage.example.ch' })).toThrow(/CMX_SCREENTINKER_PUBLIC_URL/);
  });
});

describe('ScreenTinker angebunden', () => {
  it('Bildschirme mit Gruppen, Playlist, Gerätedaten; Zustand ein/aus nicht gemeldet; ungültige Kennungen verworfen', async () => {
    fake = await startFakeScreenTinker();
    const { api } = await setup(fake, { publicUrl: 'https://signage.example.ch' });
    expect(await api.displays.config()).toEqual({ configured: true, simulated: false, screenTinkerUrl: 'https://signage.example.ch' });
    const list = await api.displays.list();
    expect(list.map((d) => d.name)).toEqual(['Empfang', 'Lager', 'Kiosk']);
    expect(list[0]).toMatchObject({
      id: EMPFANG,
      location: 'Zürich, Erdgeschoss',
      group: 'Büro',
      online: true,
      playlist: 'Willkommen',
      screenOn: null,
      platform: 'Android 12',
      ipAddress: '10.0.10.21',
      resolution: '1920×1080',
      storageUsedPercent: 38,
      temperatureC: 48,
      appVersion: '3.3.0',
    });
    expect(list[1]).toMatchObject({ group: 'Büro, Logistik', online: false, playlist: '', ipAddress: '203.0.113.7', platform: 'Browser' });
    expect(list[2]).toMatchObject({ lastSeenAt: null, platform: 'Samsung Tizen', storageUsedPercent: null });
    expect(JSON.stringify(list)).not.toContain('GEHEIM'); // nur ausgewählte Felder
    expect(fake.log.every((l) => l.method === 'GET')).toBe(true);
    // offline → genau eine Benachrichtigung je Gerät, solange ungelesen
    await api.displays.list();
    expect((await api.notifications.list()).filter((n) => n.title === 'Bildschirm offline: Lager')).toHaveLength(1);
  });

  it('Befehle: nur refresh/screen_on/screen_off, Zustellung gemeldet, offline abgewiesen, Fähigkeit und Stufe als feste Meldung; protokolliert', async () => {
    fake = await startFakeScreenTinker();
    const { api } = await setup(fake);
    expect(await api.displays.command(EMPFANG, 'reload')).toMatchObject({ delivery: 'sent', screen: { id: EMPFANG } });
    expect(await api.displays.command(EMPFANG, 'screen_off')).toMatchObject({ delivery: 'sent' });
    expect(fake.log.filter((l) => l.method === 'POST').map((l) => [l.path, l.body])).toEqual([
      [`/api/devices/${EMPFANG}/command`, { type: 'refresh' }],
      [`/api/devices/${EMPFANG}/command`, { type: 'screen_off' }],
    ]);
    // offline: CMX schickt nichts
    fake.log.length = 0;
    await expect(api.displays.command(LAGER, 'reload')).rejects.toMatchObject({ code: 'conflict' });
    expect(fake.log.some((l) => l.method === 'POST')).toBe(false);
    // ungültig oder unbekannt: nie weitergegeben
    await expect(api.displays.command('../../etc', 'reload')).rejects.toMatchObject({ code: 'not_found' });
    await expect(api.displays.command('unbekannt', 'reload')).rejects.toMatchObject({ code: 'not_found' });
    await expect(api.displays.command(EMPFANG, 'reboot' as never)).rejects.toMatchObject({ code: 'validation' });
    expect(fake.log.some((l) => l.method === 'POST')).toBe(false);
    // Bildschirm ohne Ein/Aus-Fähigkeit
    await expect(api.displays.command(KIOSK, 'screen_on')).rejects.toMatchObject({ code: 'unavailable', message: 'Dieser Bildschirm unterstützt den Befehl nicht.' });
    // zentral gesteuert
    fake.corporate.add(EMPFANG);
    await expect(api.displays.command(EMPFANG, 'reload')).rejects.toMatchObject({ message: 'ScreenTinker hat den Befehl abgewiesen (Bildschirm wird zentral gesteuert).' });
    fake.corporate.clear();
    // Token nur zum Lesen: Liste geht, Befehle nicht
    fake.scope = 'read';
    expect(await api.displays.list()).toHaveLength(3);
    await expect(api.displays.command(EMPFANG, 'reload')).rejects.toMatchObject({ message: 'Das API-Token von ScreenTinker darf keine Befehle senden (Stufe „write“ nötig).' });
    // Protokoll nur für zugestellte Befehle
    const log = await api.audit('display', EMPFANG);
    expect(log.map((x) => x.summary).filter((x) => x.includes('Empfang'))).toEqual(expect.arrayContaining(['Neu laden: Empfang', 'Bildschirm aus: Empfang']));
    expect(log.some((x) => x.summary.includes('simuliert'))).toBe(false);
    const member = await setup(fake, { role: 'member' });
    await expect(member.api.displays.list()).rejects.toMatchObject({ code: 'forbidden' });
    await expect(member.api.displays.command(EMPFANG, 'reload')).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('Seitenweise Liste, falsches Token, nicht erreichbar; Dienstprüfung ohne Geheimnisse', async () => {
    fake = await startFakeScreenTinker();
    for (let i = 0; i < 600; i++) fake.devices.push({ id: `dev-${i}`, name: `Wand ${i}`, status: 'online' });
    const { s, api } = await setup(fake);
    expect(await api.displays.list()).toHaveLength(603);
    expect(fake.log.filter((l) => l.path.startsWith('/api/devices?')).map((l) => l.path)).toEqual(['/api/devices?limit=500&offset=0', '/api/devices?limit=500&offset=500']);
    const svc = installationServices(s.config, s.db).find((x) => x.key === 'screentinker')!;
    expect(svc).toMatchObject({ name: 'ScreenTinker (Display)', endpoint: fake.url });
    expect(await svc.check()).toMatchObject({ state: 'authorized', code: 'ok' });
    fake.token = 'st_anderes-token-0123456789abcdef';
    const err = await api.displays.list().catch((e) => e);
    expect(err).toMatchObject({ code: 'unavailable', message: 'ScreenTinker hat den Zugriff abgelehnt – API-Token prüfen.' });
    expect(JSON.stringify(err)).not.toContain(ST_TOKEN);
    expect(await svc.check()).toMatchObject({ state: 'denied' });
    await fake.close();
    fake = null;
    await expect(api.displays.list()).rejects.toMatchObject({ message: 'ScreenTinker ist nicht erreichbar.' });
  });
});
