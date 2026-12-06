import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../apps/server/src/config';
import { installationServices } from '../../apps/server/src/platform/services';
import { startFakeFrigate, type FakeFrigate } from './fake-frigate';
import { Client, startServer } from './helpers';

/** Phase 6 (G04): Anbindung Frigate gegen lokalen Ersatz – nur lesend, ohne Netz. */
let fake: FakeFrigate | null = null;
afterEach(async () => {
  await fake?.close();
  fake = null;
});
async function setup(f: FakeFrigate, opts: { login?: boolean; publicUrl?: string; role?: 'admin' | 'member' } = {}) {
  const s = await startServer({ frigate: { url: f.url, publicUrl: opts.publicUrl ?? '', login: opts.login ? { user: 'cmx', password: 'geheim-123' } : null } });
  const c = new Client(s.url);
  await c.login(opts.role ?? 'admin');
  return { s, api: c.api() };
}

describe('Konfiguration', () => {
  it('Ursprung, Anmeldung nur paarweise, Verweisadresse nur https', () => {
    const base = { CMX_DATABASE_URL: 'postgres://unused', NODE_ENV: 'production', CMX_PUBLIC_ORIGIN: 'https://one.example.ch', CMX_COOKIE_SECURE: 'true', CMX_OIDC_ISSUER: 'https://login.example.ch', CMX_OIDC_CLIENT_ID: 'cmx-one', CMX_OIDC_CLIENT_SECRET: 'x'.repeat(32), CMX_INSTANCE_KEY: Buffer.alloc(32, 7).toString('base64') };
    expect(loadConfig(base).frigate).toBeNull();
    expect(loadConfig({ ...base, CMX_FRIGATE_URL: 'http://frigate:5000' }).frigate).toEqual({ url: 'http://frigate:5000', publicUrl: '', login: null });
    expect(loadConfig({ ...base, CMX_FRIGATE_URL: 'https://nvr.example.ch:8971', CMX_FRIGATE_USER: 'cmx', CMX_FRIGATE_PASSWORD: 'pw' }).frigate).toEqual({
      url: 'https://nvr.example.ch:8971',
      publicUrl: 'https://nvr.example.ch:8971',
      login: { user: 'cmx', password: 'pw' },
    });
    expect(loadConfig({ ...base, CMX_FRIGATE_URL: 'http://frigate:5000', CMX_FRIGATE_PUBLIC_URL: 'https://nvr.example.ch/' }).frigate!.publicUrl).toBe('https://nvr.example.ch');
    expect(() => loadConfig({ ...base, CMX_FRIGATE_URL: 'http://nvr.example.ch:5000' })).toThrow(/CMX_FRIGATE_URL/);
    expect(() => loadConfig({ ...base, CMX_FRIGATE_URL: 'http://frigate:5000', CMX_FRIGATE_USER: 'cmx' })).toThrow(/CMX_FRIGATE_PASSWORD/);
    expect(() => loadConfig({ ...base, CMX_FRIGATE_URL: 'http://frigate:5000', CMX_FRIGATE_PUBLIC_URL: 'http://nvr.example.ch' })).toThrow(/CMX_FRIGATE_PUBLIC_URL/);
    expect(() => loadConfig({ ...base, CMX_FRIGATE_URL: 'http://frigate:5000', CMX_FRIGATE_PUBLIC_URL: 'https://u:p@nvr.example.ch' })).toThrow(/CMX_FRIGATE_PUBLIC_URL/);
  });
});

