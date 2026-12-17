import { contacts as seedContacts } from '@cmx/fixtures';
import { afterEach, describe, expect, it } from 'vitest';
import { crc32, deflateRawSync, zstdCompressSync } from 'node:zlib';
import { geoHooks, geoImportIdle, resetGeoCaches } from '../../apps/server/src/routes/geo';
import { Client, startServer } from './helpers';

/** 1.4/1.5 Karte und Adresssuche: amtliches Adressverzeichnis lokal, Kacheln über den CMX-Server. */
afterEach(() => {
  delete geoHooks.fetch;
  delete geoHooks.minRows;
  delete geoHooks.osmMinRows;
  delete process.env.CMX_ADDRESS_SOURCE_URL;
  delete process.env.CMX_MAP_TILE_URL;
  delete process.env.CMX_MAP_TILE_URL_OSM;
  delete process.env.CMX_OSM_ADDRESS_BASE_URL;
  resetGeoCaches();
});

const HEAD = 'ADR_EGAID;STR_ESID;BDG_EGID;ADR_EDID;STN_LABEL;ADR_NUMBER;BDG_CATEGORY;BDG_NAME;ZIP_LABEL;COM_FOSNR;COM_NAME;COM_CANTON;ADR_STATUS;ADR_OFFICIAL;ADR_MODIFIED;ADR_EASTING;ADR_NORTHING';
const ROWS = [
  '100000001;1;1;0;Seestrasse;12;residential;;8002 Zürich;261;Zürich;ZH;real;true;01.11.2026;2683290.1;1245310.4',
  '100000002;1;2;0;Seestrasse;120;residential;;8002 Zürich;261;Zürich;ZH;real;true;01.11.2026;2683390.1;1245110.4',
  '100000003;1;3;0;Seestrasse;1;residential;;8002 Zürich,8027 Zürich;261;Zürich;ZH;real;true;01.11.2026;2683190.1;1245410.4',
  '100000004;2;4;0;Rue du Rhône;48;commercial;;1204 Genève;6621;Genève;GE;real;true;01.11.2026;2500300.5;1117700.2',
  '100000005;3;5;0;"Chemin ""Les Prés""";5a;residential;;1000 Lausanne;5586;Lausanne;VD;real;true;01.11.2026;2538000.0;1152000.0',
  '100000006;1;6;0;Seestrasse;31.1;residential;;8002 Zürich;261;Zürich;ZH;real;false;01.11.2026;2683290.1;1245310.4', // nicht offiziell
  '100000007;1;7;0;Seestrasse;99;residential;;8002 Zürich;261;Zürich;ZH;planned;true;01.11.2026;2683290.1;1245310.4', // geplant
  '100000008;4;8;0;Alp Grüm;;residential;;7710 Alp Grüm;3561;Poschiavo;GR;real;true;01.11.2026;2800000.0;1140000.0', // ohne Hausnummer
  '100000009;5;9;0;Irgendwo;1;residential;;ohne PLZ;1;X;ZH;real;true;01.11.2026;2683290.1;1245310.4', // unerwartet → übersprungen
];

/** ZIP mit genau einer deflate-komprimierten CSV-Datei (wie swisstopo) */
function zipCsv(text: string, opts: { badCrc?: boolean; stored?: boolean } = {}): Buffer {
  const data = Buffer.from('﻿' + text, 'utf8');
  const comp = opts.stored ? data : deflateRawSync(data);
  const name = Buffer.from('amtliches-gebaeudeadressverzeichnis_ch_2056.csv');
  const crc = (crc32(data) ^ (opts.badCrc ? 1 : 0)) >>> 0;
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0, 6);
  local.writeUInt16LE(opts.stored ? 0 : 8, 8);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(comp.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(opts.stored ? 0 : 8, 10);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(comp.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(46 + name.length, 12);
  eocd.writeUInt32LE(30 + name.length + comp.length, 16);
  return Buffer.concat([local, name, comp, central, name, eocd]);
}

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);

