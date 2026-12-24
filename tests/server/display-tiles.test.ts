import { afterEach, describe, expect, it } from 'vitest';
import { can, EMPTY_TEMPLATE, EMPTY_TILE, normalizeTile, READY_TEMPLATES, TILE_SOURCES, tilePeriodsFor, tileTypesFor, type DisplayPairStart, type DisplayTileInput, type DisplayView, type TileType } from '@cmx/contracts';
import { sampleDisplayHistory, thinDisplayHistory } from '../../apps/server/src/display/history';
import { resetMonitorCache } from '../../apps/server/src/monitoring/overview';
import { resetDisplayThrottle } from '../../apps/server/src/routes/display-devices';
import { seedReadyTemplates } from '../../apps/server/src/routes/display-tiles';
import { startFakeFrigate, type FakeFrigate } from './fake-frigate';
import { Client, ORIGIN, startServer } from './helpers';

/** Eigene Kacheln, Vorlagen und Displays (Regel 113): Verwaltung nur Administration, Öffentlich ohne Beträge und Namen. */
let fake: FakeFrigate | null = null;
afterEach(async () => {
  resetDisplayThrottle();
  resetMonitorCache();
  await fake?.close();
  fake = null;
});
async function setup(opts: { cameras?: boolean } = {}) {
  if (opts.cameras) fake = await startFakeFrigate();
  const s = await startServer(fake ? { frigate: { url: fake.url, publicUrl: '', login: null } } : {});
  const c = new Client(s.url);
  await c.login('admin');
  return { s, c, api: c.api() };
}
const tile = (x: Partial<DisplayTileInput>): DisplayTileInput => ({ ...EMPTY_TILE, name: 'Kachel', compare: false, ...x });
const at = (tileId: string, x = 0, y = 0) => ({ tileId, x, y, w: 3, h: 2 });
const options = { ticketGroups: [], greeting: '', line: '', wifiSsid: '', wifiPassword: '', wifiShowPassword: false };
async function display(s: { url: string }, api: ReturnType<Client['api']>, templates: { templateId: string; seconds: number }[]) {
  const p = (await (await fetch(`${s.url}/api/v1/display/pair`, { method: 'POST', headers: { Origin: ORIGIN } })).json()) as DisplayPairStart;
  const d = await api.displays.claim({ code: p.code, name: 'Empfang', screen: 'vorlagen', templates, options });
  const view = async () => {
    const text = await (await fetch(`${s.url}/api/v1/display/view`, { headers: { Authorization: `Bearer ${p.secret}` } })).text();
    return { text, view: JSON.parse(text) as Extract<DisplayView, { state: 'ready' }> };
  };
  return { d, view };
}

