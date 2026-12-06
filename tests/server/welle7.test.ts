import { sid } from '@cmx/fixtures';
import { describe, expect, it } from 'vitest';
import { Client, startServer } from './helpers';

/** Welle 7: Adapter für Integrationen (Testdaten ausserhalb der Produktion) gegen die echte Datenbank. */
async function setup(role: 'admin' | 'member' = 'admin') {
  const s = await startServer();
  const c = new Client(s.url);
  await c.login(role);
  return { s, api: c.api() };
}

describe('G32 Überwachung', () => {
  it('Server: Werte nur lesend aus der Simulation; unbekannte ID → nicht gefunden', async () => {
    const { api } = await setup();
    const m = await api.monitoring.server(sid(7, 5));
    expect(m).toMatchObject({ source: 'beszel', simulated: true, ramPercent: 94, diskPercent: 92 });
    expect(m.cpuPercent).toBeGreaterThan(0);
    expect(m.uptimeSeconds).toBeNull(); // Status Fehler: keine Laufzeit
    expect(await api.monitoring.server(sid(7, 5))).toEqual(m); // stabil
    await expect(api.monitoring.server('00000000-0000-4000-8000-00000000ffff')).rejects.toMatchObject({ code: 'not_found' });
  });
  it('Instanz: Erreichbarkeit aus dem Status', async () => {
    const { api } = await setup();
    const inst = (await api.instances.list({ page: 1, pageSize: 50 })).items.find((i) => i.name === 'Website Staging')!;
    expect(await api.monitoring.instance(inst.id)).toMatchObject({ source: 'uptime-kuma', simulated: true, state: 'down', responseMs: null });
  });
  it('Ticket nennt den betroffenen Server', async () => {
    const { api } = await setup();
    const t = await api.tickets.get(sid(14, 1));
    expect(t.serverId).toBe(sid(7, 5));
    const saved = await api.tickets.save({ id: t.id, expectedVersion: t.version, data: { ...t, serverId: null } as never });
    expect(saved.serverId).toBeNull();
  });
});

describe('G04 Video', () => {
  it('nur Administration; Zugriffe protokolliert; Filter geprüft', async () => {
    const { api } = await setup();
    expect(await api.video.config()).toEqual({ configured: false, simulated: true, frigateUrl: '' });
    expect((await api.video.cameras()).map((c) => c.id)).toEqual(['eingang', 'parkplatz', 'lager', 'garten']);
    const snap = await api.video.snapshot('eingang');
    expect(snap.image).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(await api.video.events({ cameraId: 'eingang', label: 'Fahrzeug' })).toHaveLength(1);
    await expect(api.video.events({ label: '<script>' })).rejects.toMatchObject({ code: 'validation' });
    await expect(api.video.snapshot('../etc')).rejects.toMatchObject({ code: 'not_found' });
    const log = await api.audit('video', 'cameras');
    expect(log.some((x) => x.summary.startsWith('Kameraübersicht abgerufen'))).toBe(true);
    const member = (await setup('member')).api;
    await expect(member.video.cameras()).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('G08 Display', () => {
  it('offline → genau eine Benachrichtigung; Befehle protokolliert, offline abgewiesen; nur Administration', async () => {
    const { api } = await setup();
    const list = await api.displays.list();
    expect(list.filter((d) => !d.online).map((d) => d.name)).toEqual(['Lager']);
    await api.displays.list();
    const notes = (await api.notifications.list()).filter((n) => n.title === 'Bildschirm offline: Lager');
    expect(notes).toHaveLength(1);
    const on = await api.displays.command('scr-sitzung', 'screen_on');
    expect(on).toMatchObject({ delivery: 'simulated', screen: { screenOn: true } });
    expect((await api.displays.list()).find((d) => d.id === 'scr-sitzung')!.screenOn).toBe(true);
    await expect(api.displays.command('scr-lager', 'reload')).rejects.toMatchObject({ code: 'conflict' });
    await expect(api.displays.command('scr-sitzung', 'reboot' as never)).rejects.toMatchObject({ code: 'validation' });
    expect((await api.audit('display', 'scr-sitzung')).some((x) => x.summary.startsWith('Bildschirm ein: Sitzungszimmer'))).toBe(true);
    const member = (await setup('member')).api;
    await expect(member.displays.command('scr-sitzung', 'reload')).rejects.toMatchObject({ code: 'forbidden' });
  });
});
