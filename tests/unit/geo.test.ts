import {
  addressLocatable,
  addressPointIssues,
  addressSearchTokens,
  CANTON_REGION,
  countryName,
  foldSearchText,
  lv95ToWgs84,
  mapSettingsIssues,
  mapSourceFor,
  OSM_ADDRESS_COUNTRIES,
  OSM_COUNTRY_CODES,
  osmDumpUrl,
  parseZipLabel,
  regionsFor,
  routeUrl,
  tileAllowed,
  tileXY,
} from '@cmx/contracts';
import { describe, expect, it } from 'vitest';
import { simulatedLocate, simulatedSearch } from '../../apps/web/src/adapters/mock/geo-sim';
import { splitCsvLine, toGeoRow } from '../../apps/server/src/geo/address-import';
import { osmTable, toOsmRow } from '../../apps/server/src/geo/osm-import';

describe('Adresssuche (1.5)', () => {
  it('Suchtext ohne Akzente, klein, nur Buchstaben und Ziffern; Eingabe 3–160 Zeichen, höchstens 8 Wörter', () => {
    expect(foldSearchText('Rue du Rhône 48, 1204 Genève')).toBe('rue du rhone 48 1204 geneve');
    expect(foldSearchText('Mühleweg 8a / Zürich-Höngg')).toBe('muhleweg 8a zurich hongg');
    expect(foldSearchText('Straße')).toBe('strasse');
    expect(addressSearchTokens('Seestr. 12')).toEqual(['seestr', '12']);
    expect(addressSearchTokens("' & | ! seestr")).toEqual(['seestr']);
    expect(addressSearchTokens('ab')).toEqual([]);
    expect(addressSearchTokens('a'.repeat(161))).toEqual([]);
    expect(addressSearchTokens('see\u0000strasse')).toEqual([]);
    expect(addressSearchTokens('a b c d e f g h i j')).toHaveLength(8);
  });

  it('Kantone entsprechen der Regionsauswahl; PLZ/Ort aus der ersten Angabe', () => {
    expect(Object.values(CANTON_REGION).sort()).toEqual([...regionsFor('CH')].sort());
    expect(parseZipLabel('8002 Zürich, 8027 Zürich')).toEqual({ postalCode: '8002', city: 'Zürich' });
    expect(parseZipLabel('1204 Genève')).toEqual({ postalCode: '1204', city: 'Genève' });
    expect(parseZipLabel('Zürich')).toBeNull();
  });

  it('LV95 → WGS84 (Näherung swisstopo): Bern Fundamentalpunkt und Zürich', () => {
    const bern = lv95ToWgs84(2_600_000, 1_200_000);
    expect(bern.latitude).toBeCloseTo(46.95108, 4);
    expect(bern.longitude).toBeCloseTo(7.43864, 4);
    const zh = lv95ToWgs84(2_683_250, 1_247_950);
    expect(zh.latitude).toBeCloseTo(47.3737, 2);
    expect(zh.longitude).toBeCloseTo(8.5369, 2);
  });

  it('CSV-Zeilen mit Anführungszeichen; nur reale, offizielle Adressen mit Hausnummer', () => {
    expect(splitCsvLine('1;"Chemin ""Les Prés""";5a;')).toEqual(['1', 'Chemin "Les Prés"', '5a', '']);
    const f = { ADR_EGAID: '100265200', STN_LABEL: 'Im langen Loh', ADR_NUMBER: '19', ZIP_LABEL: '4054 Basel', COM_CANTON: 'BS', ADR_STATUS: 'real', ADR_OFFICIAL: 'true', ADR_EASTING: '2609441.493', ADR_NORTHING: '1267258.694' };
    const r = toGeoRow(f);
    expect(r).toMatchObject({ id: '100265200', street: 'Im langen Loh', houseNumber: '19', postalCode: '4054', city: 'Basel', canton: 'BS' });
    expect((r as { latitude: number }).latitude).toBeCloseTo(47.555, 2);
    expect(toGeoRow({ ...f, ADR_OFFICIAL: 'false' })).toBeNull();
    expect(toGeoRow({ ...f, ADR_STATUS: 'planned' })).toBeNull();
    expect(toGeoRow({ ...f, ADR_NUMBER: ' ' })).toBeNull();
    expect(toGeoRow({ ...f, COM_CANTON: 'XX' })).toBe('invalid');
    expect(toGeoRow({ ...f, ZIP_LABEL: 'Basel' })).toBe('invalid');
    expect(toGeoRow({ ...f, ADR_EASTING: '9999999' })).toBe('invalid');
    expect(toGeoRow({ ...f, ADR_EGAID: '-5' })).toBe('invalid');
  });

  it('Simuliertes Verzeichnis (Frontend Edition) verhält sich wie der Server', () => {
    expect(simulatedSearch('seestr 12')[0]).toMatchObject({ label: 'Seestrasse 12, 8002 Zürich', region: 'Zürich' });
    expect(simulatedSearch('limmatquai 5').map((s) => s.houseNumber).slice(0, 2)).toEqual(['5', '50']);
    expect(simulatedSearch('rue du rhone')[0]!.region).toBe('Genf');
    expect(simulatedLocate({ street: 'Limmatquai', houseNumber: '50', postalCode: '8001', city: 'Zürich', countryCode: 'CH' })).not.toBeNull();
    expect(simulatedLocate({ street: 'Limmatquai', houseNumber: '50', postalCode: '8001', city: 'Zürich', countryCode: 'DE' })).toBeNull();
  });
});