/** Ersatz für swisstopo (Adressdatei + Kacheln); zählt Abrufe, liefert Daten in kleinen Stücken */
function fakeSwisstopo() {
  const state = { zip: zipCsv([HEAD, ...ROWS].join('\r\n') + '\r\n'), failTiles: false, tileCalls: [] as string[], zipCalls: 0 };
  geoHooks.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.startsWith('https://swisstopo.test/addresses.zip')) {
      state.zipCalls++;
      const bytes = state.zip;
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          for (let i = 0; i < bytes.length; i += 97) c.enqueue(new Uint8Array(bytes.subarray(i, i + 97)));
          c.close();
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'application/x.csv+zip', 'last-modified': 'Tue, 01 Dec 2026 05:42:05 GMT' } });
    }
    if (url.startsWith('https://tiles.test/')) {
      state.tileCalls.push(url);
      if (state.failTiles) return new Response('nope', { status: 503 });
      return new Response(new Uint8Array(JPEG), { status: 200, headers: { 'content-type': 'image/jpeg' } });
    }
    throw new Error(`unerwartete Anfrage ${url}`);
  }) as typeof fetch;
  geoHooks.minRows = 3;
  process.env.CMX_ADDRESS_SOURCE_URL = 'https://swisstopo.test/addresses.zip';
  process.env.CMX_MAP_TILE_URL = 'https://tiles.test/{z}/{x}/{y}.jpeg';
  return state;
}

describe('Adressverzeichnis (swisstopo) und Strassensuche', () => {
  it('Import nur durch die Administration; nur reale, offizielle Adressen mit Nummer; Suche mit Präfixen, Akzenten, Kanton und Kartenpunkt', async () => {
    const sw = fakeSwisstopo();
    const srv = await startServer();
    const m = new Client(srv.url);
    await m.login('member');
    const member = m.api();
    expect(await member.geo.directory()).toMatchObject({ state: 'empty', rows: 0, importedAt: null });
    expect(await member.geo.searchAddresses('Seestrasse 12')).toEqual([]);
    await expect(member.geo.importDirectory()).rejects.toMatchObject({ code: 'forbidden' });

    const a = new Client(srv.url);
    await a.login('admin');
    const admin = a.api();
    const started = await admin.geo.importDirectory();
    expect(['importing', 'ready']).toContain(started.state);
    await geoImportIdle();
    const dir = await admin.geo.directory();
    expect(dir).toMatchObject({ state: 'ready', rows: 5, sourceModified: '2026-12-01T05:42:05.000Z', error: null });
    expect(sw.zipCalls).toBe(1);
    expect(dir.country).toBe('CH');
    expect(await member.geo.directories()).toEqual([dir]); // Standard: nur die Schweiz

    const hits = await member.geo.searchAddresses('seestr 12');
    expect(hits[0]).toMatchObject({ label: 'Seestrasse 12, 8002 Zürich', street: 'Seestrasse', houseNumber: '12', postalCode: '8002', city: 'Zürich', region: 'Zürich', countryCode: 'CH' });
    expect(hits.map((h) => h.houseNumber)).toEqual(['12', '120']); // genaue Hausnummer zuerst
    expect(hits[0]!.latitude).toBeCloseTo(47.35, 1);
    expect(hits[0]!.longitude).toBeCloseTo(8.54, 1);
    expect((await member.geo.searchAddresses('Seestrasse')).map((h) => h.houseNumber)).toEqual(['1', '12', '120']); // nicht offiziell/geplant fehlen
    expect((await member.geo.searchAddresses('Seestrasse 1')).map((h) => h.postalCode)).toEqual(['8002', '8002', '8002']); // erste PLZ einer Liste
    expect((await member.geo.searchAddresses('rue du rhone 48 geneve'))[0]).toMatchObject({ street: 'Rue du Rhône', region: 'Genf' }); // ohne Akzente
    expect((await member.geo.searchAddresses('Chemin "Les Prés" 5a'))[0]).toMatchObject({ street: 'Chemin "Les Prés"', houseNumber: '5a', region: 'Waadt' });
    expect(await member.geo.searchAddresses('Alp Grüm')).toEqual([]); // ohne Hausnummer nicht wählbar
    expect(await member.geo.searchAddresses('Se')).toEqual([]); // zu kurz
    expect(await member.geo.searchAddresses("' & | ! : * ( ) <-> seestr")).toHaveLength(3); // Sonderzeichen sind keine Suchoperatoren

    // Kartenpunkt für manuell erfasste Adressen (exakter Treffer, sonst null)
    const p = await member.geo.locate({ street: 'Seestrasse', houseNumber: '12', postalCode: '8002', city: '', countryCode: 'CH' });
    expect(p).toEqual({ latitude: hits[0]!.latitude, longitude: hits[0]!.longitude });
    expect(await member.geo.locate({ street: 'seestrasse', houseNumber: '12', postalCode: '', city: 'Zürich', countryCode: 'CH' })).toEqual(p);
    expect(await member.geo.locate({ street: 'Seestrasse', houseNumber: '13', postalCode: '8002', city: '', countryCode: 'CH' })).toBeNull();
    expect(await member.geo.locate({ street: 'Seestrasse', houseNumber: '12', postalCode: '8002', city: '', countryCode: 'DE' })).toBeNull();

    const audit = (await srv.db.query("SELECT summary FROM audit_log WHERE summary LIKE 'Adressverzeichnis:%'")).rows;
    expect(audit.map((r) => r.summary)).toEqual(['Adressverzeichnis: Aktualisierung gestartet']);
  });

  it('Fehlerhafte Aktualisierung behält den bisherigen Stand; Prüfsumme, Format, Mindestanzahl und Parallelstart werden geprüft', async () => {
    const sw = fakeSwisstopo();
    const srv = await startServer();
    const c = new Client(srv.url);
    await c.login('admin');
    const api = c.api();
    await api.geo.importDirectory();
    await geoImportIdle();
    expect((await api.geo.directory()).rows).toBe(5);

    for (const [zip, msg] of [
      [zipCsv([HEAD, ...ROWS].join('\n'), { badCrc: true }), /Prüfsumme/],
      [zipCsv([HEAD, ...ROWS].join('\n'), { stored: true }), /Format/],
      [zipCsv([HEAD.replace('ADR_EASTING', 'X'), ...ROWS].join('\n')), /ADR_EASTING/],
      [zipCsv([HEAD, ROWS[0]!].join('\n')), /Zu wenige/],
      [Buffer.from('<html>kein zip</html>'), /kein ZIP/],
    ] as const) {
      sw.zip = zip;
      await api.geo.importDirectory();
      await geoImportIdle();
      const d = await api.geo.directory();
      expect(d).toMatchObject({ state: 'ready', rows: 5 });
      expect(d.error).toMatch(msg);
      expect(await api.geo.searchAddresses('Seestrasse 12')).not.toEqual([]); // alter Stand weiter in Gebrauch
    }
    const tables = (await srv.db.query("SELECT count(*)::int AS n FROM pg_tables WHERE tablename = 'geo_address_next'")).rows[0];
    expect(tables.n).toBe(0); // Zwischentabelle aufgeräumt

    // Neue Datei ersetzt den Stand vollständig
    sw.zip = zipCsv([HEAD, ROWS[0], ROWS[3], ROWS[4]].join('\n'));
    await api.geo.importDirectory();
    await expect(api.geo.importDirectory()).rejects.toMatchObject({ code: 'conflict' });
    await geoImportIdle();
    expect(await api.geo.directory()).toMatchObject({ state: 'ready', rows: 3, error: null });
    expect((await api.geo.searchAddresses('Seestrasse')).map((h) => h.houseNumber)).toEqual(['12']);
  });
});

