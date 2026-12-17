import {
  ADDRESS_SEARCH_LIMIT,
  addressLocatable,
  addressSearchTokens,
  ApiError,
  CANTON_REGION,
  DEFAULT_MAP_SETTINGS,
  foldSearchText,
  countryName,
  mapSettingsIssues,
  OSM_ADDRESS_COUNTRIES,
  osmDumpUrl,
  ROUTE_PROVIDER_TEXT,
  suggestionLabel,
  tileAllowed,
  type AddressDirectory,
  type AddressSuggestion,
  type GeoPoint,
  type MapSettings,
  type MapSource,
} from '@cmx/contracts';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { actorOf, type AppDeps } from '../app';
import { audit } from '../audit';
import { withTx, type Db, type Queryable } from '../db/pool';
import { requirePerm } from '../engine/repo';
import { isRecord } from '../engine/values';
import { DEFAULT_ADDRESS_SOURCE, importAddressDirectory } from '../geo/address-import';
import { importOsmCountry, osmDataset, osmTable } from '../geo/osm-import';
import { RawResponse, type Router } from '../http/http';

/**
 * 1.4/1.5 Karte und Adresssuche (Altversion Kontakte):
 * – Strassensuche im lokal gespeicherten amtlichen Gebäudeadressverzeichnis (swisstopo). Anfragen verlassen den Server nicht.
 * – Kartenvorschau: Kacheln der Landeskarte (swisstopo) holt der CMX-Server und hält sie 30 Tage; der Browser spricht nie direkt
 *   mit dem Kartendienst. Ausgeliefert werden nur Kacheln über der Schweiz (kein offener Proxy).
 * – Weitere Länder (17.12.2026): in den Einstellungen gewählt, je Land ein Verzeichnis aus OpenStreetMap (osm-import.ts) und
 *   Kacheln von OpenStreetMap über denselben Zwischenspeicher, nur über den gewählten Ländern. Standard: nur die Schweiz.
 */
export const geoHooks: { fetch?: typeof fetch; minRows?: number; osmMinRows?: number; now?: () => number } = {};
const now = () => (geoHooks.now ?? Date.now)();
const addressSource = () => process.env.CMX_ADDRESS_SOURCE_URL || DEFAULT_ADDRESS_SOURCE;
const tileTemplate = (source: MapSource) =>
  source === 'osm'
    ? process.env.CMX_MAP_TILE_URL_OSM || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
    : process.env.CMX_MAP_TILE_URL || 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.pixelkarte-farbe/default/current/3857/{z}/{x}/{y}.jpeg';
const osmSource = (code: string) => osmDumpUrl(code, process.env.CMX_OSM_ADDRESS_BASE_URL || undefined);
const MIN_ROWS = 1_000_000;
const OSM_MIN_ROWS = 1_000;
const SWISSTOPO = 'swisstopo';

/* ------------------------------------------------------------------------------- Einstellungen */
export async function loadMapSettings(q: Queryable): Promise<MapSettings> {
  const raw = (await q.query("SELECT value FROM system_setting WHERE key = 'maps'")).rows[0]?.value as string | undefined;
  if (raw) {
    try {
      const v = JSON.parse(raw);
      if (!mapSettingsIssues(v).length) return { enabled: v.enabled, routeProvider: v.routeProvider, autoUpdate: v.autoUpdate, countries: v.countries ?? [] };
    } catch {
      /* ungültig → Vorgabe */
    }
  }
  return { ...DEFAULT_MAP_SETTINGS };
}

/* ------------------------------------------------------------------------------- Adressverzeichnisse */
/** Verzeichnis eines Landes: CH = amtliches Verzeichnis (swisstopo), sonst Auszug aus OpenStreetMap */
const datasetOf = (country: string) => (country === 'CH' ? SWISSTOPO : osmDataset(country));
const tableOf = (country: string) => (country === 'CH' ? 'geo_address' : osmTable(country));

async function directory(q: Queryable, country = 'CH'): Promise<AddressDirectory> {
  const r = (await q.query('SELECT * FROM geo_dataset WHERE name = $1', [datasetOf(country)])).rows[0];
  const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
  if (!r) return { country, state: 'empty', rows: 0, importedAt: null, sourceModified: null, startedAt: null, progress: 0, error: null, failedAt: null };
  return {
    country,
    state: r.importing ? 'importing' : r.imported_at ? 'ready' : r.error ? 'failed' : 'empty',
    rows: r.rows,
    importedAt: iso(r.imported_at),
    sourceModified: iso(r.source_modified),
    startedAt: r.importing ? iso(r.started_at) : null,
    progress: r.importing ? r.progress : 0,
    error: r.error,
    failedAt: iso(r.failed_at),
  };
}