describe('Kacheln', () => {
  it('anlegen, ändern, duplizieren, löschen; Versionskonflikt und ungültige Angaben', async () => {
    const { c, api } = await setup();
    const t = await api.displayTiles.save(undefined, tile({ name: 'Offene Tickets', source: 'tickets', metric: 'open', type: 'donut', warn: 5, crit: 10, dashboard: true }));
    expect(t).toMatchObject({ name: 'Offene Tickets', source: 'tickets', subjects: [], type: 'donut', warn: 5, crit: 10, dashboard: true, usedIn: [], version: 1 });
    const u = await api.displayTiles.save(t.id, { ...t, title: 'Support' }, t.version);
    expect(u).toMatchObject({ title: 'Support', version: 2 });
    await expect(api.displayTiles.save(t.id, t, 1)).rejects.toMatchObject({ code: 'conflict' });
    expect((await api.displayTiles.duplicate(t.id)).name).toBe('Offene Tickets (Kopie)');
    await api.displayTiles.remove(t.id);
    await expect(api.displayTiles.get(t.id)).rejects.toMatchObject({ code: 'not_found' });
    for (const bad of [{ name: '' }, { source: 'gibtsnicht' }, { source: 'tickets', metric: 'revenue' }, { source: 'servers', metric: 'overview', type: 'line' as TileType }, { warn: 5, crit: 2 }, { source: 'general', metric: 'text', type: 'text' as TileType, text: ' ' }])
      expect((await c.req('POST', '/api/v1/display-tiles', tile(bad))).status, JSON.stringify(bad)).toBe(422);
  });

  it('jede Quelle, jeder Messwert und jeder Typ lässt sich berechnen; „welche genau“ schränkt ein', async () => {
    const { api } = await setup();
    const sources = await api.displayTiles.sources();
    expect(sources.map((s) => s.key)).toEqual(expect.arrayContaining(['receipts', 'articles', 'contacts', 'files', 'tickets', 'general']));
    // ohne Überwachung hat CMX keine Werte zu Servern und Instanzen: nicht anbieten
    expect(sources.map((s) => s.key)).not.toContain('servers');
    for (const s of TILE_SOURCES.filter((x) => x.key !== 'cameras'))
      for (const m of s.metrics) {
        const type = tileTypesFor(m)[0]!.key;
        const views = await api.displayTiles.preview(tile({ source: s.key, metric: m.key, type, period: tilePeriodsFor(m, type)[0] ?? 'last30' }));
        expect(views.map((v) => v.type), `${s.key}.${m.key}`).toEqual(tileTypesFor(m).map((t) => t.key));
      }
    const groups = sources.find((s) => s.key === 'tickets')!.subjects;
    const all = (await api.displayTiles.preview(tile({ source: 'tickets', metric: 'open' })))[0]!.data.value!;
    let sum = 0;
    for (const g of groups) sum += (await api.displayTiles.preview(tile({ source: 'tickets', metric: 'open', subjects: [g] })))[0]!.data.value!;
    expect(sum).toBeLessThanOrEqual(all);
    // gelöschter Datensatz: deutlich sagen statt still null zeigen
    const gone = (await api.displayTiles.preview(tile({ source: 'servers', metric: 'disk', subjects: [{ id: '00000000-0000-4000-8000-00000000dead', label: 'Alter Server' }] })))[0]!;
    expect(gone.data.state).not.toBe('ok');
    expect(gone.data.message).toContain('Alter Server');
  });

  it('Kachel auf einer Vorlage bleibt geschützt, bis sie dort entfernt ist', async () => {
    const { api } = await setup();
    const t = await api.displayTiles.save(undefined, tile({ name: 'Tickets', source: 'tickets', metric: 'open' }));
    const v = await api.displayTemplates.save(undefined, { ...EMPTY_TEMPLATE, name: 'Support', tiles: [at(t.id)] });
    expect((await api.displayTiles.get(t.id)).usedIn).toEqual([{ id: v.id, name: 'Support' }]);
    await expect(api.displayTiles.remove(t.id)).rejects.toMatchObject({ code: 'conflict' });
    await api.displayTemplates.remove(v.id);
    await api.displayTiles.remove(t.id);
  });
});