describe('Kartenvorschau und Einstellungen', () => {
  it('Kacheln nur über der Schweiz, 30 Tage zwischengespeichert, bei Ausfall letzte Kachel, ausgeschaltet nicht verfügbar', async () => {
    const sw = fakeSwisstopo();
    const srv = await startServer();
    const c = new Client(srv.url);
    await c.login('member');
    const get = (z: number, x: number, y: number) => c.req('GET', `/api/v1/geo/tiles/${z}/${x}/${y}`);
    const r = await get(16, 34319, 22950);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('image/jpeg');
    expect(r.headers.get('cache-control')).toBe('private, max-age=604800');
    expect(Buffer.from(await r.arrayBuffer())).toEqual(JPEG);
    expect(sw.tileCalls).toEqual(['https://tiles.test/16/34319/22950.jpeg']);
    expect((await get(16, 34319, 22950)).status).toBe(200);
    expect(sw.tileCalls).toHaveLength(1); // aus dem Zwischenspeicher

    expect((await get(16, 19295, 24640)).status).toBe(404); // New York: kein offener Proxy
    expect((await get(19, 0, 0)).status).toBe(404);
    expect((await get(16, 34319, 'x' as never)).status).toBe(404);

    let t = Date.now() + 31 * 86400_000; // abgelaufen, Dienst gestört → letzte Kachel
    geoHooks.now = () => t;
    sw.failTiles = true;
    expect((await get(16, 34319, 22950)).status).toBe(200);
    expect((await get(16, 34320, 22950)).status).toBe(503); // nichts im Zwischenspeicher
    t += 1000;
    expect((await get(16, 34320, 22950)).status).toBe(503);
    expect(sw.tileCalls.filter((u) => u.includes('34320'))).toHaveLength(1); // nach Fehler höchstens einmal je Minute
    delete geoHooks.now;

    // Einstellungen: nur Administration; Vorschau aus → keine Kacheln
    const member = c.api();
    expect(await member.geo.settings()).toEqual({ enabled: true, routeProvider: 'openstreetmap', autoUpdate: true, countries: [] });
    await expect(member.geo.saveSettings({ enabled: false, routeProvider: 'google', autoUpdate: false, countries: [] })).rejects.toMatchObject({ code: 'forbidden' });
    const a = new Client(srv.url);
    await a.login('admin');
    const admin = a.api();
    await expect(admin.geo.saveSettings({ enabled: true, routeProvider: 'bing' as never, autoUpdate: true, countries: [] })).rejects.toMatchObject({ code: 'validation' });
    await expect(admin.geo.saveSettings({ enabled: true, routeProvider: 'google', autoUpdate: true, countries: ['XX'] })).rejects.toMatchObject({ code: 'validation' });
    await expect(admin.geo.saveSettings({ enabled: true, routeProvider: 'google', autoUpdate: true, countries: ['CH'] })).rejects.toMatchObject({ code: 'validation' });
    expect(await admin.geo.saveSettings({ enabled: false, routeProvider: 'google', autoUpdate: false, countries: [] })).toEqual({ enabled: false, routeProvider: 'google', autoUpdate: false, countries: [] });
    expect(await member.geo.settings()).toMatchObject({ enabled: false, routeProvider: 'google' });
    expect((await get(16, 34319, 22950)).status).toBe(404);
    const audit = (await srv.db.query("SELECT summary FROM audit_log WHERE summary LIKE 'Karte:%'")).rows[0];
    expect(audit?.summary).toBe('Karte: Vorschau aus, Route über Google Maps, Adressverzeichnis manuell aktualisieren');
  });

  it('Kontaktadresse speichert den Kartenpunkt; unvollständige oder ungültige Punkte werden abgewiesen', async () => {
    const srv = await startServer();
    const c = new Client(srv.url);
    await c.login('admin');
    const api = c.api();
    const org = seedContacts.find((x) => x.kind === 'organization' && x.addresses.length)!;
    const save = async (patch: (a: Record<string, unknown>) => Record<string, unknown>) => {
      const { id, version, ...rest } = await api.contacts.get(org.id);
      return api.contacts.save({ id, expectedVersion: version, data: { ...rest, addresses: rest.addresses.map((a, i) => (i === 0 ? patch(a as never) : a)) } as never });
    };
    const saved = await save((a) => ({ ...a, street: 'Seestrasse', houseNumber: '12', postalCode: '8002', city: 'Zürich', countryCode: 'CH', latitude: 47.358, longitude: 8.536 }));
    expect(saved.addresses[0]).toMatchObject({ street: 'Seestrasse', latitude: 47.358, longitude: 8.536 });
    expect((await api.contacts.get(org.id)).addresses[0]).toMatchObject({ latitude: 47.358, longitude: 8.536 });
    await expect(save((a) => ({ ...a, latitude: 95 }))).rejects.toMatchObject({ code: 'validation' });
    await expect(save((a) => ({ ...a, longitude: null }))).rejects.toMatchObject({ code: 'validation' });
    // Ältere Clients ohne Kartenpunkt: Feld fehlt → kein Punkt
    const legacy = await save(({ latitude: _l, longitude: _o, ...a }) => a);
    expect(legacy.addresses[0]).toMatchObject({ latitude: null, longitude: null });
  });
});

