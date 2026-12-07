import { describe, expect, it } from 'vitest';
import { MockDb } from '../../apps/web/src/adapters/mock/db';
import { createMockApi } from '../../apps/web/src/adapters/mock/mock-api';

/** Modul „Websites“ in der Frontend Edition (simuliert): Testdaten, Anlegen, Auslieferung erst mit CMX-Zugang */
describe('Modul „Websites“ – Mock', () => {
  const setup = () => {
    sessionStorage.clear();
    const db = new MockDb();
    db.setControls({ latency: 0 });
    return createMockApi(db);
  };

  it('Testdaten: Astro-Instanzen als Websites mit Builds; Anlegen; Ausliefern nur mit geprüftem Zugang', async () => {
    const api = setup();
    const list = await api.websites.list();
    expect(list.length).toBe(6);
    expect(list.every((w) => w.builds.length === 2 && w.repo)).toBe(true);
    const servers = (await api.servers.list({ page: 1, pageSize: 50 })).items;
    const w = await api.websites.create({ name: 'Neue Seite', contactId: null, serverId: servers[0]!.id, domain: 'neu.example.ch', siteType: 'server' }, 'key-00000001');
    expect(w).toMatchObject({ name: 'Neue Seite', domains: ['neu.example.ch'], port: 20000, builds: [], liveCommit: null });
    expect((await api.instances.get(w.instanceId)).application).toBe('Astro');
    await expect(api.websites.create({ name: 'Doppelt', contactId: null, serverId: null, domain: 'neu.example.ch', siteType: 'static' }, 'key-00000002')).rejects.toMatchObject({ code: 'validation' });

    const site = list.find((x) => x.serverId)!;
    const newest = site.builds[0]!.commit;
    await expect(api.websites.previewDeploy(site.instanceId, newest)).rejects.toMatchObject({ code: 'validation' });
    const first = await api.serverAccess.verify(site.serverId!);
    if (first.state === 'confirm') await api.serverAccess.verify(site.serverId!, first.fingerprint);
    const pv = await api.websites.previewDeploy(site.instanceId, newest);
    const d = await api.websites.deploy(site.instanceId, newest, pv.intentHash, 'key-00000003');
    expect(d).toMatchObject({ state: 'queued', trigger: 'manual' });
    const after = await api.websites.get(site.instanceId);
    expect(after).toMatchObject({ liveCommit: newest, lastDeploy: { state: 'succeeded' } });

    const st = await api.websites.settings(site.instanceId);
    const saved = await api.websites.saveSettings(site.instanceId, { domains: [...st.domains, 'www.zusatz.example.ch'], env: [{ name: 'A', value: '1' }], secrets: [{ name: 'GEHEIM', value: 'x' }], expectedVersion: st.version });
    expect(saved.secrets).toEqual([{ name: 'GEHEIM', updatedAt: expect.any(String) }]);
    expect(JSON.stringify(saved)).not.toContain('"value":"x"');
  });
});