/** Schweiz und die gewählten weiteren Länder */
async function directories(q: Queryable): Promise<AddressDirectory[]> {
  const s = await loadMapSettings(q);
  return Promise.all(['CH', ...s.countries].map((c) => directory(q, c)));
}

/** Ist das Verzeichnis dieses Landes nutzbar? (Schweiz immer, sonst nur gewählt und geladen) */
async function searchable(q: Queryable, country: string): Promise<boolean> {
  if (country === 'CH') return true;
  if (!Object.hasOwn(OSM_ADDRESS_COUNTRIES, country) || !(await loadMapSettings(q)).countries.includes(country)) return false;
  return !!(await q.query('SELECT 1 FROM geo_dataset WHERE name = $1 AND imported_at IS NOT NULL', [datasetOf(country)])).rowCount;
}

/** Laufende Importe je Verzeichnis */
const running = new Map<string, Promise<void>>();
/** Wartet auf alle laufenden Importe (Tests) */
export const geoImportIdle = async () => {
  while (running.size) await Promise.all([...running.values()]);
};

/** Import starten (im Hintergrund). false = läuft bereits bzw. Land nicht gewählt */
export async function startAddressImport(db: Db, log: (m: string) => void = () => undefined, country = 'CH'): Promise<boolean> {
  const name = datasetOf(country);
  const got = await db.query(
    `UPDATE geo_dataset SET importing = true, started_at = now(), progress = 0 WHERE name = $1 AND (NOT importing OR started_at < now() - interval '3 hours') RETURNING 1`,
    [name],
  );
  if (!got.rowCount) return false;
  const label = country === 'CH' ? 'Adressverzeichnis' : `Adressverzeichnis ${countryName(country)}`;
  log(`[geo] ${label} wird aktualisiert`);
  let last = 0;
  const onProgress = async (n: number) => {
    if (n - last < 50_000 && n > last) return;
    last = n;
    const r = await db.query('UPDATE geo_dataset SET progress = $1 WHERE name = $2', [n, name]);
    if (!r.rowCount) throw new Error('Land wurde abgewählt.');
  };
  const job =
    country === 'CH'
      ? importAddressDirectory(db, { url: addressSource(), fetch: geoHooks.fetch, minRows: geoHooks.minRows ?? MIN_ROWS, onProgress }).then(
          (r) => `${r.rows} Adressen${r.skipped ? `, ${r.skipped} übersprungen` : ''}`,
        )
      : importOsmCountry(db, {
          url: osmSource(country),
          country,
          bounds: OSM_ADDRESS_COUNTRIES[country]!.bounds,
          fetch: geoHooks.fetch,
          minRows: geoHooks.osmMinRows ?? OSM_MIN_ROWS,
          onProgress,
        }).then((r) => `${r.rows} Adressen`);
  const p = job
    .then((m) => log(`[geo] ${label} aktualisiert: ${m}`))
    .catch(async (e) => {
      const msg = String((e as Error).message || e).slice(0, 300);
      log(`[geo] ${label} nicht aktualisiert: ${msg}`);
      await db.query('UPDATE geo_dataset SET importing = false, progress = 0, error = $1, failed_at = now() WHERE name = $2', [msg, name]).catch(() => undefined);
    })
    .finally(() => {
      running.delete(name);
      // Weitere neu gewählte Länder nacheinander laden
      void startNextImport(db, log, true).catch(() => undefined);
    });
  running.set(name, p);
  return true;
}

/**
 * Nächstes fälliges Verzeichnis laden, wenn gerade keines läuft. onlyNew: nur gewählte Länder, die noch nie geladen wurden
 * (nach dem Speichern der Einstellungen); sonst auch die monatliche Aktualisierung (Einstellung „automatisch aktualisieren“).
 * Nach einem Fehler frühestens nach 6 Stunden erneut.
 */
