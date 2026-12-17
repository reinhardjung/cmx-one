import type { Address } from './domain';
import type { FieldError } from './common';

/**
 * 1.4/1.5 Karte und Adresssuche (Altversion Kontakte):
 * – Strassensuche aus dem amtlichen Gebäudeadressverzeichnis der Schweiz (swisstopo, frei verfügbar), lokal in der CMX-Datenbank.
 *   Erst eine ausdrückliche Auswahl überträgt Strasse, Hausnummer, PLZ, Ort, Kanton und Kartenpunkt.
 * – Kartenvorschau unter der Adresse (Landeskarte swisstopo über den CMX-Server, zwischengespeichert), Klick öffnet die Route.
 * – Weitere Länder (17.12.2026): in den Systemeinstellungen wählbar (Standard nur Schweiz). Je Land lädt der CMX-Server den
 *   Adressauszug aus OpenStreetMap (Photon-Datenauszug von GraphHopper) in die eigene Datenbank; Karte dort aus OpenStreetMap.
 */

export type RouteProvider = 'openstreetmap' | 'google' | 'apple';
export const ROUTE_PROVIDER_TEXT: Record<RouteProvider, string> = { openstreetmap: 'OpenStreetMap', google: 'Google Maps', apple: 'Apple Karten' };
export const ROUTE_PROVIDERS = Object.keys(ROUTE_PROVIDER_TEXT) as RouteProvider[];

export interface MapSettings {
  /** Kartenvorschau unter Kontaktadressen */
  enabled: boolean;
  /** Routenplaner, der beim Klick auf die Karte in einem neuen Tab geöffnet wird */
  routeProvider: RouteProvider;
  /** Adressverzeichnisse monatlich automatisch aktualisieren */
  autoUpdate: boolean;
  /** Weitere Länder für Adresssuche und Karte (ISO-Codes aus OSM_ADDRESS_COUNTRIES); die Schweiz ist immer dabei */
  countries: string[];
}
export const DEFAULT_MAP_SETTINGS: MapSettings = { enabled: true, routeProvider: 'openstreetmap', autoUpdate: true, countries: [] };

export interface GeoBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/**
 * Länder, deren Adressen aus OpenStreetMap geladen werden können: Region der Download-Datei (download1.graphhopper.com/public/europe/<region>/)
 * und grober Kartenausschnitt (nur dort liefert der CMX-Server Kartenkacheln aus). Mehrere Länder können sich eine Datei teilen (Baltikum).
 */