describe('Frigate angebunden', () => {
  it('Kameras mit Zustand und Erkennung, Standbilder, Ereignisse mit Gruppen und Vorschaubildern', async () => {
    fake = await startFakeFrigate();
    const { api } = await setup(fake, { publicUrl: 'https://nvr.example.ch' });
    expect(await api.video.config()).toEqual({ configured: true, simulated: false, frigateUrl: 'https://nvr.example.ch' });
    const cams = await api.video.cameras();
    expect(cams.map((c) => [c.id, c.label, c.state, c.detect, c.lastDetectionLabel])).toEqual([
      ['eingang', 'Eingang', 'online', true, 'Person'],
      ['garage_hinten', 'Garage hinten', 'online', false, 'Fahrzeug'],
      ['garten', 'Garten', 'offline', true, 'Sonstiges'],
    ]);
    const snap = await api.video.snapshot('garage_hinten');
    expect(snap).toMatchObject({ cameraId: 'garage_hinten', image: expect.stringMatching(/^data:image\/jpeg;base64,\/9j\//) });
    expect(fake.log).toContain('GET /api/garage_hinten/latest.jpg?h=360');

    const all = await api.video.events();
    expect(all.map((e) => [e.cameraId, e.label])).toEqual([
      ['eingang', 'Person'],
      ['garage_hinten', 'Fahrzeug'],
      ['eingang', 'Tier'],
      ['garten', 'Sonstiges'],
    ]);
    expect(all[0]!.durationSeconds).toBe(30);
    expect(all[2]!.durationSeconds).toBeGreaterThanOrEqual(900); // läuft noch
    expect(all.every((e) => e.thumbnail.startsWith('data:image/jpeg;base64,'))).toBe(true);
    // Filter: Kamera und Gruppe gehen als Frigate-Parameter hinaus
    fake.log.length = 0;
    expect((await api.video.events({ cameraId: 'eingang', label: 'Tier' })).map((e) => e.label)).toEqual(['Tier']);
    expect(fake.log.find((l) => l.startsWith('GET /api/events?'))).toContain('camera=eingang');
    expect(fake.log.find((l) => l.startsWith('GET /api/events?'))).toContain('labels=dog%2Ccat');
    // Vorschaubilder werden zwischengespeichert
    expect(fake.log.filter((l) => l.includes('/thumbnail.jpg'))).toHaveLength(0);
    expect((await api.video.events({ label: 'Sonstiges' })).map((e) => e.cameraId)).toEqual(['garten']);
    // eingebettete Vorschaubilder (Frigate bis 0.13) ohne Einzelabruf
    fake.embedThumbnails = true;
    fake.events.push({ id: '1.000000-neu123', camera: 'eingang', label: 'person', start_time: Date.now() / 1000 - 5, end_time: null });
    fake.log.length = 0;
    expect((await api.video.events({ cameraId: 'eingang' }))[0]!.id).toBe('1.000000-neu123');
    expect(fake.log.filter((l) => l.includes('/thumbnail.jpg'))).toHaveLength(0);
  });

  it('prüft Kameras und Filter, bevor etwas an Frigate geht; nur Administration; protokolliert', async () => {
    fake = await startFakeFrigate();
    const { api } = await setup(fake);
    fake.log.length = 0;
    for (const bad of ['../api/config', 'eingang%2F..', 'unbekannt']) await expect(api.video.snapshot(bad)).rejects.toMatchObject({ code: 'not_found' });
    await expect(api.video.events({ cameraId: '../x' })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.video.events({ cameraId: 'unbekannt' })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.video.events({ label: 'car' })).rejects.toMatchObject({ code: 'validation' });
    expect(fake.log.filter((l) => !l.startsWith('GET /api/config'))).toEqual([]);
    expect((await api.video.config()).frigateUrl).toBe(''); // interne Adresse: keine Verweise für den Browser
    await api.video.cameras();
    expect((await api.audit('video', 'cameras')).some((x) => x.summary === 'Kameraübersicht abgerufen')).toBe(true);
    const member = await setup(fake, { role: 'member' });
    await expect(member.api.video.cameras()).rejects.toMatchObject({ code: 'forbidden' });
    await expect(member.api.video.snapshot('eingang')).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('Anmeldung mit Token, erneute Anmeldung nach Ablauf, feste Fehlermeldungen; Dienstprüfung', async () => {
    fake = await startFakeFrigate();
    fake.auth = { user: 'cmx', password: 'geheim-123' };
    const { s, api } = await setup(fake, { login: true });
    expect(await api.video.cameras()).toHaveLength(3);
    expect(fake.log.filter((l) => l === 'POST /api/login')).toHaveLength(1);
    await api.video.snapshot('eingang');
    expect(fake.log.filter((l) => l === 'POST /api/login')).toHaveLength(1); // Token wiederverwendet
    fake.tokens.clear(); // abgelaufen
    await api.video.snapshot('eingang');
    expect(fake.log.filter((l) => l === 'POST /api/login')).toHaveLength(2);
    const svc = installationServices(s.config, s.db).find((x) => x.key === 'frigate')!;
    expect(svc).toMatchObject({ name: 'Frigate (Video)', endpoint: fake.url });
    expect(await svc.check()).toMatchObject({ state: 'authorized', code: 'ok' });
    // falsches Passwort: feste Meldung, keine Geheimnisse
    fake.auth.password = 'anders';
    fake.tokens.clear();
    const err = await api.video.events().catch((e) => e);
    expect(err).toMatchObject({ code: 'unavailable', message: 'Frigate hat die Anmeldung abgelehnt – Zugangsdaten prüfen.' });
    expect(JSON.stringify(err)).not.toContain('geheim-123');
    expect(await svc.check()).toMatchObject({ state: 'denied' });
    // nicht erreichbar
    await fake.close();
    fake = null;
    await expect(api.video.events()).rejects.toMatchObject({ code: 'unavailable', message: 'Frigate ist nicht erreichbar.' });
  });

});