describe('Kartenvorschau (1.4)', () => {
  it('Kartenpunkt: beide Werte oder keiner, gültiger Bereich; Suche nur für vollständige Schweizer Adressen', () => {
    expect(addressPointIssues({ latitude: null, longitude: null })).toEqual([]);
    expect(addressPointIssues({ latitude: 47.3, longitude: 8.5 })).toEqual([]);
    expect(addressPointIssues({ latitude: 47.3, longitude: null }, 'addresses.0.')).toEqual([{ field: 'addresses.0.latitude', message: 'Ungültiger Kartenpunkt.' }]);
    expect(addressPointIssues({ latitude: 95, longitude: 8 })).toHaveLength(1);
    const a = { street: 'Seestrasse', houseNumber: '12', postalCode: '8002', city: '', countryCode: 'CH' };
    expect(addressLocatable(a)).toBe(true);
    expect(addressLocatable({ ...a, houseNumber: '' })).toBe(false);
    expect(addressLocatable({ ...a, postalCode: '' })).toBe(false);
    expect(addressLocatable({ ...a, countryCode: 'DE' })).toBe(false);
  });

  it('Kacheln: Web-Mercator, nur über der Schweiz und in erlaubten Zoomstufen', () => {
    const t = tileXY({ latitude: 47.3769, longitude: 8.5417 }, 16);
    expect([Math.floor(t.x), Math.floor(t.y)]).toEqual([34322, 22949]);
    expect(tileAllowed(16, 34322, 22949)).toBe(true);
    expect(tileAllowed(16, 19295, 24640)).toBe(false); // New York
    expect(tileAllowed(7, 66, 44)).toBe(false);
    expect(tileAllowed(19, 0, 0)).toBe(false);
    expect(tileAllowed(16, 1.5, 2)).toBe(false);
  });

  it('Routenplaner erhalten nur die Zielkoordinaten', () => {
    const p = { latitude: 47.358, longitude: 8.536 };
    expect(routeUrl('openstreetmap', p)).toBe('https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=%3B47.358000%2C8.536000#map=16/47.358000/8.536000');
    expect(routeUrl('google', p)).toBe('https://www.google.com/maps/dir/?api=1&destination=47.358000,8.536000');
    expect(routeUrl('apple', p)).toBe('https://maps.apple.com/?daddr=47.358000,8.536000');
    expect(mapSettingsIssues({ enabled: true, routeProvider: 'google', autoUpdate: false })).toEqual([]);
    expect(mapSettingsIssues({ enabled: 'ja', routeProvider: 'bing', autoUpdate: true }).map((e) => e.field)).toEqual(['enabled', 'routeProvider']);
    expect(mapSettingsIssues(null)).toHaveLength(1);
  });

  it('Weitere Länder: Auswahl nur aus den Länderauszügen, ohne Schweiz; Kacheln nur über gewählten Ländern', () => {
    expect(OSM_COUNTRY_CODES).toContain('DE');
    expect(OSM_COUNTRY_CODES).toContain('EE');
    expect(OSM_COUNTRY_CODES).not.toContain('CH');
    for (const c of OSM_COUNTRY_CODES) expect(countryName(c)).not.toBe(c); // im Länderverzeichnis bekannt
    expect(osmDumpUrl('EE')).toBe('https://download1.graphhopper.com/public/europe/baltics/photon-dump-baltics-1.0-latest.jsonl.zst');
    expect(osmDumpUrl('DE', 'https://mirror.test/x/')).toBe('https://mirror.test/x/germany/photon-dump-germany-1.0-latest.jsonl.zst');
    const base = { enabled: true, routeProvider: 'google', autoUpdate: false };
    expect(mapSettingsIssues({ ...base, countries: ['DE', 'EE'] })).toEqual([]);
    for (const countries of [['CH'], ['XX'], ['DE', 'DE'], ['constructor'], 'DE']) expect(mapSettingsIssues({ ...base, countries }).map((e) => e.field)).toEqual(['countries']);
    expect(
      addressLocatable(
        {
          street: 'Marienplatz',
          houseNumber: '7',
          postalCode: '80331',
          city: '',
          countryCode: 'DE',
        },
        ['CH', 'DE'],
      ),
    ).toBe(true);
    expect(mapSourceFor('CH')).toBe('swisstopo');
    expect(mapSourceFor('DE')).toBe('osm');
    const munich = tileXY({ latitude: 48.137, longitude: 11.575 }, 16);
    expect(tileAllowed(16, Math.floor(munich.x), Math.floor(munich.y))).toBe(false); // Landeskarte nur Schweiz
    expect(tileAllowed(16, Math.floor(munich.x), Math.floor(munich.y), [OSM_ADDRESS_COUNTRIES.DE!.bounds])).toBe(true);
    expect(tileAllowed(16, Math.floor(munich.x), Math.floor(munich.y), [OSM_ADDRESS_COUNTRIES.EE!.bounds])).toBe(false);
  });

  it('OpenStreetMap-Eintrag: nur Gebäudeadressen des Landes mit Strasse, Nummer, PLZ oder Ort; Region nur aus der Regionsauswahl', () => {
    const b = OSM_ADDRESS_COUNTRIES.DE!.bounds;
    const p = {
      country_code: 'de',
      housenumber: '7',
      postcode: '80331',
      address: { street: 'Marienplatz', city: 'München', state: 'Bayern' },
      centroid: [11.5755123, 48.1374567],
    };
    expect(toOsmRow(p, 'DE', b)).toEqual({
      street: 'Marienplatz',
      houseNumber: '7',
      postalCode: '80331',
      city: 'München',
      region: 'Bayern',
      latitude: 48.137457,
      longitude: 11.575512,
    });
    expect(toOsmRow({ ...p, address: { ...p.address, state: 'Freistaat' } }, 'DE', b)?.region).toBe('');
    expect(
      toOsmRow(
        {
          ...p,
          address: { street: 'Dorfstr.', village: 'Kleinkleckersdorf' },
          postcode: undefined,
        },
        'DE',
        b,
      )?.city,
    ).toBe('Kleinkleckersdorf');
    expect(toOsmRow({ ...p, country_code: 'at' }, 'DE', b)).toBeNull();
    expect(toOsmRow({ ...p, housenumber: undefined }, 'DE', b)).toBeNull();
    expect(toOsmRow({ ...p, address: { city: 'München' } }, 'DE', b)).toBeNull();
    expect(toOsmRow({ ...p, centroid: [100, 10] }, 'DE', b)).toBeNull();
    expect(toOsmRow({ ...p, centroid: 'x' }, 'DE', b)).toBeNull();
    // Länder ohne Regionsauswahl: Region/Landkreis als Text
    expect(
      toOsmRow(
        {
          country_code: 'ee',
          housenumber: '13',
          postcode: '20205',
          address: {
            street: 'Paemurru',
            city: 'Narva',
            county: 'Ida-Viru maakond',
          },
          centroid: [28.17, 59.37],
        },
        'EE',
        OSM_ADDRESS_COUNTRIES.EE!.bounds,
      )?.region,
    ).toBe('Ida-Viru maakond');
    expect(osmTable('DE')).toBe('geo_address_de');
    expect(() => osmTable('de; DROP TABLE x')).toThrow();
  });
});