export const OSM_ADDRESS_COUNTRIES: Record<string, { region: string; bounds: GeoBounds }> = {
  DE: { region: 'germany', bounds: { west: 5.8, south: 47.2, east: 15.1, north: 55.1 } },
  AT: { region: 'austria', bounds: { west: 9.5, south: 46.3, east: 17.2, north: 49.1 } },
  LI: { region: 'switzerland-liechtenstein', bounds: { west: 9.45, south: 47.04, east: 9.65, north: 47.28 } },
  FR: { region: 'france-monacco', bounds: { west: -5.2, south: 41.3, east: 9.6, north: 51.1 } },
  IT: { region: 'italy', bounds: { west: 6.6, south: 35.4, east: 18.6, north: 47.1 } },
  EE: { region: 'baltics', bounds: { west: 21.7, south: 57.5, east: 28.3, north: 59.8 } },
  LV: { region: 'baltics', bounds: { west: 20.9, south: 55.6, east: 28.3, north: 58.1 } },
  LT: { region: 'baltics', bounds: { west: 20.9, south: 53.8, east: 26.9, north: 56.5 } },
  NL: { region: 'netherlands', bounds: { west: 3.3, south: 50.7, east: 7.3, north: 53.6 } },
  BE: { region: 'belgium', bounds: { west: 2.5, south: 49.4, east: 6.5, north: 51.6 } },
  LU: { region: 'luxemburg', bounds: { west: 5.7, south: 49.4, east: 6.6, north: 50.2 } },
  ES: { region: 'spain', bounds: { west: -18.2, south: 27.6, east: 4.4, north: 43.9 } },
  PT: { region: 'portugal', bounds: { west: -31.3, south: 32.6, east: -6.1, north: 42.2 } },
  PL: { region: 'poland', bounds: { west: 14.1, south: 49.0, east: 24.2, north: 54.9 } },
  CZ: { region: 'czech-republic', bounds: { west: 12.0, south: 48.5, east: 18.9, north: 51.1 } },
  SK: { region: 'slovakia', bounds: { west: 16.8, south: 47.7, east: 22.6, north: 49.6 } },
  SI: { region: 'slovenia', bounds: { west: 13.3, south: 45.4, east: 16.6, north: 46.9 } },
  HU: { region: 'hungary', bounds: { west: 16.1, south: 45.7, east: 22.9, north: 48.6 } },
  HR: { region: 'croatia', bounds: { west: 13.4, south: 42.3, east: 19.5, north: 46.6 } },
  DK: { region: 'denmark', bounds: { west: 8.0, south: 54.5, east: 15.2, north: 57.8 } },
  SE: { region: 'sweden', bounds: { west: 10.9, south: 55.3, east: 24.2, north: 69.1 } },
  NO: { region: 'norway', bounds: { west: 4.5, south: 57.9, east: 31.2, north: 71.2 } },
  FI: { region: 'finland', bounds: { west: 20.5, south: 59.7, east: 31.6, north: 70.1 } },
  IE: { region: 'ireland', bounds: { west: -10.7, south: 51.4, east: -5.9, north: 55.4 } },
  GR: { region: 'greece', bounds: { west: 19.3, south: 34.8, east: 29.7, north: 41.8 } },
};
export const OSM_COUNTRY_CODES = Object.keys(OSM_ADDRESS_COUNTRIES);
/** Download-Adresse des Länderauszugs (Basis über CMX_OSM_ADDRESS_BASE_URL änderbar) */
export const osmDumpUrl = (code: string, base = 'https://download1.graphhopper.com/public/europe') => {
  const r = OSM_ADDRESS_COUNTRIES[code]!.region;
  return `${base.replace(/\/+$/, '')}/${r}/photon-dump-${r}-1.0-latest.jsonl.zst`;
};

/** Kartenquelle: Landeskarte für die Schweiz, OpenStreetMap für weitere Länder */
export type MapSource = 'swisstopo' | 'osm';
export const mapSourceFor = (countryCode: string): MapSource => (countryCode === 'CH' ? 'swisstopo' : 'osm');

export type AddressDirectoryState = 'empty' | 'importing' | 'ready' | 'failed';
export const ADDRESS_DIRECTORY_TEXT: Record<AddressDirectoryState, string> = { empty: 'Noch nicht geladen', importing: 'Wird aktualisiert', ready: 'Bereit', failed: 'Fehlgeschlagen' };

export interface AddressDirectory {
  /** Land (CH = amtliches Verzeichnis swisstopo, sonst OpenStreetMap) */
  country: string;
  state: AddressDirectoryState;
  /** Anzahl Adressen des letzten erfolgreichen Imports */
  rows: number;
  /** Zeitpunkt des letzten erfolgreichen Imports */
  importedAt: string | null;
  /** Stand der Quelldatei (Last-Modified der Quelle) */
  sourceModified: string | null;
  /** Laufender Import: Beginn und bisher gelesene Adressen */
  startedAt: string | null;
  progress: number;
  /** Letzter Fehler (auch wenn ältere Daten weiter verwendet werden) */
  error: string | null;
  failedAt: string | null;
}

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

/** Vorschlag der Strassensuche – ausschliesslich Werte aus dem Adressverzeichnis des Landes */
export interface AddressSuggestion {
  id: string;
  label: string;
  street: string;
  houseNumber: string;
  postalCode: string;
  city: string;
  region: string;
  countryCode: string;
  latitude: number;
  longitude: number;
}

export type LocateInput = Pick<Address, 'street' | 'houseNumber' | 'postalCode' | 'city' | 'countryCode'>;

export const ADDRESS_SEARCH_LIMIT = 8;
export const ADDRESS_SEARCH_MIN = 3;
export const ADDRESS_SEARCH_MAX = 160;