export async function startNextImport(db: Db, log: (m: string) => void, onlyNew = false): Promise<boolean> {
  if (running.size) return false;
  const s = await loadMapSettings(db);
  const names = s.countries.map(osmDataset);
  const due = await db.query(
    `SELECT name FROM geo_dataset
      WHERE NOT importing AND (failed_at IS NULL OR failed_at < now() - interval '6 hours')
        AND ((name = ANY($1) AND imported_at IS NULL)
          OR (NOT $2 AND $3 AND (name = $4 OR name = ANY($1)) AND (imported_at IS NULL OR imported_at < now() - interval '30 days')))
      ORDER BY imported_at NULLS FIRST, name LIMIT 1`,
    [names, onlyNew, s.autoUpdate, SWISSTOPO],
  );
  const name = due.rows[0]?.name as string | undefined;
  if (!name) return false;
  return startAddressImport(db, log, name === SWISSTOPO ? 'CH' : name.slice(4).toUpperCase());
}

/** Monatliche Aktualisierung und Laden neu gewählter Länder */
export function startGeoWorker(db: Db, log: (m: string) => void, everyMs = 3600_000): () => void {
  void db.query("UPDATE geo_dataset SET importing = false, progress = 0, error = 'Import durch Neustart abgebrochen – wird automatisch neu gestartet', failed_at = NULL WHERE importing").catch(() => undefined);
  const tick = async () => {
    try {
      await startNextImport(db, log);
    } catch (e) {
      log(`[geo] Worker-Fehler: ${(e as Error).message}`);
    }
  };
  const first = setTimeout(() => void tick(), 60_000);
  first.unref();
  const t = setInterval(() => void tick(), everyMs);
  t.unref();
  return () => {
    clearTimeout(first);
    clearInterval(t);
  };
}

const toSuggestion = (country: string) => (r: Record<string, unknown>): AddressSuggestion => {
  const a = { street: r.street as string, houseNumber: r.house_number as string, postalCode: r.postal_code as string, city: r.city as string };
  return {
    id: country === 'CH' ? String(r.id) : `${country}-${r.id}`,
    label: suggestionLabel(a),
    ...a,
    // Schweiz: Kantonskürzel → Kantonsname; weitere Länder: Region aus dem Auszug
    region: country === 'CH' ? (CANTON_REGION[r.canton as string] ?? '') : (r.canton as string),
    countryCode: country,
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
  };
};

/** Suchanfrage mit Zeitlimit (breite Präfixe dürfen den Server nicht blockieren) */
async function searchQuery(db: Db, sql: string, params: unknown[]) {
  return withTx(db, async (tx) => {
    await tx.query("SET LOCAL statement_timeout = '3s'");
    return (await tx.query(sql, params)).rows;
  });
}

const HOUSE_ORDER = `(substring(house_number from '^[0-9]+'))::int NULLS LAST, house_number`;

/* ------------------------------------------------------------------------------- Kacheln */
const TILE_TTL = 30 * 86400_000;
const TILE_RETRY = 60_000;
const MAX_TILE = 1024 * 1024;
const tileInflight = new Map<string, Promise<Buffer>>();
const tileFailed = new Map<string, number>();
export const resetGeoCaches = () => {
  tileInflight.clear();
  tileFailed.clear();
};
const tileType = (b: Buffer) => (b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? 'image/png' : null);

async function fetchTile(source: MapSource, z: number, x: number, y: number): Promise<Buffer> {
  const url = tileTemplate(source).replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
  const res = await (geoHooks.fetch ?? fetch)(url, { redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { 'user-agent': 'CMX-One (+https://github.com/reinhardjung/cmx-one)', accept: 'image/*' } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  if (Number(res.headers.get('content-length') ?? 0) > MAX_TILE) throw new Error('Kachel zu gross');
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_TILE) {
      await reader.cancel();
      throw new Error('Kachel zu gross');
    }
    chunks.push(value);
  }
  const buf = Buffer.concat(chunks);
  if (!tileType(buf)) throw new Error('Keine Bilddatei');
  return buf;
}