describe('Vorlagen', () => {
  it('Raster: keine Überlappung, nichts ausserhalb, jede Kachel einmal; Hochformat', async () => {
    const { api } = await setup();
    const a = await api.displayTiles.save(undefined, tile({ name: 'A', source: 'tickets', metric: 'open' }));
    const b = await api.displayTiles.save(undefined, tile({ name: 'B', source: 'tickets', metric: 'new' }));
    const save = (tiles: ReturnType<typeof at>[], format: 'landscape' | 'portrait' = 'landscape') => api.displayTemplates.save(undefined, { ...EMPTY_TEMPLATE, name: 'V', format, tiles });
    await expect(save([at(a.id), at(b.id, 2, 1)])).rejects.toMatchObject({ code: 'validation' });
    await expect(save([at(a.id, 10)])).rejects.toMatchObject({ code: 'validation' });
    await expect(save([at(a.id), at(a.id, 3)])).rejects.toMatchObject({ code: 'validation' });
    await expect(save([at(a.id, 6)], 'portrait')).rejects.toMatchObject({ code: 'validation' });
    expect((await save([at(a.id), at(b.id, 3, 10)], 'portrait')).tiles).toHaveLength(2);
  });

  it('fertige Vorlagen kopieren: alle, gleiche Kacheln nur einmal', async () => {
    const { api } = await setup();
    for (const r of READY_TEMPLATES) expect(await api.displayTemplates.copyReady(r.key), r.key).toMatchObject({ usage: r.usage, design: r.design, format: r.format });
    const n = (await api.displayTiles.list()).length;
    await api.displayTemplates.copyReady(READY_TEMPLATES[0]!.key);
    expect((await api.displayTiles.list()).length).toBe(n);
  });

  it('mitgelieferte Vorlagen (Regel 130): einmal angelegt, gelöschte kommen nicht wieder, gleichnamige bleiben', async () => {
    const { s, api } = await setup();
    const mine = await api.displayTemplates.save(undefined, { ...EMPTY_TEMPLATE, name: 'Support' });
    expect(await seedReadyTemplates(s.db)).toBe(READY_TEMPLATES.length - 1);
    const list = await api.displayTemplates.list();
    expect(list.map((t) => t.name).sort()).toEqual(READY_TEMPLATES.map((r) => r.name).sort());
    expect(list.find((t) => t.id === mine.id)!.tiles).toEqual([]);
    const edited = list.find((t) => t.name === 'Sicherheit')!;
    await api.displayTemplates.save(edited.id, { ...edited, name: 'Meine Sicherheit' }, edited.version);
    await api.displayTemplates.remove(list.find((t) => t.name === 'Patches')!.id);
    expect(await seedReadyTemplates(s.db)).toBe(0);
    expect((await api.displayTemplates.list()).map((t) => t.name)).not.toContain('Patches');
    expect((await api.displayTemplates.copyReady('tickets')).name).toBe('Support 2');
  });

  it('Öffentlich: keine Beträge, Namen, Betreffe – beim Speichern, beim Ändern der Kachel und auf dem Display', async () => {
    const { s, api } = await setup();
    const blocked: Partial<DisplayTileInput>[] = [
      { source: 'receipts', metric: 'open-amount' },
      { source: 'tickets', metric: 'due', type: 'status' },
      { source: 'servers', metric: 'disk', type: 'bars' },
      { source: 'contacts', metric: 'top', type: 'rank' },
    ];
    for (const b of blocked) {
      const t = await api.displayTiles.save(undefined, tile(b));
      const input = { ...EMPTY_TEMPLATE, name: 'V', tiles: [at(t.id)] };
      await expect(api.displayTemplates.save(undefined, input), JSON.stringify(b)).rejects.toMatchObject({ code: 'validation' });
      await api.displayTemplates.save(undefined, { ...input, usage: 'internal' });
    }
    // Kachel auf öffentlicher Vorlage darf nicht nachträglich auf Namen wechseln
    const t = await api.displayTiles.save(undefined, tile({ name: 'Interne Bezeichnung', source: 'tickets', metric: 'open' }));
    const v = await api.displayTemplates.save(undefined, { ...EMPTY_TEMPLATE, name: 'Interner Vorlagenname', tiles: [at(t.id)] });
    await expect(api.displayTiles.save(t.id, { ...t, type: 'table' }, t.version)).rejects.toMatchObject({ code: 'validation' });
    const { view } = await display(s, api, [{ templateId: v.id, seconds: 20 }]);
    // auch wenn die Datenbank etwas anderes sagt, rechnet der Server Gesperrtes nie aus
    const subject = (await s.db.query("SELECT subject FROM ticket WHERE deleted_at IS NULL AND length(subject) > 5 LIMIT 1")).rows[0].subject as string;
    await s.db.query("UPDATE display_tile SET type = 'table' WHERE id = $1", [t.id]);
    const r = await view();
    expect(r.view.templates[0]!.tiles[0]!.view.data.state).not.toBe('ok');
    for (const secret of [subject, 'Interne Bezeichnung', 'Interner Vorlagenname']) expect(r.text).not.toContain(secret);
  });
});

describe('Display mit eigenen Vorlagen', () => {
  it('mehrere Vorlagen im Wechsel in der gewählten Reihenfolge; Vorlage in Gebrauch bleibt geschützt', async () => {
    const { s, api } = await setup();
    const a = await api.displayTemplates.copyReady('buchhaltung');
    const b = await api.displayTemplates.copyReady('empfang');
    const { d, view } = await display(s, api, [
      { templateId: b.id, seconds: 45 },
      { templateId: a.id, seconds: 15 },
    ]);
    expect(d.templates.map((t) => [t.name, t.seconds])).toEqual([[b.name, 45], [a.name, 15]]);
    const { view: v } = await view();
    expect(v).toMatchObject({ screen: 'vorlagen', feeds: [] });
    expect(v.company).not.toBe('');
    expect(v.templates.map((t) => [t.format, t.seconds, t.tiles.length])).toEqual([[b.format, 45, b.tiles.length], [a.format, 15, a.tiles.length]]);
    await expect(api.displayTemplates.remove(a.id)).rejects.toMatchObject({ code: 'conflict' });
    expect((await api.displayTemplates.get(a.id)).usedOn).toEqual([{ id: d.id, name: 'Empfang' }]);
    // zurück auf einen fertigen Bildschirm: Vorlagen sind wieder frei
    await api.displays.save(d.id, { name: 'Empfang', screen: 'empfang', options }, d.version);
    await api.displayTemplates.remove(a.id);
    expect((await view()).view.templates).toEqual([]);
  });
});