/** Kantonskürzel → Kantonsname wie in der Regionsauswahl (regions.ts) */
export const CANTON_REGION: Record<string, string> = {
  AG: 'Aargau',
  AI: 'Appenzell Innerrhoden',
  AR: 'Appenzell Ausserrhoden',
  BE: 'Bern',
  BL: 'Basel-Landschaft',
  BS: 'Basel-Stadt',
  FR: 'Freiburg',
  GE: 'Genf',
  GL: 'Glarus',
  GR: 'Graubünden',
  JU: 'Jura',
  LU: 'Luzern',
  NE: 'Neuenburg',
  NW: 'Nidwalden',
  OW: 'Obwalden',
  SG: 'St. Gallen',
  SH: 'Schaffhausen',
  SO: 'Solothurn',
  SZ: 'Schwyz',
  TG: 'Thurgau',
  TI: 'Tessin',
  UR: 'Uri',
  VD: 'Waadt',
  VS: 'Wallis',
  ZG: 'Zug',
  ZH: 'Zürich',
};

/** Suchtext: ohne Akzente, klein, nur Buchstaben/Ziffern (identisch für Import und Anfrage) */
export function foldSearchText(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Suchbegriffe einer Eingabe: höchstens 8 Wörter à 40 Zeichen; leer bei ungültiger Eingabe */
export function addressSearchTokens(q: string): string[] {
  if (typeof q !== 'string') return [];
  const t = q.trim();
  const len = Array.from(t).length;
  if (len < ADDRESS_SEARCH_MIN || len > ADDRESS_SEARCH_MAX || /[\u0000-\u001f\u007f]/.test(t)) return [];
  return foldSearchText(t)
    .split(' ')
    .filter(Boolean)
    .slice(0, 8)
    .map((w) => w.slice(0, 40));
}

export const suggestionLabel = (a: Pick<AddressSuggestion, 'street' | 'houseNumber' | 'postalCode' | 'city'>) => `${a.street} ${a.houseNumber}, ${a.postalCode} ${a.city}`;

/** „8001 Zürich, 8002 Zürich“ → erste vollständige Postleitzahl mit Ort (nie aus Nachbarn ergänzt) */
export function parseZipLabel(label: string): { postalCode: string; city: string } | null {
  const m = /^(\d{4})\s+(.+)$/.exec((label.split(',')[0] ?? '').trim());
  return m ? { postalCode: m[1]!, city: m[2]!.trim() } : null;
}

/* ------------------------------------------------------------------------------- Koordinaten */
/** Schweiz grob (Landeskarte, Kartenpunkte des Verzeichnisses) */
export const CH_BOUNDS = { west: 5.7, south: 45.6, east: 10.8, north: 48.0 } as const;
export const inSwitzerland = (p: GeoPoint) => p.longitude >= CH_BOUNDS.west && p.longitude <= CH_BOUNDS.east && p.latitude >= CH_BOUNDS.south && p.latitude <= CH_BOUNDS.north;

/** LV95 (E/N) → WGS84 nach der Näherungsformel von swisstopo (Genauigkeit etwa 1 m) */
export function lv95ToWgs84(easting: number, northing: number): GeoPoint {
  const y = (easting - 2_600_000) / 1_000_000;
  const x = (northing - 1_200_000) / 1_000_000;
  const lon = 2.6779094 + 4.728982 * y + 0.791484 * y * x + 0.1306 * y * x * x - 0.0436 * y * y * y;
  const lat = 16.9023892 + 3.238272 * x - 0.270978 * y * y - 0.002528 * x * x - 0.0447 * y * y * x - 0.014 * x * x * x;
  return { latitude: (lat * 100) / 36, longitude: (lon * 100) / 36 };
}

export const isGeoPoint = (v: unknown): v is GeoPoint => {
  const p = v as GeoPoint | null;
  return !!p && typeof p.latitude === 'number' && typeof p.longitude === 'number' && Number.isFinite(p.latitude) && Number.isFinite(p.longitude) && Math.abs(p.latitude) <= 90 && Math.abs(p.longitude) <= 180;
};

/** Gespeicherter Kartenpunkt einer Adresse (nur aus einer Verzeichnis-Auswahl) */
export const addressPoint = (a: Pick<Address, 'latitude' | 'longitude'>): GeoPoint | null => {
  const p = { latitude: a.latitude, longitude: a.longitude };
  return isGeoPoint(p) ? p : null;
};

/** Kann für diese Adresse ein Kartenpunkt im Verzeichnis gesucht werden? (Land mit Verzeichnis, Strasse, Nummer, PLZ oder Ort) */
export const addressLocatable = (a: LocateInput, countries: readonly string[] = ['CH']) =>
  countries.includes(a.countryCode) && !!a.street.trim() && !!a.houseNumber.trim() && !!(a.postalCode.trim() || a.city.trim());

/** Felder, deren Änderung einen gespeicherten Kartenpunkt ungültig macht */
export const ADDRESS_POINT_FIELDS = ['street', 'houseNumber', 'postalCode', 'city', 'countryCode'] as const;

export function addressPointIssues(a: Pick<Address, 'latitude' | 'longitude'>, path = ''): FieldError[] {
  if ((a.latitude ?? null) === null && (a.longitude ?? null) === null) return [];
  return isGeoPoint({ latitude: a.latitude, longitude: a.longitude }) ? [] : [{ field: `${path}latitude`, message: 'Ungültiger Kartenpunkt.' }];
}

/* ------------------------------------------------------------------------------- Kacheln */
export const MAP_ZOOM = 16;
export const MAP_MIN_ZOOM = 8;
export const MAP_MAX_ZOOM = 18;
export const TILE_SIZE = 256;

/** Web-Mercator: Position in Kachelkoordinaten (Bruchteile) */
export function tileXY(p: GeoPoint, z: number): { x: number; y: number } {
  const n = 2 ** z;
  const lat = (Math.max(-85.0511, Math.min(85.0511, p.latitude)) * Math.PI) / 180;
  return { x: ((p.longitude + 180) / 360) * n, y: ((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * n };
}

/**
 * Nur Kacheln über der Schweiz bzw. (OpenStreetMap) über den gewählten weiteren Ländern, plus eine Kachel Rand, werden ausgeliefert –
 * der Server ist kein offener Kartenproxy.
 */
export function tileAllowed(z: number, x: number, y: number, bounds: readonly GeoBounds[] = [CH_BOUNDS]): boolean {
  if (![z, x, y].every(Number.isSafeInteger) || z < MAP_MIN_ZOOM || z > MAP_MAX_ZOOM) return false;
  return bounds.some((b) => {
    const nw = tileXY({ latitude: b.north, longitude: b.west }, z);
    const se = tileXY({ latitude: b.south, longitude: b.east }, z);
    return x >= Math.floor(nw.x) - 1 && x <= Math.floor(se.x) + 1 && y >= Math.floor(nw.y) - 1 && y <= Math.floor(se.y) + 1;
  });
}

/** Routenplaner im neuen Tab: nur das Ziel (Koordinaten), der Start ist der eigene Standort bzw. wird dort gewählt */
export function routeUrl(provider: RouteProvider, p: GeoPoint): string {
  const lat = p.latitude.toFixed(6);
  const lon = p.longitude.toFixed(6);
  switch (provider) {
    case 'google':
      return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
    case 'apple':
      return `https://maps.apple.com/?daddr=${lat},${lon}`;
    default:
      return `https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=%3B${lat}%2C${lon}#map=16/${lat}/${lon}`;
  }
}

export function mapSettingsIssues(v: unknown): FieldError[] {
  const s = v as MapSettings | null;
  if (!s || typeof s !== 'object') return [{ field: 'enabled', message: 'Karteneinstellungen erwartet.' }];
  const e: FieldError[] = [];
  if (typeof s.enabled !== 'boolean') e.push({ field: 'enabled', message: 'Ja/Nein erwartet.' });
  if (!ROUTE_PROVIDERS.includes(s.routeProvider)) e.push({ field: 'routeProvider', message: 'Unbekannter Routenplaner.' });
  if (typeof s.autoUpdate !== 'boolean') e.push({ field: 'autoUpdate', message: 'Ja/Nein erwartet.' });
  // Ältere Clients senden keine Länder (bleiben dann unverändert)
  if (s.countries !== undefined && (!Array.isArray(s.countries) || s.countries.some((c) => typeof c !== 'string' || !Object.hasOwn(OSM_ADDRESS_COUNTRIES, c)) || new Set(s.countries).size !== s.countries.length))
    e.push({ field: 'countries', message: 'Unbekanntes oder doppeltes Land für die Adresssuche.' });
  return e;
}