async function tile(cacheDir: string, source: MapSource, z: number, x: number, y: number): Promise<Buffer | null> {
  const file = path.join(cacheDir, String(z), String(x), `${y}.img`);
  let cached: Buffer | null = null;
  try {
    const st = await stat(file);
    cached = await readFile(file);
    if (now() - st.mtimeMs < TILE_TTL && tileType(cached)) return cached;
  } catch {
    /* nicht im Zwischenspeicher */
  }
  const key = `${source}/${z}/${x}/${y}`;
  if (now() - (tileFailed.get(key) ?? 0) < TILE_RETRY) return cached && tileType(cached) ? cached : null;
  let p = tileInflight.get(key);
  if (!p) {
    p = fetchTile(source, z, x, y).then(async (buf) => {
      await mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`;
      await writeFile(tmp, buf);
      await rename(tmp, file);
      return buf;
    });
    tileInflight.set(key, p);
    void p.catch(() => undefined).finally(() => tileInflight.delete(key));
  }
  try {
    const buf = await p;
    tileFailed.delete(key);
    return buf;
  } catch {
    tileFailed.set(key, now());
    return cached && tileType(cached) ? cached : null; // Kartendienst nicht erreichbar → letzte Kachel
  }
}

export function registerGeoRoutes(r: Router, { db, config, log }: AppDeps): void {
  const cacheDir = (source: MapSource) => path.join(config.storageDir, '.cache', source === 'osm' ? 'map-tiles-osm' : 'map-tiles');
  const logger = log ?? ((m: string) => console.log(m));

  r.get('/api/v1/geo/settings', async (req) => (actorOf(req), loadMapSettings(db)));

  r.put('/api/v1/geo/settings', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = await req.body();
    const issues = mapSettingsIssues(b);
    if (issues.length || !isRecord(b)) throw new ApiError('validation', issues[0]?.message ?? 'Karteneinstellungen erwartet.', issues);
    const saved = await withTx(db, async (tx) => {
      const before = await loadMapSettings(tx);
      // Ältere Clients senden keine Länder → bisherige Auswahl bleibt
      const countries = Array.isArray(b.countries) ? (b.countries as string[]) : before.countries;
      const value: MapSettings = { enabled: b.enabled as boolean, routeProvider: b.routeProvider as MapSettings['routeProvider'], autoUpdate: b.autoUpdate as boolean, countries };
      await tx.query("INSERT INTO system_setting (key, value) VALUES ('maps', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [JSON.stringify(value)]);
      const added = countries.filter((c) => !before.countries.includes(c));
      const removed = before.countries.filter((c) => !countries.includes(c));
      // Neu gewählt: Verzeichnis anlegen (wird anschliessend geladen); abgewählt: Adressen sofort löschen (ein laufender Import bricht ab)
      for (const c of added) await tx.query('INSERT INTO geo_dataset (name) VALUES ($1) ON CONFLICT (name) DO NOTHING', [osmDataset(c)]);
      for (const c of removed) {
        await tx.query('DELETE FROM geo_dataset WHERE name = $1', [osmDataset(c)]);
        await tx.query(`DROP TABLE IF EXISTS ${osmTable(c)}`);
      }
      const names = (l: string[]) => l.map((c) => countryName(c)).join(', ');
      await audit(
        tx,
        actor,
        'settings',
        'system',
        'update',
        `Karte: Vorschau ${value.enabled ? 'an' : 'aus'}, Route über ${ROUTE_PROVIDER_TEXT[value.routeProvider]}, Adressverzeichnis ${value.autoUpdate ? 'automatisch' : 'manuell'} aktualisieren` +
          (added.length ? `, Länder hinzugefügt: ${names(added)}` : '') +
          (removed.length ? `, Länder entfernt: ${names(removed)}` : ''),
      );
      return value;
    });
    // Neu gewählte Länder laden (nacheinander, im Hintergrund)
    await startNextImport(db, logger, true);
    return saved;
  });

  r.get('/api/v1/geo/directory', async (req) => (actorOf(req), directory(db)));
  r.get('/api/v1/geo/directories', async (req) => (actorOf(req), directories(db)));

  r.post('/api/v1/geo/directory/import', async (req) => {
    const actor = actorOf(req);
    requirePerm(actor, 'settings.manage');
    const b = await req.body();
    const country = isRecord(b) && typeof b.country === 'string' ? b.country : 'CH';
    if (country !== 'CH' && !(await loadMapSettings(db)).countries.includes(country)) throw new ApiError('validation', 'Dieses Land ist für die Adresssuche nicht gewählt.');
    if (!(await startAddressImport(db, logger, country))) throw new ApiError('conflict', 'Das Adressverzeichnis wird bereits aktualisiert.');
    await audit(db, actor, 'settings', 'system', 'update', `Adressverzeichnis${country === 'CH' ? '' : ` ${countryName(country)}`}: Aktualisierung gestartet`);
    return directory(db, country);
  });

  r.get('/api/v1/geo/addresses', async (req): Promise<AddressSuggestion[]> => {
    requirePerm(actorOf(req), 'contacts.read');
    const tokens = addressSearchTokens(req.query.get('q') ?? '');
    const country = (req.query.get('country') || 'CH').slice(0, 2);
    if (!tokens.length || !(await searchable(db, country))) return [];
    const rows = await searchQuery(
      db,
      `SELECT id, street, house_number, postal_code, city, canton, latitude, longitude FROM ${tableOf(country)}
       WHERE to_tsvector('simple', search) @@ to_tsquery('simple', $1)
       ORDER BY (lower(house_number) = ANY($2)) DESC, (lower(postal_code) = ANY($2)) DESC, length(street), street, postal_code, ${HOUSE_ORDER}
       LIMIT ${ADDRESS_SEARCH_LIMIT}`,
      [tokens.map((t) => `${t}:*`).join(' & '), tokens],
    ).catch((e) => {
      if ((e as { code?: string }).code === '57014') throw new ApiError('validation', 'Bitte die Suche genauer angeben (z. B. mit Hausnummer oder Ort).');
      if ((e as { code?: string }).code === '42P01') return []; // Land gerade abgewählt
      throw e;
    });
    return rows.map(toSuggestion(country));
  });

  r.get('/api/v1/geo/locate', async (req): Promise<GeoPoint | null> => {
    requirePerm(actorOf(req), 'contacts.read');
    const g = (k: string) => (req.query.get(k) ?? '').slice(0, 200);
    const a = { street: g('street'), houseNumber: g('houseNumber'), postalCode: g('postalCode'), city: g('city'), countryCode: g('countryCode') };
    if (!addressLocatable(a, [a.countryCode]) || !(await searchable(db, a.countryCode))) return null;
    const words = foldSearchText(`${a.street} ${a.houseNumber} ${a.postalCode || a.city}`).split(' ').filter(Boolean).slice(0, 12);
    if (!words.length) return null;
    const row = (
      await searchQuery(
        db,
        `SELECT latitude, longitude FROM ${tableOf(a.countryCode)}
         WHERE to_tsvector('simple', search) @@ to_tsquery('simple', $1) AND lower(house_number) = lower($2)
           AND ($3 = '' OR postal_code = $3) AND lower(street) = lower($4)
         ORDER BY id LIMIT 1`,
        [words.join(' & '), a.houseNumber.trim(), a.postalCode.trim(), a.street.trim()],
      ).catch((e) => {
        if ((e as { code?: string }).code === '42P01') return [];
        throw e;
      })
    )[0];
    return row ? { latitude: Number(row.latitude), longitude: Number(row.longitude) } : null;
  });

  r.get('/api/v1/geo/tiles/:z/:x/:y', async (req) => {
    requirePerm(actorOf(req), 'contacts.read');
    const [z, x, y] = [req.params.z, req.params.x, req.params.y].map((v) => (/^\d{1,7}$/.test(v ?? '') ? Number(v) : NaN)) as [number, number, number];
    const source: MapSource = req.query.get('map') === 'osm' ? 'osm' : 'swisstopo';
    const settings = await loadMapSettings(db);
    // Landeskarte nur über der Schweiz; OpenStreetMap nur über den gewählten weiteren Ländern
    const bounds = source === 'osm' ? settings.countries.map((c) => OSM_ADDRESS_COUNTRIES[c]!.bounds) : undefined;
    if ((bounds && !bounds.length) || !tileAllowed(z, x, y, bounds)) throw new ApiError('not_found', 'Kartenausschnitt nicht verfügbar.');
    if (!settings.enabled) throw new ApiError('not_found', 'Die Kartenvorschau ist ausgeschaltet.');
    const buf = await tile(cacheDir(source), source, z, x, y);
    if (!buf) throw new ApiError('unavailable', 'Der Kartendienst ist derzeit nicht erreichbar.');
    return new RawResponse(200, { 'Content-Type': tileType(buf)!, 'Cache-Control': 'private, max-age=604800' }, buf);
  });
}