describe('Rechte', () => {
  it('Verwaltung nur Administration; freigegebene Kacheln im Dashboard nach den Rechten der Person', async () => {
    const { s, api } = await setup();
    const open = await api.displayTiles.save(undefined, tile({ name: 'Tickets', source: 'tickets', metric: 'open', dashboard: true }));
    const priv = await api.displayTiles.save(undefined, tile({ name: 'Nicht frei', source: 'tickets', metric: 'new' }));
    const money = await api.displayTiles.save(undefined, tile({ name: 'Eingänge', source: 'payments', metric: 'incoming', dashboard: true }));
    expect((await api.dashboardTiles.list()).map((t) => t.name).sort()).toEqual(['Eingänge', 'Tickets']);
    const m = new Client(s.url);
    await m.login('member');
    for (const [method, path, body] of [['GET', 'display-tiles'], ['GET', 'display-tiles/sources'], ['POST', 'display-tiles', tile({})], ['POST', 'display-tiles/preview', tile({})], ['GET', 'display-templates'], ['POST', 'display-templates/ready/empfang'], ['DELETE', `display-tiles/${open.id}`]] as const)
      expect((await m.req(method, `/api/v1/${path}`, body)).status, `${method} ${path}`).toBe(403);
    const seesPayments = can((await m.api().auth.session())!.user, 'payments.read');
    const names = (await m.api().dashboardTiles.list()).map((t) => t.name);
    expect(names).toContain('Tickets');
    expect(names).not.toContain('Nicht frei');
    expect(names.includes('Eingänge')).toBe(seesPayments);
    expect((await m.api().dashboardTiles.views([open.id, priv.id])).map((v) => v.id)).toEqual([open.id]);
    if (!seesPayments) expect((await m.req('POST', '/api/v1/dashboard-tiles/views', { ids: [money.id] })).status).toBe(403);
    // ohne Anmeldung nichts
    expect((await fetch(`${s.url}/api/v1/dashboard-tiles`)).status).toBe(401);
  });
});

describe('Kameras', () => {
  it('öffentlich nur mit Freigabe je Kamera; Entzug wirkt sofort', async () => {
    const { s, api } = await setup({ cameras: true });
    const cam = tile({ name: 'Parkplatz', source: 'cameras', metric: 'image', type: 'camera', subjects: [{ id: 'eingang', label: 'Eingang' }] });
    const t = await api.displayTiles.save(undefined, cam);
    const input = { ...EMPTY_TEMPLATE, name: 'Aussen', tiles: [at(t.id)] };
    await expect(api.displayTemplates.save(undefined, input)).rejects.toMatchObject({ code: 'validation' });
    await api.displayTemplates.save(undefined, { ...input, usage: 'internal' });
    expect((await api.video.cameras()).find((x) => x.id === 'eingang')!.isPublic).toBe(false);
    await api.video.setPublic('eingang', true);
    expect((await api.video.cameras()).find((x) => x.id === 'eingang')!.isPublic).toBe(true);
    const v = await api.displayTemplates.save(undefined, input);
    const { view } = await display(s, api, [{ templateId: v.id, seconds: 20 }]);
    expect((await view()).view.templates[0]!.tiles[0]!.view.data.images).toHaveLength(1);
    await api.video.setPublic('eingang', false);
    const after = await view();
    expect(after.text).not.toContain('data:image');
    expect(after.view.templates[0]!.tiles[0]!.view.data.images).toEqual([]);
    const m = new Client(s.url);
    await m.login('member');
    expect((await m.req('PUT', '/api/v1/video/cameras/eingang/public', { isPublic: true })).status).toBe(403);
  });
});

describe('Verlauf der Überwachung', () => {
  it('ein Wert je 10 Minuten, nach 2 Tagen einer je Stunde, nach 62 Tagen keiner', async () => {
    const { s } = await setup();
    await sampleDisplayHistory(s.db, { monitoring: null, serviceLinks: {}, frigate: null, env: {} } as never);
    const put = (ago: string) => s.db.query("INSERT INTO display_history (source, metric, subject, at, value) VALUES ('servers','disk','x', date_trunc('hour', now()) - $1::interval, 50)", [ago]);
    for (const ago of ['63 days', '3 days', '2 days 23 hours 50 minutes', '2 days 23 hours 40 minutes', '1 hour', '50 minutes']) await put(ago);
    await thinDisplayHistory(s.db);
    expect((await s.db.query("SELECT count(*)::int AS n FROM display_history WHERE subject = 'x'")).rows[0].n).toBe(3);
  });
});

it('Kopieren erkennt gleiche Kacheln an ihren Einstellungen', () => {
  for (const r of READY_TEMPLATES) for (const p of r.tiles) expect(normalizeTile(normalizeTile(p.tile))).toEqual(normalizeTile(p.tile));
});