/* ------------------------------------------------------------------------------- Weitere Länder (OpenStreetMap) */
const place = (p: Record<string, unknown>) => JSON.stringify({ type: 'Place', content: [p] });
const OSM_LINES = [
  JSON.stringify({
    type: 'NominatimDumpFile',
    content: { version: '0.1.0', generator: 'photon' },
  }),
  JSON.stringify({
    type: 'CountryInfo',
    content: [{ country_code: 'de', name: { name: 'Deutschland' } }],
  }),
  place({
    place_id: '1',
    country_code: 'de',
    osm_key: 'place',
    name: { name: 'Bayern' },
    address: {},
    centroid: [11.5, 48.1],
  }), // keine Adresse
  place({
    place_id: '2',
    country_code: 'de',
    housenumber: '7',
    postcode: '80331',
    address: { street: 'Marienplatz', city: 'München', state: 'Bayern' },
    centroid: [11.5755, 48.1374],
  }),
  place({
    place_id: '3',
    country_code: 'de',
    housenumber: '7',
    postcode: '80331',
    address: { street: 'Marienplatz', city: 'München', state: 'Bayern' },
    centroid: [11.5756, 48.1375],
  }), // Eingang = gleiche Adresse
  place({
    place_id: '4',
    country_code: 'de',
    housenumber: '12a',
    postcode: '10117',
    address: { street: 'Unter den Linden', city: 'Berlin', state: 'Berlin' },
    centroid: [13.39, 52.517],
  }),
  place({
    place_id: '5',
    country_code: 'de',
    housenumber: '1',
    postcode: '20095',
    address: {
      street: 'Rathausmarkt',
      city: 'Hamburg',
      state: 'Freie und Hansestadt Hamburg',
    },
    centroid: [9.993, 53.55],
  }), // Region unbekannt → leer
  place({
    place_id: '6',
    country_code: 'at',
    housenumber: '1',
    postcode: '1010',
    address: { street: 'Stephansplatz', city: 'Wien', state: 'Wien' },
    centroid: [16.373, 48.208],
  }), // anderes Land
  place({
    place_id: '7',
    country_code: 'de',
    housenumber: '3',
    address: { street: 'Ohneort' },
    centroid: [10, 50],
  }), // ohne PLZ und Ort
  place({
    place_id: '8',
    country_code: 'de',
    housenumber: '9',
    postcode: '01067',
    address: { street: 'Weit weg', city: 'X' },
    centroid: [100, 10],
  }), // ausserhalb
];

function fakeOsm(lines = OSM_LINES) {
  const state = {
    dump: zstdCompressSync(Buffer.from(lines.join('\n') + '\n')),
    calls: [] as string[],
    tileCalls: [] as string[],
  };
  geoHooks.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.startsWith('https://osm.test/')) {
      state.calls.push(url);
      const bytes = state.dump;
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          for (let i = 0; i < bytes.length; i += 61) c.enqueue(new Uint8Array(bytes.subarray(i, i + 61)));
          c.close();
        },
      });
      return new Response(body, {
        status: 200,
        headers: { 'last-modified': 'Sun, 13 Dec 2026 00:03:48 GMT' },
      });
    }
    if (url.startsWith('https://osmtiles.test/')) {
      state.tileCalls.push(url);
      return new Response(new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(50, 1)])), { status: 200 });
    }
    throw new Error(`unerwartete Anfrage ${url}`);
  }) as typeof fetch;
  geoHooks.osmMinRows = 2;
  process.env.CMX_OSM_ADDRESS_BASE_URL = 'https://osm.test/europe';
  process.env.CMX_MAP_TILE_URL_OSM = 'https://osmtiles.test/{z}/{x}/{y}.png';
  return state;
}

describe('Weitere Länder (OpenStreetMap)', () => {
  it('Land wählen lädt seine Adressen; Suche und Kartenpunkt je Land; Abwählen löscht sie', async () => {
    const osm = fakeOsm();
    const srv = await startServer();
    const m = new Client(srv.url);
    await m.login('member');
    const member = m.api();
    const a = new Client(srv.url);
    await a.login('admin');
    const admin = a.api();
    expect(await member.geo.searchAddresses('Marienplatz 7', 'DE')).toEqual([]); // nicht gewählt
    await expect(admin.geo.importDirectory('DE')).rejects.toMatchObject({
      code: 'validation',
    });

    const base = await admin.geo.settings();
    await admin.geo.saveSettings({ ...base, countries: ['DE'] });
    await geoImportIdle();
    expect(osm.calls).toEqual(['https://osm.test/europe/germany/photon-dump-germany-1.0-latest.jsonl.zst']);
    const dirs = await member.geo.directories();
    expect(dirs.map((d) => d.country)).toEqual(['CH', 'DE']);
    expect(dirs[1]).toMatchObject({
      state: 'ready',
      rows: 3,
      sourceModified: '2026-12-13T00:03:48.000Z',
      error: null,
    });

    const hits = await member.geo.searchAddresses('marienpl 7', 'DE');
    expect(hits).toHaveLength(1); // Gebäude und Eingang nur einmal
    expect(hits[0]).toMatchObject({
      label: 'Marienplatz 7, 80331 München',
      region: 'Bayern',
      countryCode: 'DE',
      postalCode: '80331',
    });
    expect(hits[0]!.latitude).toBeCloseTo(48.137, 2);
    expect((await member.geo.searchAddresses('Rathausmarkt', 'DE'))[0]).toMatchObject({ city: 'Hamburg', region: '' });
    expect(await member.geo.searchAddresses('Stephansplatz', 'DE')).toEqual([]); // anderes Land
    expect(await member.geo.searchAddresses('Marienplatz')).toEqual([]); // Schweiz (leer)
    expect(
      await member.geo.locate({
        street: 'Unter den Linden',
        houseNumber: '12a',
        postalCode: '10117',
        city: '',
        countryCode: 'DE',
      }),
    ).toEqual({ latitude: 52.517, longitude: 13.39 });

    // Kacheln von OpenStreetMap nur über gewählten Ländern
    const munich = await m.req('GET', '/api/v1/geo/tiles/16/34868/22712?map=osm');
    expect(munich.status).toBe(200);
    expect(osm.tileCalls).toEqual(['https://osmtiles.test/16/34868/22712.png']);
    expect((await m.req('GET', '/api/v1/geo/tiles/16/36749/22711?map=osm')).status).toBe(404); // Wien: Österreich nicht gewählt

    // Abwählen löscht die Adressen sofort
    await admin.geo.saveSettings({ ...base, countries: [] });
    expect(await member.geo.searchAddresses('Marienplatz 7', 'DE')).toEqual([]);
    expect((await member.geo.directories()).map((d) => d.country)).toEqual(['CH']);
    const left = (await srv.db.query("SELECT count(*)::int AS n FROM pg_tables WHERE tablename LIKE 'geo_address_de%'")).rows[0];
    expect(left.n).toBe(0);
    expect((await m.req('GET', '/api/v1/geo/tiles/16/34868/22712?map=osm')).status).toBe(404);
    const audit = (await srv.db.query("SELECT summary FROM audit_log WHERE summary LIKE 'Karte:%' ORDER BY id")).rows.map((r) => r.summary);
    expect(audit[0]).toMatch(/Länder hinzugefügt: Deutschland$/);
    expect(audit[1]).toMatch(/Länder entfernt: Deutschland$/);
  });

  it('Fehlerhafte Datei behält den bisherigen Stand und räumt Zwischentabellen auf', async () => {
    const osm = fakeOsm();
    const srv = await startServer();
    const a = new Client(srv.url);
    await a.login('admin');
    const admin = a.api();
    await admin.geo.saveSettings({
      ...(await admin.geo.settings()),
      countries: ['DE'],
    });
    await geoImportIdle();
    for (const [dump, msg] of [
      [Buffer.from('kein zstd'), /./],
      [zstdCompressSync(Buffer.from('{"type":"Etwas"}\n')), /Format/],
      [zstdCompressSync(Buffer.from([OSM_LINES[0], OSM_LINES[3]].join('\n'))), /Zu wenige/],
    ] as const) {
      osm.dump = dump;
      await admin.geo.importDirectory('DE');
      await geoImportIdle();
      const d = (await admin.geo.directories())[1]!;
      expect(d).toMatchObject({ country: 'DE', state: 'ready', rows: 3 });
      expect(d.error).toMatch(msg);
      expect(await admin.geo.searchAddresses('Marienplatz 7', 'DE')).toHaveLength(1);
    }
    const tables = (await srv.db.query("SELECT tablename FROM pg_tables WHERE tablename LIKE 'geo_address_de_%'")).rows;
    expect(tables).toEqual([]);
  });
});
